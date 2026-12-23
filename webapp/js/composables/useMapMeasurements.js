/**
 * The map's measurements: where they are saved (the sidecar of the one file on show, else the
 * measurements.geojson of the folder), load, save, export (GeoJSON, CSV, KML, DXF), delete, clear, the
 * measurement list, groups and the units change.
 *
 * The map is a working copy of its measurements in that file: Save makes the file match the
 * map, and Delete saved removes them from it. The 3D viewer's measurements in the same file
 * (next to a point cloud) are not shown and stay as they are; the file goes when nothing is
 * left in it. The file is read once per owner; when the owner changes (another file, another
 * folder, a layer added to a view) the map shows the new file, and unsaved measurements are
 * offered a Save to the file they were made in first. The raster an analysis tool works on
 * does not decide the file: a tool never moves the measurements.
 *
 * Externals: measureControls, files, dataset, canWrite, canDelete, currentUnitPref,
 * showAlert, showFlash, choose(options) (a question as a promise of 'confirm' / 'secondary' / 'cancel'),
 * onFileWritten(path), onFileRemoved(path), onMeasurementsLoaded() (the file of the owner on show was read and shown).
 */
import { toRaw } from 'vue';
import ddb from 'ddb';
import { newId } from '@/libs/ids';
import { MeasurementStorage, MeasurementOwner, saveResultMessage, notifySaveRefused, notifyRenumbered } from '@/libs/map/measurementStorage';
import { measurementOwnerEntry } from '@/libs/map/measurementOwner';
import MeasureControls from '@/libs/map/controls/measureControl';
import { GROUP_COLOR } from '@/libs/map/mapUtils';
import { safeColour } from '@/libs/map/measurementColour';
import { createFeatureScope } from '@/composables/featureScope';
import { escapeHtml } from '@/libs/sanitize';
import { measurementsToCsv } from '@/libs/map/measurementCsv';
import { downloadCsv } from '@/libs/csv';
import { downloadBlob, downloadText } from '@/libs/download';
import { exportTimeStamp } from '@/libs/fileName';
import { surveyCrsOf, notUsedText } from '@/libs/map/surveyCrs';
import { countOf, pluralize } from '@/libs/format';
import bbox from '@turf/bbox';

// The method that exports each format of the export menu
const EXPORT_METHODS = /** @type {Record<string, string>} */ ({
    geojson: 'exportMeasurementsToFile',
    csv: 'exportMeasurementsToCsv',
    kml: 'exportMeasurementsToKml',
    dxf: 'exportMeasurementsToDxf'
});

/**
 * Why a DXF cannot be made: the measurements are where UTM has no zone, and the reference raster has no CRS to use instead.
 * @param {import('@/libs/map/surveyCrs').SurveyCrs | null} crs
 * @returns {string}
 */
function dxfRefusal(crs) {
    return [
        crs?.notUsed ? notUsedText(crs.notUsed) : '',
        'There is no UTM zone here (UTM covers 80° S to 84° N), so the measurements have no coordinate system and no DXF file was saved.'
    ].filter(Boolean).join(' ');
}

const definition = {
    // The map is gone: the storage is let go, so an answer or a Reload notice that comes later finds it is not the map's
    beforeUnmount() {
        this.measurementStorage = null;
    },
    data() {
        return {
            measuring: false,
            measurementStorage: null,
            // The entry the measurements belong to (its storage path is derived from it)
            activeMeasurementEntry: null,
            hasSavedMeasurements: false,
            // Storage path of the measurements on the map (the file is read once per path)
            _loadedMeasurementPath: null,
            // A question about unsaved measurements (and the save it leads to) is going: no other change is handled meanwhile
            _switching: false,
            // Counts the changes of the map's measurements and of the file they match, for hasUnsavedMeasurements
            _changeTick: 0,
            // Group create/rename dialog
            measurementGroupDialogOpen: false,
            pendingGroupForRename: null,
            // The measurements a new group is made of (the rows selected in the list when New group was pressed)
            pendingGroupItems: [],
            // Units change confirmation (with measurements on the map)
            changeUnitsDialogOpen: false,
            changeUnitsTargetUnit: 'metric',
            changeUnitsMeasurementsCount: 0,
            clearMeasurementsDialogOpen: false,
            deleteSavedMeasurementsDialogOpen: false,
            // Measurement groups (array of { id, name, color, visible, collapsed })
            measurementGroups: [],
            // Measurement list dialog
            measurementListDialogOpen: false,
            measurementListItems: [],
            // Tracks IDs of measurements deleted in the current session via the
            // Measurement List dialog. Used to filter persisted features (e.g.
            // stockpiles) that would otherwise be re-hydrated from the saved
            // GeoJSON file. Reset whenever the file is rewritten (save) or
            // wiped (delete-saved/clear-all).
            deletedMeasurementIds: new Set()
        };
    },
    computed: {
        // Whether the map has measurements that are not in the file. isDirty reads the control, which is not reactive:
        // the tick says when to ask it again (a change of the measurements, a load or a save)
        hasUnsavedMeasurements() {
            return this._changeTick >= 0 && !!this.measureControls && this.measureControls.isDirty();
        },

        // The refs of the annotations of the file that the map does not show (the 3D viewer's), repeats kept: the
        // measurement list warns of a ref used twice in the whole file. The storage's sequence is not reactive: the
        // tick says when to read it again (it changes with a load or a save)
        measurementListOtherRefs() {
            return this._changeTick >= 0 && this.measurementStorage ? [...toRaw(this.measurementStorage).refs.foreignRefs] : [];
        },

        // Where the measurements of the map are saved (the file of its owner); '' before the first load
        measurementsFilePath() {
            return this.measurementStorage ? this.measurementStorage.measurementPath : '';
        }
    },
    methods: {
        /**
         * Creates the measure control (into the `measureControls` external), wired to this
         * feature's save/clear/export/delete/list actions.
         * @param {{ openDialog: Function, onToolSelected?: Function, onFeatureRemoved?: Function, onFeatureModified?: Function,
         *   getElevationSources?: () => { path: string, entry: any, vizParams?: any }[],
         *   getReferenceRaster?: () => { path: string, entry: any } | null }} host
         *   getElevationSources: the georasters a point's elevation is read from, in priority order (the raster of the analysis
         *   tools first, then the visible layers top-down; only the current layer while the timeline is on);
         *   getReferenceRaster: the raster whose coordinate system the E and N of a point are in (the one of the analysis
         *   tools, else the topmost visible georaster), null for none
         */
        createMeasureControls({ openDialog, onToolSelected = () => {}, onFeatureRemoved = () => {}, onFeatureModified = () => {},
            getElevationSources = () => [], getReferenceRaster = () => null }) {
            this.measureControls = new MeasureControls({
                openDialog,
                onToolSelected: () => { this.measuring = true; onToolSelected(); },
                onToolDeselected: () => { this.measuring = false; },
                onSave: () => { this.saveMeasurements(); },
                onClearAll: () => { this.onClearAllMeasurements(); },
                onExport: format => { this.exportMeasurementsAs(format); },
                onDeleteSaved: () => { this.deleteSavedMeasurements(); },
                onRequestClearConfirm: () => { this.clearMeasurementsDialogOpen = true; },
                onRequestDeleteConfirm: () => { this.deleteSavedMeasurementsDialogOpen = true; },
                onListOpen: () => { this.openMeasurementListDialog(); },
                getGroups: () => this.measurementGroups,
                createGroup: groupData => this.createGroup(groupData),
                // The refs of the file the map shows: the ones it issues come after them
                getRefSequence: () => (this.measurementStorage ? toRaw(this.measurementStorage).refs : null),
                // The Photos tab of a measurement's dialog: the dataset, the file the measurement is saved in (the uploads go
                // beside it), whether the user cannot change photos, and where an uploaded photo is told (the file list
                // shows it, as it shows the measurement file the map saves)
                getPhotoHost: () => (this.measurementStorage && this.dataset
                    ? { dataset: this.dataset, measurementPath: toRaw(this.measurementStorage).measurementPath, readOnly: !this.canWrite, onWritten: path => this.onFileWritten(path) }
                    : null),
                onMeasurementDeleted: feature => {
                    if (!feature) return;
                    const id = feature.get && feature.get('id');
                    if (id) this.deletedMeasurementIds.add(id);
                    onFeatureRemoved(feature);
                },
                onFeatureModified,
                getElevationSources,
                getReferenceRaster,
                getDataset: () => toRaw(this.dataset),
                canSave: this.canWrite,
                // The buttons of the labels: move, edit and delete for whoever may write the dataset (can('entry.edit'))
                canEdit: () => !!this.canWrite,
                canDeleteSaved: this.canDelete
            });
            // lifetime: owner (the measure control: its source goes with it, and the control is made once per map)
            this.measureControls.source.on('change', () => { this._changeTick++; });
            return this.measureControls;
        },

        /**
         * The entry the measurements belong to: the one file on show (its sidecar holds them), else the folder
         * (a folder's children, several files, a view with layers: the file of the folder of the first one).
         * The rule is libs/map/measurementOwner, which a report's links use too.
         */
        measurementOwnerEntry() {
            return measurementOwnerEntry(this.files);
        },

        // Whether the map still works on this storage (the state is reactive: its value is a proxy of the object)
        _isCurrentStorage(storage) {
            return toRaw(this.measurementStorage) === storage;
        },

        _setSaved(saved) {
            this.hasSavedMeasurements = saved;
            this.measureControls.setSavedState(saved);
        },

        // The map's measurements are the file's now (after a load or a save); what reads isDirty follows. `saved`: what
        // the file holds when the map is not what was written (a measurement changed while the file was being read or
        // written): that change is not in the file, and stays unsaved
        _markSaved(saved) {
            this.measureControls.markSaved(saved);
            this._changeTick++;
        },

        /**
         * Shows the saved measurements of the owner on show. Runs on every change of the files;
         * the file is read only when the owner changes, so the map never gets the same
         * measurements twice and keeps its unsaved edits while the owner stays. After a read that
         * failed, `reload` reads the file of the same owner again (the map then shows the file,
         * and the unsaved edits are dropped with a notice).
         * Unsaved edits are offered a Save to their own file before another one is shown (see
         * _settleUnsaved); a files change that comes while that question is open is not
         * handled on its own: the answer is followed by a read of whatever is on show then.
         */
        async loadSavedMeasurements({ reload = false } = {}) {
            if (!this.dataset || !this.measureControls || this._switching) return;
            const previous = this._loadedMeasurementPath;
            let entry = this.measurementOwnerEntry();
            let storage = new MeasurementStorage(this.dataset, entry, MeasurementOwner.MAP);
            if (storage.measurementPath === previous && !reload) return;

            if (previous && this.measureControls.isDirty()) {
                this._switching = true;
                try {
                    const next = storage.measurementPath;
                    if (!(await this._settleUnsaved(next, reload))) return;
                } finally {
                    this._switching = false;
                }
                // The files may have changed while the question was open: what is on show now is read
                entry = this.measurementOwnerEntry();
                storage = new MeasurementStorage(this.dataset, entry, MeasurementOwner.MAP);
                if (storage.measurementPath === previous && !reload) return;
            }
            this._loadedMeasurementPath = storage.measurementPath;
            // The measurements on show come from another file now (the files on the map changed): the user is told which
            if (previous && previous !== storage.measurementPath) {
                this.showFlash(`Now showing the measurements of "${ddb.pathutils.basename(storage.measurementPath)}": the files on the map changed`, 'info');
            }

            this.measureControls.clearAllMeasurements();
            this.measurementGroups = [];
            this.deletedMeasurementIds.clear();
            this.activeMeasurementEntry = entry;
            this.measurementStorage = storage;
            this._setSaved(false);
            this._markSaved();
            this._loadAnnotationSchema(storage);

            let geojson;
            try {
                geojson = await storage.load();
            } catch (e) {
                // A file that cannot be read stays as it is: Save is refused until a read succeeds (Reload)
                console.error('Error loading measurements:', e);
                if (this._isCurrentStorage(storage)) {
                    this.showAlert('Error', `Could not load the saved measurements: ${e.message}`);
                }
                return;
            }
            // Another read (another owner, a Reload) or the end of the map took over while the file was read
            if (!this._isCurrentStorage(storage)) return;
            let fromFile = new Set();
            if (geojson) {
                const result = this.measureControls.importFromGeoJSON(geojson);
                if (result && result.groups) this.restoreGroupsFromMetadata(result.groups);
                if (result && result.features) fromFile = new Set(result.features);
            }
            this._setSaved(!!geojson);
            // A measurement drawn while the file was being read is on the map but not in the file: its features are matched
            // by identity with the ones the import gave (a MeasureControls is never a reactive proxy)
            this._markSaved(this.measureControls.snapshot(fromFile));
            this.onMeasurementsLoaded();
        },

        // The organization's categories, severities and statuses, for the properties dialog (the default ones until they are read)
        async _loadAnnotationSchema(storage) {
            const schema = await storage.annotationSchema();
            if (this.measureControls && this._isCurrentStorage(storage)) this.measureControls.setAnnotationSchema(schema);
        },

        /**
         * What happens to the unsaved measurements when another file is about to be shown: the user
         * is asked to Save them to the file they were made in, to Discard them, or to keep editing them
         * (Cancel, Escape or the close button: nothing is lost by dismissing the question). Keeping them
         * leaves the map on their own file while other files are on show (the measurement list names it);
         * their next Save moves the map on to the file of what is on show. The question is not asked when a
         * save is not possible (a user who cannot write, a file that was not read, a Reload that
         * reads the same file again): they are dropped with a notice. A Save that does not
         * succeed (its alert says why) keeps the map as it is, with its own file, instead of dropping
         * what the user asked to keep.
         * @param {string} next  the measurements path about to be shown
         * @param {boolean} reload  a read of the same file again
         * @returns {Promise<boolean>}  whether the map goes on to show the new file
         */
        async _settleUnsaved(next, reload) {
            const own = toRaw(this.measurementStorage);
            if (!own) return false;
            if (reload || !this.canWrite || own.saveRefusal) {
                this.showFlash(`Unsaved measurement changes for "${ddb.pathutils.basename(own.measurementPath)}" discarded`, 'warning');
                return true;
            }
            const answer = await this.choose({
                title: 'Unsaved measurements',
                message: `Save the measurements to <strong>${escapeHtml(own.measurementPath)}</strong> before showing <strong>${escapeHtml(next)}</strong>?`,
                confirmText: 'Save',
                secondaryText: 'Discard',
                secondaryDanger: true,
                cancelText: 'Keep editing'
            });
            // The map was left while the question was open
            if (!this._isCurrentStorage(own)) return false;
            if (answer === 'cancel') return false;
            if (answer === 'secondary') return true;
            // The storage and the entry are still the previous file's: the Save writes the map to them
            await this.saveMeasurements();
            // The map was left while the Save was writing: there is no map to go on with
            if (!this._isCurrentStorage(own)) return false;
            return !this.measureControls.isDirty();
        },

        // Units from the settings dialog: confirm first when measurements are on the map
        handleUnitsChanged(newUnit) {
            if (this.measureControls && this.measureControls.hasMeasurements()) {
                this.changeUnitsTargetUnit = newUnit;
                this.changeUnitsMeasurementsCount = this.measureControls.getMeasurementsCount();
                this.changeUnitsDialogOpen = true;
            } else {
                this.measureControls.applyUnitsChange(newUnit);
                this.currentUnitPref = newUnit;
            }
        },

        async handleChangeUnitsDialogClose(result) {
            this.changeUnitsDialogOpen = false;
            if (result !== 'confirm') return;
            this.measureControls.applyUnitsChange(this.changeUnitsTargetUnit);
            this.currentUnitPref = this.changeUnitsTargetUnit;
            // Save the measurements in the new units; a user who cannot write only sees them in the new units
            if (this.canWrite) await this.saveMeasurements();
        },

        // A new group, of the measurements given (the rows selected in the list) or empty
        openCreateGroupDialog(items = []) {
            this.pendingGroupForRename = null;
            this.pendingGroupItems = items;
            this.measurementGroupDialogOpen = true;
        },

        openRenameGroupDialog(group) {
            this.pendingGroupForRename = group;
            this.pendingGroupItems = [];
            this.measurementGroupDialogOpen = true;
        },

        closeGroupDialog() {
            this.pendingGroupForRename = null;
            this.pendingGroupItems = [];
            this.measurementGroupDialogOpen = false;
        },

        handleGroupDialogSave(groupData) {
            if (this.pendingGroupForRename) this.renameGroup(this.pendingGroupForRename, groupData);
            else this.createGroup(groupData, this.pendingGroupItems);
            this.closeGroupDialog();
        },

        /**
         * Handle clear all measurements
         */
        onClearAllMeasurements() {
            // The map was emptied; the saved file (if any) stays until the next Save,
            // so deletion tracking can be cleared as well.
            this.deletedMeasurementIds.clear();
        },

        /**
         * Makes the file match the map: writes the measurements, or removes them (and the file
         * when nothing is left in it). The file list hears of either.
         */
        async saveMeasurements() {
            if (!this.canWrite) {
                this.showAlert('Permission Denied', 'You do not have permission to save measurements in this dataset');
                return;
            }

            if (!this.measureControls || !this.measurementStorage) {
                this.showAlert('Error', 'Cannot save: measurement controls not initialized');
                return;
            }

            // The map does not show what the file holds (the read failed or is still going)
            const storage = toRaw(this.measurementStorage);
            if (notifySaveRefused(storage, () => this._isCurrentStorage(storage), () => this.loadSavedMeasurements({ reload: true }))) return;

            const geojson = this.measureControls.exportToGeoJSON(this.activeMeasurementEntry.path, this.measurementGroups);
            // What this save writes: a measurement changed while it goes is not in the file
            const exported = this.measureControls.snapshot();
            const count = geojson.features ? geojson.features.length : 0;
            if (!count && !this.hasSavedMeasurements) {
                this.showAlert('Warning', 'No measurements to save');
                return;
            }

            try {
                const result = await storage.save(geojson);
                if (this._leftWhileWriting(storage, result)) return;
                this._afterFileChange(result, exported);
            } catch (e) {
                console.error('Error saving measurements:', e);
                // The storage says "Failed to save measurements: <reason>": the message is shown as it is
                this.showAlert('Error', e.message);
                return;
            }
            // Measurements kept on their own file while other files came on show: saved, the map moves on
            if (!this._switching) await this.loadSavedMeasurements();
        },

        // The file holds what the map showed when it was written (`exported`, a snapshot of the control; omitted when the
        // map was emptied with it): the saved state, the file list and a message follow
        _afterFileChange(result, exported) {
            // Whether the map is still what was written: asked before the references are applied
            const unchanged = exported === undefined || this.measureControls.snapshot() === exported;
            // The file numbered the measurements that had no reference (and renumbered the new ones whose reference
            // another session had taken): the map shows what the file holds, and is not changed by it
            this.measureControls.applyRefs(result.refs);
            notifyRenumbered(result);
            this._setSaved(result.count > 0);
            this._markSaved(unchanged ? undefined : exported);
            // The file mirrors the map, so the "logically deleted" IDs are no longer relevant; the ones of a
            // measurement deleted while the save went are still to be kept out of a reload
            if (unchanged) this.deletedMeasurementIds.clear();
            if (result.keptFromOthers) {
                this.showFlash(`${result.keptFromOthers} measurement${result.keptFromOthers > 1 ? 's' : ''} saved by another session `
                    + `${result.keptFromOthers > 1 ? 'were' : 'was'} kept in the file. Reload the map to see ${result.keptFromOthers > 1 ? 'them' : 'it'}.`, 'warning');
            }
            this._tellFileList(result);
            this.showFlash(saveResultMessage(result), 'positive');
        },

        // The file list hears that the file was written, or removed when nothing was left in it
        _tellFileList(result) {
            if (result.deleted) this.onFileRemoved(result.path);
            else this.onFileWritten(result.path);
        },

        // Whether the map was left (or shows another file) while `storage` wrote or removed its file: then only the file
        // list hears of the file, and the map, which no longer works on it (its controls may be gone), is not changed
        _leftWhileWriting(storage, result) {
            if (this._isCurrentStorage(storage)) return false;
            this._tellFileList(result);
            return true;
        },

        // The measurements to export (all, or the features of `only`), as GeoJSON; null (with a warning when there are
        // none) otherwise
        _exportableMeasurements(only = null) {
            const activeEntry = this.activeMeasurementEntry;
            if (!this.measureControls || !activeEntry) return null;
            const geojson = this.measureControls.hasMeasurements()
                ? this.measureControls.exportToGeoJSON(activeEntry.path, this.measurementGroups, only)
                : null;
            if (!geojson || !geojson.features || geojson.features.length === 0) {
                this.showAlert('Warning', 'No measurements to export');
                return null;
            }
            return geojson;
        },

        /**
         * Downloads the measurements (all, or the features of `only`) in a format of the export menu. A failure (the
         * writer of the format could not be loaded, say) is told to the user: no caller waits for the export.
         * @param {'geojson'|'csv'|'kml'|'dxf'} format
         * @param {Set<any>|null} [only]
         * @returns {Promise<void>}
         */
        async exportMeasurementsAs(format, only = null) {
            const method = EXPORT_METHODS[format];
            if (!method) return;
            try {
                await this[method](only);
            } catch (e) {
                console.error('Error exporting measurements:', e);
                this.showAlert('Error', `Could not export the measurements: ${e?.message ?? e}`);
            }
        },

        /** Downloads the measurements (all, or the features of `only`) as a GeoJSON file */
        exportMeasurementsToFile(only = null) {
            const geojson = this._exportableMeasurements(only);
            if (geojson && this.measurementStorage) this.measurementStorage.exportToFile(geojson, `measurements_${exportTimeStamp()}.geojson`);
        },

        /** Downloads the measurements (all, or the features of `only`) as a CSV table, with the values in the units the map shows */
        exportMeasurementsToCsv(only = null) {
            const geojson = this._exportableMeasurements(only);
            if (!geojson) return;
            const crs = this._exportSurveyCrs(geojson);
            downloadCsv(measurementsToCsv(geojson, this.measurementGroups, this.measureControls.unitPref, crs),
                `measurements_${exportTimeStamp()}.csv`);
            this._tellSurveyCrsNotUsed(crs);
        },

        /**
         * Downloads the measurements (all, or the features of `only`) as a KML file in WGS 84, which holds the same
         * measurements as the GeoJSON. The writer is loaded when the export is asked for.
         */
        async exportMeasurementsToKml(only = null) {
            const geojson = this._exportableMeasurements(only);
            if (!geojson) return;
            const { measurementsToKml } = await import('@/libs/map/measurementKml');
            downloadText(measurementsToKml(geojson, { groups: this.measurementGroups }),
                `measurements_${exportTimeStamp()}.kml`, 'application/vnd.google-earth.kml+xml');
        },

        /**
         * Downloads the measurements (all, or the features of `only`) as a DXF file in the survey CRS of the export, which
         * holds the same measurements as the GeoJSON. Where there is no survey CRS (no UTM zone, no raster CRS the browser
         * can use) it says why and saves no file. The writer is loaded when the export is asked for.
         */
        async exportMeasurementsToDxf(only = null) {
            const geojson = this._exportableMeasurements(only);
            if (!geojson) return;
            // Every geometry of a DXF is in the CRS, not the points only
            const crs = this._exportSurveyCrs(geojson, { requirePoint: false });
            const { measurementsToDxf, DxfCrsMissingError } = await import('@/libs/map/measurementDxf');
            let dxf;
            try {
                // The file says that the raster's CRS was not used, as the notice does: it is shared with others
                dxf = measurementsToDxf(geojson, { groups: this.measurementGroups, crs, notes: crs?.notUsed ? [notUsedText(crs.notUsed, crs)] : [] });
            } catch (e) {
                if (!(e instanceof DxfCrsMissingError)) throw e;
                this.showAlert('Warning', dxfRefusal(crs));
                return;
            }
            downloadBlob(new Blob([/** @type {BlobPart} */ (dxf.bytes)], { type: 'application/dxf' }), dxf.fileName);
            this._tellSurveyCrsNotUsed(crs);
            const told = [];
            const flat = dxf.pointsWithoutElevation;
            if (flat > 0) told.push(`${countOf(flat, 'point')} without an elevation ${pluralize(flat, 'was', 'were')} exported with Z = 0.`);
            const left = dxf.withoutGeometry;
            if (left > 0) told.push(`${countOf(left, 'measurement')} without a geometry ${pluralize(left, 'is', 'are')} not in the file: a DXF cannot hold ${pluralize(left, 'it', 'them')}.`);
            if (told.length) this.showFlash(told.join(' '), 'info');
        },

        /**
         * The survey CRS of an export: one for the whole file, taken at the centre of the bounding box of the exported
         * measurements, from the CRS of the reference raster when it can be used, else UTM. Null when the export has no point
         * (and `requirePoint`: only a point has coordinates in a CSV; a DXF has them in every geometry).
         * @param {{ features: any[] }} geojson
         * @param {{ requirePoint?: boolean }} [options]
         * @returns {import('@/libs/map/surveyCrs').SurveyCrs | null}
         */
        _exportSurveyCrs(geojson, { requirePoint = true } = {}) {
            if (requirePoint && !geojson.features.some(f => f.geometry?.type === 'Point')) return null;
            const [west, south, east, north] = bbox({ type: 'FeatureCollection', features: geojson.features });
            const wkt = this.measureControls.getReferenceRaster()?.entry?.properties?.projection;
            return surveyCrsOf(typeof wkt === 'string' ? wkt : null, [(west + east) / 2, (south + north) / 2]);
        },

        /** Says that the CRS of the reference raster was not used for the coordinates of an export, and which one is. @param {import('@/libs/map/surveyCrs').SurveyCrs | null} crs */
        _tellSurveyCrsNotUsed(crs) {
            if (crs?.notUsed) this.showFlash(notUsedText(crs.notUsed, crs), 'warning');
        },

        /**
         * Removes the map's measurements from the file and from the map
         */
        async deleteSavedMeasurements() {
            const storage = toRaw(this.measurementStorage);
            if (!storage) return;

            try {
                const result = await storage.deleteSaved();
                if (this._leftWhileWriting(storage, result)) return;
                this.measureControls.clearAllMeasurements();
                this._afterFileChange(result);
            } catch (e) {
                console.error('Error deleting measurements:', e);
                // The storage says "Failed to delete measurements: <reason>"
                this.showAlert('Error', e.message);
            }
        },

        /**
         * Handle clear measurements confirm dialog close
         */
        handleClearMeasurementsDialogClose(result) {
            this.clearMeasurementsDialogOpen = false;
            if (result === 'confirm' && this.measureControls) {
                this.measureControls.confirmClearAll();
            }
        },

        /**
         * Handle delete saved measurements confirm dialog close
         */
        handleDeleteSavedMeasurementsDialogClose(result) {
            this.deleteSavedMeasurementsDialogOpen = false;
            if (result === 'confirm') {
                this.measureControls.confirmDeleteSaved();
            }
        },

        /**
         * Open measurement list dialog
         */
        openMeasurementListDialog() {
            if (!this.measureControls) return;
            // The list opens with nothing selected: the marks a Show on map left go
            this.measureControls.setListSelection([]);
            this.measurementListItems = this.measureControls.getMeasurementsList();
            this.measurementListDialogOpen = true;
        },

        // The list is closed: the measurements selected in it are no longer marked on the map
        closeMeasurementListDialog() {
            this.measurementListDialogOpen = false;
            if (this.measureControls) this.measureControls.setListSelection([]);
        },

        // The rows selected in the list are marked on the map behind it
        handleMeasurementListSelection(items) {
            if (this.measureControls) this.measureControls.setListSelection(items.map(m => m.feature).filter(Boolean));
        },

        // The list after a change of the map's measurements; it closes when none is left
        _refreshMeasurementList() {
            this.measurementListItems = this.measureControls ? this.measureControls.getMeasurementsList() : [];
            if (this.measurementListItems.length === 0) this.closeMeasurementListDialog();
        },

        /**
         * Deletes measurements of the list (one, the selected rows, a group's), then refreshes the list once.
         * @param {{ feature: ol.Feature }[]} items
         */
        deleteMeasurements(items) {
            if (!this.measureControls) return;
            for (const { feature } of items) {
                if (!feature) continue;
                // Track the ID so persisted re-hydration logic (e.g. the Stockpile
                // panel restoring the last saved pile) can filter it out until the
                // next save/delete-saved.
                const id = feature.get('id');
                if (id && this.deletedMeasurementIds) this.deletedMeasurementIds.add(id);
                this.measureControls.deleteMeasurement(feature);
            }
            this._refreshMeasurementList();
        },

        /**
         * Shows measurements of the list on the map: the list closes, the map fits them and keeps them marked until the
         * next click on the map (or until the list opens again).
         * @param {{ feature: ol.Feature }[]} items
         */
        showMeasurementsOnMap(items) {
            if (!this.measureControls) return;
            const features = items.map(m => m.feature).filter(Boolean);
            this.measurementListDialogOpen = false;
            this.measureControls.setListSelection(features);
            this.measureControls.fitFeatures(features);
            const map = this.measureControls.getMap();
            if (map) map.once('click', () => { if (!this.measurementListDialogOpen) this.measureControls?.setListSelection([]); });
        },

        /**
         * Downloads measurements of the list.
         * @param {{ feature: ol.Feature }[]} items
         * @param {'geojson'|'csv'|'kml'|'dxf'} format
         */
        exportMeasurementsOfList(items, format) {
            return this.exportMeasurementsAs(format, new Set(items.map(m => m.feature).filter(Boolean)));
        },

        /**
         * Edit a measurement from the list dialog: close the list and open the
         * properties dialog of the selected measurement or point annotation.
         */
        handleEditMeasurementFromList(item) {
            if (!this.measureControls || !item || !item.feature) return;
            this.closeMeasurementListDialog();
            this.measureControls.openPropertiesDialog(item.feature);
        },

        // ── Group management ────────────────────────────────────────────

        /**
         * Create a new group, with the measurements given in it
         * @param {{ name: string, color: string }} groupData
         * @param {{ feature: ol.Feature }[]} [items]
         * @returns {string} the id of the group
         */
        createGroup(groupData, items = []) {
            const id = newId();
            this.measurementGroups = [
                ...this.measurementGroups,
                { id, name: groupData.name, color: groupData.color || GROUP_COLOR, visible: true, collapsed: false }
            ];
            this.moveMeasurementsToGroup(items, id);
            return id;
        },

        /**
         * The id of the group of that name (the first one, case and spaces at the ends aside), made when there is none.
         * A tool that adds measurements of its own kind (the contour lines) puts them there, so they are not ungrouped
         * and a new run goes in the same group. A hidden group is shown: the user asked for what goes in it.
         * @param {string} name
         * @returns {string} the id of the group
         */
        shownGroupNamed(name) {
            const key = name.trim().toLowerCase();
            const group = this.measurementGroups.find(g => typeof g.name === 'string' && g.name.trim().toLowerCase() === key);
            if (!group) return this.createGroup({ name });
            if (group.visible === false) this.toggleGroupVisibility(group.id);
            return group.id;
        },

        /**
         * Rename an existing group
         * @param {{ id: string }} group
         * @param {{ name: string, color: string }} groupData
         */
        renameGroup(group, groupData) {
            this.measurementGroups = this.measurementGroups.map(g =>
                g.id === group.id ? { ...g, name: groupData.name, color: groupData.color || g.color } : g
            );
        },

        /**
         * Delete a group and all its measurements
         * @param {{ id: string }} group
         */
        deleteGroup(group) {
            if (!this.measureControls) return;
            // Remove the group itself, then all features belonging to it
            this.measurementGroups = this.measurementGroups.filter(g => g.id !== group.id);
            this.deleteMeasurements(this.measureControls.getMeasurementsList().filter(m => m.groupId === group.id));
        },

        /**
         * Toggle visibility of a group
         * @param {string} groupId
         */
        toggleGroupVisibility(groupId) {
            const group = this.measurementGroups.find(g => g.id === groupId);
            if (!group) return;
            const newVisible = !group.visible;
            this.measurementGroups = this.measurementGroups.map(g =>
                g.id === groupId ? { ...g, visible: newVisible } : g
            );
            if (this.measureControls && typeof this.measureControls.setGroupVisibility === 'function') {
                this.measureControls.setGroupVisibility(groupId, newVisible);
            }
        },

        /**
         * Move measurements to a group (or ungroup them), then refresh the list once
         * @param {{ feature: ol.Feature }[]} items - Measurement items from the list
         * @param {string} groupId - Target group ID, or '' to ungroup
         */
        moveMeasurementsToGroup(items, groupId) {
            if (!this.measureControls) return;
            for (const { feature } of items) {
                if (feature) this.measureControls.setMeasurementGroupId(feature, groupId);
            }
            // A measurement moved into a hidden group hides with it, one moved out of it shows
            const group = this.measurementGroups.find(g => g.id === groupId);
            for (const { feature } of items) {
                if (feature) this.measureControls.setFeatureVisibility?.(feature, !group || group.visible !== false);
            }
            this._refreshMeasurementList();
        },

        /**
         * Called after loading measurements from storage: restore groups from GeoJSON metadata.
         * @param {Array} groups - Groups array from the map's section of the file (metadata.views.map.groups)
         */
        restoreGroupsFromMetadata(groups) {
            if (Array.isArray(groups) && groups.length > 0) {
                // The colour of a group is read from the file as the colours of its measurements are: one a file may
                // carry, else the default (it reaches the style of the list)
                this.measurementGroups = groups.map(g => ({ ...g, color: safeColour(g?.color, GROUP_COLOR) }));
            }
        }
    }
};

/**
 * The feature's state and methods live on their own scope
 * (createFeatureScope); `externals` supplies what it needs from the map view.
 * @param {Record<string, any>} externals
 */
export function useMapMeasurements(externals) {
    const none = () => () => {};
    return createFeatureScope({ ...definition, externals: { onFileWritten: none, onFileRemoved: none, onMeasurementsLoaded: none, ...externals } });
}
