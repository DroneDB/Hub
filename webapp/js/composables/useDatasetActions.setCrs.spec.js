/**
 * Set Coordinate System from the dataset page: one CAD drawing opens the dialog of its .prj; rasters (one or a selection) open the
 * dialog of the task `set-raster-crs`, whose submit resolves when the Registry took the task, rejects with its refusal, and shows
 * the entries again when the task ends, ended well or not.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref } from 'vue';
import ddb from 'ddb';
import { useDatasetActions } from './useDatasetActions';

const notify = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
const runHeavyTask = vi.hoisted(() => vi.fn());
vi.mock('@/composables/useNotify', () => ({ useNotify: () => notify }));
vi.mock('@/composables/useHeavyTask', () => ({ useHeavyTask: () => ({ runHeavyTask }) }));
vi.mock('@/libs/build/buildManager', () => ({ default: { startPolling: vi.fn() } }));
vi.mock('@/features/dataset/dialogs/SettingsDialog.vue', () => ({ default: {} }));
vi.mock('@/features/dataset/ShareEmbed.vue', () => ({ default: {} }));

const T = ddb.entry.type;
const file = (path, type = T.IMAGE) => ({ path: `ddb://h/org/ds/${path}`, label: path.split('/').pop(), entry: { path, type, size: 1 } });

let dialogs;
let listing;
let refresh;
let actions;

beforeEach(() => {
    vi.clearAllMocks();
    dialogs = { open: vi.fn() };
    listing = { files: ref([]), addEntry: vi.fn().mockResolvedValue(undefined) };
    refresh = vi.fn();
    actions = useDatasetActions({
        dataset: { org: 'org', ds: 'ds' }, listing, dialogs, busy: ref(false), route: { org: 'org', ds: 'ds' }, openItem: vi.fn(), refresh
    });
});

describe('the dialog that Set Coordinate System opens', () => {
    it('is the one of the .prj for one CAD drawing, given as an item or as a selection of one', () => {
        const drawing = file('plan.dxf', T.VECTOR);
        actions.setCrs(drawing);
        actions.setCrs([drawing]);
        expect(dialogs.open).toHaveBeenCalledTimes(2);
        for (const [, props] of dialogs.open.mock.calls) expect(props).toMatchObject({ file: drawing });
        // Once the .prj is written, the folder is read again
        dialogs.open.mock.calls[0][1].onClose('set', { prjPath: 'plan.prj' });
        expect(notify.success).toHaveBeenCalledWith('plan.prj written: the drawing is rebuilt with it', expect.anything());
        expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('is the one of the rasters for one raster or a selection of them', () => {
        const items = [file('a.tif'), file('b.tif')];
        actions.setCrs(items);
        actions.setCrs(items[0]);
        expect(dialogs.open.mock.calls[0][1]).toMatchObject({ items, dataset: { org: 'org' }, submit: expect.any(Function) });
        expect(dialogs.open.mock.calls[1][1]).toMatchObject({ items: [items[0]] });
    });

    it('is none for nothing', () => {
        actions.setCrs(null);
        actions.setCrs([]);
        expect(dialogs.open).not.toHaveBeenCalled();
    });
});

describe('the task of the rasters', () => {
    const submitOf = () => {
        actions.setCrs([file('a.tif'), file('sub/b.tif')]);
        return dialogs.open.mock.calls[0][1].submit;
    };

    it('is submitted with the paths and the text; the dialog is let go when the Registry took it, and the entries show again at its end', async () => {
        let end;
        runHeavyTask.mockImplementation((ds, tool, options) => new Promise(resolve => {
            options.onSubmitted({ taskId: 't1' });
            end = () => resolve({ taskId: 't1', state: 'Succeeded' });
        }));
        await submitOf()(['a.tif', 'sub/b.tif'], 'EPSG:2193');
        const [, tool, options] = runHeavyTask.mock.calls[0];
        expect(tool).toBe('set-raster-crs');
        expect(options).toMatchObject({ params: { paths: ['a.tif', 'sub/b.tif'], crs: 'EPSG:2193' }, notify: false });
        expect(notify.info).toHaveBeenCalledWith('Setting the coordinate system of 2 files...', expect.anything());
        expect(listing.addEntry).not.toHaveBeenCalled();

        end();
        await vi.waitFor(() => expect(listing.addEntry.mock.calls.map(c => c[0])).toEqual(['a.tif', 'sub/b.tif']));
        expect(notify.success).toHaveBeenCalledWith('The coordinate system of 2 files is set: the files are built again', expect.anything());
    });

    it('is refused for the dialog to show, and shows no entry again', async () => {
        const refused = Object.assign(new Error('Another task changes a.tif.'), { status: 409 });
        runHeavyTask.mockRejectedValue(refused);
        await expect(submitOf()(['a.tif'], 'EPSG:2193')).rejects.toBe(refused);
        expect(notify.error).not.toHaveBeenCalled();
        expect(listing.addEntry).not.toHaveBeenCalled();
    });

    // The files before the failed or cancelled one have changed: the entries show again in both cases
    it.each([
        ['says why it failed', { state: 'Failed' }, 1],
        ['says nothing of a failure when the user cancelled it (the cancel says it)', { state: 'Deleted', cancelledBy: 'admin' }, 0]
    ])('%s after it was taken, and shows the entries again', async (_, task, errors) => {
        runHeavyTask.mockImplementation(async (ds, tool, options) => {
            options.onSubmitted({ taskId: 't1' });
            throw Object.assign(new Error('b.tif: the file changed while it was written'), { task });
        });
        await submitOf()(['a.tif', 'sub/b.tif'], 'EPSG:2193');
        await vi.waitFor(() => expect(listing.addEntry).toHaveBeenCalledTimes(2));
        expect(notify.error).toHaveBeenCalledTimes(errors);
        if (errors) expect(notify.error).toHaveBeenCalledWith('b.tif: the file changed while it was written', expect.objectContaining({ summary: 'Set Coordinate System failed' }));
        expect(notify.success).not.toHaveBeenCalled();
    });
});
