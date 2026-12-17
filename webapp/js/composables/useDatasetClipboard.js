/**
 * useDatasetClipboard - copy, cut and paste of dataset files, within a dataset or across datasets (server-side transfer).
 * Ctrl+C / Ctrl+X / Ctrl+V and the context menu end here.
 */
import ddb from 'ddb';
import { countOf } from '@/libs/format';
import reg from '@/libs/api/sharedRegistry';
import { can } from '@/libs/datasetPermissions';
import { useClipboardStore } from '@/stores/clipboard';
import { resolvePasteStrategy } from '@/composables/usePasteStrategy';
import { selectionBasePath } from '@/features/dataset/explorer/treeSelection';
import { itemFor, isInFolder } from '@/libs/dataset/explorerItems';
import { useNotify } from '@/composables/useNotify';
import { freeName, namesClash } from '@/libs/nameRules';
import { NESTED_DATASET_MOVE_REASON, hasNestedDataset } from '@/libs/dataset/nestedDatasets';
import { outermostItems, sameNameGroups, sameNameMessage } from '@/libs/dataset/transferTargets';
import { itemsDoneText } from '@/libs/dataset/selection';
import { CUT_NEEDS_DELETE_NOTICE, canDeleteSource, sourcePermissionsOf } from '@/libs/dataset/transferMode';
import PasteConflictDialog from '@/features/dataset/dialogs/PasteConflictDialog.vue';
import PasteResultDialog from '@/features/dataset/dialogs/PasteResultDialog.vue';

const { pathutils } = ddb;

/**
 * @param {object} ctx
 * @param {any} ctx.dataset
 * @param {ReturnType<typeof import('./useDatasetListing').useDatasetListing>} ctx.listing
 * @param {ReturnType<typeof import('./useDialogs').useDialogs>} ctx.dialogs
 * @param {import('vue').Ref<boolean>} ctx.busy
 * @param {import('vue').Ref<import('@/libs/datasetPermissions').Permissions>} ctx.permissions  the dataset's: a cut inside it is a move
 *   (`entry.move`), a copy and a paste of what was copied or cut elsewhere add files (`entry.upload`)
 * @param {(e: any, title: string) => void} ctx.showError
 */
export function useDatasetClipboard({ dataset, listing, dialogs, busy, permissions, showError }) {
    const notify = useNotify();
    const clipboard = useClipboardStore();
    const here = () => ({ orgSlug: dataset.org, dsSlug: dataset.ds });

    /**
     * Items and the folder they are relative to: an explicit list (from the tree, any
     * folder: their common parent) or the explorer selection (the folder on show).
     */
    function pick(selection) {
        const explicit = Array.isArray(selection);
        const items = (explicit ? selection : listing.selected.value).filter(f => f.entry && !ddb.entry.isDatasetRoot(f.entry));
        return { items, basePath: explicit ? selectionBasePath(items) : (listing.currentPath.value || '') };
    }

    function copy(selection) {
        const { items, basePath } = pick(selection);
        if (!items.length) return notify.info('No items selected', { summary: 'Copy' });
        if (hasNestedDataset(items)) return notify.warn(NESTED_DATASET_MOVE_REASON, { summary: 'Copy' });
        clipboard.copy({ ...here(), basePath }, items);
        notify.success(`${countOf(items.length, 'item')} copied to clipboard`, { summary: 'Copied' });
    }

    function cut(selection) {
        if (!can('entry.move', permissions.value)) return notify.warn('You do not have write access to this dataset', { summary: 'Cut', life: 'short' });
        const { items, basePath } = pick(selection);
        if (!items.length) return notify.info('No items selected', { summary: 'Cut' });
        if (hasNestedDataset(items)) return notify.warn(NESTED_DATASET_MOVE_REASON, { summary: 'Cut' });
        clipboard.cut({ ...here(), basePath }, items);
        notify.success(`${countOf(items.length, 'item')} ready to move`, { summary: 'Cut' });
    }

    // Names in the destination, from the server: the loaded view can hold only part of the
    // folder (a file selected in the tree), which would hide conflicts
    async function namesIn(folder) {
        try {
            return new Set(((await dataset.list(folder || undefined)) || []).map(e => pathutils.basename(e.path)));
        } catch (e) {
            console.warn(`Could not list paste destination "${folder}", using the loaded view:`, e);
            return new Set(listing.files.value.filter(f => isInFolder(f.entry.path, folder)).map(f => pathutils.basename(f.entry.path)));
        }
    }

    /** @param {object[]} items @param {object} [extra]  more props of the prompt */
    const askConflict = (items, extra = {}) => new Promise(resolve => {
        const dialog = dialogs.open(PasteConflictDialog, { items, ...extra, onResolve: mode => { dialog.close(); resolve(mode); } });
    });

    /**
     * A move inside one dataset cannot replace (the Registry answers 409 for a name that exists, and PUT /obj
     * has no overwrite): each conflict is Keep both (the item gets a free name) or Skip. Resolves to the
     * options of the move ({ names, skip }), or null when the user cancelled.
     * @param {object[]} conflicts  the clipboard items whose names exist in the folder
     * @param {object[]} items  every item that is moved
     * @param {string[]} existing  the names in the folder
     * @param {string} folder  the target folder
     */
    async function askMoveConflicts(conflicts, items, existing, folder) {
        const dest = it => (folder ? `${folder}/` : '') + pathutils.basename(it.path);
        const choices = await askConflict(conflicts.map(it => ({ path: dest(it) })), { verb: 'move', keepBoth: true, replace: false });
        if (choices === 'cancel' || !Array.isArray(choices)) return null;
        const conflicting = new Set(conflicts.map(it => it.path));
        // The free names avoid the folder's names and the names the other moved items bring
        const taken = [...existing, ...items.filter(it => !conflicting.has(it.path)).map(it => pathutils.basename(it.path))];
        /** @type {Record<string, string>} */
        const names = {};
        const skip = [];
        conflicts.forEach((it, i) => {
            if (choices[i] === 'keep') {
                const name = freeName(pathutils.basename(it.path), taken);
                taken.push(name);
                names[it.path] = name;
            } else {
                skip.push(it.path);
            }
        });
        return { names, skip };
    }

    /** New items for what was pasted, from the clipboard's entries (hash and properties kept). */
    async function pastedItems(succeeded, items) {
        const byPath = new Map(items.map(it => [it.path, it]));
        const made = succeeded.map(s => {
            const original = byPath.get(s.source);
            // A copy: the clipboard keeps its own entry
            const entry = original && original.entry
                ? { ...JSON.parse(JSON.stringify(original.entry)), path: s.dest }
                : { path: s.dest, type: original ? original.type : ddb.entry.type.GENERIC, size: original ? original.size : 0 };
            return itemFor(dataset, entry, { empty: ddb.entry.isDirectory(entry) });
        });
        // Clipboards saved before entries were kept: read the entry so viewers can open it
        await Promise.all(made.filter(it => !it.entry.hash && !ddb.entry.isDirectory(it.entry)).map(async it => {
            try {
                const fetched = await dataset.listOne(it.entry.path);
                if (fetched) Object.assign(it, { entry: fetched, empty: ddb.entry.isDirectory(fetched), isExpandable: ddb.entry.isDirectory(fetched) });
            } catch (e) {
                console.warn(`Could not fetch entry for pasted item ${it.entry.path}:`, e);
            }
        }));
        return made;
    }

    /**
     * A paste into this dataset that the user may not write: refused with the notice, nothing sent (the Hub clipboard, or
     * files and an address pasted from outside, which the page does not upload either)
     */
    function refuse() {
        notify.warn('You do not have write access to this dataset', { summary: 'Paste', life: 'short' });
    }

    // One paste at a time, from the first question to the end: a second Ctrl+V (or Paste) while one is on its way
    // would ask the conflicts again, or move and transfer the same items twice
    let pasting = false;
    async function paste() {
        if (pasting) return;
        pasting = true;
        try {
            await pasteNow();
        } finally {
            pasting = false;
        }
    }

    async function pasteNow() {
        if (clipboard.isEmpty) return;
        const { mode, source } = clipboard;
        // An item inside another item of the clipboard goes with that folder (removePaths drops it with it)
        const items = outermostItems(clipboard.items.slice(), it => it.path);
        const target = { ...here(), basePath: listing.currentPath.value || '', dataset };
        const sameDataset = source && source.orgSlug === target.orgSlug && source.dsSlug === target.dsSlug;
        // A cut inside the dataset moves entries; every other paste adds files here
        if (!can(sameDataset && mode === 'cut' ? 'entry.move' : 'entry.upload', permissions.value)) return refuse();
        if (sameDataset && (source.basePath || '') === target.basePath) {
            return notify.info(mode === 'cut' ? 'Cannot move into the same folder' : 'Cannot copy into the same folder', { summary: 'Paste' });
        }
        // Every item lands in the folder under its own name: two with one name would replace each other
        const sameNames = sameNameGroups(items, it => it.path);
        if (sameNames.length) return notify.warn(sameNameMessage(sameNames), { summary: 'Paste' });

        let strategy;
        try {
            strategy = resolvePasteStrategy(source, mode, target);
        } catch (e) {
            return showError(e, 'Paste');
        }
        // A cut pasted into another dataset removes the items from the one they were cut from (a copy with its source
        // deleted): it takes the right to delete there, which the cut (a move inside that dataset) did not ask for. The
        // refusal leaves the clipboard as it is
        if (mode === 'cut' && !sameDataset) {
            try {
                if (!canDeleteSource(await sourcePermissionsOf(reg.Organization(source.orgSlug).Dataset(source.dsSlug)))) {
                    return notify.warn(CUT_NEEDS_DELETE_NOTICE, { summary: 'Paste' });
                }
            } catch (e) {
                return showError(e, 'Paste');
            }
        }
        const existing = [...await namesIn(target.basePath)];
        // Names in a folder are compared as the Registry compares them (letter case ignored)
        const conflicts = items.filter(it => existing.some(name => namesClash(name, pathutils.basename(it.path))));
        let options;
        if (sameDataset && mode === 'cut') {
            const decided = conflicts.length ? await askMoveConflicts(conflicts, items, existing, target.basePath) : { names: {}, skip: [] };
            if (!decided) return;
            options = decided;
        } else {
            // A copy and a transfer between datasets can overwrite (their endpoints take `overwrite`)
            const conflictMode = conflicts.length ? await askConflict(conflicts) : 'overwrite';
            if (conflictMode === 'cancel') return;
            options = { conflictMode, clashing: conflicts.map(it => it.path) };
        }

        const sourceDataset = sameDataset ? dataset : reg.Organization(source.orgSlug).Dataset(source.dsSlug);
        busy.value = true;
        let result;
        try {
            result = await strategy.execute(items, { ...source, dataset: sourceDataset }, target, options);
        } catch (e) {
            return showError(e, 'Paste');
        } finally {
            busy.value = false;
        }

        if (mode === 'cut' && sameDataset && result.succeeded.length) listing.removed(result.succeeded.map(s => s.source));
        const pasted = result.succeeded.length ? await pastedItems(result.succeeded, items) : [];
        if (pasted.length) listing.added(pasted);
        // A move changes other entries than those it moved (the build of a shapefile goes with its .dbf): the folders it
        // touched are read again
        if (mode === 'cut' && sameDataset && result.succeeded.length) {
            const moved = result.succeeded.map(s => s.source);
            await listing.rereadFolders([...moved, ...result.succeeded.map(s => s.dest)].map(path => pathutils.getParentFolder(path) || ''), moved);
        }
        // What a cut moved is used up; what it did not move (skipped, failed) stays on the clipboard, and a copy stays
        if (mode === 'cut') clipboard.removePaths(result.succeeded.map(s => s.source));

        if (!Object.keys(result.failed).length && !result.skipped.length) {
            notify.success(itemsDoneText(pasted, mode === 'cut' ? 'moved' : 'copied'), { summary: 'Paste' });
        } else {
            dialogs.open(PasteResultDialog, { mode, succeeded: result.succeeded, failed: result.failed, skipped: result.skipped });
        }
    }

    return { copy, cut, paste, refuse };
}
