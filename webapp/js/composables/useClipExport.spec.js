/**
 * useClipExport: what the Registry is sent (the clip boxes and the clip method as the viewer has them at the submit), what the
 * dialog is told (accepted, or why not), and what the status and the messages say while the task runs and when it ends.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { effectScope, ref } from 'vue';
import { permissionsOfLevel } from '@/libs/datasetPermissions';
import { useDatasetSessionStore } from '@/stores/datasetSession';

const runHeavyTask = vi.fn();
const heavyTasks = ref({});
vi.mock('@/composables/useHeavyTask', () => ({ useHeavyTask: () => ({ runHeavyTask, heavyTasks }) }));
const cancelHeavyTask = vi.fn();
vi.mock('@/composables/useHeavyTaskCancel', () => ({ useHeavyTaskCancel: () => ({ cancelHeavyTask, cancelling: ref(false) }) }));
const readable = vi.hoisted(() => ({ value: true }));
vi.mock('@/libs/tasks/taskMonitor', () => ({ default: { listReadable: vi.fn(() => Promise.resolve(readable.value)) } }));
const offered = vi.hoisted(() => ({ tools: ['pointcloud-clip-export', 'pointcloud-clip'] }));
vi.mock('@/libs/tasks/taskTools', () => ({ taskToolOffered: id => offered.tools.includes(id) }));
vi.mock('@/libs/notify', () => ({ notify: { success: vi.fn(), error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
const startFileDownload = vi.fn();
vi.mock('@/libs/download', () => ({ startFileDownload: (...args) => startFileDownload(...args) }));

const { useClipExport } = await import('./useClipExport');
const { notify } = await import('@/libs/notify');

class BoxVolume {}
const box = (elements) => Object.assign(new BoxVolume(), { clip: true, matrixWorld: { elements }, updateMatrixWorld() {} });
// 4 x 5 x 6 at (10, 20, 30), not turned
const IDENTITY_BOX = [4, 0, 0, 0, 0, 5, 0, 0, 0, 0, 6, 0, 10, 20, 30, 1];
const BOX_PARAMS = { center: [10, 20, 30], axes: [[4, 0, 0], [0, 5, 0], [0, 0, 6]] };

const dataset = { taskResultUrl: id => `/orgs/o/ds/d/tasks/${id}/result` };

let scope;
let viewer;
let exporter;
let finish;
let fail;

function start({ level = 1, tools } = {}) {
    if (tools) offered.tools = tools;
    scope = effectScope();
    scope.run(() => {
        exporter = useClipExport({
            dataset: () => dataset, entry: () => ({ path: 'scans/site.copc.laz' }), permissions: () => permissionsOfLevel(level),
            viewer: () => viewer, srs: () => null, dialogs: {}
        });
    });
}

beforeEach(() => {
    globalThis.Potree = { BoxVolume, ClipMethod: { INSIDE_ANY: 0, INSIDE_ALL: 1 } };
    viewer = { clipMethod: 0, scene: { volumes: [box(IDENTITY_BOX), Object.assign(new BoxVolume(), { clip: false })] } };
    heavyTasks.value = {};
    offered.tools = ['pointcloud-clip-export', 'pointcloud-clip'];
    readable.value = true;
    // The Registry accepts the submit (the task is queued) and the test ends the task
    runHeavyTask.mockImplementation((_dataset, _tool, options) => {
        heavyTasks.value = { t1: { taskId: 't1', toolId: 'x', state: 'Enqueued' } };
        options.onSubmitted({ taskId: 't1' });
        return new Promise((resolve, reject) => { finish = resolve; fail = reject; });
    });
});
afterEach(() => {
    scope?.stop();
    delete globalThis.Potree;
    vi.clearAllMocks();
});

const submitDownload = (over = {}) => exporter.submit({ target: 'download', keep: 'inside', name: 'a.laz', ...over });
const submitDataset = (over = {}) => exporter.submit({ target: 'dataset', keep: 'outside', name: 'a.laz', output: 'clips/a.laz', ...over });

// The controls read the session of the dataset (a share link leaves some of them out)
beforeEach(() => setActivePinia(createPinia()));

describe('the targets', () => {
    it.each([
        ['an editor, on a server with both tools', 1, undefined, ['download', 'dataset']],
        ['a reader', 0, undefined, ['download']],
        ['an editor, on a server without the download tool', 1, ['pointcloud-clip'], ['dataset']],
        ['a reader, on a server without the download tool', 0, ['pointcloud-clip'], []]
    ])('are those of %s', (_name, level, tools, expected) => {
        start({ level, tools });
        expect(exporter.targets.value).toEqual(expected);
    });

    it('have no download for the visitor of a share link that hides the download buttons, once the root entry says so', () => {
        start({ level: 0 });
        expect(exporter.targets.value).toEqual(['download']);
        useDatasetSessionStore().setRootEntry({ path: 'x', properties: { sharedLink: { hideDownloads: true, expiresAt: null } } });
        expect(exporter.targets.value).toEqual([]);
    });
});

describe('the submit', () => {
    it('sends the clip boxes and the clip method the viewer has at that moment, for the source, with no force', async () => {
        start();
        viewer.clipMethod = 1;
        viewer.scene.volumes.push(box([1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 3, 0, 7, 8, 9, 1]));
        await submitDownload();
        const [, toolId, options] = runHeavyTask.mock.calls[0];
        expect(toolId).toBe('pointcloud-clip-export');
        expect(options).toMatchObject({ path: 'scans/site.copc.laz', notify: false });
        expect(options.force).toBeUndefined();
        expect(options.params).toEqual({
            path: 'scans/site.copc.laz', keep: 'inside', match: 'all', fileName: 'a.laz',
            boxes: [BOX_PARAMS, { center: [7, 8, 9], axes: [[1, 0, 0], [0, 2, 0], [0, 0, 3]] }]
        });
    });

    it('of a file in the dataset is the other tool, with the path of the file and whether it replaces one', async () => {
        start();
        await submitDataset({ overwrite: true });
        const [, toolId, options] = runHeavyTask.mock.calls[0];
        expect(toolId).toBe('pointcloud-clip');
        expect(options.params).toEqual({ path: 'scans/site.copc.laz', keep: 'outside', match: 'any', boxes: [BOX_PARAMS], output: 'clips/a.laz', overwrite: true });
    });

    it('resolves with nothing once the Registry accepted it: the task is in the status and the export is running', async () => {
        start();
        expect(await submitDownload()).toBeNull();
        expect(exporter.running.value).toBe(true);
        expect(exporter.task.value).toMatchObject({ taskId: 't1', state: 'Enqueued' });
    });

    it('resolves with the refusal when the Registry refused it: nothing in the status, and the export is not running', async () => {
        start();
        const refusal = Object.assign(new Error('The dataset is busy'), { status: 409 });
        runHeavyTask.mockRejectedValue(refusal);
        expect(await submitDataset()).toBe(refusal);
        expect(exporter.running.value).toBe(false);
        expect(exporter.task.value).toBeNull();
        expect(exporter.error.value).toBe('');
    });

    it('is refused while an export of the viewer runs, and asks the Registry nothing', async () => {
        start();
        await submitDownload();
        const refusal = await submitDownload();
        expect(refusal.message).toBe('An export is running');
        expect(runHeavyTask).toHaveBeenCalledTimes(1);
    });
});

describe('the end of the task', () => {
    it('of a download starts the file by a link and says so with the name of the file; the status closes', async () => {
        start();
        await submitDownload({ name: 'site_clip.laz' });
        finish({ taskId: 't1' });
        await vi.waitFor(() => expect(exporter.running.value).toBe(false));
        expect(startFileDownload).toHaveBeenCalledWith('/orgs/o/ds/d/tasks/t1/result', 'site_clip.laz');
        expect(notify.success).toHaveBeenCalledWith('site_clip.laz', { summary: 'Export ready' });
        expect(exporter.task.value).toBeNull();
    });

    it('of a file in the dataset says where it was saved, and downloads nothing', async () => {
        start();
        await submitDataset({ output: 'clips/site_clip.laz' });
        finish({ taskId: 't1' });
        await vi.waitFor(() => expect(exporter.running.value).toBe(false));
        expect(startFileDownload).not.toHaveBeenCalled();
        expect(notify.success).toHaveBeenCalledWith('Saved in the dataset: clips/site_clip.laz', { summary: 'Export ready' });
    });

    it('that failed stays in the status with its reason until it is dismissed, and the next export is possible meanwhile', async () => {
        start();
        await submitDownload();
        heavyTasks.value = { t1: { taskId: 't1', state: 'Failed', error: 'No point of the cloud matches the clip volumes.' } };
        fail(Object.assign(new Error('x'), { task: heavyTasks.value.t1 }));
        await vi.waitFor(() => expect(exporter.running.value).toBe(false));
        expect(exporter.task.value).toMatchObject({ state: 'Failed', error: 'No point of the cloud matches the clip volumes.' });
        expect(notify.success).not.toHaveBeenCalled();
        exporter.dismiss();
        expect(exporter.task.value).toBeNull();
    });

    it('that failed is forgotten when another export starts', async () => {
        start();
        await submitDownload();
        heavyTasks.value = { t1: { taskId: 't1', state: 'Failed', error: 'x' } };
        fail(Object.assign(new Error('x'), { task: heavyTasks.value.t1 }));
        await vi.waitFor(() => expect(exporter.running.value).toBe(false));
        runHeavyTask.mockImplementation(() => new Promise(() => {}));
        void submitDownload();
        expect(exporter.task.value).toBeNull();
    });

    it('that was cancelled leaves the status', async () => {
        start();
        await submitDataset();
        heavyTasks.value = { t1: { taskId: 't1', state: 'Deleted' } };
        fail(Object.assign(new Error('Task Deleted'), { task: heavyTasks.value.t1 }));
        await vi.waitFor(() => expect(exporter.running.value).toBe(false));
        expect(exporter.task.value).toBeNull();
        expect(notify.success).not.toHaveBeenCalled();
    });

    it('whose poll failed says why in the status, with no task to blame', async () => {
        start();
        await submitDownload();
        fail(new Error('The connection was lost'));
        await vi.waitFor(() => expect(exporter.running.value).toBe(false));
        expect(exporter.error.value).toBe('The connection was lost');
        exporter.dismiss();
        expect(exporter.error.value).toBe('');
    });
});

describe('the sentence that says to keep the page open', () => {
    it.each([
        ['a user who cannot read the tasks, for a download', false, submitDownload, 'Keep this page open until the download starts.'],
        ['a user who can read the tasks', true, submitDownload, ''],
        ['a user who cannot read the tasks, for a file in the dataset', false, submitDataset, '']
    ])('is said to %s: "%s"', async (_name, mayRead, submit, note) => {
        readable.value = mayRead;
        start();
        await submit();
        await vi.waitFor(() => expect(exporter.keepOpenNote.value).toBe(note));
    });

    it('is not said once the download has been made', async () => {
        readable.value = false;
        start();
        await submitDownload();
        await vi.waitFor(() => expect(exporter.keepOpenNote.value).not.toBe(''));
        finish({ taskId: 't1' });
        await vi.waitFor(() => expect(exporter.keepOpenNote.value).toBe(''));
    });
});

describe('Cancel', () => {
    it('asks through the shared question, naming the export', () => {
        start();
        const entry = { taskId: 't1', toolId: 'pointcloud-clip' };
        exporter.cancel(entry);
        expect(cancelHeavyTask).toHaveBeenCalledWith(entry, 'Export clipped points');
    });
});
