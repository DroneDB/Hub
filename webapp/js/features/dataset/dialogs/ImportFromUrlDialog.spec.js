/**
 * ImportFromUrlDialog: the import-file task is tracked in the dialog, and its dataset may be deleted
 * while the dialog waits. The dialog then stops waiting and shows the reason.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { effectScope } from 'vue';
import { useHeavyTask } from '@/composables/useHeavyTask';
import { ApiError } from '@/libs/ddb/apiError';
import taskMonitor, { URL_IMPORT_KIND } from '@/libs/tasks/taskMonitor';
import { notify } from '@/libs/notify';

const { default: ImportFromUrlDialog } = await import('./ImportFromUrlDialog.vue');
const { runImport, phaseLabel } = ImportFromUrlDialog.methods;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('ImportFromUrlDialog, a dataset deleted while the import runs', () => {
    it('stops the progress and shows "The dataset was deleted." when the task list answers 404 after Processing', async () => {
        let deleted = false;
        const dataset = {
            baseApi: '/orgs/org1/ds/url-import',
            importFromUrl: vi.fn(async () => ({ taskId: 't1' })),
            getTasks: vi.fn(async () => {
                if (deleted) throw new ApiError('Not found', 404);
                return [{ taskId: 't1', toolId: 'import-file', state: 'Processing', progressPercent: 50, phaseMessage: 'downloading' }];
            }),
            getTaskLog: vi.fn(async () => ({ lines: [], cursor: 0 })),
            getTask: vi.fn(async () => { throw new ApiError('Not found', 404); })
        };
        const scope = effectScope();
        const { trackHeavyTask } = /** @type {ReturnType<typeof useHeavyTask>} */ (scope.run(() => useHeavyTask()));
        const vm = {
            canImport: true, importing: false, importDone: false, importProgress: 0, importStatus: '', errorMessage: null,
            url: 'https://example.com/a.tif', fileName: '', folder: '', overwrite: false, username: '', password: '',
            verifyResult: null, dataset, trackHeavyTask, $emit: vi.fn()
        };
        vm.phaseLabel = phaseLabel.bind(vm);

        const run = runImport.call(vm);
        await vi.advanceTimersByTimeAsync(0);
        expect(vm.importing).toBe(true);
        expect(vm.importProgress).toBe(50);

        deleted = true;
        await vi.advanceTimersByTimeAsync(20000);
        await run;

        expect(vm.importing).toBe(false);
        expect(vm.importDone).toBe(false);
        expect(vm.errorMessage).toBe('The dataset was deleted.');
        expect(vm.$emit).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
        scope.stop();
    });
});

// ---- Closed while the import runs ----------------------------------------------------

describe('ImportFromUrlDialog closed while the import runs', () => {
    const SLOW = { taskId: 't1', toolId: 'import-file', state: 'Processing', progressPercent: 7, phaseMessage: 'downloading' };

    async function mountDialog({ submit = async () => ({ taskId: 't1' }), folder = 'docs' } = {}) {
        const { mount } = await import('@vue/test-utils');
        const PrimeVue = (await import('primevue/config')).default;
        const state = { tasks: [SLOW] };
        const dataset = {
            baseApi: '/orgs/org1/ds/files',
            importFromUrl: vi.fn(submit),
            getTasks: vi.fn(async () => state.tasks),
            getTaskLog: vi.fn(async () => ({ lines: [], cursor: 0 })),
            getTask: vi.fn(async () => ({ error: null, artifact: null }))
        };
        const w = mount(ImportFromUrlDialog, {
            props: { dataset, initialUrl: 'https://example.com/a.tif', initialFolder: folder },
            global: { plugins: [PrimeVue], stubs: { Window: { template: '<div><slot /><slot name="footer" /></div>' }, FolderPicker: true } }
        });
        return { w, dataset, state };
    }

    beforeEach(() => vi.spyOn(taskMonitor, 'trackBusy'));
    afterEach(() => vi.restoreAllMocks());

    it('hands the running task to the store of the app and closes with the task and the folder', async () => {
        const { w, dataset } = await mountDialog();
        w.vm.runImport();
        await vi.advanceTimersByTimeAsync(0);
        expect(w.vm.importing).toBe(true);

        w.vm.close();

        expect(taskMonitor.trackBusy).toHaveBeenCalledWith(dataset, 't1', URL_IMPORT_KIND);
        const [[id, handOver]] = w.emitted('close');
        expect(id).toBe('background');
        expect(handOver.folder).toBe('docs');
        expect(await handOver.taskId).toBe('t1');
        w.unmount();
        expect(taskMonitor.trackBusy).toHaveBeenCalledTimes(1);
    });

    it('hands the task over when the page takes the dialog away without closing it', async () => {
        const { w, dataset } = await mountDialog();
        w.vm.runImport();
        await vi.advanceTimersByTimeAsync(0);

        w.unmount();

        expect(taskMonitor.trackBusy).toHaveBeenCalledWith(dataset, 't1', URL_IMPORT_KIND);
    });

    it('hands the task over when the dialog was closed before the Registry answered the submit, and tells the page its id first', async () => {
        let answer;
        const { w, dataset } = await mountDialog({ submit: () => new Promise(resolve => { answer = resolve; }) });
        w.vm.runImport();
        await vi.advanceTimersByTimeAsync(0);
        w.vm.close();
        expect(taskMonitor.trackBusy).not.toHaveBeenCalled();
        // The page is told to wait in the background, for a task whose id comes with the answer of the submit
        const [[id, handOver]] = w.emitted('close');
        expect(id).toBe('background');
        expect(handOver.folder).toBe('docs');

        answer({ taskId: 't1' });
        await vi.advanceTimersByTimeAsync(0);

        expect(await handOver.taskId).toBe('t1');
        expect(taskMonitor.trackBusy).toHaveBeenCalledWith(dataset, 't1', URL_IMPORT_KIND);
        expect(w.emitted('close')).toHaveLength(1);
    });

    it('tells the page there is no task when the submit of a closed dialog fails', async () => {
        let refuse;
        const { w } = await mountDialog({ submit: () => new Promise((_resolve, reject) => { refuse = reject; }) });
        w.vm.runImport();
        await vi.advanceTimersByTimeAsync(0);
        w.vm.close();
        const [[, handOver]] = w.emitted('close');
        refuse(new Error('Bad URL'));
        expect(await handOver.taskId).toBeNull();
        expect(taskMonitor.trackBusy).not.toHaveBeenCalled();
    });

    it('tells through the app why the submit of a closed dialog failed, once, with the text the dialog would show', async () => {
        const error = vi.spyOn(notify, 'error').mockImplementation(() => {});
        let refuse;
        const { w } = await mountDialog({ submit: () => new Promise((_resolve, reject) => { refuse = reject; }) });
        w.vm.runImport();
        await vi.advanceTimersByTimeAsync(0);
        w.vm.close();
        const message = 'The organization has reached its limit of running tasks';
        refuse(new ApiError(message, 429));
        await vi.advanceTimersByTimeAsync(0);

        expect(error).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledWith(message, expect.objectContaining({ summary: 'Import failed' }));
        expect(w.vm.errorMessage).toBe(message);
        w.unmount();
    });

    it('tells nothing through the app when the submit fails while the dialog is open: the dialog shows it', async () => {
        const error = vi.spyOn(notify, 'error').mockImplementation(() => {});
        const { w } = await mountDialog({ submit: async () => { throw new Error('Bad URL'); } });
        await w.vm.runImport();
        expect(w.vm.errorMessage).toBe('Bad URL');
        expect(error).not.toHaveBeenCalled();
        w.unmount();
    });

    it('tells nothing through the app when the task of a closed dialog fails: the store that follows it does', async () => {
        const error = vi.spyOn(notify, 'error').mockImplementation(() => {});
        // The store is not run here: the failure reaches the dialog's own wait for the task
        taskMonitor.trackBusy.mockImplementation(() => {});
        // A task of its own: what the app's task store knows of a task stays for the next tests
        const { w, state } = await mountDialog({ submit: async () => ({ taskId: 't2' }) });
        state.tasks = [{ ...SLOW, taskId: 't2' }];
        w.vm.runImport();
        await vi.advanceTimersByTimeAsync(0);
        w.vm.close();
        state.tasks = [{ ...SLOW, taskId: 't2', state: 'Failed', error: 'The server answered 404' }];
        await vi.advanceTimersByTimeAsync(20000);
        expect(error).not.toHaveBeenCalled();
        w.unmount();
    });

    it('does not hand a task over while the dialog waits for it, and reports the import done as before', async () => {
        const { w, state } = await mountDialog();
        w.vm.runImport();
        await vi.advanceTimersByTimeAsync(0);
        expect(w.vm.importProgress).toBe(7);

        state.tasks = [{ ...SLOW, state: 'Succeeded', progressPercent: 100 }];
        await vi.advanceTimersByTimeAsync(5000);

        expect(w.emitted('close')).toEqual([['imported', { folder: 'docs' }]]);
        w.unmount();
        expect(taskMonitor.trackBusy).not.toHaveBeenCalled();
    });

    it('hands nothing over when it is closed with no import running', async () => {
        const { w } = await mountDialog();
        w.vm.close();
        expect(w.emitted('close')).toEqual([['close']]);
        expect(taskMonitor.trackBusy).not.toHaveBeenCalled();
    });

    it('hands nothing over after the import failed in the dialog', async () => {
        const { w, state } = await mountDialog();
        w.vm.runImport();
        await vi.advanceTimersByTimeAsync(0);
        state.tasks = [{ ...SLOW, state: 'Failed', error: 'The server answered 404' }];
        await vi.advanceTimersByTimeAsync(20000);
        expect(w.vm.errorMessage).toBe('The server answered 404');

        w.vm.close();
        expect(w.emitted('close')).toEqual([['close']]);
        expect(taskMonitor.trackBusy).not.toHaveBeenCalled();
    });
});
