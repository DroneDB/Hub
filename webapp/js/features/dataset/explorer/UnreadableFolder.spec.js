/**
 * A folder whose listing the server refused (the user lost access to it while browsing) is shown by both file lists
 * as a folder that cannot be read, not as an empty one: no Upload, no Import, no hint to drop files, and a drop of
 * files, a toolbar action that writes into the folder or a paste starts nothing, at every level of access.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { createPinia, setActivePinia } from 'pinia';
import { NO_PERMISSIONS, permissionsOfLevel } from '@/libs/datasetPermissions';
import { explorerTools } from '@/libs/dataset/explorerTools';
import { permissionsInFolder } from './folderPermissions';

vi.mock('@/libs/build/buildManager', () => ({
    default: { getBuildState: () => null, hasActiveBuild: () => false, on: vi.fn(), off: vi.fn() },
    BUILD_STATES: {}
}));
vi.mock('@/libs/build/buildHelpers', () => ({
    isBuildableFile: () => false, hasActiveBuild: () => false, canBuildFile: () => false, isFileBuilt: vi.fn(), buildFile: vi.fn(), isBuildComplete: () => false,
    isBuildLoading: () => false, getBuildBadge: () => null, getBuildBadgeTooltip: () => ''
}));
const dropped = vi.hoisted(() => ({ files: [] }));
vi.mock('@/libs/dragDropUtils', async importOriginal => ({ ...(await importOriginal()), getFilesFromDrop: vi.fn(async () => dropped.files) }));

const DatasetExplorer = (await import('./DatasetExplorer.vue')).default;
const TableView = (await import('./TableView.vue')).default;

const stubs = { ContextMenu: true, Toolbar: true, PathBreadcrumb: true };
let w;
let datasetDrop;
beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    setActivePinia(createPinia());
    datasetDrop = { move: vi.fn(), upload: vi.fn() };
    dropped.files = [{ name: 'a.jpg' }];
});
afterEach(() => { w?.unmount(); vi.restoreAllMocks(); });

const mountView = (view, props) => mount(view, {
    props: { files: [], dataset: { org: 'o', ds: 'd' }, ...props },
    attachTo: document.body,
    global: { plugins: [PrimeVue], provide: { datasetDrop }, stubs }
});

describe.each([['the grid', DatasetExplorer], ['the table', TableView]])('%s of a folder that cannot be read', (_, view) => {
    it.each([[0], [1], [2], [3]])('says so, with no Upload and no Import, at level %i', async level => {
        w = mountView(view, { permissions: permissionsOfLevel(level), unreadable: true });
        await flushPromises();

        expect(w.find('.empty-state h3').text()).toBe('This folder cannot be read');
        expect(w.text()).not.toContain('This folder is empty');
        expect(w.text()).not.toMatch(/Drop files|Upload|Import/);
        expect(w.find('.empty-state button').exists()).toBe(false);
    });

    it('says the folder is empty when the server listed it, whatever the user may do there', async () => {
        w = mountView(view, { permissions: permissionsOfLevel(1) });
        await flushPromises();
        expect(w.find('.empty-state h3').text()).toBe('This folder is empty');
    });

    it('starts no upload when files are dropped on it', async () => {
        w = mountView(view, { permissions: permissionsOfLevel(1), unreadable: true });
        await flushPromises();
        await w.find('[data-file-list]').trigger('drop', { dataTransfer: { types: ['Files'], files: dropped.files } });
        await flushPromises();

        expect(datasetDrop.upload).not.toHaveBeenCalled();
    });

    it('starts an upload for the same drop on a folder that can be read (the drop reaches the upload)', async () => {
        w = mountView(view, { permissions: permissionsOfLevel(1) });
        await flushPromises();
        await w.find('[data-file-list]').trigger('drop', { dataTransfer: { types: ['Files'], files: dropped.files } });
        await flushPromises();

        expect(datasetDrop.upload).toHaveBeenCalledTimes(1);
    });
});

describe('the actions of a folder that cannot be read', () => {
    const ids = permissions => explorerTools({ permissions, getSelectedEntries: () => [], getFiles: () => [], dataset: {}, emit: vi.fn(), selectAll: vi.fn(), viewMode: 'grid' }).map(t => t.id);

    it('has no New folder and no Upload in the toolbar', () => {
        const writer = permissionsOfLevel(2);
        expect(ids(writer)).toEqual(expect.arrayContaining(['upload', 'new-folder']));
        expect(ids(permissionsInFolder(writer, true))).not.toEqual(expect.arrayContaining(['upload']));
        expect(ids(permissionsInFolder(writer, true))).not.toContain('new-folder');
    });

    it('keeps the permissions of the dataset for a folder that can be read, and none for one that cannot', () => {
        const writer = permissionsOfLevel(2);
        expect(permissionsInFolder(writer, false)).toBe(writer);
        expect(permissionsInFolder(writer, true)).toBe(NO_PERMISSIONS);
    });
});
