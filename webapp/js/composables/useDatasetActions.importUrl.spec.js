/**
 * Import from URL on the dataset page: the dialog can be closed while the file downloads. The page then waits, through the
 * store of the app, for that task: when it succeeds the folder in view is read again (as when the dialog stays open),
 * when it fails or is cancelled the folder is left alone (the app's notice says so), and the wait goes with the page.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { ref, effectScope } from 'vue';
import { useDatasetActions } from './useDatasetActions';
import taskMonitor, { URL_IMPORT_KIND } from '@/libs/tasks/taskMonitor';

vi.mock('@/composables/useNotify', () => ({ useNotify: () => ({ success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock('@/features/dataset/dialogs/SettingsDialog.vue', () => ({ default: {} }));
vi.mock('@/features/dataset/ShareEmbed.vue', () => ({ default: {} }));

let listing;
let dialogs;
let scope;

function openImport(over = {}) {
    const dataset = { org: 'org', ds: 'ds', baseApi: '/orgs/org/ds/ds', ...over };
    dialogs = { open: vi.fn() };
    listing = { files: ref([]), currentPath: ref('docs'), reload: vi.fn() };
    scope = effectScope();
    const actions = scope.run(() => useDatasetActions({
        dataset, listing, dialogs, busy: ref(false), canWrite: ref(true), route: { org: 'org', ds: 'ds' }, openItem: vi.fn(), refresh: vi.fn()
    }));
    actions.importFromUrl();
    const props = dialogs.open.mock.calls[0][1];
    return { dataset, props: typeof props === 'function' ? props() : props };
}

const ended = (dataset, state, over = {}) => ({ dataset, task: { taskId: 'u1', toolId: 'import-file', state, ...over }, gone: false, kind: URL_IMPORT_KIND });
// What the store tells when a tracked task ends
const tell = end => taskMonitor._listeners.busyEnded.forEach(handler => handler(end));
const waiting = () => (taskMonitor._listeners.busyEnded || []).length;
// What the dialog hands over: the promise of the id of the task
const handOver = (taskId, folder) => ({ taskId: Promise.resolve(taskId), folder });

describe('Import from URL of the dataset page', () => {
    let before;
    beforeEach(() => { before = waiting(); });
    afterEach(() => scope?.stop());

    it('reads the folder again when the import ends well after its dialog was closed', async () => {
        const { dataset, props } = openImport();
        props.onClose('background', handOver('u1', 'docs'));
        await flushPromises();
        expect(listing.reload).not.toHaveBeenCalled();

        tell(ended(dataset, 'Succeeded'));

        expect(listing.reload).toHaveBeenCalledTimes(1);
        expect(listing.reload).toHaveBeenCalledWith('docs');
        // Once: the wait is over
        tell(ended(dataset, 'Succeeded'));
        expect(listing.reload).toHaveBeenCalledTimes(1);
        expect(waiting()).toBe(before);
    });

    it('leaves the folder alone when the import failed or was cancelled, and stops waiting', async () => {
        const { dataset, props } = openImport();
        props.onClose('background', handOver('u1', ''));
        await flushPromises();
        tell(ended(dataset, 'Failed', { error: 'The server answered 404' }));
        expect(listing.reload).not.toHaveBeenCalled();
        expect(waiting()).toBe(before);
    });

    it('waits for its own task only', async () => {
        const { dataset, props } = openImport();
        props.onClose('background', handOver('u1', 'docs'));
        await flushPromises();
        tell(ended(dataset, 'Succeeded', { taskId: 'other' }));
        tell({ ...ended(dataset, 'Succeeded'), kind: 'rescanning' });
        expect(listing.reload).not.toHaveBeenCalled();
        expect(waiting()).toBe(before + 1);
    });

    it('stops waiting when the page goes away', async () => {
        const { dataset, props } = openImport();
        props.onClose('background', handOver('u1', 'docs'));
        await flushPromises();
        expect(waiting()).toBe(before + 1);
        scope.stop();
        expect(waiting()).toBe(before);
        tell(ended(dataset, 'Succeeded'));
        expect(listing.reload).not.toHaveBeenCalled();
    });

    it('reads the folder at once when the dialog stayed open and the import finished in it, and waits for nothing', () => {
        const { props } = openImport();
        props.onClose('imported', { folder: 'docs' });
        expect(listing.reload).toHaveBeenCalledWith('docs');
        expect(waiting()).toBe(before);
    });

    it('reads the folder again when the dialog was closed before the Registry answered the submit', async () => {
        const { dataset, props } = openImport();
        let answer;
        props.onClose('background', { taskId: new Promise(resolve => { answer = resolve; }), folder: 'docs' });
        expect(waiting()).toBe(before + 1);
        // The end of another import of a file from a URL, before the id of this one is known, is not this one's
        tell(ended(dataset, 'Succeeded', { taskId: 'other' }));
        expect(listing.reload).not.toHaveBeenCalled();

        answer('u1');
        await flushPromises();
        tell(ended(dataset, 'Succeeded'));
        expect(listing.reload).toHaveBeenCalledTimes(1);
        expect(listing.reload).toHaveBeenCalledWith('docs');
        expect(waiting()).toBe(before);
    });

    it('reads the folder again, with the real dialog and store, when the dialog is closed before the submit answered', async () => {
        const { mount } = await import('@vue/test-utils');
        const PrimeVue = (await import('primevue/config')).default;
        const { default: ImportFromUrlDialog } = await import('@/features/dataset/dialogs/ImportFromUrlDialog.vue');
        let answer;
        const { props } = openImport({
            importFromUrl: vi.fn(() => new Promise(resolve => { answer = resolve; })),
            // The import is so quick that the first list the store reads has it finished already
            getTasks: vi.fn(async () => [{ taskId: 'u1', toolId: 'import-file', state: 'Succeeded', targetLabel: 'a.tif' }])
        });
        const w = mount(ImportFromUrlDialog, {
            props: { ...props, initialUrl: 'https://example.com/a.tif' },
            global: { plugins: [PrimeVue], stubs: { Window: { template: '<div><slot /><slot name="footer" /></div>' }, FolderPicker: true } }
        });
        w.vm.runImport();
        await flushPromises();
        w.vm.close();
        w.unmount();

        answer({ taskId: 'u1' });
        await vi.waitFor(() => expect(listing.reload).toHaveBeenCalledWith('docs'));
        expect(listing.reload).toHaveBeenCalledTimes(1);
        expect(waiting()).toBe(before);
    });

    it('stops waiting when the submit of a dialog closed before its answer failed: there is no task', async () => {
        const { props } = openImport();
        let answer;
        props.onClose('background', { taskId: new Promise(resolve => { answer = resolve; }), folder: 'docs' });
        expect(waiting()).toBe(before + 1);
        answer(null);
        await flushPromises();
        expect(waiting()).toBe(before);
        expect(listing.reload).not.toHaveBeenCalled();
    });

    it('waits for nothing when the dialog closes with no import', () => {
        const { props } = openImport();
        props.onClose('close');
        expect(listing.reload).not.toHaveBeenCalled();
        expect(waiting()).toBe(before);
    });
});
