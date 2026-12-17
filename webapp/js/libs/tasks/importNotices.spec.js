/**
 * The toast of a background import that ends: the store of the app tracks the import after the
 * dialog is closed with "Run in background", and a finished task gives "Import complete" with a link to the dataset; a failed
 * one gives "Import failed" with the task error, and the link only while the dataset still exists.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import taskMonitor, { URL_IMPORT_KIND } from './taskMonitor';
import { startImportNotices, noticeImportEnded, noticeUrlImportEnded } from './importNotices';
import { setToastService } from '@/libs/notify';
import { ApiError } from '@/libs/ddb/apiError';
import { useTaskActions } from '@/composables/useTaskActions';

let seq = 0;
let add;
let open;
let stop;

const importTask = over => ({ taskId: 'imp1', toolId: 'import-dataset', state: 'Processing', progressPercent: 40, ...over });

function datasetWith(list) {
    seq += 1;
    const dataset = { org: 'org', ds: `imported-${seq}`, baseApi: `/orgs/org/ds/imported-${seq}`, getTasks: vi.fn(async () => list.tasks) };
    return dataset;
}
const toast = n => add.mock.calls[n][0];

beforeEach(() => {
    add = vi.fn();
    open = vi.fn();
    setToastService({ add, remove: vi.fn() });
    stop = startImportNotices(open);
});
afterEach(() => {
    stop();
    setToastService(null);
});

describe('the notice of an import that ended', () => {
    it('keeps tracking after the dialog is gone, and says "Import complete" with a link to the dataset when the task succeeds', async () => {
        const list = { tasks: [importTask()] };
        const dataset = datasetWith(list);
        // The dialog started it and closed with "Run in background": nothing but the store holds the task now
        taskMonitor.trackBusy(dataset, 'imp1', 'importing');
        await vi.waitFor(() => expect(taskMonitor.getBusy(dataset)).toMatchObject({ kind: 'importing', taskId: 'imp1' }));
        expect(add).not.toHaveBeenCalled();

        list.tasks = [importTask({ state: 'Succeeded', progressPercent: 100 })];
        await taskMonitor.forceRefresh(dataset);

        expect(add).toHaveBeenCalledTimes(1);
        expect(toast(0)).toMatchObject({
            severity: 'success', summary: 'Import complete', detail: `Dataset "${dataset.ds}" imported successfully`
        });
        expect(toast(0).data.action.label).toBe('Open dataset');
        toast(0).data.action.run();
        expect(open).toHaveBeenCalledWith(dataset);
    });

    it('says "Import failed" with the task error and the link when the dataset still exists (an import into an existing dataset)', async () => {
        const list = { tasks: [importTask()] };
        const dataset = datasetWith(list);
        taskMonitor.trackBusy(dataset, 'imp1', 'importing');
        await vi.waitFor(() => expect(taskMonitor.isLoaded(dataset)).toBe(true));

        list.tasks = [importTask({ state: 'Failed', error: 'The file is not a ZIP, TAR, 7z or RAR archive' })];
        await taskMonitor.forceRefresh(dataset);

        expect(add).toHaveBeenCalledTimes(1);
        expect(toast(0)).toMatchObject({
            severity: 'error', summary: 'Import failed', detail: `${dataset.ds}: The file is not a ZIP, TAR, 7z or RAR archive`
        });
        expect(toast(0).data.action.label).toBe('Open dataset');
    });

    it('has no link when the failed import deleted the dataset that it created', async () => {
        const list = { tasks: [importTask()] };
        const dataset = datasetWith(list);
        taskMonitor.trackBusy(dataset, 'imp1', 'importing');
        await vi.waitFor(() => expect(taskMonitor.isLoaded(dataset)).toBe(true));
        // The last list had the task running; then the rollback deleted the dataset: its task list is a 404
        dataset.getTasks.mockRejectedValue(new ApiError('not found', 404));
        await taskMonitor.forceRefresh(dataset);

        expect(add).toHaveBeenCalledTimes(1);
        expect(toast(0)).toMatchObject({ severity: 'error', summary: 'Import failed', detail: `${dataset.ds}: The dataset was deleted.` });
        expect(toast(0)).not.toHaveProperty('data');
    });

    it('says the task error also when the dataset is gone, and "cancelled" for a cancelled import', () => {
        const dataset = { org: 'org', ds: 'x' };
        noticeImportEnded({ dataset, task: { state: 'Failed', error: 'Out of disk space' }, gone: true }, open);
        expect(toast(0)).toMatchObject({ summary: 'Import failed', detail: 'x: Out of disk space' });
        expect(toast(0)).not.toHaveProperty('data');

        noticeImportEnded({ dataset, task: { state: 'Failed' }, gone: false }, open);
        expect(toast(1).detail).toBe('x: The task failed.');

        noticeImportEnded({ dataset, task: { state: 'Deleted' }, gone: true }, open);
        expect(toast(2)).toMatchObject({ severity: 'info', summary: 'Import cancelled', detail: 'Import of "x" was cancelled' });
    });

    it.each(['Waiting', 'Created', 'Scheduled', 'Awaiting', 'Indexing', 'Reused', 'Processing', 'Enqueued', 'SomeNewState'])(
        'says an import last seen %s whose dataset went failed, not cancelled: "cancelled" is for a deleted task only', state => {
            const dataset = { org: 'org', ds: 'x' };
            noticeImportEnded({ dataset, task: { state }, gone: true }, open);
            expect(toast(0)).toMatchObject({ severity: 'error', summary: 'Import failed', detail: 'x: The dataset was deleted.' });

            noticeUrlImportEnded({ dataset, task: { state, toolId: 'import-file', targetLabel: 'a.tif' }, gone: true });
            expect(toast(1)).toMatchObject({ severity: 'error', summary: 'Import failed', detail: 'a.tif: The dataset was deleted.' });
        });

    it('says a file imported from a URL whose task was deleted was cancelled', () => {
        noticeUrlImportEnded({ dataset: { org: 'org', ds: 'x' }, task: { state: 'Deleted', toolId: 'import-file', targetLabel: 'a.tif' }, gone: false });
        expect(toast(0)).toMatchObject({ severity: 'info', summary: 'Import cancelled', detail: 'Import of a.tif was cancelled' });
    });

    it('says nothing when a rescan ends: only imports have a notice', async () => {
        const list = { tasks: [importTask({ taskId: 'r1', toolId: 'rescan-index' })] };
        const dataset = datasetWith(list);
        taskMonitor.trackBusy(dataset, 'r1', 'rescanning');
        await vi.waitFor(() => expect(taskMonitor.isLoaded(dataset)).toBe(true));
        list.tasks = [importTask({ taskId: 'r1', toolId: 'rescan-index', state: 'Succeeded' })];
        await taskMonitor.forceRefresh(dataset);
        expect(add).not.toHaveBeenCalled();
    });

    // The dataset page shows the busy dataset: its event stream told the task deleted while the cancel request was on its
    // way, so the store told the end first; then the cancel follows the task (followCancelled tracks it again) and the
    // list says Deleted once more. One "Import cancelled", not two
    it('says "Import cancelled" once when the cancel follows a task whose end the store has told already', async () => {
        const list = { tasks: [importTask()] };
        const dataset = datasetWith(list);
        taskMonitor.trackBusy(dataset, 'imp1', 'importing');
        await vi.waitFor(() => expect(taskMonitor.getBusy(dataset)).toMatchObject({ taskId: 'imp1' }));

        list.tasks = [importTask({ state: 'Deleted' })];
        await taskMonitor.forceRefresh(dataset);
        expect(add).toHaveBeenCalledTimes(1);
        expect(toast(0)).toMatchObject({ severity: 'info', summary: 'Import cancelled' });

        expect(taskMonitor.followCancelled(dataset, { taskId: 'imp1', toolId: 'import-dataset' })).toBe(true);
        await taskMonitor.forceRefresh(dataset);
        await vi.waitFor(() => expect(dataset.getTasks.mock.calls.length).toBeGreaterThanOrEqual(3));
        await taskMonitor.forceRefresh(dataset);
        expect(add).toHaveBeenCalledTimes(1);
        taskMonitor.forgetBusy(dataset);
    });

    it('tells the end of another task of the same dataset, and the same task id of another dataset', () => {
        const dataset = { org: 'org', ds: 'x', baseApi: '/orgs/org/ds/x' };
        const other = { org: 'org', ds: 'y', baseApi: '/orgs/org/ds/y' };
        const ended = (ds, taskId) => taskMonitor._listeners.importEnded.forEach(fn => fn({ dataset: ds, taskId, task: { taskId, state: 'Deleted' }, gone: false }));
        ended(dataset, 'a');
        ended(dataset, 'a');
        ended(dataset, 'b');
        ended(other, 'a');
        expect(add).toHaveBeenCalledTimes(3);
    });

    it('stops with the function that startImportNotices returned', async () => {
        stop();
        const list = { tasks: [importTask()] };
        const dataset = datasetWith(list);
        taskMonitor.trackBusy(dataset, 'imp1', 'importing');
        await vi.waitFor(() => expect(taskMonitor.isLoaded(dataset)).toBe(true));
        list.tasks = [importTask({ state: 'Succeeded' })];
        await taskMonitor.forceRefresh(dataset);
        expect(add).not.toHaveBeenCalled();
        stop = startImportNotices(open);
    });
});


// A file imported from a URL: its dialog was closed while it downloaded, and the store follows the task. Its end is told
// within the polling of a running task (2.5 s), well inside 5 s
describe('the notice of a file imported from a URL that ended after its dialog was closed', () => {
    const urlTask = over => ({ taskId: 'u1', toolId: 'import-file', state: 'Processing', progressPercent: 7, targetLabel: 'a.tif', ...over });

    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    // The page shows the dataset (its store started when the list was still empty), the user submitted the import, and
    // the dialog is closed while it downloads: the dialog hands the task to the store
    async function followed(list) {
        const dataset = datasetWith({ tasks: [] });
        dataset.getTasks.mockImplementation(async () => list.tasks);
        const tasks = list.tasks;
        list.tasks = [];
        taskMonitor.acquire(dataset);
        await vi.advanceTimersByTimeAsync(0);
        list.tasks = tasks;
        await taskMonitor.forceRefresh(dataset);
        taskMonitor.trackBusy(dataset, 'u1', URL_IMPORT_KIND);
        await vi.advanceTimersByTimeAsync(0);
        expect(taskMonitor.isLoaded(dataset)).toBe(true);
        expect(add).not.toHaveBeenCalled();
        return dataset;
    }

    it('says the file was imported within 5 s of the task ending', async () => {
        const list = { tasks: [urlTask()] };
        const dataset = await followed(list);
        // Not a busy dataset: nothing in the page or the list says it is busy
        expect(taskMonitor.getBusy(dataset)).toBeNull();

        list.tasks = [urlTask({ state: 'Succeeded', progressPercent: 100 })];
        await vi.advanceTimersByTimeAsync(5000);

        expect(add).toHaveBeenCalledTimes(1);
        expect(toast(0)).toMatchObject({ severity: 'success', summary: 'Import complete', detail: 'a.tif imported' });
    });

    it('says why a failed import failed', async () => {
        const list = { tasks: [urlTask()] };
        await followed(list);
        list.tasks = [urlTask({ state: 'Failed', error: 'The server answered 404' })];
        await vi.advanceTimersByTimeAsync(5000);

        expect(add).toHaveBeenCalledTimes(1);
        expect(toast(0)).toMatchObject({ severity: 'error', summary: 'Import failed', detail: 'a.tif: The server answered 404' });
    });

    it('says a cancelled import was cancelled, and tells it once', async () => {
        const list = { tasks: [urlTask()] };
        await followed(list);
        list.tasks = [urlTask({ state: 'Deleted' })];
        await vi.advanceTimersByTimeAsync(20000);

        expect(add).toHaveBeenCalledTimes(1);
        expect(toast(0)).toMatchObject({ severity: 'info', summary: 'Import cancelled' });
    });

    it('says "Import cancelled" alone when the user cancels it from the Tasks tab: no second "Task cancelled"', async () => {
        const list = { tasks: [urlTask()] };
        const dataset = await followed(list);
        dataset.cancelTask = vi.fn(async () => { list.tasks = [urlTask({ state: 'Deleted' })]; return { deleted: true }; });
        const actions = useTaskActions({
            datasetOf: () => dataset, deleteTask: vi.fn(), refresh: () => taskMonitor.forceRefresh(dataset),
            confirm: async () => true, toolTitle: () => 'Import from URL'
        });

        await actions.cancel(urlTask());
        await vi.advanceTimersByTimeAsync(5000);

        expect(add).toHaveBeenCalledTimes(1);
        expect(toast(0)).toMatchObject({ severity: 'info', summary: 'Import cancelled', detail: 'Import of a.tif was cancelled' });
    });

    it('keeps "Task cancelled" for an import from a URL that the store does not follow (its dialog is open elsewhere)', async () => {
        const list = { tasks: [urlTask()] };
        const dataset = datasetWith(list);
        dataset.cancelTask = vi.fn(async () => ({ deleted: true }));
        const actions = useTaskActions({
            datasetOf: () => dataset, deleteTask: vi.fn(), refresh: async () => {}, confirm: async () => true, toolTitle: () => 'Import from URL'
        });
        await actions.cancel(urlTask());
        expect(add).toHaveBeenCalledTimes(1);
        expect(toast(0)).toMatchObject({ summary: 'Task cancelled' });
    });

    it('says nothing for an import that nobody handed to the store (its dialog stayed open)', async () => {
        const list = { tasks: [urlTask()] };
        const dataset = datasetWith(list);
        taskMonitor.acquire(dataset);
        await vi.advanceTimersByTimeAsync(0);
        list.tasks = [urlTask({ state: 'Succeeded' })];
        await vi.advanceTimersByTimeAsync(5000);
        taskMonitor.release(dataset);
        expect(add).not.toHaveBeenCalled();
    });
});
