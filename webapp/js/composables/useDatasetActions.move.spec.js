/**
 * A drag move offers Undo: the toast of the move carries an Undo action that moves the item back to the
 * path it came from. A rename carries none. A move onto a name that exists is refused by the Registry (409): it says
 * that the name is taken and offers no Undo. An Undo whose old path holds an entry again is refused and moves nothing.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref } from 'vue';
import ddb from 'ddb';
import { useDialogs } from './useDialogs';
import { useDatasetActions } from './useDatasetActions';
import { ApiError } from '@/libs/ddb/apiError';
import { syntheticFolderItem } from '@/libs/dragDropUtils';

const notify = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock('@/composables/useNotify', () => ({ useNotify: () => notify }));
vi.mock('@/features/dataset/dialogs/SettingsDialog.vue', () => ({ default: {} }));
vi.mock('@/features/dataset/ShareEmbed.vue', () => ({ default: {} }));

const T = ddb.entry.type;
const item = (path, type) => ({ label: path.split('/').pop(), path: `ddb://h/o/d/${path}`, entry: { path, type, size: 1 } });

let dataset;
let listing;
let actions;
let dialogs;
/** The Alert of the page's showError, as the dialog host would render it */
const alertProps = () => { const { props } = dialogs.stack.value[0]; return typeof props === 'function' ? props() : props; };

beforeEach(() => {
    Object.values(notify).forEach(fn => fn.mockClear());
    dataset = {
        org: 'o', ds: 'd',
        remoteUri: path => `ddb://h/o/d/${path}`,
        moveObj: vi.fn(async (from, to) => ({ path: to, type: T.GENERIC, size: 1 })),
        // The server's listing of a folder: empty, every path is free
        list: vi.fn(async () => [])
    };
    // The root is on show
    listing = {
        removed: vi.fn(), rereadFolders: vi.fn(async () => {}), added: vi.fn(), drop: vi.fn(), files: ref([]), currentPath: ref(''), inView: path => !path.includes('/')
    };
    dialogs = useDialogs();
    actions = useDatasetActions({
        dataset, listing, dialogs, busy: ref(false), canWrite: ref(true), route: { org: 'o', ds: 'd' }, openItem: vi.fn(), refresh: vi.fn()
    });
});

describe('Undo of a drag move', () => {
    it('moves notes.txt into folder x and offers Undo in the toast, which moves it back', async () => {
        await actions.move(item('notes.txt', T.GENERIC), item('x', T.DIRECTORY));

        expect(dataset.moveObj).toHaveBeenCalledWith('notes.txt', 'x/notes.txt');
        expect(notify.success).toHaveBeenCalledTimes(1);
        const [text, options] = notify.success.mock.calls[0];
        expect(text).toBe('File moved successfully');
        expect(options.summary).toBe('Moved');
        expect(options.action.label).toBe('Undo');

        await options.action.run();

        expect(dataset.moveObj).toHaveBeenLastCalledWith('x/notes.txt', 'notes.txt');
        // The list: the item left the root, came to x, and is back at the root
        expect(listing.removed.mock.calls).toEqual([[['notes.txt']], [['x/notes.txt']]]);
        expect(listing.added.mock.calls[1][0][0].entry.path).toBe('notes.txt');
        // Undo says so, and offers no Undo of its own
        expect(notify.success).toHaveBeenCalledTimes(2);
        expect(notify.success.mock.calls[1]).toEqual(['The move was undone', { summary: 'Moved' }]);
    });

    // The notice names what was moved: a folder is not a file
    it('says that a folder was moved when a folder is dragged, and offers its Undo too', async () => {
        dataset.moveObj.mockImplementation(async (from, to) => ({ path: to, type: T.DIRECTORY, size: 0 }));
        await actions.move(item('photos', T.DIRECTORY), item('x', T.DIRECTORY));

        expect(dataset.moveObj).toHaveBeenCalledWith('photos', 'x/photos');
        const [text, options] = notify.success.mock.calls[0];
        expect(text).toBe('Folder moved successfully');
        expect(options.action.label).toBe('Undo');
        await options.action.run();
        expect(dataset.moveObj).toHaveBeenLastCalledWith('x/photos', 'photos');
        expect(notify.success.mock.calls[1]).toEqual(['The move was undone', { summary: 'Moved' }]);
    });

    it('brings the item to its new path before it leaves the old one, so a list that shows it alone is never empty', async () => {
        await actions.move(item('notes.txt', T.GENERIC), item('x', T.DIRECTORY));

        expect(listing.added.mock.calls[0][0][0].entry.path).toBe('x/notes.txt');
        expect(listing.removed).toHaveBeenCalledWith(['notes.txt']);
        expect(listing.added.mock.invocationCallOrder[0]).toBeLessThan(listing.removed.mock.invocationCallOrder[0]);
    });

    it('names the failure of an Undo that the server refuses, and leaves the item where it is', async () => {
        await actions.move(item('notes.txt', T.GENERIC), item('x', T.DIRECTORY));
        const { action } = notify.success.mock.calls[0][1];
        dataset.moveObj.mockRejectedValueOnce(new Error('A file with that name exists'));

        await action.run();

        // The failure is the page's Alert (showError), titled for the Undo
        expect(alertProps()).toMatchObject({ title: 'Undo move', message: 'A file with that name exists' });
        expect(listing.added).toHaveBeenCalledTimes(1);
    });

    // The Registry refuses a move onto a name that exists (no replace, so no extra listing is asked first)
    it('says that the name is taken when the server refuses the move with 409, offers no Undo and moves nothing', async () => {
        dataset.moveObj.mockRejectedValueOnce(new ApiError("A file or folder named 'Notes.TXT' already exists in this folder", 409, { conflictPath: 'x/Notes.TXT' }));

        await actions.move(item('notes.txt', T.GENERIC), item('x', T.DIRECTORY));

        expect(dataset.list).not.toHaveBeenCalled();
        expect(dataset.moveObj).toHaveBeenCalledExactlyOnceWith('notes.txt', 'x/notes.txt');
        expect(alertProps()).toMatchObject({ title: 'Name already taken', message: "A file or folder named 'Notes.TXT' already exists in this folder" });
        expect(notify.success).not.toHaveBeenCalled();
        expect(listing.removed).not.toHaveBeenCalled();
        expect(listing.added).not.toHaveBeenCalled();
    });

    it('refuses an Undo when the old path holds an entry again, and moves nothing', async () => {
        await actions.move(item('notes.txt', T.GENERIC), item('x', T.DIRECTORY));
        const { action } = notify.success.mock.calls[0][1];
        // Another notes.txt came to the root meanwhile
        dataset.list.mockResolvedValueOnce([{ path: 'notes.txt', type: T.GENERIC, size: 9 }]);

        await action.run();

        expect(dataset.list).toHaveBeenLastCalledWith(undefined);
        expect(dataset.moveObj).toHaveBeenCalledTimes(1);
        expect(notify.warn).toHaveBeenCalledWith('Cannot undo: notes.txt exists again', { summary: 'Undo move' });
        expect(listing.added).toHaveBeenCalledTimes(1);
        expect(notify.success).toHaveBeenCalledTimes(1);
    });

    it('offers no Undo for a move that failed', async () => {
        dataset.moveObj.mockRejectedValueOnce(new Error('No'));
        await actions.move(item('a.txt', T.GENERIC), item('x', T.DIRECTORY));
        expect(notify.success).not.toHaveBeenCalled();
        expect(alertProps()).toMatchObject({ title: 'Move file', message: 'No' });
    });
});

describe('A drag move and the nested datasets', () => {
    // A DroneDB entry with a plain path is a folder with a .ddb of its own. The Registry refuses to move it; files are moved
    // into it as into a folder. Only the dataset itself is the root
    const nested = item('test', T.DRONEDB);
    const root = { path: 'ddb://h/o/d', entry: { path: 'ddb://h/o/d', type: T.DRONEDB } };

    it('does not move a nested dataset, and says why', async () => {
        await actions.move(nested, item('x', T.DIRECTORY));
        expect(dataset.moveObj).not.toHaveBeenCalled();
        expect(notify.warn.mock.calls[0][0]).toMatch(/nested dataset cannot be renamed, moved or copied/);
    });

    it('moves a file dropped on a nested dataset into its path, as into a folder, at any depth', async () => {
        await actions.move(item('notes.txt', T.GENERIC), nested);
        await actions.move(item('y/b.txt', T.GENERIC), item('x/test', T.DRONEDB));
        expect(dataset.moveObj.mock.calls).toEqual([['notes.txt', 'test/notes.txt'], ['y/b.txt', 'x/test/b.txt']]);
        expect(notify.warn).not.toHaveBeenCalled();
    });

    it('moves a file dropped on the empty area of the opened nested dataset, or of a folder in it, to the same place', async () => {
        await actions.move(item('notes.txt', T.GENERIC), syntheticFolderItem('test'));
        await actions.move(item('y/b.txt', T.GENERIC), syntheticFolderItem('test/sub'));
        expect(dataset.moveObj.mock.calls).toEqual([['notes.txt', 'test/notes.txt'], ['y/b.txt', 'test/sub/b.txt']]);
        expect(notify.warn).not.toHaveBeenCalled();
    });

    it('moves nothing when the file is in the nested dataset already', async () => {
        await actions.move(item('test/notes.txt', T.GENERIC), nested);
        expect(dataset.moveObj).not.toHaveBeenCalled();
        expect(notify.info).toHaveBeenCalledWith('Item is already in this folder', { summary: 'Move' });
    });

    it('still moves a file to the root when the dataset itself is the target, with an address or with no path', async () => {
        await actions.move(item('x/notes.txt', T.GENERIC), root);
        await actions.move(item('y/b.txt', T.GENERIC), { entry: { path: '', type: T.DRONEDB } });
        expect(dataset.moveObj.mock.calls).toEqual([['x/notes.txt', 'notes.txt'], ['y/b.txt', 'b.txt']]);
        expect(notify.warn).not.toHaveBeenCalled();
    });

    it('does not move the dataset itself', async () => {
        await actions.move(root, item('x', T.DIRECTORY));
        expect(dataset.moveObj).not.toHaveBeenCalled();
        expect(notify.warn.mock.calls[0][0]).toBe('Cannot move dataset root');
    });
});
