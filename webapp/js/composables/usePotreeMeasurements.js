/**
 * usePotreeMeasurements - the measurements of the point-cloud viewer: count, saved file (load / save / delete), editing through the properties
 * dialogs on double click, the delete tool, and undo / redo of additions and deletions (Ctrl+Z / Ctrl+Y).
 *
 * On a phone (below `sm`, useStackedLayout) the cards of the measures would cover one another: each one is its pin
 * (its reference), and a tap on a pin opens its card, one card at a time; a tap elsewhere closes it. A double click on
 * the card edits the measure, and so does a tap of a finger on the open card (a touch sends no double click to the
 * viewer). The annotations are pins too, among the same open card, in place of Potree's titles. Larger screens show
 * the cards, and Potree's titles.
 *
 * Like the 2D map, the viewer is a working copy of its measurements in the file: Save makes the file match the
 * viewer (also with nothing left to save), and Delete saved removes them from the file and the viewer. The map's
 * measurements in the same file are not shown and stay as they are; the file goes when nothing is left in it.
 *
 *   const m = usePotreeMeasurements({ entry, dataset, canWrite, error, dialogs, endDrawing });
 *   m.attach(viewer, session, coordinateSystem);   // once the viewer exists
 *   await m.load();
 */
import { ref, computed, watch, getCurrentScope, onScopeDispose } from 'vue';
import MeasurementPropertiesDialog from '@/components/measurements/MeasurementPropertiesDialog.vue';
import AnnotationPropertiesDialog from '@/features/viewers/pointcloud/AnnotationPropertiesDialog.vue';
import { MeasurementStorage, MeasurementOwner, saveResultMessage, notifySaveRefused, notifyRenumbered, saveRefusalText } from '@/libs/map/measurementStorage';
import { exportMeasurements, importMeasurements, ensureProperties, applyRefs, viewerRefs, PROPERTY_BAG } from '@/libs/map/potreeMeasurementConverter';
import { applyFields } from '@/libs/map/annotationIds';
import { applyPhotos, documentFeatureGeometry } from '@/libs/reports/annotationPhotos';
import { DEFAULT_SCHEMA } from '@/libs/reports/reportSettings';
import { unstatedMeasurementCrs } from '@/libs/build/pointCloudCrs';
import { createUndoStack } from '@/libs/undoStack';
import { applyMeasureStyle, measureAsFeature, assignMeasureProperties } from '@/libs/potree/measureStyle';
import { snapshotMeasure, restoreMeasure, matchesSnapshot } from '@/libs/potree/measureSnapshot';
import { measureAt, itemLabelAt, annotationElement, updateItemLabel, removeItemLabel, updateAnnotationLabel, updateAnnotationTooltip, hideTooltips } from '@/libs/potree/measureLabels';
import { trackTaps } from '@/libs/potree/taps';
import { PotreeDeleteTool } from '@/libs/potree/deleteTool';
import { focusItem as focusViewerItem } from '@/libs/potree/itemFocus';
import { captureForReport } from '@/libs/potree/captureForReport';
import { flash } from '@/composables/useMapAlerts';
import { useDeleteUnplaced } from '@/composables/useDeleteUnplaced';
import { textToHtml } from '@/libs/sanitize';
import { inModalDialog } from '@/libs/views/modalFocus';
import { isTypingTarget } from '@/libs/typingTarget';
import { useTimerGroup } from '@/composables/useTimers';
import { useStackedLayout } from '@/composables/useStackedLayout';


/**
 * @param {object} ctx  refs from useViewerEntry and useDialogs
 * @param {import('vue').Ref<any>} ctx.entry
 * @param {import('vue').Ref<any>} ctx.dataset
 * @param {import('vue').Ref<boolean>} ctx.canWrite
 * @param {import('vue').Ref<string>} ctx.error
 * @param {{ open: Function }} ctx.dialogs
 * @param {() => void} [ctx.endDrawing]  ends the measure being drawn as a right click does: it keeps the points placed
 *   and drops a measure with too few. Potree puts a measure in the scene when it starts, with a marker that follows the
 *   pointer (at the origin of the coordinates until the pointer is on the cloud): Save ends it first, so that marker is
 *   never written
 */
export function usePotreeMeasurements({ entry, dataset, canWrite, error, dialogs, endDrawing = () => {} }) {
    const measurementCount = ref(0);
    const hasSavedMeasurements = ref(false);
    // A Save or a Delete saved is writing the file. Each reads the file, changes it and writes it, and then sets the view: two at
    // once would both start from the file as it was, and the file and the view would keep what each was left by a different one.
    // So one at a time: while one runs the other does not start (Save is off, and the menu does not ask about a delete)
    const savingMeasurements = ref(false);
    const deleteDialogOpen = ref(false);
    // Why a Save would be refused now ('' when it would not): the saved measurements are still read, the file could not be
    // read, or some cannot be placed in the cloud (saveRefusalText). The viewer turns Save off with it as its tooltip;
    // the deletes have their own rule (they are how saved measurements that cannot be placed go). Set when the storage changes
    const saveRefusal = ref('');
    const deleteToolActive = ref(false);
    const canUndo = ref(false);
    const canRedo = ref(false);
    const later = useTimerGroup();
    /**
     * Typed history. `ref` follows the measure through undo and redo (a restored measure is a new
     * object): an add undoes by removing `ref.measure` (its points are read at that moment, Potree adds the
     * measure before the user has clicked its points), a removal undoes by adding a copy of `snapshot`.
     * @type {import('@/libs/undoStack').UndoStack<{ op: 'add' | 'remove', ref: { measure: any }, snapshot: any }>}
     */
    const history = createUndoStack({ limit: 50, onChange: h => { canUndo.value = h.canUndo(); canRedo.value = h.canRedo(); } });

    // The viewer is gone with its component: a Reload notice that comes later does nothing
    let alive = true;
    if (getCurrentScope()) onScopeDispose(() => { alive = false; });

    // Set by attach (non-reactive: Potree objects)
    let viewer = null;
    let session = null;
    let coordinateSystem = null;
    let deleteTool = null;
    let storage = null;
    let dialog = null;
    // The organization's categories, severities and statuses for the dialogs (the default ones until they are read)
    let annotationSchema = DEFAULT_SCHEMA;
    // The measure of a history entry, whichever object stands for it now
    const refs = new WeakMap();
    // Undo, redo, load and clear change the scene themselves: their events are not history
    let replaying = 0;
    const replay = fn => {
        replaying++;
        try { return fn(); } finally { replaying--; }
    };

    // The labels name the category and the severity of an item from the organization's schema
    // A phone shows the pins of the measures and of the annotations, and the card of one of them (openCard) at a time
    const phone = useStackedLayout();
    let openCard = null;
    const labelCtx = () => ({ viewer, session, schema: () => annotationSchema, pinned: phone.value ? item => item !== openCard : undefined });
    // The annotations of the scene (its root, which Potree's traverse visits too, has no position)
    const eachAnnotation = fn => viewer?.scene.annotations.traverse(a => { if (a && a.position) fn(a); });
    const annotationsHave = annotation => {
        let found = false;
        eachAnnotation(a => { if (a === annotation) found = true; });
        return found;
    };
    /** Draws the label of a measure or an annotation of the scene again (one that left it has none). */
    function drawLabel(item) {
        if (sceneHas(item)) updateItemLabel(item, labelCtx());
        else if (annotationsHave(item)) updateAnnotationLabel(item, labelCtx());
    }
    /**
     * The open card (null: none). The annotations lie over the view's canvas, where the cards of the measures are
     * drawn: while a measure's card is open, the stylesheet fades the pins of the annotations and lets the taps on them
     * through to the card they cover (the class on the render area).
     */
    function setOpenCard(item) {
        openCard = item;
        viewer?.renderArea?.classList?.toggle('ddb-measure-card-open', !!item && sceneHas(item));
    }
    const redrawLabels = () => {
        (viewer?.scene.measurements || []).forEach(measure => updateItemLabel(measure, labelCtx()));
        eachAnnotation(annotation => updateAnnotationLabel(annotation, labelCtx()));
    };
    // The window turns from a phone to a larger screen (or back): its labels are drawn for it, and no card is open
    watch(phone, () => {
        setOpenCard(null);
        if (alive) redrawLabels();
    });

    /** Opens the card of a measure or an annotation on a phone (the card that was open is its pin again); null: closes it. */
    function openCardOf(item) {
        const closed = openCard;
        setOpenCard(item);
        for (const changed of [closed, item]) if (changed) drawLabel(changed);
    }

    /**
     * A tap on the view of a phone (a finger, or a click that does not move it): on a pin it opens the card, elsewhere it
     * closes the open one, and a finger on the open card edits it. A tap while a measure is drawn places its point (no tap:
     * trackTaps ignores it).
     * @param {PointerEvent} event
     */
    function onTap(event) {
        if (!phone.value) return;
        const measure = itemLabelAt(viewer, event);
        if (!measure) {
            if (openCard) openCardOf(null);
        } else if (measure !== openCard) {
            openCardOf(measure);
        } else if (event.pointerType !== 'mouse') {
            editMeasure(measure);
        }
    }
    // The file's migration needs the CRS of the cloud's coordinates when the file states none: the COPC's when it was
    // written, which is the file's for a COPC built since in another CRS
    const storageFor = () => storage
        || (storage = new MeasurementStorage(dataset.value, entry.value, MeasurementOwner.POINT_CLOUD,
            { pointCloudCrs: unstatedMeasurementCrs(entry.value, coordinateSystem) }));

    /** What an answer of the file that comes later asks before it changes the view: whether the viewer was left (or replaced) since. */
    function goneCheck() {
        const forViewer = viewer;
        return () => !alive || viewer !== forViewer;
    }

    const { unplacedCount, deleteUnplacedDialogOpen, syncUnplaced, requestDeleteUnplaced, onDeleteUnplacedDialogClose } = useDeleteUnplaced({
        storage: () => storage, canWrite, saving: savingMeasurements, error, goneCheck, onDeleted: result => afterFileChange(result)
    });
    /** Tells why a save is refused, when it is, with what the user can do about it. @param {MeasurementStorage} current @param {string} [summary] */
    const tellRefused = (current, summary) => notifySaveRefused(current, () => alive && storage === current, load,
        { summary, deleteUnplaced: canWrite.value ? requestDeleteUnplaced : undefined });
    /** The storage changed (it is not reactive): whether a save is refused, and what could not be shown. */
    function syncStorage() {
        saveRefusal.value = saveRefusalText(storage);
        syncUnplaced();
    }

    // What Save writes: the measures and the annotations (profiles and volumes are not saved)
    function countMeasurements() {
        const scene = viewer.scene;
        let annotations = 0;
        scene.annotations.traverse(a => { if (a && a.position) annotations++; });
        measurementCount.value = (scene.measurements || []).length + annotations;
    }

    // Takes what Save writes out of the viewer
    function clearMeasurements() {
        const scene = viewer.scene;
        replay(() => [...(scene.measurements || [])].forEach(measure => scene.removeMeasurement(measure)));
        scene.annotations.removeAllChildren();
        // What the history refers to is gone
        history.clear();
        countMeasurements();
    }

    // What the properties dialogs of a measure or an annotation need to offer its fields: the schema, and whether a
    // reference the user types is one that another annotation of the file has
    const fieldsContext = target => ({
        schema: annotationSchema,
        isRefTaken: ref => storageFor().refs.isTaken(ref, viewerRefs(viewer, target))
    });

    // What the Photos tab of the dialog of a measure or an annotation needs: the dataset, the file it is saved in (the
    // uploads go beside it), its id, photos and capture, and its WGS84 geometry as the save would write it (none for a cloud with
    // no CRS: such an item is not sent to the coverage query)
    function photoContext(target) {
        const { id, photos, snapshot } = ensureProperties(target);
        let geometry = null;
        try {
            geometry = documentFeatureGeometry(exportMeasurements(viewer, entry.value.path, coordinateSystem), id);
        } catch (e) {
            // The photos can still be edited: only the search for the photos that cover the item is left out
            console.warn('The position of the item could not be worked out:', e);
        }
        return {
            dataset: dataset.value,
            measurementPath: storageFor().measurementPath,
            readOnly: !canWrite.value,
            itemId: id,
            geometry,
            photos: photos || [],
            // The capture of the item for reports, shown above its photos
            snapshot: snapshot || null
        };
    }

    // What the "Capture for report" button of the dialog of a measure or an annotation needs, for those who can write (the
    // capture writes a file to the dataset): what runs it. The capture is the item's own: it is kept in its property bag,
    // so Save writes it to the file with the rest.
    function captureContext(target) {
        if (!canWrite.value) return null;
        return {
            run: () => captureForReport({ viewer, item: target, dataset: dataset.value, measurementPath: storageFor().measurementPath })
        };
    }

    // A modal dialog of the viewer is open (its properties, Delete saved), or the key comes from one
    const behindModal = target => !!dialog || deleteDialogOpen.value || deleteUnplacedDialogOpen.value || inModalDialog(target);

    function openDialog(component, props) {
        if (dialog) dialog.close();
        hideTooltips(viewer);
        dialog = dialogs.open(component, { ...props, onClose: () => { dialog = null; } });
    }

    // A measure or an annotation made in the viewer has an id and the next ref (one that was loaded has them already)
    function identify(target) {
        if (!target || target[PROPERTY_BAG]) return;
        const properties = ensureProperties(target);
        properties.ref = storageFor().refs.issue(viewerRefs(viewer, target));
    }

    // A drawing Potree takes back: one marker, never finished
    const isUnfinished = measure => (measure.points || []).length < 2 && measure.maxMarkers > 1;

    function editMeasure(measure) {
        openDialog(MeasurementPropertiesDialog, {
            ...fieldsContext(measure),
            photoContext: photoContext(measure),
            capture: captureContext(measure),
            feature: measureAsFeature(measure),
            geometryType: measure.showArea && measure.closed ? 'Polygon' : 'LineString',
            onSave: properties => {
                assignMeasureProperties(measure, properties);
                if ('photos' in properties) applyPhotos(ensureProperties(measure), properties.photos);
                applyMeasureStyle(measure);
                updateItemLabel(measure, labelCtx());
            }
        });
    }

    function editAnnotation(annotation) {
        openDialog(AnnotationPropertiesDialog, {
            ...fieldsContext(annotation),
            photoContext: photoContext(annotation),
            capture: captureContext(annotation),
            annotation,
            showDelete: true,
            onSave: properties => {
                applyFields(ensureProperties(annotation), properties);
                if ('photos' in properties) applyPhotos(ensureProperties(annotation), properties.photos);
                // Potree keeps both as HTML: the typed text is escaped on its way in
                if (properties.name !== undefined) annotation.title = textToHtml(properties.name);
                if (properties.description !== undefined) annotation.description = textToHtml(properties.description);
                updateAnnotationTooltip(annotation, labelCtx());
                updateAnnotationLabel(annotation, labelCtx());
            },
            onDelete: () => {
                viewer.scene.annotations.remove(annotation);
                if (annotation === openCard) setOpenCard(null);
                countMeasurements();
            }
        });
    }

    // Double click on an annotation (its title, or its pin or card on a phone) edits it. On a phone a tap on its pin opens
    // its card, and a finger on the open card edits it, as for a measure. The annotation is not part of the canvas: its
    // taps never reach onTap
    function listenToAnnotation(annotation) {
        const el = annotation && annotation.position && annotationElement(annotation);
        if (!el) return;
        if (annotation._editHandler) session.untrack(el, 'dblclick', annotation._editHandler);
        if (annotation._tapHandler) session.untrack(el, 'click', annotation._tapHandler);
        annotation._editHandler = event => {
            event.stopPropagation();
            event.preventDefault();
            editAnnotation(annotation);
        };
        annotation._tapHandler = event => {
            if (!phone.value) return;
            event.stopPropagation();
            if (annotation !== openCard) openCardOf(annotation);
            else if (event.pointerType !== 'mouse') editAnnotation(annotation);
        };
        session.track(el, 'dblclick', annotation._editHandler);
        session.track(el, 'click', annotation._tapHandler);
        updateAnnotationLabel(annotation, labelCtx());
    }

    // The scene tells every addition and removal, the delete tool's, Potree's own remove button's and a drawing's
    function recordAdded(measure) {
        if (replaying || !measure) return;
        const ref = { measure };
        refs.set(measure, ref);
        history.push({ op: 'add', ref, snapshot: null });
    }

    function recordRemoved(measure) {
        // A drawing Potree takes back (one marker, never finished) is nothing to restore
        if (replaying || !measure || isUnfinished(measure)) return;
        const ref = refs.get(measure) || { measure };
        refs.set(measure, ref);
        history.push({ op: 'remove', ref, snapshot: snapshotMeasure(measure) });
    }

    // Potree adds a measure to the scene when its drawing starts, and the last marker follows the pointer
    // (the input handler drags its sphere) until the measure has all its markers: such a measure is not
    // there to be undone yet. Potree's measuring tool keeps no active measurement to ask instead.
    function isDrawing(measure) {
        const dragged = viewer.inputHandler && viewer.inputHandler.drag && viewer.inputHandler.drag.object;
        return !!dragged && (measure.spheres || []).includes(dragged) && (measure.points || []).length < measure.maxMarkers;
    }
    const drawingAny = () => (viewer.scene.measurements || []).some(isDrawing);

    const sceneHas = measure => !!measure && (viewer.scene.measurements || []).includes(measure);

    // A deletion goes through the scene's event, so Ctrl+Z brings the measure back
    function deleteMeasure(measure) {
        viewer.scene.removeMeasurement(measure);
        flash('Measurement deleted (Ctrl+Z to undo)', 'warning');
    }

    // A drawing the user cancelled (Escape, Cancel): removed, and not a deletion that Ctrl+Z brings back. The
    // entry of its start has no measure left, and undo goes by it
    function discardMeasure(measure) {
        if (viewer && sceneHas(measure)) replay(() => viewer.scene.removeMeasurement(measure));
    }

    // A measure built outside Potree's measuring tool (from the file or a snapshot): its units, labels and look
    function finishRestored(measure) {
        measure.lengthUnit = viewer.lengthUnit;
        measure.lengthUnitDisplay = viewer.lengthUnitDisplay;
        measure.update();
        applyMeasureStyle(measure);
        updateItemLabel(measure, labelCtx());
    }

    function addCopy(entry) {
        const measure = restoreMeasure(entry.snapshot);
        replay(() => viewer.scene.addMeasurement(measure));
        finishRestored(measure);
        entry.ref.measure = measure;
        refs.set(measure, entry.ref);
    }

    function removeOf(entry) {
        const measure = sceneHas(entry.ref.measure)
            ? entry.ref.measure
            : (viewer.scene.measurements || []).find(m => matchesSnapshot(m, entry.snapshot));
        if (!measure) return false;
        replay(() => viewer.scene.removeMeasurement(measure));
        return true;
    }

    // An entry whose measure is gone (Delete saved, a cancelled drawing) is skipped: the next one is the action
    function undo() {
        if (drawingAny()) return;
        for (let entry = history.undo(); entry; entry = history.undo()) {
            if (entry.op === 'add') {
                if (!sceneHas(entry.ref.measure)) continue;
                entry.snapshot = snapshotMeasure(entry.ref.measure);
                removeOf(entry);
                flash('Measurement removed');
            } else {
                addCopy(entry);
                flash('Measurement restored');
            }
            return;
        }
    }

    function redo() {
        if (drawingAny()) return;
        for (let entry = history.redo(); entry; entry = history.redo()) {
            if (entry.op === 'add') {
                if (!entry.snapshot) continue;
                addCopy(entry);
                flash('Measurement restored');
            } else {
                if (!removeOf(entry)) continue;
                flash('Measurement deleted');
            }
            return;
        }
    }

    /**
     * Wires the measurements to a new viewer (its listeners belong to `potreeSession`).
     * @param {any} potreeViewer
     * @param {import('@/libs/potree/potreeSession').PotreeSession} potreeSession
     * @param {any} crs  the point cloud's coordinate system (for the GeoJSON file)
     */
    function attach(potreeViewer, potreeSession, crs) {
        viewer = potreeViewer;
        session = potreeSession;
        coordinateSystem = crs;
        storage = null;
        setOpenCard(null);
        const scene = viewer.scene;

        session.track(scene, 'measurement_added', e => {
            countMeasurements();
            if (!replaying) identify(e && e.measurement);
            recordAdded(e && e.measurement);
        });
        session.track(scene, 'measurement_removed', e => {
            countMeasurements();
            recordRemoved(e && e.measurement);
            // A measure that is gone has no label to follow the camera, nor a tooltip in the page
            if (e && e.measurement) removeItemLabel(e.measurement, labelCtx());
            if (e && e.measurement === openCard) setOpenCard(null);
        });
        session.track(scene.annotations, 'annotation_added', e => {
            countMeasurements();
            if (e.annotation && e.annotation.position) identify(e.annotation);
            listenToAnnotation(e.annotation);
        });
        scene.annotations.traverse(listenToAnnotation);
        countMeasurements();

        // Double click on a finished measure (a marker or its label) edits it, and the camera stays where it is: the
        // document's capture hears it before Potree's input handler, which would fly to the point under the pointer.
        // While a measure is drawn the double click ends it (the drawing gestures handle it and mark it handled)
        const canvas = viewer.renderer.domElement;
        session.track(canvas.ownerDocument ?? document, 'dblclick', event => {
            if (event.target !== canvas || event.defaultPrevented || drawingAny()) return;
            const measure = measureAt(viewer, event);
            if (!measure) return;
            event.stopPropagation();
            event.preventDefault();
            editMeasure(measure);
        }, true);

        trackTaps({ canvas, session, onTap, ignore: () => !phone.value || drawingAny() });

        // Ctrl+Z undoes, Ctrl+Shift+Z and Ctrl+Y redo (Cmd for the Mac); what is behind a modal dialog is not touched
        session.track(document, 'keydown', event => {
            if (!(event.ctrlKey || event.metaKey) || isTypingTarget(event.target) || behindModal(event.target)) return;
            const key = event.key.toLowerCase();
            if (key === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
            else if (key === 'y') { event.preventDefault(); redo(); }
        });

        deleteTool = new PotreeDeleteTool({ viewer, session, onDelete: deleteMeasure, onChange: active => { deleteToolActive.value = active; } });
    }

    /** Potree's GUI is ready: the delete tool joins its toolbar. */
    function onGuiLoaded($) {
        if (deleteTool) deleteTool.addToolbarButton($);
    }

    function toggleDeleteTool() {
        if (deleteTool) deleteTool.toggle();
    }

    // The message of the failed read: it goes away when a read (Reload) succeeds
    let loadErrorText = '';

    async function load() {
        // The viewer can be left (or replaced) while the file is read: what the file brings is for the viewer that asked
        const gone = goneCheck();
        const current = storageFor();
        const syncRefusal = () => { if (!gone()) syncStorage(); };
        try {
            const reading = current.load();
            // The read is in flight: Save is off until it ends
            syncRefusal();
            const geojson = await reading;
            if (gone()) return;
            storageFor().annotationSchema().then(schema => {
                annotationSchema = schema;
                // The labels drawn before the schema came show its names and colours now
                if (alive && viewer) redrawLabels();
            });
            if (error.value === loadErrorText) error.value = '';
            if (!geojson) return;
            const { imported, unplaced } = replay(() => importMeasurements(geojson, viewer, coordinateSystem)) || { imported: [], unplaced: [] };
            const count = geojson.features.length - unplaced.length;
            // Measurements in a coordinate system the cloud's cannot be converted from (or damaged) are not shown, and saves
            // are refused so that the file keeps them: the user is told now, not when a save is refused
            current.keepUnplaced(unplaced);
            tellRefused(current, 'Measurements not shown');
            // Potree builds the measure geometry asynchronously
            later(() => imported.forEach(item => {
                if (item.edges) {
                    finishRestored(item);
                } else if (item.description) {
                    updateAnnotationTooltip(item, labelCtx());
                }
            }), 500);
            hasSavedMeasurements.value = true;
            if (count) flash(`${count} measurement${count > 1 ? 's' : ''} loaded`);
        } catch (e) {
            console.error('Error loading measurements:', e);
            if (gone()) return;
            loadErrorText = `Could not load measurements: ${e.message}`;
            error.value = loadErrorText;
            // Save is off until the file is read: its notice is where the file is read again
            if (canWrite.value) tellRefused(current, 'Measurements not loaded');
        } finally {
            syncRefusal();
        }
    }

    async function save() {
        if (savingMeasurements.value) return;
        if (!canWrite.value) {
            error.value = 'You do not have permission to save measurements in this dataset';
            return;
        }
        if (!viewer) {
            error.value = 'Viewer not ready';
            return;
        }
        error.value = '';
        // The viewer does not show what the file holds (the read failed or is still going)
        const current = storageFor();
        if (tellRefused(current)) return;
        endDrawing();
        const geojson = exportMeasurements(viewer, entry.value.path, coordinateSystem);
        if (!(geojson.features || []).length && !hasSavedMeasurements.value) {
            error.value = 'No measurements to save';
            return;
        }
        savingMeasurements.value = true;
        try {
            afterFileChange(await storageFor().save(geojson));
        } catch (e) {
            console.error('Error saving measurements:', e);
            // The storage says "Failed to save measurements: <reason>": the message is shown as it is
            error.value = e.message;
        } finally {
            savingMeasurements.value = false;
        }
    }

    // The file holds what the viewer shows now
    function afterFileChange(result) {
        // The file numbered what had no ref (and renumbered a new one whose ref another session had taken)
        applyRefs(viewer, result.refs);
        // A pin shows the reference
        if (phone.value) redrawLabels();
        notifyRenumbered(result);
        hasSavedMeasurements.value = result.count > 0;
        // A delete leaves none that cannot be placed
        syncStorage();
        flash(saveResultMessage(result));
    }

    async function onDeleteDialogClose(result) {
        deleteDialogOpen.value = false;
        if (result !== 'confirm' || savingMeasurements.value) return;
        savingMeasurements.value = true;
        try {
            const result = await storageFor().deleteSaved();
            clearMeasurements();
            afterFileChange(result);
        } catch (e) {
            console.error('Error deleting measurements:', e);
            // The storage says "Failed to delete measurements: <reason>"
            error.value = e.message;
        } finally {
            savingMeasurements.value = false;
        }
    }

    /**
     * Frames the measure or annotation with an id (the `item` of the address).
     * @param {string} id
     * @returns {boolean} false when the viewer has none with that id
     */
    const focusItem = id => !!viewer && focusViewerItem(viewer, id);

    return {
        measurementCount, hasMeasurements: computed(() => measurementCount.value > 0),
        hasSavedMeasurements, savingMeasurements, deleteDialogOpen, deleteToolActive, canUndo, canRedo, saveRefusal,
        unplacedCount, deleteUnplacedDialogOpen, requestDeleteUnplaced, onDeleteUnplacedDialogClose,
        attach, onGuiLoaded, load, save, onDeleteDialogClose, undo, redo, toggleDeleteTool, discardMeasure, focusItem,
        requestDelete: () => { if (!savingMeasurements.value) deleteDialogOpen.value = true; }
    };
}
