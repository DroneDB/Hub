/**
 * The detail panel with several items selected: the summary of the selection, not the
 * properties of the last-clicked file, the shared actions of the registry (Download, Delete) and Deselect in its header.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { createPinia, setActivePinia } from 'pinia';
import ddb from 'ddb';
import { can, permissionsOfLevel } from '@/libs/datasetPermissions';

vi.mock('@/libs/build/buildManager', () => ({
    default: { getBuildState: () => null, hasActiveBuild: () => false, on: vi.fn(), off: vi.fn() },
    BUILD_STATES: {}
}));
vi.mock('@/libs/build/buildHelpers', () => ({
    isBuildableFile: () => false, hasActiveBuild: () => false, canBuildFile: () => false, isFileBuilt: vi.fn(), buildFile: vi.fn(), isBuildComplete: () => false
}));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: { isLoggedIn: () => true, features: { get: () => false, value: () => null } } }));

const DetailPanel = (await import('./DetailPanel.vue')).default;
const { useDatasetSessionStore } = await import('@/stores/datasetSession');

const MB = 1048576;
const T = ddb.entry.type;
const file = (name, type, size) => ({ label: name, path: `ddb://h/o/d/${name}`, icon: 'fa-solid fa-file', entry: { path: name, type, size, mtime: 1, hash: 'h', meta: {}, properties: {} } });
const four = [file('a.jpg', T.IMAGE, 2 * MB), file('b.jpg', T.IMAGE, 3 * MB), file('c.tif', T.GEORASTER, 4 * MB), file('notes.md', T.MARKDOWN, 0.3 * MB)];

// The user is a Read/Write/Delete member unless a case says otherwise
function mountPanel(props) {
    return mount(DetailPanel, { props: { dataset: { org: 'o', ds: 'd' }, permissions: permissionsOfLevel(2), ...props }, global: { plugins: [PrimeVue] } });
}
const button = (w, label) => w.findAll('button').find(b => b.text() === label);

beforeEach(() => {
    setActivePinia(createPinia());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('DetailPanel with several items selected', () => {
    it('shows "4 items selected" with the total size, the types and the names, not one file', async () => {
        const w = mountPanel({ file: four[3], selection: four });
        await flushPromises();
        expect(w.find('[aria-label="Selection"]').exists()).toBe(true);
        expect(w.find('.detail-title').text()).toBe('4 items selected');
        expect(w.find('.selection-size').text()).toBe('Total size: 9.3 MB');
        expect(w.text()).toContain('Image (2), GeoRaster (1), Markdown (1)');
        expect(w.findAll('.selection-names li').map(li => li.text())).toEqual(['a.jpg', 'b.jpg', 'c.tif', 'notes.md']);
        // Not the properties of the last clicked file
        expect(w.find('[aria-label="File details"]').exists()).toBe(false);
        expect(w.find('.properties-section').exists()).toBe(false);
    });

    it('lists the first names and "and N more"', async () => {
        const many = Array.from({ length: 8 }, (_, i) => file(`f${i}.jpg`, T.IMAGE, MB));
        const w = mountPanel({ file: many[0], selection: many });
        expect(w.findAll('.selection-names li').map(li => li.text())).toEqual(['f0.jpg', 'f1.jpg', 'f2.jpg', 'f3.jpg', 'f4.jpg', 'and 3 more']);
        expect(w.find('.detail-title').text()).toBe('8 items selected');
    });

    it('says that the size does not count the content of folders', async () => {
        const folder = file('newdir', T.DIRECTORY, 0);
        const w = mountPanel({ file: folder, selection: [folder, four[0]] });
        expect(w.find('.selection-note').text()).toBe('The size does not count what is inside the folders.');
        expect(mountPanel({ file: four[0], selection: four }).find('.selection-note').exists()).toBe(false);
    });

    it('has the registry\'s Download and Delete, which ask the page, and Deselect in the header, for one file too', async () => {
        const w = mountPanel({ file: four[0], selection: four });
        expect(w.findAll('.selection-summary .action-buttons button').map(b => b.text())).toEqual(['Download', 'Delete']);
        await button(w, 'Download').trigger('click');
        expect(w.emitted('downloadItems')[0][0]).toEqual(four);
        await button(w, 'Delete').trigger('click');
        expect(w.emitted('deleteSelecteditems')).toHaveLength(1);
        await w.find('.detail-header .detail-deselect').trigger('click');
        expect(w.emitted('selectAll')).toEqual([[false]]);

        const one = mountPanel({ file: four[0], selection: [four[0]] });
        await one.find('.detail-header .detail-deselect').trigger('click');
        expect(one.emitted('selectAll')).toEqual([[false]]);
        // a file shown with nothing selected (the tree opened it): nothing to deselect
        expect(mountPanel({ file: four[0], selection: [] }).find('.detail-deselect').exists()).toBe(false);
    });

    it.each([[0, 'Read Only'], [1, 'Read/Write'], [2, 'Read/Write/Delete'], [3, 'Admin']])('has Delete at level %s (%s) exactly when the user may delete', async level => {
        const w = mountPanel({ file: four[0], selection: four, permissions: permissionsOfLevel(level) });
        expect(button(w, 'Download')).toBeDefined();
        expect(button(w, 'Delete') !== undefined).toBe(can('entry.delete', permissionsOfLevel(level)));
        expect(button(w, 'Delete') !== undefined).toBe(level >= 2);
    });

    it('has no Delete without permissions', async () => {
        const w = mountPanel({ file: four[0], selection: four, permissions: undefined });
        expect(button(w, 'Delete')).toBeUndefined();
    });

    it('closes from its header, and follows the live selection down to one file', async () => {
        const w = mountPanel({ file: four[0], selection: four });
        await w.find('button[aria-label="Close"]').trigger('click');
        expect(w.emitted('close')).toHaveLength(1);
        await w.setProps({ selection: [four[0]] });
        expect(w.find('[aria-label="Selection"]').exists()).toBe(false);
        expect(w.find('[aria-label="File details"]').exists()).toBe(true);
    });

    it('shows the one file as before when one item is selected', async () => {
        const w = mountPanel({ file: four[0], selection: [four[0]] });
        await flushPromises();
        expect(w.find('[aria-label="File details"]').exists()).toBe(true);
        expect(w.find('[aria-label="Selection"]').exists()).toBe(false);
    });
});

describe('DetailPanel for the visitor of a share link that hides the download buttons', () => {
    const through = () => useDatasetSessionStore().setRootEntry({ path: 'x', properties: { sharedLink: { hideDownloads: true, expiresAt: null } } });

    it('has no Share/Embed on a file, and Open stays', async () => {
        const w = mountPanel({ file: four[0], selection: [four[0]], permissions: permissionsOfLevel(0) });
        expect(button(w, 'Share/Embed')).toBeDefined();
        through();
        await flushPromises();
        expect(button(w, 'Share/Embed')).toBeUndefined();
        expect(w.find('.actions-section button').exists()).toBe(true);
    });

    it('leaves no empty section of actions for several items', async () => {
        const w = mountPanel({ file: four[0], selection: four, permissions: permissionsOfLevel(0) });
        expect(button(w, 'Download')).toBeDefined();
        through();
        await flushPromises();
        expect(w.find('.actions-section').exists()).toBe(false);
    });
});

describe('DetailPanel header', () => {
    it('is one line: the icon, the name of the file with its end always shown, a small Close with no border', async () => {
        const long = file('DJI_20231014153042_0123_V_georeferenced_final.tif', T.GEORASTER, MB);
        const w = mountPanel({ file: long, selection: [long] });
        await flushPromises();
        const title = w.find('.detail-header h3');
        expect(title.text()).toBe('DJI_20231014153042_0123_V_georeferenced_final.tif');
        expect(title.find('.truncated-name').attributes('title')).toBe('DJI_20231014153042_0123_V_georeferenced_final.tif');
        expect(title.find('.truncated-name-end').text()).toBe('_final.tif');
        expect(title.find('i.fa-file').attributes('aria-hidden')).toBe('true');
        const close = w.find('.detail-header button[aria-label="Close"]');
        expect(close.classes()).toEqual(expect.arrayContaining(['p-button-text', 'p-button-rounded', 'p-button-sm']));
        expect(close.classes()).not.toContain('p-button-outlined');
        await close.trigger('click');
        expect(w.emitted('close')).toHaveLength(1);
    });
});

describe('DetailPanel with nothing selected: the folder on show', () => {
    const entryOf = (path, type) => ({ label: path, path: `ddb://h/o/d/${path}`, entry: { path, type, size: 0 } });
    const terra = [{ ...entryOf('terra_obj/metadata.xml', T.GENERIC), modelSet: { folder: 'terra_obj', blocks: [], built: true } },
        entryOf('terra_obj/Block0', T.DIRECTORY), entryOf('terra_obj/Block1', T.DIRECTORY)];

    it('opens a model in blocks as one model from its folder, for a reader too', async () => {
        for (const level of [0, 2]) {
            const w = mountPanel({ folder: { path: 'terra_obj', name: 'terra_obj', items: terra }, permissions: permissionsOfLevel(level) });
            await button(w, 'Open complete 3D model').trigger('click');
            expect(w.emitted('openModelSet')).toEqual([['terra_obj']]);
        }
    });

    it('offers it in no other folder, nor for a metadata.xml that placed no blocks', () => {
        const w = mountPanel({ folder: { path: 'photos', name: 'photos', items: [entryOf('photos/metadata.xml', T.GENERIC), entryOf('photos/sub', T.DIRECTORY)] } });
        expect(button(w, 'Open complete 3D model')).toBeUndefined();
    });
});
