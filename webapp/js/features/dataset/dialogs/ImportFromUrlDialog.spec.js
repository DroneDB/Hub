/**
 * ImportFromUrlDialog: the import-file task is tracked in the dialog, and its dataset may be deleted
 * while the dialog waits. The dialog then stops waiting and shows the reason.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { effectScope } from 'vue';
import { useHeavyTask } from '@/composables/useHeavyTask';
import { ApiError } from '@/libs/ddb/apiError';
import taskMonitor, { URL_IMPORT_KIND } from '@/libs/tasks/taskMonitor';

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
        expect(w.emitted('close')).toEqual([['background', { taskId: 't1', folder: 'docs' }]]);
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

    it('hands the task over when the dialog was closed before the Registry answered the submit, and closes with nothing else', async () => {
        let answer;
        const { w, dataset } = await mountDialog({ submit: () => new Promise(resolve => { answer = resolve; }) });
        w.vm.runImport();
        await vi.advanceTimersByTimeAsync(0);
        w.vm.close();
        expect(taskMonitor.trackBusy).not.toHaveBeenCalled();
        expect(w.emitted('close')).toEqual([['close']]);

        answer({ taskId: 't1' });
        await vi.advanceTimersByTimeAsync(0);

        expect(taskMonitor.trackBusy).toHaveBeenCalledWith(dataset, 't1', URL_IMPORT_KIND);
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
