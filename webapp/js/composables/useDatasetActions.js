/**
 * useDatasetActions - what the dataset page does with its files, each through its dialog.
 * Dialogs open on the registry (useDialogs + DialogHost); an action
 * receives the items it acts on (the explorer selection or the tree's).
 *
 *   const actions = useDatasetActions({ dataset, listing, dialogs, busy, route });
 *   actions.rename(file);  actions.remove(files);  actions.upload();
 */
import { ref, getCurrentScope, onScopeDispose } from 'vue';
import ddb from 'ddb';
import { countOf } from '@/libs/format';
import { clone } from '@/libs/utils';
import { lazyComponent } from '@/libs/lazyComponent';
import { renameDataset } from '@/libs/api/registryUtils';
import BuildManager from '@/libs/build/buildManager';
import taskMonitor, { BUSY_TOOLS, RESCAN_TOOL_ID, RESCAN_ENTRIES_TOOL_ID, URL_IMPORT_KIND } from '@/libs/tasks/taskMonitor';
import { isBuildableType } from '@/libs/entryTypeCapabilities';
import { applyCoverChange, coverChangeRefusal, coverFiles } from '@/libs/datasetCover';
import { can } from '@/libs/datasetPermissions';
import { itemFor } from '@/libs/dataset/explorerItems';
import { datasetUrl } from '@/libs/dataset/datasetLinks';
import { CONFIRM_RESCAN, CONFIRM_REBUILD, confirmRescanEntries, deleteFilesConfirmation } from '@/libs/dataset/confirmations';
import { describeSelection, itemKindsText, itemsDoneText, selectionSize } from '@/libs/dataset/selection';
import { transferModeOf, SOURCE_GONE_NOTICE } from '@/libs/dataset/transferMode';
import { NESTED_DATASET_MOVE_REASON, hasNestedDataset } from '@/libs/dataset/nestedDatasets';
import { formatAlignResult } from '@/libs/dataset/alignResult';
import { skippedSentence } from '@/libs/tasks/extractSummary';
import { isCancelled } from '@/libs/tasks/taskFormat';
import { useNotify } from '@/composables/useNotify';
import { useConfirm } from '@/composables/useConfirm';
import { visibilityChangeConfirmation } from '@/libs/visibility';
import { useUploadsStore } from '@/stores/uploads';
import { useConfirmReplace, existingItem, replaceConflictPath, conflictIsFolder } from '@/composables/useConfirmReplace';
import { namesClash, nameClashMessage } from '@/libs/nameRules';
import { useHeavyTask } from '@/composables/useHeavyTask';
import { openPhotogrammetry, photogrammetryOffer } from '@/composables/usePhotogrammetry';
import { openLocalProcessing, openLocalProject } from '@/composables/useLocalProcessing';
import { sourcePathsOf } from '@/libs/photogrammetry/sourceSelection';
import { MASK_BORDERS_TOOL, maskedOutputPath } from '@/libs/dataset/maskBorders';
import { isCadDrawing } from '@/libs/cadCrs';
import { SET_RASTER_CRS_TOOL } from '@/libs/rasterCrs';
import Alert from '@/components/HubAlert.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import DeleteResultDialog from '@/features/dataset/dialogs/DeleteResultDialog.vue';
import RenameDialog from '@/features/dataset/dialogs/RenameDialog.vue';
import NewFolderDialog from '@/features/dataset/dialogs/NewFolderDialog.vue';
import TransferDialog from '@/features/dataset/dialogs/TransferDialog.vue';
import SettingsDialog from '@/features/dataset/dialogs/SettingsDialog.vue';
import Properties from '@/features/dataset/explorer/EntryProperties.vue';
import ShareEmbed from '@/features/dataset/ShareEmbed.vue';

const lazy = loader => lazyComponent(loader);
const AddToDatasetDialog = lazy(() => import(/* webpackChunkName: "dataset-upload" */ '@/features/dataset/dialogs/AddToDatasetDialog.vue'));
const TextEditorDialog = lazy(() => import(/* webpackChunkName: "dataset-editor" */ '@/features/dataset/dialogs/TextEditorDialog.vue'));
const PdfViewerDialog = lazy(() => import(/* webpackChunkName: "dataset-dialogs" */ '@/features/viewers/map/PdfViewerDialog.vue'));
const MergeMultispectralDialog = lazy(() => import(/* webpackChunkName: "dataset-dialogs" */ '@/features/dataset/dialogs/MergeMultispectralDialog.vue'));
const AlignDialog = lazy(() => import(/* webpackChunkName: "dataset-dialogs" */ '@/features/dataset/dialogs/AlignDialog.vue'));
const MaskBordersDialog = lazy(() => import(/* webpackChunkName: "dataset-dialogs" */ '@/features/dataset/dialogs/MaskBordersDialog.vue'));
const ExtractDialog = lazy(() => import(/* webpackChunkName: "dataset-dialogs" */ '@/features/dataset/dialogs/ExtractDialog.vue'));
const SetCrsDialog = lazy(() => import(/* webpackChunkName: "dataset-dialogs" */ '@/features/dataset/dialogs/SetCrsDialog.vue'));
const SetRasterCrsDialog = lazy(() => import(/* webpackChunkName: "dataset-dialogs" */ '@/features/dataset/dialogs/SetRasterCrsDialog.vue'));
const SplatTrainingExportDialog = lazy(() => import(/* webpackChunkName: "dataset-dialogs" */ '@/features/dataset/dialogs/SplatTrainingExportDialog.vue'));
const ImportFromUrlDialog = lazy(() => import(/* webpackChunkName: "dataset-dialogs" */ '@/features/dataset/dialogs/ImportFromUrlDialog.vue'));

const { pathutils } = ddb;

/**
 * @param {object} ctx
 * @param {any} ctx.dataset
 * @param {ReturnType<typeof import('./useDatasetListing').useDatasetListing>} ctx.listing
 * @param {ReturnType<typeof import('./useDialogs').useDialogs>} ctx.dialogs
 * @param {import('vue').Ref<boolean>} ctx.busy  the page's loader
 * @param {import('vue').Ref<import('@/libs/datasetPermissions').Permissions>} [ctx.permissions]  the dataset's permissions: the dialogs
 *   of Settings, Extract and Merge decide their options by them, and the text editor opens read-only without the right to edit (none grants nothing)
 * @param {{ org: string, ds: string }} ctx.route
 * @param {(item: any) => void} ctx.openItem   opens an item as a double click does
 * @param {() => string} [ctx.addressFolder]  the folder of the address of the page ('' is the root): where a renamed dataset loads
 *   (the folder on show is the root of the results during a search, and not the folder the page is at)
 * @param {() => void} ctx.refresh            re-reads the folder on show (tree and list)
 * @param {(path: string) => void} [ctx.showFolder]  the tree refreshes and opens a folder ('' is the root)
 * @param {() => void} [ctx.rootChanged]    the dataset's own entry changed (its name, tagline, visibility, README): the page reads it again
 */
export function useDatasetActions({ dataset, listing, dialogs, busy, permissions, route, openItem, addressFolder, refresh, showFolder, rootChanged }) {
    const notify = useNotify();
    const confirm = useConfirm(dialogs);
    const confirmReplace = useConfirmReplace(dialogs);
    const { runHeavyTask, trackHeavyTask } = useHeavyTask();

    function showError(error, title = 'Error') {
        dialogs.open(Alert, { title, message: String((error && error.message) || error) });
    }

    /** Runs `work` with the page's loader on. */
    async function withBusy(work) {
        busy.value = true;
        try {
            return await work();
        } finally {
            busy.value = false;
        }
    }

    // ---- Upload and folders --------------------------------------------------------------

    function upload(files = null) {
        const dialog = dialogs.open(AddToDatasetDialog, () => ({
            path: listing.currentPath.value, organization: dataset.org, dataset: dataset.ds, filesToUpload: files, open: true,
            onClose: (uploaded, ok) => {
                if (!uploaded || !uploaded.length) return;
                listing.uploaded(uploaded);
                if (ok) notify.success(`Uploaded ${countOf(uploaded.length, 'file')}`, { summary: 'Upload Complete' });
            },
            onImportFromUrl: () => {
                dialog.close();
                importFromUrl('');
            }
        }));
    }

    /**
     * The New folder dialog. It runs the request itself (`createFolder` below), so that a refusal of the Registry (a name
     * that exists: 409) shows at its name field and the dialog stays open with the typed text.
     */
    function newFolder() {
        const folder = listing.currentPath.value || '';
        dialogs.open(NewFolderDialog, () => ({
            folder,
            siblings: entryPaths(listing.files.value),
            createFolder: name => createFolder(name, folder)
        }));
    }

    /** The dataset paths of the items of a listing (what the name checks of the dialogs compare). */
    function entryPaths(items) {
        return (items || []).map(f => f?.entry?.path).filter(Boolean);
    }

    /** Creates the folder and adds it to the listing; a failure is thrown for the dialog to show at its field. */
    function createFolder(name, folder = listing.currentPath.value) {
        return withBusy(async () => {
            const entry = await dataset.createFolder(folder ? `${folder}/${name}` : name);
            listing.added([itemFor(dataset, entry, { empty: true })]);
            return entry;
        });
    }

    // ---- Delete --------------------------------------------------------------------------

    /** The folder of a dataset path ('' for the root) */
    const parentFolder = path => pathutils.getParentFolder(path) || '';

    /**
     * Asks, then deletes: the question names the items and gives their total
     * size. A folder's size is read from the server meanwhile ("Calculating size…"); the user can
     * delete before it arrives.
     */
    async function remove(files) {
        if (!files.length) return;
        const size = ref(null);
        const failed = ref(false);
        const reading = new AbortController();
        if (describeSelection(files).hasFolder) {
            selectionSize(dataset, files, { signal: reading.signal })
                .then(total => { size.value = total; })
                .catch(e => { if (!reading.signal.aborted) { failed.value = true; console.warn('Cannot read the size of the selection:', e); } });
        }
        const answer = await dialogs.open(ConfirmDialog, () => {
            const { danger, ...question } = deleteFilesConfirmation(files, { size: size.value, failed: failed.value });
            return { ...question, confirmButtonClass: danger ? 'danger' : 'primary' };
        });
        reading.abort();
        if (answer === 'confirm') deleteFiles(files);
    }

    async function deleteFiles(files) {
        await withBusy(async () => {
            try {
                const res = await dataset.deleteObjs(files.map(f => f.entry.path));
                const deleted = res.deleted || [];
                if (deleted.length) {
                    listing.removed(deleted);
                    await listing.rereadFolders(deleted.map(parentFolder), deleted);
                    // "2 files and 1 folder", from the types of the selection; a path deleted that the selection does not
                    // hold counts as a file
                    const byPath = new Map(files.map(f => [f.entry.path, f]));
                    notify.success(`${itemKindsText(deleted.map(path => byPath.get(path) ?? { entry: null }))} deleted successfully`, { summary: 'Deleted' });
                }
                if (res.failed && Object.keys(res.failed).length) dialogs.open(DeleteResultDialog, { deleted, failed: res.failed });
            } catch (e) {
                showError(e, 'Delete');
            }
        });
    }

    // ---- Rename and move -----------------------------------------------------------------

    /**
     * Moves or renames an item on the server and in the views. A pure move never triggers a
     * build (builds are by hash); a rename does when it makes the file buildable. A drag move offers Undo in its
     * toast: the item goes back to the path it came from. The Registry never moves onto a name
     * that exists (409): a move replaces nothing, and a refused one says that the name is taken, with no Undo.
     * Resolves to the item at its new path, or null when the move failed (with `throws`, the failure is thrown instead).
     * The folders it left and came to are read again (listing.rereadFolders), unless `reread` is false (a caller that moves
     * several entries reads them once at the end).
     */
    async function moveItem(file, newPath, { action = 'rename', silent = false, throws = false, reread = true } = {}) {
        try {
            const oldPath = file.entry.path;
            const updated = await dataset.moveObj(oldPath, newPath);
            const item = clone(file);
            item.path = dataset.remoteUri(newPath);
            item.label = pathutils.basename(newPath);
            if (updated && typeof updated === 'object') item.entry = updated;
            else item.entry.path = newPath;
            // The path was free on the server (a name that exists is refused): an item the views still show there is stale
            listing.drop([newPath]);
            // The item comes to its new path before it leaves the old one: a list that shows only this item (a file
            // picked in the tree) keeps showing it, and is not taken for a list that lost all it showed
            listing.added([item]);
            listing.removed([oldPath]);
            if (reread) await listing.rereadFolders([parentFolder(oldPath), parentFolder(newPath)], [oldPath]);
            if (action === 'rename' && !isBuildableType(file.entry.type) && isBuildableType(item.entry.type)) {
                BuildManager.onFilesAdded(dataset, [item.entry]);
            }
            if (!silent) {
                if (action === 'move') {
                    notify.success(itemsDoneText([file], 'moved'), { summary: 'Moved', action: { label: 'Undo', run: () => undoMove(item, oldPath) } });
                } else if (action === 'undo') {
                    notify.success('The move was undone', { summary: 'Moved' });
                } else {
                    notify.success('File renamed successfully', { summary: 'Renamed' });
                }
            }
            return item;
        } catch (e) {
            // A caller that shows the failure itself (the Rename dialog, at its field) gets it thrown
            if (throws) throw e;
            if (action === 'move' && e?.status === 409) {
                // The name is taken in the destination folder: the Registry's words, and nothing moved
                showError(e.message || nameClashMessage(pathutils.basename(newPath)), 'Name already taken');
                return null;
            }
            showError(e, action === 'rename' ? 'Rename file' : action === 'undo' ? 'Undo move' : 'Move file');
            return null;
        }
    }

    /**
     * The Undo of a drag move: the item at its new path goes back to the path it came from, when that path is still
     * free (the server's listing of its folder). An entry that came there meanwhile would be replaced: the Undo is
     * refused and nothing moves.
     */
    function undoMove(item, oldPath) {
        return withBusy(async () => {
            let taken;
            try {
                taken = await pathTaken(oldPath);
            } catch (e) {
                showError(e, 'Undo move');
                return null;
            }
            if (taken) {
                notify.warn(`Cannot undo: ${oldPath} exists again`, { summary: 'Undo move' });
                return null;
            }
            return moveItem(item, oldPath, { action: 'undo' });
        });
    }

    /** Whether the dataset has an entry at `path` (any letter case), from the server's listing of its folder. */
    async function pathTaken(path) {
        const entries = await dataset.list(pathutils.getParentFolder(path) || undefined);
        return (entries || []).some(e => namesClash(e?.path, path));
    }

    /**
     * The Rename dialog. It runs the request itself (`renameEntry`, `renameDataset` for the dataset root): a name that exists
     * is refused at its field before any request, and a refusal of the Registry (a 409, a slug that is taken) shows there
     * too, with the dialog open and the typed name.
     */
    function rename(file) {
        if (!file) return;
        dialogs.open(RenameDialog, () => ({
            file, allEntries: listing.files.value, siblings: entryPaths(listing.files.value),
            renameEntry: (newPath, { sidecars } = {}) => renameWithSidecars(file, newPath, sidecars),
            renameDataset: name => renameThisDataset(name)
        }));
    }

    /** Renames the item, then its sidecars. A failure of the item is thrown (the dialog shows it); a sidecar's is a toast. */
    function renameWithSidecars(file, newPath, sidecars = []) {
        return withBusy(async () => {
            const oldPath = file.entry.path;
            await moveItem(file, newPath, { silent: sidecars.length > 0, throws: true, reread: !sidecars.length });
            if (!sidecars.length) return;
            try {
                for (const sc of sidecars) {
                    const item = listing.files.value.find(f => f.entry.path === sc.oldPath);
                    if (item) await moveItem(item, sc.newPath, { silent: true, throws: true, reread: false });
                    else await dataset.moveObj(sc.oldPath, sc.newPath);
                }
                notify.success(`File and ${countOf(sidecars.length, 'sidecar')} renamed successfully`, { summary: 'Renamed' });
            } catch (e) {
                showError(e, 'Rename');
            }
            // Once for the file and its sidecars, also when a sidecar failed: what moved changed the other entries
            const moves = [{ oldPath, newPath }, ...sidecars];
            await listing.rereadFolders(moves.flatMap(m => [parentFolder(m.oldPath), parentFolder(m.newPath)]), moves.map(m => m.oldPath));
        });
    }

    /**
     * Loads the dataset under its new slug, at the folder of the address: the page does not go on under the old address.
     * @param {string} slug
     */
    function openRenamed(slug) {
        const folder = addressFolder ? addressFolder() : listing.currentPath.value;
        window.location.href = datasetUrl({ org: route.org, ds: slug }, { folder: folder || '' });
    }

    /**
     * Renames this dataset: its name and the slug made of it. A failure is thrown for the dialog to show at its field; a
     * renamed dataset is opened at its new URL (the page stays busy until it goes).
     */
    async function renameThisDataset(name) {
        busy.value = true;
        try {
            const ds = await renameDataset(route.org, route.ds, name);
            openRenamed(ds?.slug || route.ds);
        } catch (e) {
            busy.value = false;
            throw e;
        }
    }

    /**
     * Drag-and-drop move: into a folder (a nested dataset too), to the root, or into a file's folder; refuses
     * a move onto itself or into a descendant, and the move of a nested dataset.
     */
    async function move(source, dest) {
        if (!source || !source.entry || !dest || !dest.entry) return;
        if (ddb.entry.isDatasetRoot(source.entry)) {
            notify.warn('Cannot move dataset root', { summary: 'Move', life: 'short' });
            return;
        }
        // The Registry does not move a nested dataset
        if (ddb.entry.isNestedDataset(source.entry)) {
            notify.warn(NESTED_DATASET_MOVE_REASON, { summary: 'Move' });
            return;
        }
        const name = pathutils.basename(source.entry.path);
        const folder = ddb.entry.isDirectory(dest.entry)
            ? (ddb.entry.isDatasetRoot(dest.entry) ? null : dest.entry.path)
            : pathutils.getParentFolder(dest.entry.path);
        const destPath = folder ? pathutils.join(folder, name) : name;
        if (destPath === source.entry.path) {
            notify.info('Item is already in this folder', { summary: 'Move' });
        } else if (ddb.entry.isDirectory(source.entry) && (destPath + '/').startsWith(source.entry.path + '/')) {
            notify.warn('Cannot move a folder onto itself or one of its descendants', { summary: 'Move' });
        } else {
            // A move onto a name that exists is refused by the Registry (409): it says that the name is taken, with no Undo
            await withBusy(() => moveItem(source, destPath, { action: 'move' }));
        }
    }

    /**
     * To another dataset: a copy; the dialog offers to delete the source too to a user who may delete here. The dialog
     * closes with `sent`, what was sent, and whether the source was kept, also when it closes after a failure part-way, and with 'stale' when a file was
     * gone from the folder: the list is read again and a notice says why.
     */
    function transfer(files) {
        if (!files.length) return;
        if (hasNestedDataset(files)) {
            notify.warn(NESTED_DATASET_MOVE_REASON, { summary: 'Copy' });
            return;
        }
        dialogs.open(TransferDialog, {
            files, sourceOrg: dataset.org, sourceDs: dataset.ds,
            onClose: (id, sent, keptSource) => {
                if (sent && sent.length) {
                    const mode = transferModeOf(keptSource !== false);
                    if (!mode.keepSource) listing.removed(sent.map(f => f.entry.path));
                    notify.success(`${countOf(sent.length, 'item')} ${mode.done} successfully`, { summary: mode.summary });
                }
                if (id === 'stale') {
                    notify.warn(SOURCE_GONE_NOTICE, { summary: 'Copy' });
                    refresh();
                }
            }
        });
    }

    // ---- Information ---------------------------------------------------------------------

    const properties = files => { if (files.length) dialogs.open(Properties, { files, dataset }); };
    const share = file => dialogs.open(ShareEmbed, { file });

    /**
     * The Settings window. A new README opens in the text editor, in this page and wherever the list is (no new
     * browser tab, which a popup blocker stops); the README of the dataset opens from there in its viewer
     * and in the editor. A new URL slug takes the page to it.
     */
    function settings() {
        const dialog = dialogs.open(SettingsDialog, () => ({
            dataset, permissions: permissions?.value,
            onRescanRequested: () => rescan(dialog),
            onChanged: () => rootChanged?.(),
            confirmSlugChange,
            confirmVisibilityChange: (name, from, to) => confirm(visibilityChangeConfirmation({ name, from, to })),
            confirmDiscard: confirmDiscardSettings,
            onFileSaved: path => showCoverFiles(path, []),
            onFilesRemoved: paths => showCoverFiles(null, paths),
            onSlugRenamed: slug => {
                busy.value = true;
                openRenamed(slug);
            },
            onAddMarkdown: (document, entry) => {
                listing.uploaded([entry]);
                dialog.close();
                editText(entry);
            },
            onOpenReadme: path => openReadme(dialog, path, false),
            onEditReadme: path => openReadme(dialog, path, true)
        }));
    }

    /**
     * Asked on Save in the Settings window when the URL slug changed: links to the old address stop working,
     * and the page goes to the new one, which stops the uploads of this dataset that are still running (their queue
     * belongs to the old address): said when there are some. True when the user agrees.
     * @param {string} from  the slug the dataset has
     * @param {string} to  the new slug
     * @returns {Promise<boolean>}
     */
    function confirmSlugChange(from, to) {
        const left = useUploadsStore().uploads
            .filter(u => u.org === dataset.org && u.ds === dataset.ds)
            .reduce((sum, u) => sum + u.left, 0);
        return confirm({
            title: 'Change URL',
            message: `<p>The dataset moves from <code>${datasetUrl({ org: dataset.org, ds: from })}</code> to <code>${datasetUrl({ org: dataset.org, ds: to })}</code>.</p>`
                + '<p>Links to the old address will stop working.</p>',
            ...(left ? {
                warningTitle: `${countOf(left, 'file')} of this dataset ${left === 1 ? 'is' : 'are'} still uploading`,
                warningMessage: 'Changing the URL stops the upload: the files that are not yet in the dataset will not be added.'
            } : {}),
            confirmText: left ? 'Stop uploads and change URL' : 'Change URL and save',
            danger: true
        });
    }

    /** Asked before the Settings window closes with changes that are not saved: true to discard them. */
    function confirmDiscardSettings() {
        return confirm({
            title: 'Unsaved changes',
            message: '<p>The changes to the settings are not saved. Discard them?</p>',
            confirmText: 'Discard',
            cancelText: 'Keep editing',
            danger: true
        });
    }

    /** Opens the README of the dataset, from the Settings window, in its viewer or in the editor. */
    async function openReadme(settingsDialog, path, edit) {
        try {
            const entry = await dataset.listOne(path);
            settingsDialog.close();
            if (edit) editText(entry);
            else openItem({ label: pathutils.basename(entry.path), entry, path: dataset.remoteUri(entry.path) });
        } catch (e) {
            showError(e, 'Readme');
        }
    }

    async function rescan(settingsDialog) {
        if (!await confirm(CONFIRM_RESCAN)) return;
        if (settingsDialog) settingsDialog.close();
        await withBusy(async () => {
            try {
                // A heavy task that keeps the dataset busy: the store follows it, and the page shows the busy state until it ends
                const submitted = await dataset.submitTask(RESCAN_TOOL_ID, { params: { stopOnError: false }, force: true });
                taskMonitor.trackBusy(dataset, submitted?.taskId, BUSY_TOOLS[RESCAN_TOOL_ID]);
                notify.info('The dataset opens again when the rescan ends.', { summary: 'Rescan Started', life: 'long' });
            } catch (e) {
                showError(e.message, 'Rescan Error');
            }
        });
    }

    /** Asks before a build that replaces existing output. */
    async function confirmBuild(file, onConfirm) {
        if (await confirm(CONFIRM_REBUILD)) onConfirm();
    }

    // ---- Cover ---------------------------------------------------------------------------

    /** The file's thumbnail becomes the dataset cover (replacing any cover, after asking). */
    async function setAsCover(file) {
        try {
            // A user who may not delete is told before the question that the cover cannot be replaced by this image
            const refusal = await coverChangeRefusal(dataset, { entryPath: file.entry.path }, permissions?.value);
            if (refusal) return notify.warn(refusal, { summary: 'Set as Dataset Cover' });
            if ((await coverFiles(dataset)).length && !await confirm({
                title: 'Replace Dataset Cover', danger: true, confirmText: 'Replace',
                message: 'A dataset cover already exists. Do you want to replace it? This action is irreversible.'
            })) return;
            await withBusy(async () => {
                const { written, removed } = await applyCoverChange(dataset, { entryPath: file.entry.path }, permissions?.value);
                showCoverFiles(written, removed);
                notify.success(`Saved as ${written} in the dataset root`, { summary: 'Cover Set' });
                rootChanged?.();
            });
        } catch (e) {
            showError(e, 'Set as Dataset Cover');
        }
    }

    /** The cover is a file of the dataset (in its root): the list and the tree show it, and no longer the ones it replaced. */
    function showCoverFiles(written, removed) {
        if (removed.length) listing.removed(removed);
        if (written) listing.addEntry(written).catch(e => console.warn(`Could not show ${written} in the file list:`, e));
    }

    // ---- Processing ----------------------------------------------------------------------

    function mergeMultispectral(files) {
        if (!files || files.length < 2) return;
        dialogs.open(MergeMultispectralDialog, () => ({
            files, dataset, allEntries: listing.files.value, permissions: permissions?.value,
            onClose: async (action, result) => {
                if (action !== 'merged' || !result) return;
                const sources = result.sourceNames || [];
                const list = sources.length > 3 ? `${sources.slice(0, 3).join(', ')} and ${sources.length - 3} more` : sources.join(', ');
                notify.success(`${list} merged into ${result.outputPath || 'output'}`, { summary: 'Merge Completed', life: 'long' });
                try {
                    await listing.addEntry(result.outputPath);
                    // The merge task deleted the sources itself, after the output was written and opened
                    if (result.deleteSource && result.sourcePaths && result.sourcePaths.length) {
                        listing.removed(result.sourcePaths);
                    }
                } catch (e) {
                    console.warn('Could not refresh file browser after merge:', e);
                }
            }
        }));
    }

    function align(entry) {
        if (!entry) return;
        dialogs.open(AlignDialog, () => ({
            sourceEntry: entry, dataset, allEntries: listing.files.value,
            // The window stays open with the result until the user closes it: the page refreshes its
            // list and says the numbers when the align is done, and opens the output on the map when asked
            onAligned: async result => {
                if (!result || !result.outputPath) return;
                const numbers = formatAlignResult(result.result);
                notify.success(`Output saved as ${result.outputPath}${numbers ? ` (${numbers})` : ''}`, { summary: 'Alignment complete', life: 'long' });
                await listing.addEntry(result.outputPath).catch(e => console.warn('Could not refresh file browser after align:', e));
            },
            onClose: async (action, result) => {
                if (action !== 'map' || !result || !result.outputPath) return;
                // The output is in the list in view, else the Registry is asked; no answer (a failed read, or no such
                // entry) is said in words, not as the TypeError of a missing entry
                const entry = listing.files.value.find(f => f.entry.path === result.outputPath)?.entry
                    ?? await dataset.listOne(result.outputPath).catch(() => null);
                if (!entry) {
                    showError(`The aligned file ${result.outputPath} could not be found in the dataset. Refresh the file list and open it from there.`, 'Open on map');
                    return;
                }
                try {
                    openItem({ label: pathutils.basename(entry.path), entry, path: dataset.remoteUri(entry.path) });
                } catch (e) {
                    showError(e, 'Open on map');
                }
            }
        }));
    }

    // The stops of the waits for imports whose dialog was closed while they ran (the page going away ends them)
    const importWaits = new Set();
    if (getCurrentScope()) onScopeDispose(() => [...importWaits].forEach(stop => stop()));

    /**
     * The dialog was closed while the import of a file from a URL ran: the store of the app follows the task, and when it
     * ends well the folder is read again, as when the dialog stayed open. A failure is told by the app's notice.
     * `taskId` is the promise of the id of the task: a dialog closed before the Registry answered the submit does not know
     * it yet. The dialog resolves it before the store follows the task, so the id is known before its end can be told;
     * a submit that failed (null) has nothing to wait for.
     * @param {{ taskId: Promise<string | null>, folder: string }} handOver
     */
    function reloadWhenImportEnds({ taskId: answer, folder }) {
        /** @type {string | null} */
        let taskId = null;
        const onEnded = end => {
            if (end.kind !== URL_IMPORT_KIND || !taskId || end.task?.taskId !== taskId) return;
            stop();
            if (end.task.state === 'Succeeded') listing.reload(folder);
        };
        const stop = () => {
            taskMonitor.off('busyEnded', onEnded);
            importWaits.delete(stop);
        };
        importWaits.add(stop);
        taskMonitor.on('busyEnded', onEnded);
        answer.then(id => { if (id) taskId = id; else stop(); }, stop);
    }

    function importFromUrl(url = '') {
        dialogs.open(ImportFromUrlDialog, {
            dataset, initialUrl: url, initialFolder: listing.currentPath.value || '',
            onClose: (action, result) => {
                if (action === 'imported') listing.reload(result && result.folder);
                else if (action === 'background' && result?.taskId) reloadWhenImportEnds(result);
            }
        });
    }

    /**
     * Set Coordinate System: for one CAD drawing, the drawing's `.prj`; for rasters (one or a selection), the coordinate
     * system written into the files by a task.
     * @param {any | any[]} target  an explorer item, or the selected ones
     */
    function setCrs(target) {
        const items = (Array.isArray(target) ? target : [target]).filter(item => item?.entry);
        if (!items.length) return;
        if (items.length === 1 && isCadDrawing(items[0].entry)) setDrawingCrs(items[0]);
        else setRasterCrs(items);
    }

    function setDrawingCrs(file) {
        dialogs.open(SetCrsDialog, {
            file, dataset,
            onClose: (action, result) => {
                if (action !== 'set' || !result) return;
                notify.success(`${result.prjPath} written: the drawing is rebuilt with it`, { summary: 'Coordinate System Set', life: 'normal' });
                // The .prj appears next to the drawing, whose properties change once indexed
                refresh();
            }
        });
    }

    function setRasterCrs(items) {
        dialogs.open(SetRasterCrsDialog, { items, dataset, submit: submitRasterCrs });
    }

    /**
     * The task `set-raster-crs` for the paths. Resolves when the Registry took it, so the dialog closes; its refusal (the
     * dataset is busy, a file that another task writes: 409, a limit: 429) rejects, for the dialog to show. The page follows
     * the task after that: when it ends, ended well or not (the files before the failed or cancelled one are changed), the
     * entries are read again, so their type, coordinate system and outline show without a reload. A cancel of the user is
     * no failure: the cancel says it was done, and its question said that the files already changed stay changed.
     * @param {string[]} paths
     * @param {string} crs
     */
    function submitRasterCrs(paths, crs) {
        const label = countOf(paths.length, 'file');
        return new Promise((taken, refused) => {
            let submitted = false;
            (async () => {
                try {
                    await runHeavyTask(dataset, SET_RASTER_CRS_TOOL, {
                        params: { paths, crs }, notify: false,
                        onSubmitted: () => {
                            submitted = true;
                            notify.info(`Setting the coordinate system of ${label}...`, { summary: 'Set Coordinate System', life: 'normal' });
                            taken();
                        }
                    });
                    notify.success(`The coordinate system of ${label} is set: the files are built again`, { summary: 'Set Coordinate System', life: 'normal' });
                } catch (e) {
                    if (!submitted) {
                        refused(e);
                        return;
                    }
                    if (!isCancelled(e.task)) notify.error(e.message, { summary: 'Set Coordinate System failed', life: 'long' });
                }
                await refreshEntries(paths);
            })();
        });
    }

    /** The entries of the paths read again, so that what the server changed (type, projection, outline, hash) shows. */
    function refreshEntries(paths) {
        return Promise.all(paths.map(path => listing.addEntry(path).catch(e => console.warn(`Could not refresh ${path} in the list:`, e))));
    }

    function extract(file) {
        if (!file) return;
        dialogs.open(ExtractDialog, {
            file, dataset, permissions: permissions?.value,
            onClose: async (action, result) => {
                if (action !== 'extracted' || !result) return;
                // The entries the extraction skipped are named with their reason
                const skipped = skippedSentence(result.summary);
                const where = `Archive extracted to ${result.destPath || 'root folder'}`;
                if (skipped) notify.warn(`${where}. ${skipped}`, { summary: 'Extract Completed', life: 'long' });
                else notify.success(where, { summary: 'Extract Completed', life: 'normal' });
                await listing.reload(result.destPath);
                if (result.deletedArchive && result.archivePath) listing.removed([result.archivePath]);
                // The page shows the destination, and the tree its new folders, as the docs say
                showFolder?.(result.destPath || '');
            }
        });
    }

    /** The photogrammetry window on the selected files and folders; the user stays where it was opened. */
    function runPhotogrammetry(files) {
        const paths = sourcePathsOf(files);
        if (paths.length) openPhotogrammetry({ dialogs, dataset, paths, trackHeavyTask });
    }

    /** The window that opens the selected photos in WebSfM; a run on a processing node is offered in it when there is one. */
    function processOnComputer(files) {
        const offer = photogrammetryOffer(dataset, permissions?.value);
        const runOnNode = offer.visible && !offer.disabledReason ? () => runPhotogrammetry(files) : null;
        openLocalProcessing({ dialogs, dataset, files, runOnNode });
    }

    /** Opens a project file in WebSfM. Called from the click: the new tab needs it. */
    const openProject = file => openLocalProject({ dataset, path: file.entry.path });

    function exportSplatTrainingData(file) {
        if (!file) return;
        dialogs.open(SplatTrainingExportDialog, { file, dataset });
    }

    /**
     * Mask Borders is a heavy task like Align: the Registry writes `<name>_masked.tif` next to the source,
     * indexes it and queues its build under its own name. When the task ends the new file joins the list at once and the
     * toast names it. An existing copy is replaced only after the user confirmed it: from the listing in view,
     * or from the 409 of a copy that appeared since.
     */
    function maskBorders(item) {
        dialogs.open(MaskBordersDialog, {
            entry: item,
            onClose: async action => {
                if (action !== 'confirm') return;
                const source = item.entry.path;
                const submit = overwrite => runHeavyTask(dataset, MASK_BORDERS_TOOL, {
                    params: { path: source, overwrite }, notify: false,
                    onSubmitted: () => notify.info(`Masking started for ${item.label}...`, { summary: 'Mask Borders', life: 'normal' })
                });
                try {
                    // The copy is where the Registry writes it, in the letter case of an existing entry
                    let outputPath = maskedOutputPath(source);
                    const listed = existingItem(outputPath, listing.files.value);
                    let overwrite = false;
                    if (listed) {
                        if (!await confirmReplace(listed.entry.path)) return;
                        overwrite = true;
                        outputPath = listed.entry.path;
                    }
                    try {
                        await submit(overwrite);
                    } catch (e) {
                        // The copy appeared after the list was read: ask once, then replace it. A folder is never replaced
                        const conflict = overwrite ? null : replaceConflictPath(e);
                        if (!conflict || await conflictIsFolder(dataset, conflict, listing.files.value)) throw e;
                        if (!await confirmReplace(conflict)) return;
                        outputPath = conflict;
                        await submit(true);
                    }
                    await listing.addEntry(outputPath).catch(e => console.warn('Could not show the masked file in the list:', e));
                    notify.success(`Masked file ready: ${pathutils.basename(outputPath)}`, { summary: 'Mask Borders', life: 'normal' });
                } catch (e) {
                    // The task's row says why it failed: the toast says it too, with the reason of the Registry
                    notify.error(e.message, { summary: 'Mask Borders failed', life: 'long' });
                }
            }
        });
    }

    /**
     * Rescan of the selected files and folders: one heavy task that reads their metadata again and builds again what can
     * be built. It does not lock the dataset, so the page stays usable; when the task ends the listing shows what
     * changed: the entries that were rescanned, or the folder on show when a folder was in the selection.
     */
    async function rescanEntries(items) {
        const selected = (items || []).filter(f => f?.entry);
        const paths = entryPaths(selected);
        if (!paths.length || !await confirm(confirmRescanEntries(selected))) return;
        try {
            await runHeavyTask(dataset, RESCAN_ENTRIES_TOOL_ID, {
                // A rescan of the same selection runs again: no de-duplication with an earlier one
                params: { paths }, force: true, notify: false,
                onSubmitted: () => notify.info(`Rescan started for ${countOf(paths.length, 'item')}...`, { summary: 'Rescan', life: 'normal' })
            });
            if (selected.some(f => ddb.entry.isDirectory(f.entry))) await listing.reload();
            else await refreshEntries(paths);
            notify.success(`Rescan finished for ${countOf(paths.length, 'item')}`, { summary: 'Rescan', life: 'normal' });
        } catch (e) {
            notify.error(e.message, { summary: 'Rescan failed', life: 'long' });
        }
    }

    // ---- Documents -----------------------------------------------------------------------

    function editText(entry, readonly = false) {
        dialogs.open(TextEditorDialog, {
            dataset, entry, readonly: readonly || !can('entry.edit', permissions?.value),
            onSaved: path => {
                notify.success(`File saved: ${path}`, { summary: 'File Saved' });
                // The README of the dataset is shown on its page: it reads the file again
                if (path === 'README.md') rootChanged?.();
            }
        });
    }

    const viewPdf = entry => dialogs.open(PdfViewerDialog, { dataset, entry });

    return {
        showError, upload, newFolder, remove, rename, move, transfer, properties, share, settings, confirmBuild,
        setAsCover, mergeMultispectral, align, importFromUrl, setCrs, extract, exportSplatTrainingData, runPhotogrammetry, processOnComputer, openProject,
        maskBorders, rescanEntries, editText, viewPdf
    };
}
