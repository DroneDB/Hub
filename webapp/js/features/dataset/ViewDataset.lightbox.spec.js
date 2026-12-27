/**
 * A photo opened from the folder tree opens in the lightbox with the photos of its folder: picking the photo
 * lists it alone (as the selection), so the page asks the tree for the folder, and keeps the listing for a
 * folder the tree does not hold.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils';
import { h, defineComponent, onMounted } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import ddb from 'ddb';

const h_ = vi.hoisted(() => ({ map: { onTabActivated: vi.fn(), showVideo: vi.fn() }, activateTab: vi.fn(), lightbox: null, openOptions: null, folder: null, dataset: null, actions: null, treeAttrs: null, treeSelection: [], panelProps: null, dialog: null, open: null, download: null }));

vi.mock('vue-router', () => ({ useRouter: () => ({ replace: vi.fn() }), useRoute: () => ({ params: { org: 'acme', ds: 'site' } }), onBeforeRouteLeave: vi.fn(), onBeforeRouteUpdate: vi.fn() }));
vi.mock('@/libs/api/sharedRegistry', () => ({
    default: {
        Organization: () => ({ Dataset: () => h_.dataset, readableInfo: () => Promise.resolve(h_.readableOrg === undefined ? { slug: 'acme' } : h_.readableOrg), datasets: () => Promise.resolve([]) }),
        isLoggedIn: () => true,
        getUsername: () => 'u',
        features: { value: () => null, get: () => false }
    }
}));
vi.mock('@/libs/tasks/taskMonitor', () => ({ default: { on: vi.fn(), off: vi.fn(), listReadable: vi.fn(async () => true), getBusy: () => null }, datasetKey: ds => ds.baseApi }));
vi.mock('@/libs/build/buildManager', () => ({
    default: { registerDataset: vi.fn(), unregisterDataset: vi.fn(), loadBuilds: () => Promise.resolve(), on: vi.fn(), off: vi.fn(), onFilesAdded: vi.fn() }
}));
vi.mock('@/composables/useDatasetActions', () => ({ useDatasetActions: () => h_.actions }));
// The question before an archive download opens on the dialog registry; the test answers Download
vi.mock('@/composables/useDialogs', async () => {
    const { shallowRef } = await import('vue');
    return { useDialogs: () => ({ stack: shallowRef([]), open: (...args) => h_.open(...args), close: vi.fn(), isOpen: () => false }) };
});
vi.mock('@/libs/datasetDownloads', async importOriginal => ({ ...(await importOriginal()), downloadFromDataset: (...args) => h_.download(...args) }));
vi.mock('@/composables/useDatasetClipboard', () => ({ useDatasetClipboard: () => ({}) }));
// The page hands the lightbox rule to the opener of items: the spec calls it as a double click does
vi.mock('@/composables/useOpenItem', () => ({ useOpenItem: options => { h_.openOptions = options; return { openItem: vi.fn() }; } }));
vi.mock('@/composables/useDatasetShortcuts', () => ({ useDatasetShortcuts: vi.fn() }));
vi.mock('@/composables/useBuildEvents', () => ({ useBuildEvents: () => ({ watchBuildEvents: vi.fn(), handleBuildStarted: vi.fn(), handleBuildError: vi.fn() }) }));
vi.mock('@/composables/useHeavyTask', () => ({ useHeavyTask: () => ({ runHeavyTask: vi.fn() }) }));
vi.mock('@/features/viewers/splat/useSplatDownloads', () => ({ useSplatDownloads: () => ({ download: vi.fn() }) }));
vi.mock('@/composables/useViewActions', () => ({ useViewActions: () => ({ rename: vi.fn(), remove: vi.fn() }) }));
// The map that the page drives through what it exposes
vi.mock('@/features/viewers/map/DatasetMap.vue', () => ({
    __esModule: true,
    default: { setup(_, { expose }) { expose(h_.map); return () => null; } }
}));
vi.mock('./TaskHistory.vue', () => ({ default: { render: () => null } }));

const { default: ViewDataset } = await import('./ViewDataset.vue');

const T = ddb.entry.type;
// A node of the tree, which the list shows as its item (one object for both)
const node = (path, type = T.GENERIC) => ({ label: path.split('/').pop(), path: `ddb://h/acme/site/${path}`, selected: false, entry: { path, type, size: 1 } });
const ROOT = { path: 'ddb://h/acme/site', type: T.DRONEDB, size: 10, properties: { entries: 3, permissions: { canRead: true, canWrite: true } } };

// The tree keeps the events the page binds and answers for its selection; the list and the detail panel keep their props
const DatasetLightbox = defineComponent({
    emits: ['showOnMap'],
    setup(_, { expose }) {
        h_.lightbox = { open: vi.fn(), supports: () => true };
        expose(h_.lightbox);
        return () => null;
    }
});
const FileBrowser = defineComponent({
    inheritAttrs: false,
    props: { rootNodes: { type: Function, default: null } },
    setup(props, { attrs, expose }) {
        h_.treeAttrs = attrs;
        expose({ folderFilesOf: path => h_.folder(path), getTreeSelectionEntries: () => h_.treeSelection, setRootLabel: () => {}, refreshAndNavigate: vi.fn() });
        onMounted(() => props.rootNodes?.());
        return () => h('div', { class: 'browser' });
    }
});
const Explorer = defineComponent({ inheritAttrs: false, props: { files: { type: Array, default: () => [] } }, setup: () => () => h('div', { class: 'explorer-stub' }) });
const DetailPanel = defineComponent({ inheritAttrs: false, setup(_, { attrs }) { h_.panelProps = attrs; return () => h('div', { class: 'panel-stub' }); } });
const slots = { render() { return h('div', [this.$slots.first?.(), this.$slots.second?.(), this.$slots.explorer?.()]); } };
const TabSwitcher = defineComponent({
    emits: ['tabChange'],
    setup(_, { expose, slots: tabs }) {
        expose({ activateTab: key => h_.activateTab(key), activeTab: 'map' });
        return () => h('div', [tabs.map?.(), tabs.explorer?.()]);
    }
});
const nothing = { inheritAttrs: false, props: ['dataset', 'dialogs'], render: () => null };
const stubs = {
    FileBrowser, Panel: slots, TabSwitcher, Message: nothing, Loader: nothing, RouterLink: RouterLinkStub,
    DialogHost: nothing, ClipboardPanel: nothing, DatasetLightbox, DatasetHeader: nothing, DatasetReadme: nothing,
    Explorer, TableView: Explorer, DetailPanel
};

let wrapper;
async function open() {
    h_.dataset = { baseApi: 'acme/site', info: vi.fn(() => Promise.resolve([ROOT])), metaGet: vi.fn(() => Promise.resolve([])) };
    document.body.insertAdjacentHTML('beforeend', '<div id="app"></div>');
    wrapper = mount(ViewDataset, { global: { stubs, plugins: [createPinia()] } });
    await flushPromises();
}
const listed = () => wrapper.findComponent(Explorer).props('files');

beforeEach(() => {
    setActivePinia(createPinia());
    window.HubOptions = { appName: 'DroneDB' };
    h_.treeSelection = [];
    h_.actions = {
        showError: vi.fn(), confirmBuild: vi.fn(), move: vi.fn(), upload: vi.fn(),
        remove: vi.fn(), rename: vi.fn(), transfer: vi.fn(), properties: vi.fn()
    };
    h_.dialog = null;
    h_.open = vi.fn((component, props) => {
        h_.dialog = { component, props: typeof props === 'function' ? props : () => props };
        return Promise.resolve('confirm');
    });
    h_.download = vi.fn(() => Promise.resolve());
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

describe('ViewDataset and the lightbox', () => {
    it('shows the photos of the folder of a photo that was picked in the tree, which lists it alone', async () => {
        await open();
        const [a, b, c] = [node('out/a.jpg', T.IMAGE), node('out/b.jpg', T.IMAGE), node('out/c.jpg', T.IMAGE)];
        h_.folder = vi.fn(() => [a, b, c]);
        // The click that comes before the double click
        h_.treeAttrs.onCurrentUriChanged('ddb://h/acme/site/out');
        h_.treeAttrs.onSelectionChanged([b], { selected: true });
        await flushPromises();
        expect(listed()).toEqual([b]);

        expect(h_.openOptions.showInLightbox(b)).toBe(true);
        expect(h_.folder).toHaveBeenCalledWith('out/b.jpg');
        expect(h_.lightbox.open).toHaveBeenCalledWith(b, [a, b, c]);
    });

    it('plays a video on the map, also when the Map tab was not open yet', async () => {
        await open();
        h_.activateTab.mockImplementation(key => wrapper.findComponent(TabSwitcher).vm.$emit('tabChange', key));
        wrapper.findComponent(DatasetLightbox).vm.$emit('showOnMap', 'out/a.mp4');
        await flushPromises();
        expect(h_.activateTab).toHaveBeenCalledWith('map');
        await vi.waitFor(() => expect(h_.map.showVideo).toHaveBeenCalledWith('out/a.mp4'));
    });

    it('shows the listing when the tree does not hold the folder', async () => {
        await open();
        const [a, b] = [node('out/a.jpg', T.IMAGE), node('out/b.jpg', T.IMAGE)];
        h_.folder = () => null;
        h_.treeAttrs.onSelectionChanged([a, b]);
        await flushPromises();

        h_.openOptions.showInLightbox(a);
        expect(h_.lightbox.open).toHaveBeenCalledWith(a, [a, b]);
    });
});
