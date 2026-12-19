/**
 * useModelMeasurements - the saved measurements of the 3D viewer's models, 3D Tiles sets and complete models of models in
 * blocks: they are read from the file of the entry (MeasurementStorage: a file's sidecar, a folder's measurements.geojson)
 * when the model is placed in the scene, Save makes the file match the view (also with nothing left to save),
 * and Delete saved removes them from the file and the view. The measurements of the other views in the same file (the map's,
 * the point-cloud viewer's) are not shown and stay as they are; the file goes when nothing is left in it.
 *
 * Where a point is kept (WGS84 on the globe, the model's own frame otherwise) is the scene's frame (UnifiedScene.modelFrame):
 * the shapes are exported and drawn again by the measure tool, and turned into and out of features by the converter.
 *
 *   const m = useModelMeasurements({ entry, dataset, canWrite, error });
 *   m.attach(scene, measureTool);   // once, before the model loads: it reads the file when the model is placed
 *   m.detach();                     // when the scene goes
 */
import { ref, computed, getCurrentScope, onScopeDispose } from 'vue';
import { MeasurementStorage, MeasurementOwner, MeasurementNotLoadedError, saveResultMessage, notifySaveRefused, notifyRenumbered, saveRefusalText } from '@/libs/map/measurementStorage';
import { exportModelMeasurements, importModelMeasurements, applyModelRefs, PROPERTY_BAG } from '@/libs/map/modelMeasurementConverter';
import { flash } from '@/composables/useMapAlerts';
import { useDeleteUnplaced } from '@/composables/useDeleteUnplaced';

/**
 * @param {object} ctx
 * @param {import('vue').Ref<any>} ctx.entry  the entry the viewer shows: its file is where the measurements are
 * @param {import('vue').Ref<any>} ctx.dataset
 * @param {import('vue').Ref<boolean>} ctx.canWrite  the user may save (the matrix's entry.edit)
 * @param {import('vue').Ref<string>} ctx.error  the viewer's one error
 */
export function useModelMeasurements({ entry, dataset, canWrite, error }) {
    // The viewer saves this entry's measurements (a model or a 3D Tiles set, once attach was called)
    const attached = ref(false);
    // The saved measurements were read (or could not be) and drawn: from then on the view can be saved
    const settled = ref(false);
    const measurementCount = ref(0);
    const hasSavedMeasurements = ref(false);
    // A Save or a Delete saved is writing the file. Each reads the file, changes it and writes it, and then sets the view: two at
    // once would both start from the file as it was, and the file and the view would keep what each was left by a different one.
    // So one at a time: while one runs the other does not start (the viewer turns both off)
    const savingMeasurements = ref(false);
    const deleteDialogOpen = ref(false);
    // Asks isDirty again: the shapes are not reactive
    const tick = ref(0);

    // Set by attach (non-reactive: Giro3D objects)
    /** @type {any} */
    let scene = null;
    /** @type {any} */
    let tool = null;
    /** @type {MeasurementStorage | null} */
    let storage = null;
    let stopWaiting = () => {};
    // What the view held when the file did: after a load, a save or a delete
    let savedSignature = '';
    // The message of the failed read: it goes away when a read (Reload) succeeds
    let loadErrorText = '';

    // The viewer is gone with its component: what comes later does nothing
    let alive = true;
    if (getCurrentScope()) onScopeDispose(() => { alive = false; stopWaiting(); });

    const storageFor = () => storage || (storage = new MeasurementStorage(dataset.value, entry.value, MeasurementOwner.MODEL));

    /**
     * What an answer of the file that comes later asks before it changes the view: whether the viewer is left (or its scene
     * replaced) since the question was asked. The answer is then for no view: the file is as it says, the view is not there.
     * @returns {() => boolean}
     */
    function goneCheck() {
        const forTool = tool;
        return () => !alive || tool !== forTool;
    }

    /** What shapes are: their kinds and points (a shape changes by being added or taken away only). @param {{ kind: string, points: any[] }[]} shapes */
    const signatureOf = shapes => JSON.stringify(shapes.map(s => [s.kind, s.points.map(p => [p.x, p.y, p.z])]));
    /** What the view shows. */
    const signature = () => signatureOf(tool ? tool.exportShapes() : []);

    /** The shapes are not what the file holds (what a user who may save is asked about before leaving). */
    const isDirty = computed(() => tick.value >= 0 && attached.value && settled.value && canWrite.value && signature() !== savedSignature);

    /**
     * Why a Save would be refused now, '' when it would not: the model is not placed yet or its saved measurements are
     * still read, the file could not be read, or saved measurements cannot be placed (saveRefusalText). The viewer turns Save
     * off with it as its tooltip. The deletes have their own rule: they are how saved measurements that cannot be placed go.
     */
    const saveRefusal = computed(() => {
        if (tick.value < 0 || !attached.value) return '';
        if (!settled.value) return new MeasurementNotLoadedError('pending').message;
        return saveRefusalText(storage);
    });

    const { unplacedCount, deleteUnplacedDialogOpen, syncUnplaced, requestDeleteUnplaced, onDeleteUnplacedDialogClose } = useDeleteUnplaced({
        storage: () => storage, canWrite, saving: savingMeasurements, error, goneCheck,
        // The view is as it was, with what it has not saved yet
        onDeleted: result => afterFileChange(result, [], savedSignature)
    });
    /** Tells why a save is refused, when it is, with what the user can do about it. @param {MeasurementStorage} current @param {string} [summary] */
    const tellRefused = (current, summary) => notifySaveRefused(current, () => alive && storage === current, load,
        { summary, deleteUnplaced: canWrite.value ? requestDeleteUnplaced : undefined });

    /** The tool counted its shapes again (it added or took one away). @param {number} count */
    function onCount(count) {
        measurementCount.value = count;
        tick.value++;
    }

    /**
     * Takes the scene and its measure tool, and reads the file once the model is placed: where the shift that rests it on the
     * ground ended is not known before, and a point is placed by it.
     * @param {any} unifiedScene
     * @param {any} measureTool
     */
    function attach(unifiedScene, measureTool) {
        detach();
        scene = unifiedScene;
        tool = measureTool;
        attached.value = true;
        stopWaiting = scene.whenPlaced(load);
    }

    /** The viewer's scene is gone: the state of the measurements goes with it. */
    function detach() {
        stopWaiting();
        stopWaiting = () => {};
        scene = tool = storage = null;
        attached.value = false;
        settled.value = false;
        hasSavedMeasurements.value = false;
        savedSignature = '';
        measurementCount.value = 0;
        syncUnplaced();
        tick.value++;
    }

    async function load() {
        // The viewer can be left (or replaced) while the file is read: what the file brings is for the viewer that asked
        const gone = goneCheck();
        const current = storageFor();
        // What the file holds is what this read brings: a shape the user drew before it came is not in the file
        let inFile = signatureOf([]);
        try {
            const geojson = await current.load();
            if (gone()) return;
            if (error.value === loadErrorText) error.value = '';
            if (geojson) {
                const frame = scene.modelFrame();
                const { placed, unplaced } = importModelMeasurements(geojson, frame);
                const before = tool.exportShapes().length;
                placed.forEach(item => tool.restore(item.kind, item.points, { [PROPERTY_BAG]: item.bag }));
                inFile = signatureOf(tool.exportShapes().slice(before));
                // Measurements the model has no way to place are not shown, and saves are refused so that the file keeps them:
                // the user is told now, not when a save is refused
                current.keepUnplaced(unplaced);
                syncUnplaced();
                tellRefused(current, 'Measurements not shown');
                hasSavedMeasurements.value = true;
                if (placed.length) flash(`${placed.length} measurement${placed.length > 1 ? 's' : ''} loaded`);
            }
        } catch (e) {
            console.error('Error loading measurements:', e);
            if (gone()) return;
            loadErrorText = `Could not load measurements: ${e instanceof Error ? e.message : e}`;
            error.value = loadErrorText;
            // Save is off until the file is read: its notice is where the file is read again
            if (canWrite.value) tellRefused(current, 'Measurements not loaded');
        }
        // Whether the file was read or not, the view has what it will show: a save is judged by the storage's state
        savedSignature = inFile;
        settled.value = true;
        tick.value++;
    }

    async function save() {
        if (savingMeasurements.value) return;
        if (!canWrite.value) {
            error.value = 'You do not have permission to save measurements in this dataset';
            return;
        }
        if (!scene || !tool || !attached.value) {
            error.value = 'Viewer not ready';
            return;
        }
        // The model is not placed, or the saved measurements are still being read: the view does not show what the file holds
        if (!settled.value) {
            error.value = new MeasurementNotLoadedError('pending').message;
            return;
        }
        error.value = '';
        const current = storageFor();
        if (tellRefused(current)) return;
        const frame = scene.modelFrame();
        const shapes = tool.exportShapes();
        if (!shapes.length && !hasSavedMeasurements.value) {
            error.value = 'No measurements to save';
            return;
        }
        // What the file will hold: a shape drawn while it is written stays unsaved
        const written = signature();
        const document = exportModelMeasurements(shapes, frame, { modelFile: entry.value.path, scale: scene.lengthScale });
        const gone = goneCheck();
        savingMeasurements.value = true;
        try {
            const result = await current.save(document);
            if (!gone()) afterFileChange(result, shapes, written);
        } catch (e) {
            console.error('Error saving measurements:', e);
            // The storage says "Failed to save measurements: <reason>": the message is shown as it is
            if (!gone()) error.value = e instanceof Error ? e.message : String(e);
        } finally {
            savingMeasurements.value = false;
        }
    }

    // The file holds what the view showed
    function afterFileChange(result, shapes, written) {
        // The file numbered what had no ref (and renumbered a new one whose ref another session had taken)
        applyModelRefs(shapes, result.refs);
        notifyRenumbered(result);
        hasSavedMeasurements.value = result.count > 0;
        savedSignature = written;
        syncUnplaced();
        tick.value++;
        flash(saveResultMessage(result));
    }

    async function onDeleteDialogClose(result) {
        deleteDialogOpen.value = false;
        if (result !== 'confirm' || !tool || savingMeasurements.value) return;
        const gone = goneCheck();
        savingMeasurements.value = true;
        try {
            const deleted = await storageFor().deleteSaved();
            if (gone()) return;
            tool.clear();
            afterFileChange(deleted, [], signature());
        } catch (e) {
            console.error('Error deleting measurements:', e);
            // The storage says "Failed to delete measurements: <reason>"
            if (!gone()) error.value = e instanceof Error ? e.message : String(e);
        } finally {
            savingMeasurements.value = false;
        }
    }

    return {
        attached, settled, measurementCount, hasMeasurements: computed(() => measurementCount.value > 0), hasSavedMeasurements,
        savingMeasurements, deleteDialogOpen, isDirty, saveRefusal, unplacedCount, deleteUnplacedDialogOpen,
        attach, detach, onCount, load, save, onDeleteDialogClose, requestDeleteUnplaced, onDeleteUnplacedDialogClose,
        requestDelete: () => { if (!savingMeasurements.value) deleteDialogOpen.value = true; }
    };
}
