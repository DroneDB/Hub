/**
 * The dataset page: the detail panel follows the list (the column of a wide window, open: nothing selected, it shows
 * the folder), the page has a header with the name, the visibility and the
 * tagline of the dataset, and the README of the dataset shows under the files at its root.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils';
import { ref, h, defineComponent, onMounted, computed } from 'vue';
import PrimeVue from 'primevue/config';
import { createPinia, setActivePinia } from 'pinia';
import ddb from 'ddb';

const h_ = vi.hoisted(() => ({ dataset: null, listing: null, explorerAttrs: null, panelProps: null, actionsArgs: null, rootLabels: [], datasets: null }));

vi.mock('vue-router', () => ({ useRouter: () => ({ replace: vi.fn() }), useRoute: () => ({ params: { org: 'acme', ds: 'site' } }), onBeforeRouteLeave: vi.fn(), onBeforeRouteUpdate: vi.fn() }));
vi.mock('@/libs/api/sharedRegistry', () => ({
    default: {
        Organization: () => ({ Dataset: () => h_.dataset, readableInfo: () => Promise.resolve(h_.readableOrg === undefined ? { slug: 'acme' } : h_.readableOrg), datasets: (...args) => h_.datasets(...args) }),
        isLoggedIn: () => true,
        getUsername: () => 'u',
        features: { value: () => null, get: () => false }
    }
}));
vi.mock('@/libs/tasks/taskMonitor', () => ({ default: { on: vi.fn(), off: vi.fn(), listReadable: vi.fn(async () => true) }, datasetKey: ds => ds.baseApi }));
vi.mock('@/libs/build/buildManager', () => ({
    default: { registerDataset: vi.fn(), unregisterDataset: vi.fn(), loadBuilds: () => Promise.resolve() }
}));
vi.mock('@/composables/useDatasetListing', () => ({ useDatasetListing: () => h_.listing }));
vi.mock('@/composables/useDatasetActions', () => ({
    useDatasetActions: args => {
        h_.actionsArgs = args;
        return { showError: vi.fn(), confirmBuild: vi.fn(), move: vi.fn(), upload: vi.fn(), remove: vi.fn() };
    }
}));
vi.mock('@/composables/useDatasetClipboard', () => ({ useDatasetClipboard: () => ({}) }));
vi.mock('@/composables/useOpenItem', () => ({ useOpenItem: () => ({ openItem: vi.fn() }) }));
vi.mock('@/composables/useDatasetShortcuts', () => ({ useDatasetShortcuts: vi.fn() }));
vi.mock('@/composables/useBuildEvents', () => ({ useBuildEvents: () => ({ watchBuildEvents: vi.fn(), handleBuildStarted: vi.fn(), handleBuildError: vi.fn() }) }));
vi.mock('@/composables/useHeavyTask', () => ({ useHeavyTask: () => ({ runHeavyTask: vi.fn() }) }));
vi.mock('@/features/viewers/splat/useSplatDownloads', () => ({ useSplatDownloads: () => ({ download: vi.fn() }) }));
vi.mock('@/composables/useViewActions', () => ({ useViewActions: () => ({ rename: vi.fn(), remove: vi.fn() }) }));
vi.mock('@/features/viewers/map/DatasetMap.vue', () => ({ default: { render: () => null } }));
vi.mock('./TaskHistory.vue', () => ({ default: { render: () => null } }));

const { default: ViewDataset } = await import('./ViewDataset.vue');
const { useDatasetSessionStore } = await import('@/stores/datasetSession');
const { default: emitter } = await import('@/libs/eventBus');
const { notify } = await import('@/libs/notify');

const T = ddb.entry.type;
const item = (name, selected = true) => ({ label: name, path: `ddb://h/acme/site/${name}`, selected, entry: { path: name, type: T.IMAGE, size: 10 } });
const ROOT = {
    path: 'ddb://h/acme/site', type: T.DRONEDB, size: 42050000,
    properties: {
        entries: 16, readme: 'README.md', permissions: { canRead: true, canWrite: true },
        meta: {
            name: { id: 'a1', data: 'Brighton Beach', mtime: 1 }, tagline: { id: 'b2', data: 'Survey of the shore', mtime: 1 },
            visibility: { id: 'c3', data: 1, mtime: 1 }
        }
    }
};

const Explorer = defineComponent({ inheritAttrs: false, setup(_, { attrs }) { h_.explorerAttrs = attrs; return () => h('div', { class: 'explorer-stub' }); } });
const DetailPanel = defineComponent({ inheritAttrs: false, setup(_, { attrs }) { h_.panelProps = attrs; return () => h('div', { class: 'panel-stub' }); } });
const FileBrowser = defineComponent({
    props: { rootNodes: { type: Function, default: null } },
    setup(props) {
        onMounted(() => props.rootNodes?.());
        return () => h('div', { class: 'browser' });
    },
    methods: { setRootLabel(label) { h_.rootLabels.push(label); } }
});
const slots = { render() { return h('div', [this.$slots.first?.(), this.$slots.second?.(), this.$slots.explorer?.()]); } };
const nothing = { inheritAttrs: false, props: ['dataset', 'dialogs'], render: () => null };
const stubs = {
    FileBrowser, Panel: slots, TabSwitcher: slots, Message: nothing, Loader: nothing, RouterLink: RouterLinkStub,
    DialogHost: nothing, ClipboardPanel: nothing, DatasetLightbox: nothing, Explorer, TableView: Explorer, DetailPanel
};

/** A listing as the page's composable gives it: the selection is the files that are selected, removed drops them. */
function makeListing(files, currentPath = null) {
    const list = ref(files);
    return {
        files: list, currentPath: ref(currentPath), isLoading: ref(false), unreadable: ref(false), selected: computed(() => list.value.filter(f => f.selected)),
        addEntry: vi.fn(), uploaded: vi.fn(), reload: vi.fn(),
        removed: paths => { list.value = list.value.filter(f => !paths.includes(f.entry.path)); }
    };
}

let wrapper;
const README_ENTRY = { path: 'README.md', type: T.MARKDOWN ?? 8, size: 120, hash: 'h1', mtime: 1700000000 };
async function open({ root = ROOT, files = [], currentPath = null, readme = '# Hello\n\nSite notes.', readmeEntry = README_ENTRY } = {}) {
    h_.listing = makeListing(files, currentPath);
    h_.rootLabels = [];
    h_.datasets = vi.fn(() => Promise.resolve([{ slug: 'site', creationDate: '2026-03-04T10:30:15Z' }]));
    h_.dataset = {
        baseApi: 'acme/site', info: vi.fn(() => Promise.resolve([root])), listOne: vi.fn(() => Promise.resolve(readmeEntry)), metaGet: vi.fn(() => Promise.resolve([])),
        getFileContents: vi.fn(() => (readme instanceof Error ? Promise.reject(readme) : Promise.resolve(readme))), downloadUrl: vi.fn(path => `/dl/${path}`)
    };
    document.body.insertAdjacentHTML('beforeend', '<div id="app"></div>');
    wrapper = mount(ViewDataset, { global: { stubs, plugins: [createPinia(), PrimeVue] } });
    await flushPromises();
}

beforeEach(() => {
    setActivePinia(createPinia());
    window.HubOptions = { appName: 'DroneDB' };
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

describe('ViewDataset detail panel follows the list', () => {
    it('shows the folder in place of a file that is removed from the list', async () => {
        const file = item('DJI_0022.JPG');
        await open({ files: [file, item('DJI_0023.JPG', false)] });
        h_.explorerAttrs.onSelectionChanged(file);
        await vi.waitFor(() => expect(wrapper.find('.panel-stub').exists()).toBe(true));
        expect(h_.panelProps.file.entry.path).toBe('DJI_0022.JPG');

        h_.listing.removed(['DJI_0022.JPG']);
        await flushPromises();

        expect(wrapper.find('.panel-stub').exists()).toBe(true);
        expect(h_.panelProps.file).toBeNull();
    });

    it('shows the folder, by name, when the list clears its selection and says so with no file (Clear selection of the table)', async () => {
        const file = item('DJI_0022.JPG');
        await open({ files: [file, item('DJI_0023.JPG', false)] });
        h_.explorerAttrs.onSelectionChanged(file);
        await vi.waitFor(() => expect(wrapper.find('.panel-stub').exists()).toBe(true));

        h_.listing.files.value[0].selected = false;
        h_.explorerAttrs.onSelectionChanged();
        await flushPromises();

        expect(h_.panelProps.file).toBeNull();
        expect(h_.panelProps.folder).toEqual({ path: '', name: 'Brighton Beach', items: h_.listing.files.value });
        // Clear selection of the panel: the same, from a selection of two
        h_.listing.files.value.forEach(f => { f.selected = true; });
        h_.explorerAttrs.onSelectionChanged(h_.listing.files.value[1]);
        await flushPromises();
        expect(h_.panelProps.file).not.toBeNull();
        h_.panelProps.onSelectAll(false);
        await flushPromises();
        expect(h_.listing.selected.value).toEqual([]);
        expect(h_.panelProps.file).toBeNull();
        h_.listing.currentPath.value = 'flights/day 1';
        h_.listing.isLoading.value = true;
        await flushPromises();
        expect(h_.panelProps.folder).toEqual({ path: 'flights/day 1', name: 'day 1', items: [] });
    });

    it('shows the next selected item when the shown one is removed but others stay selected', async () => {
        const [a, b] = [item('a.jpg'), item('b.jpg')];
        await open({ files: [a, b] });
        h_.explorerAttrs.onSelectionChanged(b);
        await vi.waitFor(() => expect(wrapper.find('.panel-stub').exists()).toBe(true));

        h_.listing.removed(['b.jpg']);
        await flushPromises();

        expect(h_.panelProps.file.entry.path).toBe('a.jpg');
    });

    it('does not show again a file that comes back at the path of the removed one', async () => {
        const file = item('a.jpg');
        await open({ files: [file] });
        h_.explorerAttrs.onSelectionChanged(file);
        await vi.waitFor(() => expect(wrapper.find('.panel-stub').exists()).toBe(true));
        h_.listing.removed(['a.jpg']);
        await flushPromises();

        h_.listing.files.value = [item('a.jpg', false)];
        await flushPromises();

        expect(h_.panelProps.file).toBeNull();
    });

    it('keeps the panel when the list replaces the item of the shown file with a newer one', async () => {
        const file = item('a.jpg');
        await open({ files: [file] });
        h_.explorerAttrs.onSelectionChanged(file);
        await vi.waitFor(() => expect(wrapper.find('.panel-stub').exists()).toBe(true));

        const newer = item('a.jpg');
        newer.entry.size = 99;
        h_.listing.files.value = [newer];
        await flushPromises();

        expect(h_.panelProps.file.entry.size).toBe(99);
    });
});

describe('ViewDataset download of a nested dataset', () => {
    // A DroneDB entry with a plain path is a folder with a .ddb of its own: the Registry's archive opens it as a file and fails
    it('says why it does not start, from the detail panel, and sends no request', async () => {
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        const nested = { label: 'test', path: 'ddb://h/acme/site/test', selected: true, entry: { path: 'test', type: T.DRONEDB, size: 0 } };
        await open({ files: [nested, item('a.jpg', false)] });
        h_.explorerAttrs.onSelectionChanged(nested);
        await vi.waitFor(() => expect(wrapper.find('.panel-stub').exists()).toBe(true));

        await h_.panelProps.onDownloadItems([nested]);
        await h_.panelProps.onDownloadItems([nested, item('a.jpg')]);

        expect(warn).toHaveBeenCalledTimes(2);
        expect(warn.mock.calls[0][0]).toMatch(/nested dataset cannot be downloaded/);
        expect(h_.dataset.downloadUrl).not.toHaveBeenCalled();
    });
});

describe('ViewDataset header', () => {
    it('has the name of the dataset as its heading, for screen readers only: no title block above the tabs', async () => {
        await open();
        const heading = wrapper.find('h1.visually-hidden');
        expect(heading.text()).toBe('Brighton Beach');
        // the visibility and the tagline are in the header of the Hub (its breadcrumb), not on the page
        expect(wrapper.find('header.dataset-header').exists()).toBe(false);
        expect(wrapper.text()).not.toContain('Survey of the shore');
    });

    it('names the dataset by its slug when it has no display name', async () => {
        await open({ root: { path: 'site', type: T.DRONEDB, size: 1, properties: { entries: 1, meta: { visibility: { data: 0 } } } } });
        expect(wrapper.find('h1.visually-hidden').text()).toBe('site');
    });

    it('keeps the root entry in the session, for the header of the page', async () => {
        await open();
        expect(useDatasetSessionStore().rootEntry.properties.meta.name.data).toBe('Brighton Beach');
    });

    it('reads the dataset again when the README appears in the list (a new README shows without a reload)', async () => {
        await open({ root: { ...ROOT, properties: { ...ROOT.properties, readme: undefined } } });
        expect(wrapper.find('.dataset-readme').exists()).toBe(false);
        h_.dataset.info.mockResolvedValue([ROOT]);

        emitter.emit('addItems', [item('README.md', false)]);
        await flushPromises();

        expect(wrapper.find('.dataset-readme').exists()).toBe(true);
    });
});

describe('ViewDataset README panel', () => {
    it('renders the README of the dataset under the files at the root, as Markdown', async () => {
        await open();
        const panel = wrapper.find('.dataset-readme');
        expect(panel.exists()).toBe(true);
        expect(h_.dataset.getFileContents).toHaveBeenCalledWith('README.md');
        expect(panel.find('.content h1').text()).toBe('Hello');
        expect(panel.find('.content p').text()).toBe('Site notes.');
    });

    it('collapses', async () => {
        await open();
        const toggle = wrapper.find('.readme-bar button');
        expect(toggle.attributes('aria-expanded')).toBe('true');
        await toggle.trigger('click');
        expect(toggle.attributes('aria-expanded')).toBe('false');
        expect(wrapper.find('#dataset-readme-body').attributes('style')).toContain('display: none');
    });

    it('is not shown in a subfolder, nor for a dataset without a README', async () => {
        await open({ currentPath: 'sub' });
        expect(wrapper.find('.dataset-readme').exists()).toBe(false);
        wrapper.unmount();
        document.body.innerHTML = '';
        await open({ root: { ...ROOT, properties: { ...ROOT.properties, readme: undefined } } });
        expect(wrapper.find('.dataset-readme').exists()).toBe(false);
        expect(h_.dataset.getFileContents).not.toHaveBeenCalled();
    });

    it('says when the file cannot be read, and keeps the panel', async () => {
        await open({ readme: new Error('offline') });
        expect(wrapper.find('.readme-note').text()).toBe('Cannot read README.md: offline');
        expect(wrapper.find('.dataset-readme').exists()).toBe(true);
    });
});

describe('ViewDataset README load', () => {
    it('does not download a README above the cap: it says so, and Open stays', async () => {
        await open({ readmeEntry: { ...README_ENTRY, size: 5 * 1024 * 1024 } });
        expect(h_.dataset.listOne).toHaveBeenCalledWith('README.md');
        expect(h_.dataset.getFileContents).not.toHaveBeenCalled();
        expect(wrapper.find('.readme-note').text()).toContain('README is too large to show here');
        expect(wrapper.find('.readme-bar').text()).toContain('Open');
    });

    it('reads the file once, and not again when the dataset is read again without a change of the README', async () => {
        await open();
        expect(h_.dataset.getFileContents).toHaveBeenCalledTimes(1);

        // A setting, the cover or an upload: the root entry is read again, the README entry has the same hash and time
        await h_.actionsArgs.rootChanged();
        await h_.actionsArgs.rootChanged();
        await flushPromises();

        expect(h_.dataset.info.mock.calls.length).toBeGreaterThanOrEqual(3);
        expect(h_.dataset.getFileContents).toHaveBeenCalledTimes(1);
    });

    it('reads the file again when its hash or time changed', async () => {
        await open();
        h_.dataset.listOne.mockResolvedValue({ ...README_ENTRY, hash: 'h2', mtime: 1700000500 });
        h_.dataset.getFileContents.mockResolvedValue('# Changed');

        await h_.actionsArgs.rootChanged();
        await flushPromises();

        expect(h_.dataset.getFileContents).toHaveBeenCalledTimes(2);
        expect(wrapper.find('.dataset-readme .content h1').text()).toBe('Changed');
    });
});

describe('ViewDataset after a name change', () => {
    it('patches the label of the root of the tree, in place', async () => {
        await open();
        const renamed = { ...ROOT, properties: { ...ROOT.properties, meta: { ...ROOT.properties.meta, name: { id: 'a1', data: 'New Name', mtime: 2 } } } };
        h_.dataset.info.mockResolvedValue([renamed]);
        h_.rootLabels.length = 0;

        await h_.actionsArgs.rootChanged();
        await flushPromises();

        expect(h_.rootLabels).toContain('New Name');
        expect(wrapper.find('h1.visually-hidden').text()).toBe('New Name');
    });
});

describe('ViewDataset creation date', () => {
    it('reads the creation date of the dataset once, from the dataset list of the organization, into the session', async () => {
        await open();
        expect(h_.datasets).toHaveBeenCalledTimes(1);
        expect(h_.datasets).toHaveBeenCalledWith({ slugs: ['site'] });
        expect(useDatasetSessionStore().creationDate).toBe('2026-03-04T10:30:15Z');
    });

    // A visitor of a shared dataset in an organization they cannot read: the list would be refused (a 401 or 403 in the
    // console), so it is not asked for and the page has no creation date
    it('does not ask the dataset list of an organization the user cannot read', async () => {
        h_.readableOrg = null;
        try {
            await open();
            expect(h_.datasets).not.toHaveBeenCalled();
            expect(useDatasetSessionStore().creationDate).toBeNull();
        } finally {
            h_.readableOrg = undefined;
        }
    });
});
