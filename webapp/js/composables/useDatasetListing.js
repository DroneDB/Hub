/**
 * useDatasetListing - the items of the folder on show on the dataset page: kept sorted, and every change announced on the event bus
 * so the tree and the map follow (addItems / deleteEntries). The build fields of an item (the
 * artifacts the entry lists, its build status) are read again when its build job ends, and those of every item shown as
 * not built, queued or building when any build of the dataset ends.
 *
 *   const listing = useDatasetListing(dataset);
 *   listing.added([itemFor(dataset, entry)]);   listing.removed(['a.jpg']);
 */
import { ref, computed, getCurrentScope, onScopeDispose } from 'vue';
import ddb from 'ddb';
import emitter from '@/libs/eventBus';
import BuildManager from '@/libs/build/buildManager';
import { applyBuildFields, shownBuildState } from '@/libs/build/entryBuild';
import { isBuildableType, isSidecarPath } from '@/libs/entryTypeCapabilities';
import { isTerminalState } from '@/libs/tasks/taskStates';
import { itemFor, sortItems, isInFolder, entriesInView } from '@/libs/dataset/explorerItems';
import { markModelSet } from '@/libs/modelSet';
import { isPathRemoved } from '@/features/dataset/explorer/treeSelection';
import { isSameDataset } from '@/libs/build/datasetIdentity';
import { useLatestOnly } from '@/composables/useLatestOnly';
import { deletedEntriesEvent } from '@/libs/dataset/deletedEntries';
import { isForbidden } from '@/libs/ddb/apiError';

/**
 * @param {any} dataset
 * @param {object} [options]
 * @param {(folder: string) => void} [options.onFolderLeft]  the folder on show left the dataset (deleted, renamed, moved):
 *   called with the folder that opens in its place, before it opens, so the page can replace its address instead of
 *   adding one for a folder the user did not choose
 */
export function useDatasetListing(dataset, { onFolderLeft } = {}) {
    const files = ref([]);
    // Folder on show, null at the root
    const currentPath = ref(null);
    const isLoading = ref(true);
    // The server refused the listing of the folder on show (a plain 403: the user may not read it any more). The list is
    // empty then, which is not a folder with nothing in it: the page says the folder cannot be read and offers no way to
    // add files. Any other failure (a network error, a 404, a 5xx) is not this. A listing that succeeds clears it.
    const unreadable = ref(false);
    const selected = computed(() => files.value.filter(f => f.selected));

    const inView = path => isInFolder(path, currentPath.value);

    /** Local only: items replace those with the same path, the list stays sorted. */
    function put(items) {
        const paths = new Set(items.map(i => i.entry.path));
        files.value = sortItems([...files.value.filter(f => !paths.has(f.entry.path)), ...items]);
    }

    /** Local only. */
    function drop(paths) {
        const gone = new Set(paths);
        files.value = files.value.filter(f => !gone.has(f.entry.path));
    }

    /**
     * The tree hears of items of any folder, one folder at a time: a tree node takes the items for the folder it
     * shows, so a list of several folders would put the items of one under another.
     */
    function announce(items) {
        const byFolder = new Map();
        for (const item of items) {
            const folder = ddb.pathutils.getParentFolder(item.entry.path) || '';
            byFolder.set(folder, [...(byFolder.get(folder) || []), item]);
        }
        for (const group of byFolder.values()) emitter.emit('addItems', group);
    }

    /** New items (any folder): those of the folder on show join the list; the tree hears of all. */
    function added(items) {
        const here = items.filter(i => inView(i.entry.path));
        if (here.length) put(here);
        announce(items);
    }

    /** Opens `folder` (null or '' is the root) as a click on its crumb does: the tree shows it, and the list follows. */
    const open = folder => emitter.emit('folderOpened', ddb.pathutils.getTree(folder || '/'));

    /**
     * Entries that left the dataset paths they had (deleted, renamed, moved): the list drops them and the tree hears of
     * it. The list never shows a folder that is not there, nor an empty list for a folder that has files:
     *  - the folder on show left with them (the tree acts on a folder while the list shows what it holds): the folder
     *    that held the outermost of them opens instead (the tree opens the nearest folder it has), and onFolderLeft hears
     *    of it first;
     *  - the list showed only what left (items picked in the tree are listed on their own, without the rest of their
     *    folder): the folder on show opens.
     */
    function removed(paths) {
        const shown = files.value.length;
        drop(paths);
        if (!paths.length) return;
        emitter.emit('deleteEntries', deletedEntriesEvent(dataset, paths));
        const holders = paths.filter(path => isPathRemoved(currentPath.value, [path]));
        if (holders.length) {
            const parent = ddb.pathutils.getParentFolder(holders.reduce((a, b) => (b.length < a.length ? b : a)));
            onFolderLeft?.(parent || '');
            open(parent);
        } else if (shown > 0 && files.value.length === 0) open(currentPath.value);
    }

    /**
     * The entries the list shows for new entries that it does not show yet (entriesInView): an entry of the folder on
     * show as itself, a deeper one as the folder below the folder on show that holds it.
     */
    const notShownInView = entries => entriesInView(entries, currentPath.value)
        .filter(e => !files.value.some(f => f.entry.path === e.path));

    /**
     * An entry created or rewritten on the server (merge, align output, the map's measurements, a README, the photo of
     * an annotation): the list shows it when it is in the folder, the tree shows it wherever it is; an item
     * already on show is replaced (its size and date follow) and stays selected. A file written into a folder the list
     * does not have (the first photo of an annotation creates `annotations/`) brings that folder to the list and the
     * tree, as an upload does; a folder the list has stays as it is.
     */
    async function addEntry(path) {
        const entry = await dataset.listOne(path);
        const shown = files.value.find(f => f.entry.path === entry.path);
        const folders = notShownInView([entry]).filter(e => e !== entry).map(e => itemFor(dataset, e));
        added([...folders, itemFor(dataset, entry, shown ? { selected: shown.selected } : {})]);
    }

    /**
     * An entry is a snapshot of the listing that gave it: a build that ends afterwards is not in it.
     * Reads the entry again and copies its build fields (artifacts, build status) onto the item on
     * show, so the badges, the download menu and the viewers' gate follow what the build produced.
     * One read of a path at a time: a state change told twice asks once. A read asked for by a later build end while one
     * runs (`again`) runs once more after it, as the running one may have left the server before that build published.
     */
    const refreshing = new Map();
    async function refreshBuild(path, { again = false } = {}) {
        const running = refreshing.get(path);
        if (running) {
            running.again ||= again;
            return;
        }
        if (!files.value.some(f => f.entry.path === path)) return;
        const state = { again: false };
        refreshing.set(path, state);
        try {
            do {
                state.again = false;
                const fresh = await dataset.listOne(path);
                const item = files.value.find(f => f.entry.path === path);
                if (item) applyBuildFields(item.entry, fresh);
            } while (state.again);
        } catch (e) {
            console.warn(`Could not refresh the build of ${path}:`, e);
        } finally {
            refreshing.delete(path);
        }
    }

    /**
     * A file the page shows as not built, queued or building, with no build job of its own that runs: its state can
     * change when any build of the dataset ends, not only one of its own path. Two files of the same content share one
     * build: the build task of one finds the build of the other running and ends without building, so the file read
     * at its end is not built yet, and the build that makes it built ends under the other path. A build that runs
     * under the path of a companion file (the .dbf of a .shp) is not one of the file's own either. A file with a job of
     * its own that is under way is read when that job ends.
     */
    const UNSETTLED_STATES = Object.freeze(['notBuilt', 'queued', 'building']);
    const isUnsettled = item => isBuildableType(item.entry.type)
        && !BuildManager.hasActiveBuild(dataset, item.entry.path)
        && UNSETTLED_STATES.includes(shownBuildState(BuildManager.getBuildState(dataset, item.entry.path), item.entry));

    /** Up to this many files are read one by one; more are read with one listing of the folder on show. */
    const SINGLE_READS = 4;

    /**
     * Reads again the files whose builds ended (`ended`) and every file of the list that is unsettled, once per batch of
     * build ends: the ends a poll of the task list tells together are one sweep, and ends told while a sweep runs are
     * one more sweep after it. A few files are read one by one; more are read with one listing of the folder on show
     * (the files listed outside it, picked in the tree, one by one), so a folder of many unbuilt files costs one
     * request per sweep, never one per file.
     */
    const ended = new Set();
    let sweep = null;
    function sweepBuilds() {
        if (sweep) {
            sweep.again = true;
            return;
        }
        sweep = { again: false };
        const current = sweep;
        void (async () => {
            try {
                // After the handlers of the build ends told now: they are one sweep
                await Promise.resolve();
                do {
                    current.again = false;
                    await readBuilds();
                } while (current.again);
            } catch (e) {
                console.warn('Could not refresh the builds of the files on show:', e);
            } finally {
                sweep = null;
            }
        })();
    }

    async function readBuilds() {
        const paths = new Set(ended);
        ended.clear();
        for (const item of files.value) if (isUnsettled(item)) paths.add(item.entry.path);
        const shown = [...paths].filter(path => files.value.some(f => f.entry.path === path));
        if (shown.length <= SINGLE_READS) {
            await Promise.all(shown.map(path => refreshBuild(path, { again: true })));
            return;
        }
        const folder = currentPath.value || null;
        let listed;
        try {
            listed = new Map(((await dataset.list(folder || undefined)) || []).map(e => [e.path, e]));
        } catch (e) {
            console.warn('Could not refresh the builds of the folder:', e);
            return;
        }
        // The folder on show changed meanwhile: its own reading shows the new one
        if ((currentPath.value || null) !== folder) return;
        for (const path of shown) {
            const fresh = listed.get(path);
            const item = files.value.find(f => f.entry.path === path);
            // A read of the path that started before this listing would land after it: it reads once more instead
            if (fresh && item && !refreshing.has(path)) applyBuildFields(item.entry, fresh);
            else void refreshBuild(path, { again: true });
        }
    }

    const onBuildStateChanged = data => {
        if (!isSameDataset(data.dataset, dataset) || !isTerminalState(data.newState)) return;
        ended.add(data.filePath);
        sweepBuilds();
    };
    BuildManager.on('buildStateChanged', onBuildStateChanged);
    if (getCurrentScope()) onScopeDispose(() => BuildManager.off('buildStateChanged', onBuildStateChanged));

    /**
     * Uploaded entries. The list shows them as the folder on show sees them (a subfolder's content as its top folder, the
     * in-view filter); the tree hears of every entry by its own parent folder, whatever is on show: a nested
     * `a/b/c.jpg` with the root on show, a folder that the list already has, an upload that ends in another folder. One
     * event per parent folder, no entry twice (the top folder of the list stands in for a folder the entries do not name).
     * A file uploaded again under a name on show replaces its item (size, date, hash and thumbnail follow, the selection
     * stays) and its build is followed again.
     * A companion file (the .srt of a video, the .prj of a shapefile) changes the entry of its main file, which is not
     * among the uploaded ones: the folders of the companions are read again, once for the batch.
     */
    function uploaded(entries) {
        const shown = new Map(files.value.map(f => [f.entry.path, f]));
        const replaced = entries
            .filter(e => shown.has(e.path) && !ddb.entry.isDirectory(e))
            .map(e => itemFor(dataset, e, { selected: shown.get(e.path).selected }));
        const items = [...replaced, ...notShownInView(entries).map(e => itemFor(dataset, e))];
        if (items.length) put(items.filter(i => inView(i.entry.path)));
        // The items of the list stand for their entries where they are the same entry (one object for list and tree)
        const forTree = new Map(items.map(i => [i.entry.path, i]));
        for (const e of entries) if (!forTree.has(e.path)) forTree.set(e.path, itemFor(dataset, e));
        announce([...forTree.values()]);
        // Whatever the list shows: a file replaced under its name may need a build, as a new one does
        BuildManager.onFilesAdded(dataset, entries);
        const companions = entries.filter(e => isSidecarPath(e.path));
        if (companions.length) void rereadFolders(companions.map(e => ddb.pathutils.getParentFolder(e.path) || ''));
    }

    /**
     * Re-reads the folder on show (and `destPath` for the tree) after a server-side change
     * that may have replaced entries or changed what other entries are (extract, import, a delete or a move: the build of
     * a shapefile goes with its .dbf). An item still there keeps its selection, so the details of a selected file follow.
     */
    const latestReload = useLatestOnly();
    async function reload(destPath) {
        // An answer that comes after the folder on show changed, or after a newer reload started, belongs to a list
        // the user has left: it must not put the items of the old folder under the new one
        const current = latestReload();
        const folder = currentPath.value || null;
        const stale = () => !current() || (currentPath.value || null) !== folder;
        try {
            const entries = (await dataset.list(folder || undefined)) || [];
            if (stale()) return;
            const selected = new Set(files.value.filter(f => f.selected).map(f => f.entry.path));
            const items = await markModelSet(dataset, entries.map(e => itemFor(dataset, e, selected.has(e.path) ? { selected: true } : {})));
            if (stale()) return;
            files.value = sortItems(items);
            unreadable.value = false;
            if (items.length) {
                emitter.emit('addItems', items);
                BuildManager.onFilesAdded(dataset, items.map(i => i.entry));
            }
            const dest = destPath || null;
            if (dest && dest !== folder) {
                // Best effort: a tree node reloads when expanded anyway
                const destItems = ((await dataset.list(dest).catch(() => [])) || []).map(e => itemFor(dataset, e));
                if (destItems.length && !stale()) emitter.emit('addItems', destItems);
            }
        } catch (e) {
            if (!stale() && isForbidden(e)) {
                files.value = [];
                unreadable.value = true;
                return;
            }
            console.warn('Could not refresh the file list:', e);
        }
    }

    /**
     * After a delete or a move: the entries left in the folders it touched are read again (reload), so their build state
     * and properties are those of the server. An entry is a snapshot of the listing that gave it, and a delete or a move
     * changes other entries than those it names: the build of a shapefile goes with its .dbf, and the page went on
     * showing the .shp as built ("This file is already ready for visualization"). The folder on show is read, and the
     * first other folder touched for the tree; a folder on show that went with the entries is not read (the folder that
     * opens in its place is read as it opens).
     * @param {string[]} folders  the folders the entries left or came to ('' is the root)
     * @param {string[]} [gone]  the paths that are gone
     */
    async function rereadFolders(folders, gone = []) {
        if (isPathRemoved(currentPath.value, gone)) return;
        const shown = currentPath.value || '';
        const other = folders.map(folder => folder || '').find(folder => folder !== shown);
        await reload(other || undefined);
    }

    return { files, currentPath, isLoading, unreadable, selected, inView, put, drop, added, removed, addEntry, uploaded, reload, refreshBuild, rereadFolders };
}
