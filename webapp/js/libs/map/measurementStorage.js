/**
 * Handles saving and loading of GeoJSON measurement files. What is in the file (the version, the
 * application, the view sections, the migration of old files) is measurementFormat's: this reads
 * the file through it and writes what it gives back.
 */
import ddb, { pathutils } from 'ddb';
import { downloadText } from '@/libs/download';
import { notify } from '@/libs/notify';
import { isNotFound } from '@/libs/ddb/apiError';
import { isListed } from '@/libs/optionalFile';
import { can } from '@/libs/datasetPermissions';
import { sourcePermissionsOf } from '@/libs/dataset/transferMode';
import { VIEW, ownerOf, sectionOf, parse, write, writeNumbered, withoutOwn, numberDocument, MeasurementFileError } from '@/libs/map/measurementFormat';
import { RefSequence, renumberedMessage, idOf } from '@/libs/map/annotationIds';
import { DEFAULT_SCHEMA, datasetReportSettings } from '@/libs/reports/reportSettings';

/** The measurements file of a folder (a map of several files, the complete model of a model in blocks) */
export const FOLDER_MEASUREMENTS = 'measurements.geojson';

/** The measurements file of a folder ('' is the dataset root). @param {string} folder */
export const folderMeasurementPath = folder => (folder ? `${folder}/${FOLDER_MEASUREMENTS}` : FOLDER_MEASUREMENTS);

/** Whether a path is a measurements file (`<name>_measurements.geojson` or `measurements.geojson`). */
export function isMeasurementFile(path) {
    return path.endsWith('_measurements.geojson') || pathutils.basename(path) === FOLDER_MEASUREMENTS;
}

/**
 * The views that keep measurements in the same file: the 2D map, the 3D point-cloud viewer and the 3D viewer of models
 * (the map of a folder with a point cloud saves next to it, like the 3D viewer does).
 */
export const MeasurementOwner = VIEW;

export { ownerOf };

/**
 * Numbers the annotations of a measurements file that have no ref (both views'): see MeasurementStorage.numberUnnumbered.
 * @param {Dataset} dataset
 * @param {string} path  the measurements file
 * @returns {Promise<{ path: string, fileName: string, written: boolean }>}
 * @throws when the file cannot be read, used or written
 */
export function numberMeasurementFile(dataset, path) {
    return new MeasurementStorage(dataset, { path }).numberUnnumbered();
}

const OWNER_LABEL = Object.freeze({
    [MeasurementOwner.MAP]: '2D map', [MeasurementOwner.POINT_CLOUD]: '3D viewer', [MeasurementOwner.MODEL]: '3D model'
});

// What the view looks at, for the notice that some saved measurements cannot be shown in it
const OWNER_SUBJECT = Object.freeze({
    [MeasurementOwner.MAP]: 'this map', [MeasurementOwner.POINT_CLOUD]: 'this point cloud', [MeasurementOwner.MODEL]: 'this model'
});

/**
 * The views whose measurements stay in the file when one view removes its own. A result that does not say which
 * (`otherOwners`) names the other view of the two the file had before the 3D viewer of models: the map's and the
 * point-cloud viewer's.
 * @param {{ owner: string, otherOwners?: string[] }} result
 * @returns {string[]}
 */
function ownersThatStay(result) {
    if (result.otherOwners?.length) return result.otherOwners;
    return [result.owner === MeasurementOwner.MAP ? MeasurementOwner.POINT_CLOUD : MeasurementOwner.MAP];
}

/**
 * What a save or a delete did, for the message of any view.
 * @param {{ fileName: string, count: number, deleted: boolean, emptied?: boolean, removed?: number, owner: string, otherOwners?: string[] }} result
 */
export function saveResultMessage(result) {
    if (result.removed) {
        const what = `Deleted ${result.removed} measurement${result.removed > 1 ? 's' : ''} that could not be shown`;
        return result.deleted ? `${what}. Removed "${result.fileName}": no measurements left` : `${what} from "${result.fileName}"`;
    }
    if (result.count) return `Saved ${result.count} measurement${result.count > 1 ? 's' : ''} to "${result.fileName}"`;
    if (result.deleted) return `Removed "${result.fileName}": no measurements left`;
    if (result.emptied) return `Saved "${result.fileName}" with no measurements left: the file stays, since removing it needs delete access to the dataset`;
    const staying = ownersThatStay(result).map(owner => OWNER_LABEL[owner] ?? owner).join(' and ');
    return `Removed the ${OWNER_LABEL[result.owner] ?? result.owner} measurements from "${result.fileName}" (the ${staying} ones stay)`;
}

/**
 * Tells the user of the annotations that a save gave another ref because another session had taken theirs.
 * @param {{ renumbered?: { from: string, to: string }[] }} result  what a save returned
 */
export function notifyRenumbered(result) {
    (result.renumbered || []).forEach(change => notify.warn(renumberedMessage(change), { summary: 'Reference changed', life: 'long' }));
}

/**
 * A save that the view's last read of the file makes unsafe: while the file is being read, or after a read that
 * failed, the view does not show what the file holds, and a save would replace it with what the view shows.
 */
export class MeasurementNotLoadedError extends Error {
    /** @param {'pending'|'failed'} loadState */
    constructor(loadState) {
        super(loadState === 'failed'
            ? 'The saved measurements could not be loaded, so saving now would replace them. Reload them first.'
            : 'The saved measurements are still loading. Save again when they are shown.');
        this.name = 'MeasurementNotLoadedError';
        this.loadState = loadState;
    }
}

/**
 * A save that would lose saved measurements the view cannot show: they are in another coordinate system than what the
 * view shows now (the point cloud, or the model), which they cannot be converted to (measurementFormat's savedPositions,
 * or the frame of the model), or they are damaged. The view leaves them out; a save would write what it shows, and the file would lose them
 * (or label them with a CRS they are not in).
 */
export class MeasurementNotPlacedError extends Error {
    /**
     * @param {number} count  the saved measurements that are not shown
     * @param {string} [subject]  what the view shows, as the notice says it ("this point cloud")
     */
    constructor(count, subject = OWNER_SUBJECT[MeasurementOwner.POINT_CLOUD]) {
        const one = count === 1;
        super(`${one ? '1 saved measurement' : `${count} saved measurements`} cannot be placed in ${subject}: the coordinate system cannot be `
            + `converted, or the data is damaged. Saving is turned off so that the file keeps ${one ? 'it' : 'them'}.`);
        this.name = 'MeasurementNotPlacedError';
        this.count = count;
    }
}

/**
 * Tells the user that a save was refused, when it is (see MeasurementStorage.saveRefusal), and says whether it was.
 * After a failed read the notice offers to read the file again; the action runs only while it still applies: the
 * view still has this storage (`isCurrent`: not another target, another viewer, a page that was left) and the read
 * is still failed (not already read again by an earlier click or another notice).
 * A viewer whose Save is off while a save would be refused (saveRefusalText) tells it the same way when the read of the
 * file fails, with its own `summary`: the Reload of the notice is then the way to read the file again. It tells the same
 * way, after a read, that saved measurements cannot be placed; the notice then offers to delete those (`deleteUnplaced`).
 * @param {MeasurementStorage} storage
 * @param {() => boolean} isCurrent  whether the view still works on `storage`
 * @param {() => (void | Promise<void>)} reload  reads the file again
 * @param {{ summary?: string, deleteUnplaced?: () => void }} [options]  `deleteUnplaced`: asks the user whether to delete
 *   the saved measurements that cannot be placed (not given for a user who may not save)
 * @returns {boolean} true when the save is refused
 */
export function notifySaveRefused(storage, isCurrent, reload, { summary = 'Not saved', deleteUnplaced } = {}) {
    const refusal = storage.saveRefusal;
    if (!refusal) return false;
    let action;
    if (refusal instanceof MeasurementNotLoadedError) {
        if (refusal.loadState === 'failed') action = { label: 'Reload', run: () => (isCurrent() && storage.loadState === 'failed' ? reload() : undefined) };
    } else if (deleteUnplaced) {
        action = { label: refusal.count === 1 ? 'Delete it...' : 'Delete them...', run: () => { if (isCurrent()) deleteUnplaced(); } };
    }
    notify.warn(refusal.message, {
        summary,
        life: 'long',
        action
    });
    return true;
}

/**
 * Why a save of the view would be refused now, '' when it would not (MeasurementStorage.saveRefusal): what a viewer
 * says on its Save button, which is off meanwhile, instead of a Save that refuses on click.
 * @param {MeasurementStorage | null | undefined} storage
 * @returns {string}
 */
export function saveRefusalText(storage) {
    return storage?.saveRefusal?.message ?? '';
}

/**
 * The measurements file of an entry, as one view sees it. A view loads, saves and deletes its own
 * measurements only: those of the other view stay in the file as they are, and the file goes when
 * nothing is left in it.
 */
export class MeasurementStorage {
    /**
     * @param {Dataset} dataset - ddb dataset
     * @param {Entry} entry - the entry the measurements belong to (a raster, a point cloud or a folder's file)
     * @param {string} [owner] - the view that reads and writes (a MeasurementOwner)
     * @param {{ pointCloudCrs?: any }} [options] - `pointCloudCrs`: the SRS (or coordinate system) of the point cloud,
     *   for the migration of a file that does not state its own
     */
    constructor(dataset, entry, owner = MeasurementOwner.MAP, options = {}) {
        this.dataset = dataset;
        this.entry = entry;
        this.owner = owner;
        this.pointCloudCrs = options.pointCloudCrs ?? null;
        this.measurementPath = this.getMeasurementPath();
        /**
         * What the last read of the file did: 'idle' (none yet), 'pending' (in flight), 'loaded' or 'failed'. A
         * save is refused while it is pending or failed (see saveRefusal).
         * @type {'idle'|'pending'|'loaded'|'failed'}
         */
        this.loadState = 'idle';
        this._loadTurn = 0;
        /**
         * The ids of this view's saved measurements that the view could not show (keepUnplaced): a save is refused while
         * there are any, so the file keeps them.
         * @type {string[]}
         */
        this.unplaced = [];
        /**
         * The ids of this view's measurements in the file as the last read gave them (null before a read): a save keeps
         * the measurements of this view that the file holds and this id list does not, which another session saved
         * after the read, and drops the ones the view had and no longer has (it deleted them).
         * @type {Set<string> | null}
         */
        this._loadedIds = null;
        /** The refs of the file, which the refs this view issues come after (annotationIds.RefSequence) */
        this.refs = new RefSequence();
        /** @type {Promise<any> | null} */
        this._schema = null;
    }

    /**
     * The annotation schema of the dataset's organization (the categories, severities and statuses an annotation takes
     * its values from), read once. The default schema when it cannot be read: a form with no choices would be worse.
     * @returns {Promise<import('@/libs/reports/reportSettings').AnnotationSchema>}
     */
    annotationSchema() {
        if (!this._schema) {
            this._schema = datasetReportSettings(this.dataset)
                .then(settings => settings.schema || DEFAULT_SCHEMA)
                .catch(e => {
                    console.warn('The annotation schema could not be read:', e);
                    return DEFAULT_SCHEMA;
                });
        }
        return this._schema;
    }

    /**
     * Says which of the measurements it loaded the view could not show (they are in a coordinate system it cannot
     * convert, or damaged): saves are refused until a load shows them all, or the user deletes them (deleteUnplaced) or
     * all the saved measurements (deleteSaved).
     * @param {string[]} ids
     */
    keepUnplaced(ids) {
        this.unplaced = ids;
    }

    /**
     * Why a save would not be safe now, or null. A view saves what it shows into the file in place of its own
     * measurements in it: when its read of the file is still in flight or failed, it shows less than the file
     * holds, and the save would lose the rest.
     * @returns {MeasurementNotLoadedError|MeasurementNotPlacedError|null}
     */
    get saveRefusal() {
        if (this.loadState === 'pending' || this.loadState === 'failed') return new MeasurementNotLoadedError(this.loadState);
        return this.unplaced.length ? new MeasurementNotPlacedError(this.unplaced.length, OWNER_SUBJECT[this.owner]) : null;
    }

    /**
     * The measurements file of the entry: the file itself when it is one, `measurements.geojson` in a folder (the
     * complete model of a model in blocks is a folder), else the file's sidecar `<name>_measurements.geojson`.
     * @returns {string} GeoJSON file path
     */
    getMeasurementPath() {
        const path = this.entry.path;
        if (isMeasurementFile(path)) return path;
        if (ddb.entry.isDirectory(this.entry)) return folderMeasurementPath(path);
        return `${pathutils.dropExtension(path)}_measurements.geojson`;
    }

    _owns(feature) {
        return ownerOf(feature) === this.owner;
    }

    /**
     * The file as a 3.0 document, migrated in memory (a read never writes).
     * A file that is not there is the Registry's 404 (the client's ApiError with status 404, for a
     * missing file and for a folder that is not there either): the first save makes it. An empty file
     * (a 200 with no body) is a new file too. Any other failure (a network error, 401, 403, 5xx) is
     * not a missing file: the read throws, so a save does not replace what it could not read.
     * With `onlyIfListed` (the first read of a view, which has no file in most datasets) the file is asked for only
     * when the listing of its folder holds it, so the browser logs no 404. A save reads without it: what it
     * merges into must be the file as the server holds it now.
     * @param {{ onlyIfListed?: boolean }} [options]
     * @returns {Promise<Object|null>} null when there is no file (or it is empty)
     * @throws {MeasurementFileError} when the file cannot be read or used: it is not touched, and a save
     *   stops there instead of replacing it with the view's measurements alone
     */
    async _read({ onlyIfListed = false } = {}) {
        if (onlyIfListed && !(await isListed(this.dataset, this.measurementPath))) return null;
        let content;
        try {
            content = await this.dataset.getFileContents(this.measurementPath);
        } catch (e) {
            if (isNotFound(e)) return null;
            throw new MeasurementFileError('unreadable', `The measurements file cannot be read: ${e && e.message ? e.message : e}`, { cause: e });
        }
        return parse(content, { pointCloudCrs: this.pointCloudCrs });
    }

    /**
     * Makes the file hold the given measurements of this view, next to those of the other view.
     * The file is removed when nothing is left in it, if the user may delete in the dataset; a user who may not leaves
     * it as a file with no measurements (`emptied`), since removing it is a delete the server refuses to a writer.
     * A file that cannot be read is not replaced.
     *
     * @param {Object} geojsonData - GeoJSON FeatureCollection of this view's measurements (the converter's
     *   document: its features and its section in `metadata.views`)
     * @returns {Promise<{path: string, fileName: string, count: number, deleted: boolean, emptied: boolean, owner: string, otherOwners: string[]}>}
     *   `count` measurements of this view are in the file; `deleted` when the file was removed; `emptied` when nothing
     *   is left in it and it stays; `otherOwners`: the other views that have measurements in it now.
     * @throws {MeasurementNotLoadedError} when the last read of the file is in flight or failed (nothing is written)
     * @throws {MeasurementNotPlacedError} when the view could not show some of the saved measurements (nothing is written)
     * @throws when the file cannot be read or written
     */
    async save(geojsonData) {
        const refusal = this.saveRefusal;
        if (refusal) throw refusal;
        return this._write(geojsonData);
    }

    /**
     * The measurements of this view that the file holds now and the view never read: another session saved them
     * after this view's read, and a save of this view's measurements must not delete them. Empty when the view has not
     * read the file (it then writes what it shows, as a save always did) or `replaceAll` (the view removes its own).
     * @param {Record<string, any> | null} previous  the file as it is now
     * @param {any[]} own  the measurements the view writes
     * @param {boolean} replaceAll
     * @returns {any[]}
     */
    _unseenOwn(previous, own, replaceAll) {
        if (replaceAll || !previous || !this._loadedIds) return [];
        const written = new Set(own.map(idOf).filter(Boolean));
        return previous.features.filter(f => this._owns(f) && !this._loadedIds.has(idOf(f)) && !written.has(idOf(f)));
    }

    /**
     * Reads the file, merges the measurements of this view into it and writes it (or removes it).
     * @param {Object} geojsonData
     * @param {{ replaceAll?: boolean, failure?: string }} [options]  `replaceAll`: the view's measurements in the file are
     *   all replaced, also those it has not read (the user removes the saved measurements); `failure`: what the error
     *   says went wrong, before the reason. The one place that words it: the views show the message as it is.
     */
    _write(geojsonData, { replaceAll = false, failure = 'Failed to save measurements' } = {}) {
        return this._worded(failure, async () => {
            const previous = await this._read();
            const shown = geojsonData.features || [];
            const unseen = this._unseenOwn(previous, shown, replaceAll);
            const own = [...shown, ...unseen];
            // The first save of either view gives every feature of the file its ref (the other view's too)
            const { document, refs, renumbered } = writeNumbered(previous, this.owner, own, sectionOf(geojsonData, this.owner));
            const result = await this._replace(previous, document);
            // The view has what it wrote; the measurements it kept and never read stay unseen, so the next save keeps them too
            this._loadedIds = new Set(shown.map(idOf).filter(Boolean));
            this.loadState = 'loaded';
            // What the view did not show is gone from the file (a delete; a save is refused while there is any)
            this.unplaced = [];
            return { ...result, refs, renumbered, keptFromOthers: unseen.length };
        });
    }

    /**
     * Runs a change of the file; its error says what went wrong (`failure`), then the reason.
     * @template T
     * @param {string} failure
     * @param {() => Promise<T>} change
     * @returns {Promise<T>}
     */
    async _worded(failure, change) {
        try {
            return await change();
        } catch (error) {
            console.error(`${failure}:`, error);
            throw new Error(`${failure}: ${error.message}`, { cause: error });
        }
    }

    /**
     * Puts a document in place of the file, or removes the file when the document has no measurements, and says what was done.
     * @param {Record<string, any> | null} previous  the file as it is now, null when there is none
     * @param {Record<string, any>} document
     */
    async _replace(previous, document) {
        const owners = document.features.map(ownerOf);
        const result = {
            path: this.measurementPath, fileName: this._fileName(), owner: this.owner,
            count: owners.filter(owner => owner === this.owner).length,
            otherOwners: [...new Set(owners)].filter(owner => owner !== this.owner)
        };
        if (document.features.length) {
            await this._writeDocument(document);
            return { ...result, deleted: false, emptied: false };
        }
        // The file goes with its last measurement: a delete, which the user may not have. Without it the file stays,
        // with no measurements in it (a file that is not there is not made for that)
        const removable = can('entry.delete', await sourcePermissionsOf(this.dataset));
        if (removable) await this._deleteIfPresent();
        else if (previous) await this._writeDocument(document);
        return { ...result, deleted: removable || !previous, emptied: !removable && !!previous };
    }

    /**
     * Writes a document over the measurements file (the view's measurements are merged into it already), and takes
     * the refs it holds as the ones this view knows.
     */
    async _writeDocument(document) {
        const blob = new Blob([JSON.stringify(document, null, 2)], { type: 'application/geo+json' });
        await this.dataset.writeObj(this.measurementPath, blob, { overwrite: true });
        this.refs.observe(document, f => !this._owns(f));
    }

    /**
     * Gives every annotation of the file that has no ref one, of both views, and writes the file when that changed
     * anything: the save of a report does it so that the items it shows have refs. The file as the server holds it
     * now is what is numbered, and nothing else of it changes (no feature is added, moved or removed). A file that is
     * not there, or has nothing to number, is not written.
     * @returns {Promise<{ path: string, fileName: string, written: boolean }>}
     * @throws when the file cannot be read, used or written (it is not touched then)
     */
    async numberUnnumbered() {
        const document = await this._read();
        const base = { path: this.measurementPath, fileName: this._fileName() };
        if (!document) return { ...base, written: false };
        const { document: numbered, numbered: changed } = numberDocument(document);
        if (!changed) return { ...base, written: false };
        await this._writeDocument(numbered);
        return { ...base, written: true };
    }

    /**
     * Removes this view's measurements from the file (the file goes when nothing is left). A user who asks for
     * this has chosen to lose them, so it is not refused after a failed read (it reads the file itself).
     * @returns {Promise<{path: string, fileName: string, count: number, deleted: boolean, emptied: boolean, owner: string, otherOwners: string[]}>}
     */
    deleteSaved() {
        return this._write({ type: 'FeatureCollection', features: [] }, { replaceAll: true, failure: 'Failed to delete measurements' });
    }

    /**
     * Removes from the file the measurements the view could not show (keepUnplaced) and nothing else: the ones the view
     * shows, what another session saved meanwhile and the other views' stay as they are in the file, and what the view has
     * not saved yet stays unsaved. Saves are possible again after it.
     * @returns {Promise<{path: string, fileName: string, count: number, deleted: boolean, emptied: boolean, removed: number, owner: string, otherOwners: string[]}>}
     *   `count` measurements of this view are left in the file, `removed` went
     */
    deleteUnplaced() {
        return this._worded('Failed to delete measurements', async () => {
            const ids = new Set(this.unplaced);
            const previous = await this._read();
            const result = await this._replace(previous, withoutOwn(previous ?? { features: [] }, this.owner, ids));
            ids.forEach(id => this._loadedIds?.delete(id));
            this.unplaced = [];
            // No feature was numbered
            return { ...result, removed: ids.size, refs: {}, renumbered: [] };
        });
    }

    /** Deletes the file; a file that is already gone is not an error. */
    async _deleteIfPresent() {
        try {
            await this.dataset.deleteObj(this.measurementPath);
        } catch (e) {
            if (!isNotFound(e)) throw e;
        }
    }

    /** Just the file name component of the storage path (for toasts). */
    _fileName() {
        return this.measurementPath ? pathutils.basename(this.measurementPath) : '';
    }

    /**
     * This view's saved measurements (with the file's metadata, and the view's own section).
     * @returns {Promise<Object|null>} GeoJSON, or null when the file has none of this view's
     * @throws {MeasurementFileError} when the file cannot be read or used (`loadState` is then 'failed' until a
     *   read succeeds: see saveRefusal)
     */
    async load() {
        const turn = ++this._loadTurn;
        this.loadState = 'pending';
        // The view shows what this read gives: it says again what it could not show
        this.unplaced = [];
        let document;
        try {
            document = await this._read({ onlyIfListed: true });
        } catch (e) {
            // A newer read decides the state
            if (turn === this._loadTurn) this.loadState = 'failed';
            throw e;
        }
        if (turn === this._loadTurn) this.loadState = 'loaded';
        if (!document) {
            // A file that is not there: what a session saves before this view's next save is not this view's to delete
            if (turn === this._loadTurn) this._loadedIds = new Set();
            return null;
        }
        // The refs of the file: this view issues the ones after them, and tells a user which ones the other view has
        this.refs.observe(document, f => !this._owns(f));
        const features = document.features.filter(f => this._owns(f));
        // What this view has read: a later save keeps the measurements of this view that are not among them
        if (turn === this._loadTurn) this._loadedIds = new Set(features.map(idOf).filter(Boolean));
        if (!features.length) return null;
        const views = { [this.owner]: sectionOf(document, this.owner) };
        return { ...document, metadata: { ...document.metadata, views }, features };
    }

    /**
     * Export measurements as download: the 3.0 document of this view's measurements
     * @param {Object} geojsonData - GeoJSON FeatureCollection (see save)
     * @param {string} filename - Filename for download
     */
    exportToFile(geojsonData, filename = null) {
        const fname = filename || `measurements_${Date.now()}.geojson`;
        const document = write(null, this.owner, geojsonData.features || [], sectionOf(geojsonData, this.owner));
        downloadText(JSON.stringify(document, null, 2), fname, 'application/geo+json');

        console.log(`Measurements exported as: ${fname}`);
    }
}

/**
 * Copies the measurements one view has in a file into the file of another entry, so that a map that reads that file
 * shows them too (a saved view made on the dataset map whose layers have a file of their own). The measurements the
 * target has keep their place; one with the id of a copied one is replaced by it, and a copied one whose ref the
 * target uses for another takes the next ref there (the rule of a save). The groups of both are kept. The other view's
 * measurements of either file are not touched.
 * @param {Dataset} dataset
 * @param {Entry} from  the entry whose file is copied
 * @param {Entry} to  the entry whose file receives them
 * @param {string} [owner]  the view whose measurements are copied
 * @returns {Promise<number>}  the number of measurements copied (none: nothing is written)
 * @throws when a file cannot be read or the target cannot be written
 */
export async function copyMeasurements(dataset, from, to, owner = MeasurementOwner.MAP) {
    const source = await new MeasurementStorage(dataset, from, owner).load();
    const copied = source ? source.features : [];
    if (!copied.length) return 0;
    const target = new MeasurementStorage(dataset, to, owner);
    const existing = await target.load();
    const ids = new Set(copied.map(idOf).filter(Boolean));
    const kept = (existing ? existing.features : []).filter(f => !idOf(f) || !ids.has(idOf(f)));
    const sourceSection = sectionOf(source, owner);
    const targetSection = sectionOf(existing, owner);
    const sourceGroups = Array.isArray(sourceSection.groups) ? sourceSection.groups : [];
    const groupIds = new Set(sourceGroups.map(g => g && g.id));
    const groups = [...(Array.isArray(targetSection.groups) ? targetSection.groups : []).filter(g => !groupIds.has(g && g.id)), ...sourceGroups];
    await target.save({
        type: 'FeatureCollection',
        metadata: { views: { [owner]: { ...targetSection, ...sourceSection, groups } } },
        features: [...kept, ...copied]
    });
    return copied.length;
}
