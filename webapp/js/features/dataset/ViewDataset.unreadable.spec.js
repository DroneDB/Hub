/**
 * The dataset page and a folder that the server refuses to list: the tree reports it as unreadable, the list is told so
 * and the actions that write into the folder (Upload, New folder, the paste of the page) are not offered for it, until
 * a folder that can be read is on show.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils';
import { h, defineComponent, onMounted } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import ddb from 'ddb';

const h_ = vi.hoisted(() => ({ dataset: null, actions: null, treeAttrs: null, treeSelection: [], panelProps: null, dialog: null, open: null, download: null }));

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
vi.mock('@/composables/useOpenItem', () => ({ useOpenItem: () => ({ openItem: vi.fn() }) }));
const shortcuts = vi.hoisted(() => ({ permissions: null }));
vi.mock('@/composables/useDatasetShortcuts', () => ({ useDatasetShortcuts: ctx => { shortcuts.permissions = ctx.permissions; } }));
vi.mock('@/composables/useBuildEvents', () => ({ useBuildEvents: () => ({ watchBuildEvents: vi.fn(), handleBuildStarted: vi.fn(), handleBuildError: vi.fn() }) }));
vi.mock('@/composables/useHeavyTask', () => ({ useHeavyTask: () => ({ runHeavyTask: vi.fn() }) }));
vi.mock('@/features/viewers/splat/useSplatDownloads', () => ({ useSplatDownloads: () => ({ download: vi.fn() }) }));
vi.mock('@/composables/useViewActions', () => ({ useViewActions: () => ({ rename: vi.fn(), remove: vi.fn() }) }));
vi.mock('@/features/viewers/map/DatasetMap.vue', () => ({ default: { render: () => null } }));
vi.mock('./TaskHistory.vue', () => ({ default: { render: () => null } }));

const { default: ViewDataset } = await import('./ViewDataset.vue');

const T = ddb.entry.type;
// A node of the tree, which the list shows as its item (one object for both)
const node = (path, type = T.GENERIC) => ({ label: path.split('/').pop(), path: `ddb://h/acme/site/${path}`, selected: false, entry: { path, type, size: 1 } });
const ROOT = { path: 'ddb://h/acme/site', type: T.DRONEDB, size: 10, properties: { entries: 3, permissions: { canRead: true, canWrite: true } } };

// The tree keeps the events the page binds and answers for its selection; the list and the detail panel keep their props
const FileBrowser = defineComponent({
    inheritAttrs: false,
    props: { rootNodes: { type: Function, default: null } },
    setup(props, { attrs, expose }) {
        h_.treeAttrs = attrs;
        expose({ getTreeSelectionEntries: () => h_.treeSelection, setRootLabel: () => {}, refreshAndNavigate: vi.fn() });
        onMounted(() => props.rootNodes?.());
        return () => h('div', { class: 'browser' });
    }
});
const Explorer = defineComponent({ inheritAttrs: false, props: { files: { type: Array, default: () => [] }, unreadable: { type: Boolean, default: false }, tools: { type: Array, default: null } }, setup: () => () => h('div', { class: 'explorer-stub' }) });
const DetailPanel = defineComponent({ inheritAttrs: false, setup(_, { attrs }) { h_.panelProps = attrs; return () => h('div', { class: 'panel-stub' }); } });
const slots = { render() { return h('div', [this.$slots.first?.(), this.$slots.second?.(), this.$slots.explorer?.()]); } };
const nothing = { inheritAttrs: false, props: ['dataset', 'dialogs'], render: () => null };
const stubs = {
    FileBrowser, Panel: slots, TabSwitcher: slots, Message: nothing, Loader: nothing, RouterLink: RouterLinkStub,
    DialogHost: nothing, ClipboardPanel: nothing, DatasetLightbox: nothing, DatasetHeader: nothing, DatasetReadme: nothing,
    Explorer, TableView: Explorer, DetailPanel
};

let wrapper;
async function open() {
    h_.dataset = { baseApi: 'acme/site', info: vi.fn(() => Promise.resolve([ROOT])), metaGet: vi.fn(() => Promise.resolve([])) };
    document.body.insertAdjacentHTML('beforeend', '<div id="app"></div>');
    wrapper = mount(ViewDataset, { global: { stubs, plugins: [createPinia()] } });
    await flushPromises();
}
const explorer = () => wrapper.findComponent(Explorer);
const toolIds = () => (explorer().props('tools') ?? []).map(t => t.id);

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

describe('ViewDataset and a folder that cannot be read', () => {
    it('tells the list so and offers no Upload or New folder (nor the paste of the page) for it', async () => {
        await open();
        expect(explorer().props('unreadable')).toBe(false);
        expect(toolIds()).toEqual(expect.arrayContaining(['upload', 'new-folder']));
        expect(shortcuts.permissions.value.canWrite).toBe(true);

        h_.treeAttrs.onCurrentUriChanged('ddb://h/acme/site/out');
        h_.treeAttrs.onSelectionChanged([], { unreadable: true });
        await flushPromises();

        expect(explorer().props('unreadable')).toBe(true);
        expect(explorer().props('files')).toEqual([]);
        expect(toolIds()).not.toContain('upload');
        expect(toolIds()).not.toContain('new-folder');
        expect(shortcuts.permissions.value.canWrite).toBe(false);
    });

    it('clears when the list of a folder that can be read comes, or when the next folder starts to load', async () => {
        await open();
        h_.treeAttrs.onSelectionChanged([], { unreadable: true });
        await flushPromises();
        expect(explorer().props('unreadable')).toBe(true);

        h_.treeAttrs.onSelectionChanged([node('b/a.jpg')]);
        await flushPromises();
        expect(explorer().props('unreadable')).toBe(false);
        expect(toolIds()).toContain('upload');

        h_.treeAttrs.onSelectionChanged([], { unreadable: true });
        h_.treeAttrs.onTreeLoadStarted({ cause: 'reload', folder: '' });
        await flushPromises();
        expect(explorer().props('unreadable')).toBe(false);
    });
});
