/**
 * Import from URL on the dataset page: the dialog can be closed while the file downloads. The page then waits, through the
 * store of the app, for that task: when it succeeds the folder in view is read again (as when the dialog stays open),
 * when it fails or is cancelled the folder is left alone (the app's notice says so), and the wait goes with the page.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ref, effectScope } from 'vue';
import { useDatasetActions } from './useDatasetActions';
import taskMonitor, { URL_IMPORT_KIND } from '@/libs/tasks/taskMonitor';

vi.mock('@/composables/useNotify', () => ({ useNotify: () => ({ success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock('@/features/dataset/dialogs/SettingsDialog.vue', () => ({ default: {} }));
vi.mock('@/features/dataset/ShareEmbed.vue', () => ({ default: {} }));

let listing;
let dialogs;
let scope;

function openImport() {
    const dataset = { org: 'org', ds: 'ds', baseApi: '/orgs/org/ds/ds' };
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

describe('Import from URL of the dataset page', () => {
    let before;
    beforeEach(() => { before = waiting(); });
    afterEach(() => scope?.stop());

    it('reads the folder again when the import ends well after its dialog was closed', () => {
        const { dataset, props } = openImport();
        props.onClose('background', { taskId: 'u1', folder: 'docs' });
        expect(listing.reload).not.toHaveBeenCalled();

        tell(ended(dataset, 'Succeeded'));

        expect(listing.reload).toHaveBeenCalledTimes(1);
        expect(listing.reload).toHaveBeenCalledWith('docs');
        // Once: the wait is over
        tell(ended(dataset, 'Succeeded'));
        expect(listing.reload).toHaveBeenCalledTimes(1);
        expect(waiting()).toBe(before);
    });

    it('leaves the folder alone when the import failed or was cancelled, and stops waiting', () => {
        const { dataset, props } = openImport();
        props.onClose('background', { taskId: 'u1', folder: '' });
        tell(ended(dataset, 'Failed', { error: 'The server answered 404' }));
        expect(listing.reload).not.toHaveBeenCalled();
        expect(waiting()).toBe(before);
    });

    it('waits for its own task only', () => {
        const { dataset, props } = openImport();
        props.onClose('background', { taskId: 'u1', folder: 'docs' });
        tell(ended(dataset, 'Succeeded', { taskId: 'other' }));
        tell({ ...ended(dataset, 'Succeeded'), kind: 'rescanning' });
        expect(listing.reload).not.toHaveBeenCalled();
        expect(waiting()).toBe(before + 1);
    });

    it('stops waiting when the page goes away', () => {
        const { dataset, props } = openImport();
        props.onClose('background', { taskId: 'u1', folder: 'docs' });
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

    it('waits for nothing when the dialog closes with no import', () => {
        const { props } = openImport();
        props.onClose('close');
        expect(listing.reload).not.toHaveBeenCalled();
        expect(waiting()).toBe(before);
    });
});
