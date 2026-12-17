/**
 * Paste of a cut inside one dataset: the Registry refuses a move onto a name that exists (409)
 * and PUT /obj has no overwrite, so the conflict prompt offers Keep both (a free name, "<stem> (<n>).<ext>") and Skip, never
 * Overwrite. What the paste did not move stays on the clipboard, and a failure is reported once. A copy keeps Overwrite (its
 * endpoint takes it).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ref } from 'vue';
import { setActivePinia, createPinia } from 'pinia';
import ddb from 'ddb';
import { useDialogs } from './useDialogs';
import { useDatasetClipboard } from './useDatasetClipboard';
import { useClipboardStore } from '@/stores/clipboard';
import PasteConflictDialog from '@/features/dataset/dialogs/PasteConflictDialog.vue';
import PasteResultDialog from '@/features/dataset/dialogs/PasteResultDialog.vue';
import { ApiError } from '@/libs/ddb/apiError';
import { setPref, PREF } from '@/libs/preferences';
import * as permissions from '@/libs/datasetPermissions';
import { permissionsOfLevel } from '@/libs/datasetPermissions';

const actualCan = permissions.can;
import { CUT_NEEDS_DELETE_NOTICE } from '@/libs/dataset/transferMode';

const notify = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
// The dataset a clipboard of another dataset was taken from: the transfer is sent through it
const otherDataset = vi.hoisted(() => ({ transferObj: null, info: null }));
vi.mock('@/composables/useNotify', () => ({ useNotify: () => notify }));
// The clipboard store follows the signed-in user (the auth store reads the client's session)
vi.mock('@/libs/api/sharedRegistry', () => ({
    default: {
        Organization: () => ({ Dataset: () => otherDataset }), features: { value: () => null, get: () => false },
        getUsername: () => 'tester', isLoggedIn: () => true, isAdmin: () => false, addEventListener: () => {}, url: 'http://hub.test'
    }
}));

const T = ddb.entry.type;
const item = path => ({ label: path.split('/').pop(), path: `ddb://h/o/d/${path}`, entry: { path, type: T.GENERIC, size: 1, hash: 'h' } });

let dataset;
let listing;
let dialogs;
let clipboard;
let paste;
const top = () => dialogs.stack.value.at(-1);
const propsOf = entry => (typeof entry.props === 'function' ? entry.props() : entry.props);
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
    // A clipboard of an earlier test is not restored
    setPref(PREF.CLIPBOARD, null, { session: true });
    setActivePinia(createPinia());
    Object.values(notify).forEach(fn => fn.mockClear());
    otherDataset.transferObj = vi.fn(async () => ({}));
    // The user may delete in the dataset the clipboard was taken from, unless a test says otherwise
    otherDataset.info = vi.fn(async () => [{ properties: { permissions: permissionsOfLevel(2) } }]);
    // The folder "dest" holds A.tif (a.tif in another letter case) and a (2).tif
    dataset = {
        org: 'o', ds: 'd',
        remoteUri: path => `ddb://h/o/d/${path}`,
        list: vi.fn(async () => [{ path: 'dest/A.tif', type: T.GENERIC }, { path: 'dest/a (2).tif', type: T.GENERIC }]),
        moveObj: vi.fn(async () => ({})),
        copyObj: vi.fn(async () => ({}))
    };
    listing = { selected: ref([]), currentPath: ref('dest'), files: ref([]), removed: vi.fn(), added: vi.fn(), rereadFolders: vi.fn(async () => {}) };
    dialogs = useDialogs();
    clipboard = useClipboardStore();
    ({ paste } = useDatasetClipboard({ dataset, listing, dialogs, busy: ref(false), permissions: ref(permissionsOfLevel(1)), showError: vi.fn() }));
});

/** Pastes; the conflict prompt answers `choices`. */
async function pasteAnswering(choices) {
    const done = paste();
    await tick();
    const prompt = top();
    expect(prompt.component).toBe(PasteConflictDialog);
    const props = propsOf(prompt);
    props.onResolve(choices);
    await done;
    return props;
}

describe('Paste of a cut inside one dataset onto a name that exists', () => {
    it('offers Keep both and Skip, not Overwrite, for the conflicting item (compared without regard to case)', async () => {
        clipboard.cut({ orgSlug: 'o', dsSlug: 'd', basePath: 'src' }, [item('src/a.tif'), item('src/b.tif')]);

        const props = await pasteAnswering('cancel');

        expect(props).toMatchObject({ keepBoth: true, replace: false, verb: 'move', items: [{ path: 'dest/a.tif' }] });
        expect(dataset.moveObj).not.toHaveBeenCalled();
        // Cancel: the clipboard is as it was
        expect(clipboard.items.map(it => it.path)).toEqual(['src/a.tif', 'src/b.tif']);
    });

    it('moves a Keep both to the free name "a (3).tif" and the rest to their names, and empties the clipboard', async () => {
        clipboard.cut({ orgSlug: 'o', dsSlug: 'd', basePath: 'src' }, [item('src/a.tif'), item('src/b.tif')]);

        await pasteAnswering(['keep']);

        expect(dataset.moveObj.mock.calls).toEqual([['src/a.tif', 'dest/a (3).tif'], ['src/b.tif', 'dest/b.tif']]);
        expect(listing.added.mock.calls[0][0].map(it => it.entry.path)).toEqual(['dest/a (3).tif', 'dest/b.tif']);
        expect(clipboard.isEmpty).toBe(true);
        // The folders the move touched are read again, the one it left first (a move changes other entries: the build of
        // a shapefile goes with its .dbf)
        expect(listing.rereadFolders).toHaveBeenCalledTimes(1);
        expect(listing.rereadFolders).toHaveBeenCalledWith(['src', 'src', 'dest', 'dest'], ['src/a.tif', 'src/b.tif']);
        expect(notify.success).toHaveBeenCalledWith('2 files moved successfully', { summary: 'Paste' });
    });

    it('keeps a skipped item on the clipboard, and reports the paste once', async () => {
        clipboard.cut({ orgSlug: 'o', dsSlug: 'd', basePath: 'src' }, [item('src/a.tif'), item('src/b.tif')]);

        await pasteAnswering(['skip']);

        expect(dataset.moveObj.mock.calls).toEqual([['src/b.tif', 'dest/b.tif']]);
        expect(clipboard.mode).toBe('cut');
        expect(clipboard.items.map(it => it.path)).toEqual(['src/a.tif']);
        const reports = dialogs.stack.value.filter(d => d.component === PasteResultDialog);
        expect(reports).toHaveLength(1);
        expect(propsOf(reports[0])).toMatchObject({ mode: 'cut', skipped: ['src/a.tif'], failed: {} });
        expect(notify.success).not.toHaveBeenCalled();
    });

    it('keeps an item that the server refused on the clipboard, with its message in the one report', async () => {
        clipboard.cut({ orgSlug: 'o', dsSlug: 'd', basePath: 'src' }, [item('src/c.tif'), item('src/b.tif')]);
        // c.tif came to dest meanwhile: no prompt, the Registry refuses the move
        dataset.moveObj.mockImplementation(async from => {
            if (from === 'src/c.tif') throw new ApiError("A file or folder named 'c.tif' already exists in this folder", 409);
            return {};
        });

        await paste();

        expect(dialogs.stack.value.some(d => d.component === PasteConflictDialog)).toBe(false);
        expect(clipboard.items.map(it => it.path)).toEqual(['src/c.tif']);
        const reports = dialogs.stack.value.filter(d => d.component === PasteResultDialog);
        expect(reports).toHaveLength(1);
        expect(propsOf(reports[0]).failed).toEqual({ 'src/c.tif': "A file or folder named 'c.tif' already exists in this folder" });
        expect(notify.error).not.toHaveBeenCalled();
    });
});

describe('Paste of a copy inside one dataset onto a name that exists', () => {
    it('keeps Overwrite All (the copy endpoint takes overwrite) and the clipboard', async () => {
        clipboard.copy({ orgSlug: 'o', dsSlug: 'd', basePath: 'src' }, [item('src/a.tif')]);

        const props = await pasteAnswering('overwrite');

        expect(props.keepBoth).toBeUndefined();
        expect(dataset.copyObj).toHaveBeenCalledExactlyOnceWith('src/a.tif', 'dest/a.tif', true);
        expect(clipboard.items.map(it => it.path)).toEqual(['src/a.tif']);
    });
});

describe('Paste twice in a row (Ctrl+V pressed again while the first paste is on its way)', () => {
    it('moves the items once, though the second paste comes before the first ends', async () => {
        let finish;
        dataset.list = vi.fn(async () => []);
        dataset.moveObj = vi.fn(() => new Promise(resolve => { finish = resolve; }));
        clipboard.cut({ orgSlug: 'o', dsSlug: 'd', basePath: 'src' }, [item('src/b.tif')]);

        const first = paste();
        await tick();
        const second = paste();
        await second;
        finish({});
        await first;

        expect(dataset.moveObj).toHaveBeenCalledTimes(1);
        expect(notify.success).toHaveBeenCalledTimes(1);
        expect(dialogs.stack.value).toHaveLength(0);
    });

    it('asks the conflicts once, and pastes again when the first paste is over', async () => {
        clipboard.copy({ orgSlug: 'o', dsSlug: 'd', basePath: 'src' }, [item('src/a.tif')]);

        const first = paste();
        await tick();
        await paste();
        expect(dialogs.stack.value).toHaveLength(1);
        propsOf(top()).onResolve('overwrite');
        await first;

        dataset.list = vi.fn(async () => []);
        await paste();
        expect(dataset.copyObj).toHaveBeenCalledTimes(2);
    });
});

describe('Paste of items that would land on one path', () => {
    const dir = path => ({ ...item(path), entry: { path, type: T.DIRECTORY, size: 0 } });

    it('refuses a transfer from another dataset of two items with one name, naming both, before anything is sent', async () => {
        dataset.list = vi.fn(async () => []);
        clipboard.cut({ orgSlug: 'o', dsSlug: 'other', basePath: '' }, [item('a/x.jpg'), item('b/X.jpg')]);

        await paste();

        expect(otherDataset.transferObj).not.toHaveBeenCalled();
        expect(notify.warn).toHaveBeenCalledTimes(1);
        expect(notify.warn.mock.calls[0][0]).toContain('a/x.jpg, b/X.jpg');
        expect(notify.success).not.toHaveBeenCalled();
        // Nothing moved: the clipboard keeps both
        expect(clipboard.items.map(it => it.path)).toEqual(['a/x.jpg', 'b/X.jpg']);
    });

    it('refuses a copy inside one dataset of two folders with one name', async () => {
        dataset.list = vi.fn(async () => []);
        clipboard.copy({ orgSlug: 'o', dsSlug: 'd', basePath: '' }, [dir('f1/images'), dir('f2/images')]);

        await paste();

        expect(dataset.copyObj).not.toHaveBeenCalled();
        expect(notify.warn.mock.calls[0][0]).toContain('f1/images, f2/images');
    });

    it('sends a folder once with what it holds: an item inside a selected folder is not sent on its own', async () => {
        dataset.list = vi.fn(async () => []);
        clipboard.cut({ orgSlug: 'o', dsSlug: 'other', basePath: '' }, [dir('a'), item('a/one.jpg'), item('b.jpg')]);

        await paste();

        expect(otherDataset.transferObj.mock.calls.map(c => [c[0], c[3]])).toEqual([['a', 'dest/a'], ['b.jpg', 'dest/b.jpg']]);
        // The moved folder takes its file off the clipboard too
        expect(clipboard.isEmpty).toBe(true);
    });
});

describe('Paste of a cut into another dataset', () => {
    const setLevel = level => { otherDataset.info = vi.fn(async () => [{ properties: { permissions: permissionsOfLevel(level) } }]); };

    // A cut pasted into another dataset removes the items from the one it was cut from: the right to delete there
    it.each([[0, false], [1, false], [2, true], [3, true]])('at level %i of the source dataset moves them: %s', async (level, moves) => {
        dataset.list = vi.fn(async () => []);
        setLevel(level);
        clipboard.cut({ orgSlug: 'o', dsSlug: 'other', basePath: '' }, [item('a.jpg')]);

        await paste();

        expect(otherDataset.transferObj).toHaveBeenCalledTimes(moves ? 1 : 0);
        if (moves) {
            // Sent with the source removed
            expect(otherDataset.transferObj.mock.calls[0][5]).toBe(false);
            expect(clipboard.isEmpty).toBe(true);
            expect(notify.warn).not.toHaveBeenCalled();
        } else {
            // Refused in words, before the conflicts are asked, and the clipboard keeps the cut
            expect(notify.warn).toHaveBeenCalledWith(CUT_NEEDS_DELETE_NOTICE, { summary: 'Paste' });
            expect(dialogs.stack.value).toHaveLength(0);
            expect(clipboard.items.map(it => it.path)).toEqual(['a.jpg']);
            expect(clipboard.mode).toBe('cut');
        }
    });

    it('reads the rights of the dataset the cut was taken from, not of the one the paste is in', async () => {
        dataset.list = vi.fn(async () => []);
        clipboard.cut({ orgSlug: 'o', dsSlug: 'other', basePath: '' }, [item('a.jpg')]);
        await paste();
        expect(otherDataset.info).toHaveBeenCalledTimes(1);
    });

    it('does not ask the rights for a cut inside one dataset, a move that needs no delete access, nor for a copy', async () => {
        dataset.list = vi.fn(async () => []);
        setLevel(0);
        clipboard.cut({ orgSlug: 'o', dsSlug: 'd', basePath: 'src' }, [item('src/a.jpg')]);
        await paste();
        expect(dataset.moveObj).toHaveBeenCalled();
        clipboard.copy({ orgSlug: 'o', dsSlug: 'other', basePath: '' }, [item('b.jpg')]);
        await paste();
        expect(otherDataset.transferObj.mock.calls.map(c => [c[0], c[5]])).toEqual([['b.jpg', true]]);
        expect(otherDataset.info).not.toHaveBeenCalled();
        expect(notify.warn).not.toHaveBeenCalled();
    });

    it('reports the failure to read the rights and sends nothing', async () => {
        dataset.list = vi.fn(async () => []);
        otherDataset.info = vi.fn(async () => { throw new Error('down'); });
        const showError = vi.fn();
        ({ paste } = useDatasetClipboard({ dataset, listing, dialogs, busy: ref(false), permissions: ref(permissionsOfLevel(1)), showError }));
        clipboard.cut({ orgSlug: 'o', dsSlug: 'other', basePath: '' }, [item('a.jpg')]);
        await paste();
        expect(showError).toHaveBeenCalledTimes(1);
        expect(otherDataset.transferObj).not.toHaveBeenCalled();
        expect(clipboard.items).toHaveLength(1);
    });
});

describe('Copy and cut of a nested dataset', () => {
    // A DroneDB entry with a plain path is a folder with a .ddb of its own: the Registry refuses to move or copy it
    const nested = { label: 'test', path: 'ddb://h/o/d/test', entry: { path: 'test', type: T.DRONEDB, size: 0 } };
    const root = { label: 'd', path: 'ddb://h/o/d', entry: { path: 'ddb://h/o/d', type: T.DRONEDB, size: 0 } };

    function useClipboard(level = 1) {
        return useDatasetClipboard({ dataset, listing, dialogs, busy: ref(false), permissions: ref(permissionsOfLevel(level)), showError: vi.fn() });
    }

    it('puts nothing on the clipboard, alone or with other files, and says why', () => {
        const { copy, cut } = useClipboard();
        for (const items of [[nested], [item('a.jpg'), nested]]) {
            copy(items);
            cut(items);
        }
        expect(clipboard.isEmpty).toBe(true);
        expect(notify.warn).toHaveBeenCalledTimes(4);
        expect(notify.warn.mock.calls[0][0]).toMatch(/nested dataset cannot be renamed, moved or copied/);
    });

    it('leaves the dataset itself out, as before, and copies the files', () => {
        const { copy } = useClipboard();
        copy([root]);
        expect(clipboard.isEmpty).toBe(true);
        expect(notify.info).toHaveBeenCalledWith('No items selected', { summary: 'Copy' });
        copy([root, item('a.jpg')]);
        expect(clipboard.items.map(i => i.path)).toEqual(['a.jpg']);
    });
});

describe('Cut and paste follow the action each one is', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    function clipboardAt(level) {
        return useDatasetClipboard({ dataset, listing, dialogs, busy: ref(false), permissions: ref(permissionsOfLevel(level)), showError: vi.fn() });
    }

    it('cuts for a user who may move, and says there is no write access to one who may not, at each level', () => {
        for (const level of [0, 1, 2, 3]) {
            clipboard.clear?.();
            notify.warn.mockClear();
            clipboardAt(level).cut([item('a.jpg')]);
            expect(clipboard.isEmpty, `level ${level}`).toBe(level === 0);
            expect(notify.warn.mock.calls.length, `level ${level}`).toBe(level === 0 ? 1 : 0);
        }
    });

    it('pastes a cut inside the dataset for a user who may move, and a copy for a user who may upload, at each level', async () => {
        dataset.list = vi.fn(async () => []);
        for (const level of [0, 1, 2, 3]) {
            dataset.moveObj.mockClear();
            dataset.copyObj.mockClear();
            clipboard.cut({ orgSlug: 'o', dsSlug: 'd', basePath: 'src' }, [item('src/a.jpg')]);
            await clipboardAt(level).paste();
            expect(dataset.moveObj.mock.calls.length, `cut at level ${level}`).toBe(level === 0 ? 0 : 1);
            clipboard.copy({ orgSlug: 'o', dsSlug: 'd', basePath: 'src' }, [item('src/b.jpg')]);
            await clipboardAt(level).paste();
            expect(dataset.copyObj.mock.calls.length, `copy at level ${level}`).toBe(level === 0 ? 0 : 1);
        }
    });

    it('asks the matrix for entry.move on a cut and entry.upload on anything else', async () => {
        const asked = [];
        // Level 1 has both rights: what is recorded is which action each step names
        vi.spyOn(permissions, 'can').mockImplementation((action, p) => { asked.push(action); return actualCan(action, p); });
        dataset.list = vi.fn(async () => []);
        const { cut, paste: pasteIt } = clipboardAt(1);
        cut([item('src/a.jpg')]);
        clipboard.cut({ orgSlug: 'o', dsSlug: 'd', basePath: 'src' }, [item('src/a.jpg')]);
        await pasteIt();
        clipboard.copy({ orgSlug: 'o', dsSlug: 'd', basePath: 'src' }, [item('src/b.jpg')]);
        await pasteIt();
        expect(asked).toEqual(['entry.move', 'entry.move', 'entry.upload']);
    });
});
