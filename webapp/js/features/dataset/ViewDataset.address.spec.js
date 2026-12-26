/**
 * The dataset page and the address of a folder: the page loads the folder of its address, shows nothing of the root on the
 * way, and writes the address only for a folder the user opens (one history entry) or to make it canonical (a replace).
 * The tree is a stub that reports what the real one reports, when the test says so; the router follows the locations it is
 * given. The tree that is on the page drives the folder, and the folder that is on show can leave the dataset.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils';
import { h, defineComponent, reactive, nextTick, ref, watch } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import ddb from 'ddb';
import { writeHistoryState, readHistoryState } from '@/libs/routeQuery';

const h_ = vi.hoisted(() => ({ dataset: null, route: null, router: null, trees: [], explorer: null, notify: null, ctx: null }));

vi.mock('vue-router', async importOriginal => ({
    ...(await importOriginal()),
    useRouter: () => h_.router,
    useRoute: () => h_.route,
    onBeforeRouteLeave: vi.fn(),
    onBeforeRouteUpdate: vi.fn()
}));
vi.mock('@/libs/api/sharedRegistry', () => ({
    default: {
        Organization: () => ({ Dataset: () => h_.dataset, readableInfo: () => Promise.resolve(h_.readableOrg === undefined ? { slug: 'acme' } : h_.readableOrg), datasets: () => Promise.resolve([]) }),
        isLoggedIn: () => true,
        getUsername: () => 'u',
        features: { value: () => null, get: () => false }
    }
}));
vi.mock('@/libs/notify', () => ({ notify: { info: (...args) => h_.notify.info(...args), warn: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('@/libs/tasks/taskMonitor', () => ({ default: { on: vi.fn(), off: vi.fn(), listReadable: vi.fn(async () => true), getBusy: () => null }, datasetKey: ds => ds.baseApi }));
vi.mock('@/libs/build/buildManager', () => ({
    default: { registerDataset: vi.fn(), unregisterDataset: vi.fn(), loadBuilds: () => Promise.resolve(), on: vi.fn(), off: vi.fn(), onFilesAdded: vi.fn() }
}));
// What the page gives its actions (the Show action, Refresh, the address folder, the listing) is kept for the tests
vi.mock('@/composables/useDatasetActions', () => ({
    useDatasetActions: ctx => {
        h_.ctx = ctx;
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

const T = ddb.entry.type;
const ROOT_ENTRY = { path: 'ddb://h/acme/site', type: T.DRONEDB, size: 10, properties: { entries: 3, permissions: { canRead: true, canWrite: true } } };
// A node of the tree, which the list shows as its item (one object for both)
const item = (path, type = T.GENERIC) => ({ label: path.split('/').pop(), path: `ddb://h/acme/site/${path}`, selected: false, entry: { path, type, size: 1 } });

/** The route and router of the page: the router follows the location it is given, as the real one does for a new location. */
function routeAt(path) {
    const match = /^\/r\/acme\/site(?:\/files(?:\/(.*))?)?$/.exec(path);
    const folder = match?.[1] === undefined ? [] : match[1].split('/').map(decodeURIComponent);
    return { name: path.includes('/files') ? 'DatasetFolder' : 'ViewDataset', path, params: { org: 'acme', ds: 'site', ...(path.includes('/files') ? { folder } : {}) } };
}

// One stub for each tree the page mounts: it keeps the events the page binds and the walks it was asked for
const FileBrowser = defineComponent({
    inheritAttrs: false,
    props: { rootNodes: { type: Function, default: null }, walkTarget: { type: Function, default: null } },
    setup(props, { attrs, expose }) {
        const tree = { attrs, walks: [], props, selection: [] };
        h_.trees.push(tree);
        expose({
            getTreeSelectionEntries: () => tree.selection,
            setRootLabel: () => {},
            refreshAndNavigate: vi.fn((...args) => { tree.walks.push(args); })
        });
        return () => h('div', { class: 'browser' });
    }
});
const Explorer = defineComponent({
    inheritAttrs: false,
    props: { files: { type: Array, default: () => [] }, isLoadingFiles: { type: Boolean, default: false } },
    setup(_, { expose }) {
        h_.explorer = { revealFile: vi.fn(() => true) };
        expose(h_.explorer);
        return () => h('div', { class: 'explorer-stub' });
    }
});
const allSlots = { render() { return h('div', Object.values(this.$slots).map(slot => slot())); } };
const nothing = { inheritAttrs: false, props: ['dataset', 'dialogs'], render: () => null };
const stubs = {
    FileBrowser, Panel: allSlots, TabSwitcher: allSlots, Message: nothing, Loader: nothing, RouterLink: RouterLinkStub,
    DialogHost: nothing, ClipboardPanel: nothing, DatasetLightbox: nothing, DatasetHeader: nothing, DatasetReadme: nothing,
    Explorer, TableView: Explorer, DetailPanel: nothing
};

let wrapper;
const sidebar = () => h_.trees[0];
/** The window below `sm`: the media queries of the page match. */
const phone = () => { window.matchMedia = query => ({ matches: /max-width/.test(query), addEventListener: () => {}, removeEventListener: () => {} }); };
/** A window that can be resized: `resize(true)` makes it a phone, `resize(false)` a desktop, and tells the page. */
function resizableWindow(isPhone) {
    const lists = [];
    window.matchMedia = query => {
        const listeners = new Set();
        const list = {
            query, matches: isPhone && /max-width/.test(query),
            addEventListener: (_, listener) => listeners.add(listener), removeEventListener: (_, listener) => listeners.delete(listener),
            tell: () => listeners.forEach(listener => listener({ matches: list.matches }))
        };
        lists.push(list);
        return list;
    };
    return {
        resize(toPhone) {
            for (const list of lists) {
                list.matches = toPhone && /max-width/.test(list.query);
                list.tell();
            }
        }
    };
}

async function open(path = '/r/acme/site') {
    h_.route = reactive({ ...routeAt(path), query: {}, hash: '' });
    const go = to => { Object.assign(h_.route, routeAt(to.path)); };
    h_.router = { push: vi.fn(async to => { go(to); }), replace: vi.fn(async to => { go(to); }), afterEach: () => () => {} };
    h_.dataset = { baseApi: 'acme/site', info: vi.fn(() => Promise.resolve([ROOT_ENTRY])), metaGet: vi.fn(() => Promise.resolve([])) };
    document.body.insertAdjacentHTML('beforeend', '<div id="app"></div>');
    wrapper = mount(ViewDataset, { global: { stubs, plugins: [createPinia()] } });
    await flushPromises();
}
const explorerProps = () => wrapper.findComponent(Explorer).props();
const shown = () => explorerProps().files.map(f => f.entry.path);
/** The page's own loader and the tree's: what a tree does when it starts a load, and when its walk arrives at a folder. */
const loadStarts = (tree, load) => tree.attrs.onTreeLoadStarted(load);
const arrives = async (tree, folder, files, { file = null, reached = true } = {}) => {
    const uri = folder ? `ddb://h/acme/site/${folder}` : 'ddb://h/acme/site';
    tree.attrs.onCurrentUriChanged(uri, { origin: 'walk' });
    tree.attrs.onSelectionChanged(files, { origin: 'walk' });
    tree.attrs.onWalkEnded({ folder, file, reached });
    await flushPromises();
};

beforeEach(() => {
    setActivePinia(createPinia());
    window.HubOptions = { appName: 'DroneDB' };
    window.history.replaceState({ current: '/', back: null, position: 1 }, '', '/');
    h_.trees = [];
    h_.explorer = null;
    h_.notify = { info: vi.fn() };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
    delete window.matchMedia;
    vi.restoreAllMocks();
});

describe('ViewDataset loads the folder of its address', () => {
    it('gives the tree the folder of the address to walk to, and shows the list loading, with nothing of the root', async () => {
        await open('/r/acme/site/files/survey/2024');

        expect(sidebar().props.walkTarget()).toEqual({ folder: 'survey/2024', cause: 'navigation' });
        expect(explorerProps().isLoadingFiles).toBe(true);
        expect(shown()).toEqual([]);

        // The tree reads its root and opens it: that is the load's own report
        loadStarts(sidebar(), { cause: 'navigation', folder: 'survey/2024' });
        sidebar().attrs.onCurrentUriChanged('ddb://h/acme/site', { origin: 'tree' });
        sidebar().attrs.onSelectionChanged([item('survey'), item('top.jpg')], { origin: 'tree' });
        await flushPromises();

        expect(shown()).toEqual([]);
        expect(explorerProps().isLoadingFiles).toBe(true);
        // The address did not change, and no entry was added
        expect(h_.router.push).not.toHaveBeenCalled();
        expect(h_.router.replace).not.toHaveBeenCalled();
    });

    it('shows the folder when the walk arrives, with the address as it is when it is canonical', async () => {
        await open('/r/acme/site/files/survey/2024');
        loadStarts(sidebar(), { cause: 'navigation', folder: 'survey/2024' });
        await arrives(sidebar(), 'survey/2024', [item('survey/2024/a.jpg')]);

        expect(shown()).toEqual(['survey/2024/a.jpg']);
        expect(explorerProps().isLoadingFiles).toBe(false);
        expect(h_.router.replace).not.toHaveBeenCalled();
        expect(h_.router.push).not.toHaveBeenCalled();
    });

    it('replaces an address that is not canonical, with no history entry', async () => {
        await open('/r/acme/site/files/survey/2024/');
        loadStarts(sidebar(), { cause: 'navigation', folder: 'survey/2024' });
        await arrives(sidebar(), 'survey/2024', [item('survey/2024/a.jpg')]);

        expect(h_.router.replace).toHaveBeenCalledTimes(1);
        expect(h_.router.replace).toHaveBeenCalledWith(expect.objectContaining({ path: '/r/acme/site/files/survey/2024' }));
        expect(h_.router.push).not.toHaveBeenCalled();
    });

    it('shows the nearest folder for a folder that is not in the dataset: the address is replaced and the notice is plain text', async () => {
        await open('/r/acme/site/files/survey/old/x');
        loadStarts(sidebar(), { cause: 'navigation', folder: 'survey/old/x' });
        await arrives(sidebar(), 'survey', [item('survey/a.jpg')], { reached: false });

        expect(shown()).toEqual(['survey/a.jpg']);
        expect(h_.router.replace).toHaveBeenCalledWith(expect.objectContaining({ path: '/r/acme/site/files/survey' }));
        expect(h_.notify.info).toHaveBeenCalledWith('"survey/old/x" is not in this dataset.', { summary: 'Folder not found' });
    });

    it('opens on the root with the notice for an address that goes up the tree, and asks the tree for the root only', async () => {
        await open('/r/acme/site/files/a/../x');

        expect(sidebar().props.walkTarget()).toEqual({ folder: '', cause: 'navigation' });
        loadStarts(sidebar(), { cause: 'navigation', folder: '' });
        await arrives(sidebar(), '', [item('top.jpg')]);

        expect(h_.router.replace).toHaveBeenCalledWith(expect.objectContaining({ path: '/r/acme/site' }));
        expect(h_.notify.info).toHaveBeenCalledWith('"a/../x" is not in this dataset.', { summary: 'Folder not found' });
    });

    it('keeps the address and the target when the tree reports nothing (the dataset cannot be read): the folder opens when it can', async () => {
        await open('/r/acme/site/files/survey');
        loadStarts(sidebar(), { cause: 'navigation', folder: 'survey' });

        expect(h_.router.replace).not.toHaveBeenCalled();
        expect(h_.router.push).not.toHaveBeenCalled();
        // The panels come back after a busy state: a tree mounts and asks where to walk
        expect(sidebar().props.walkTarget()).toEqual({ folder: 'survey', cause: 'navigation' });
    });
});

describe('ViewDataset and a folder the user opens', () => {
    async function arrived() {
        await open('/r/acme/site/files/survey');
        loadStarts(sidebar(), { cause: 'navigation', folder: 'survey' });
        await arrives(sidebar(), 'survey', [item('survey/a.jpg'), item('survey/sub', T.DIRECTORY)]);
    }

    it('adds one history entry for a folder opened in the tree, with the query and the hash of the address bar', async () => {
        await arrived();
        window.history.replaceState(window.history.state, '', '/r/acme/site/files/survey?tab=map#ph=ndvi');

        sidebar().attrs.onCurrentUriChanged('ddb://h/acme/site/survey/sub', { origin: 'user' });
        sidebar().attrs.onSelectionChanged([item('survey/sub/b.jpg')], { origin: 'user' });
        await flushPromises();

        expect(h_.router.push).toHaveBeenCalledTimes(1);
        expect(h_.router.push).toHaveBeenCalledWith({ path: '/r/acme/site/files/survey/sub', query: { tab: 'map' }, hash: '#ph=ndvi' });
        expect(shown()).toEqual(['survey/sub/b.jpg']);
    });

    it('adds no entry for a file selected in the tree, for the same folder opened again, or for Refresh', async () => {
        await arrived();

        sidebar().attrs.onCurrentUriChanged('ddb://h/acme/site/survey', { origin: 'select' });
        sidebar().attrs.onSelectionChanged([item('survey/a.jpg')], { selected: true, origin: 'select' });
        sidebar().attrs.onCurrentUriChanged('ddb://h/acme/site/survey', { origin: 'user' });
        await flushPromises();
        expect(h_.router.push).not.toHaveBeenCalled();

        // Refresh: the page walks to the folder of the address, as a reload
        wrapper.findComponent(Explorer).vm.$emit('refresh');
        await flushPromises();
        expect(sidebar().walks).toEqual([['survey', { cause: 'reload' }]]);
        loadStarts(sidebar(), { cause: 'reload', folder: 'survey' });
        sidebar().attrs.onCurrentUriChanged('ddb://h/acme/site', { origin: 'tree' });
        sidebar().attrs.onSelectionChanged([item('top.jpg')], { origin: 'tree' });
        await flushPromises();
        expect(shown()).toEqual([]);
        expect(explorerProps().isLoadingFiles).toBe(true);
        await arrives(sidebar(), 'survey', [item('survey/a.jpg')]);
        expect(shown()).toEqual(['survey/a.jpg']);
        expect(h_.router.push).not.toHaveBeenCalled();
        expect(h_.router.replace).not.toHaveBeenCalled();
    });

    it('the Show action walks the tree as the user, and the folder it reaches is one history entry', async () => {
        await arrived();

        h_.ctx.showFolder('survey/sub');
        expect(sidebar().walks).toEqual([['survey/sub', { cause: 'user' }]]);
        expect(h_.router.push).not.toHaveBeenCalled();

        loadStarts(sidebar(), { cause: 'user', folder: 'survey/sub' });
        await arrives(sidebar(), 'survey/sub', [item('survey/sub/b.jpg')]);
        expect(h_.router.push).toHaveBeenCalledTimes(1);
        expect(h_.router.push).toHaveBeenCalledWith(expect.objectContaining({ path: '/r/acme/site/files/survey/sub' }));
        expect(shown()).toEqual(['survey/sub/b.jpg']);
    });

    it('a file selected in the tree during the walk of the Show action ends it: Refresh walks to the folder of the address, with no entry', async () => {
        await arrived();
        h_.ctx.showFolder('survey/sub');
        loadStarts(sidebar(), { cause: 'user', folder: 'survey/sub' });

        // Before the walk ends, the user selects a file of the tree (the tree stops its walk)
        sidebar().attrs.onCurrentUriChanged('ddb://h/acme/site/survey', { origin: 'select' });
        sidebar().attrs.onSelectionChanged([item('survey/a.jpg')], { selected: true, origin: 'select' });
        await flushPromises();

        wrapper.findComponent(Explorer).vm.$emit('refresh');
        expect(sidebar().walks.at(-1)).toEqual(['survey', { cause: 'reload' }]);
        loadStarts(sidebar(), { cause: 'reload', folder: 'survey' });
        await arrives(sidebar(), 'survey', [item('survey/a.jpg')]);

        expect(shown()).toEqual(['survey/a.jpg']);
        expect(h_.router.push).not.toHaveBeenCalled();
        expect(h_.router.replace).not.toHaveBeenCalled();
    });

    it('gives the dataset actions the folder of the address, not the folder the list shows', async () => {
        await arrived();
        // A search lists its results as the root: the folder on show is the root, the address keeps the folder it had
        sidebar().attrs.onTreeLoadStarted({ cause: 'search' });
        sidebar().attrs.onCurrentUriChanged('ddb://h/acme/site', { origin: 'tree' });
        sidebar().attrs.onSelectionChanged([item('survey/a.jpg')], { origin: 'tree' });
        await flushPromises();

        expect(h_.ctx.listing.currentPath.value).toBe('');
        expect(h_.ctx.addressFolder()).toBe('survey');
        expect(h_.router.push).not.toHaveBeenCalled();
        expect(h_.router.replace).not.toHaveBeenCalled();
    });

    it('replaces the address, with no entry and no notice, when the folder on show leaves the dataset by an action of the user', async () => {
        await open('/r/acme/site/files/survey/2024');
        loadStarts(sidebar(), { cause: 'navigation', folder: 'survey/2024' });
        await arrives(sidebar(), 'survey/2024', [item('survey/2024/a.jpg')]);
        h_.router.replace.mockClear();

        // The folder is deleted: the list lets the tree open the folder above it, which the user did not choose
        h_.ctx.listing.removed(['survey/2024']);
        await flushPromises();
        sidebar().attrs.onCurrentUriChanged('ddb://h/acme/site/survey', { origin: 'user' });
        await flushPromises();

        expect(h_.router.replace).toHaveBeenCalledTimes(1);
        expect(h_.router.replace).toHaveBeenCalledWith(expect.objectContaining({ path: '/r/acme/site/files/survey' }));
        expect(h_.router.push).not.toHaveBeenCalled();
        expect(h_.notify.info).not.toHaveBeenCalled();
    });
});

describe('ViewDataset reveals a file', () => {
    async function load(path, folder, files, end = {}) {
        await open(path);
        loadStarts(sidebar(), { cause: 'navigation', folder: end.target ?? folder });
        await arrives(sidebar(), folder, files, end);
    }

    it('selects, in the list, the file an address that ends in a file names, and tells no notice', async () => {
        await load('/r/acme/site/files/images/DJI_0001.JPG', 'images', [item('images/DJI_0001.JPG'), item('images/b.jpg')],
            { target: 'images/DJI_0001.JPG', file: 'DJI_0001.JPG', reached: false });

        expect(h_.explorer.revealFile).toHaveBeenCalledWith('images/DJI_0001.JPG');
        expect(h_.router.replace).toHaveBeenCalledWith(expect.objectContaining({ path: '/r/acme/site/files/images' }));
        expect(h_.notify.info).not.toHaveBeenCalled();
    });

    it('selects the file the history entry carries, at the folder it was for, and the entry forgets it', async () => {
        window.history.replaceState({ current: '/r/acme/site/files/images', back: '/before', position: 3 }, '', '/r/acme/site/files/images');
        writeHistoryState('reveal', 'images/b.jpg');
        await load('/r/acme/site/files/images', 'images', [item('images/a.jpg'), item('images/b.jpg')]);

        expect(h_.explorer.revealFile).toHaveBeenCalledWith('images/b.jpg');
        expect(readHistoryState('reveal')).toBeUndefined();
    });

    it('lets go of a file that the folder does not hold, with no notice, and the entry forgets it', async () => {
        window.history.replaceState({ current: '/r/acme/site/files/images', back: '/before', position: 3 }, '', '/r/acme/site/files/images');
        writeHistoryState('reveal', 'images/gone.jpg');
        await load('/r/acme/site/files/images', 'images', [item('images/a.jpg')]);

        expect(h_.explorer.revealFile).not.toHaveBeenCalled();
        expect(readHistoryState('reveal')).toBeUndefined();
        expect(h_.notify.info).not.toHaveBeenCalled();
    });

    it('ignores a file of another folder than the one that is on show', async () => {
        window.history.replaceState({ current: '/r/acme/site/files/images/old', back: '/before', position: 3 }, '', '/r/acme/site/files/images/old');
        writeHistoryState('reveal', 'images/old/b.jpg');
        // The folder asked for is not there: the nearest one is on show
        await load('/r/acme/site/files/images/old', 'images', [item('images/b.jpg')], { reached: false, target: 'images/old' });

        expect(h_.explorer.revealFile).not.toHaveBeenCalled();
        expect(readHistoryState('reveal')).toBeUndefined();
    });
});

describe('ViewDataset with two trees (the phone layout)', () => {
    it('hears the tree that is on the page only: the Browser tab\'s, not the sidebar\'s', async () => {
        phone();
        await open('/r/acme/site/files/survey');
        expect(h_.trees).toHaveLength(2);
        const [side, mobile] = h_.trees;

        loadStarts(side, { cause: 'navigation', folder: 'survey' });
        await arrives(side, 'survey', [item('survey/side.jpg')]);
        expect(shown()).toEqual([]);

        loadStarts(mobile, { cause: 'navigation', folder: 'survey' });
        await arrives(mobile, 'survey', [item('survey/mobile.jpg')]);
        expect(shown()).toEqual(['survey/mobile.jpg']);
        expect(h_.router.replace).not.toHaveBeenCalled();

        // Walks, for the address, go to the tree on the page
        wrapper.findComponent(Explorer).vm.$emit('refresh');
        expect(mobile.walks).toEqual([['survey', { cause: 'reload' }]]);
        expect(side.walks).toEqual([]);
    });

    it('the sidebar tree walks on for the page when the window leaves the phone layout during a walk', async () => {
        const browserWindow = resizableWindow(true);
        await open('/r/acme/site/files/survey');
        const [side, mobile] = h_.trees;
        loadStarts(mobile, { cause: 'navigation', folder: 'survey' });

        // The Browser tab and its tree go before its walk ends (the walk with it); the sidebar tree was already there
        browserWindow.resize(false);
        await flushPromises();
        expect(wrapper.findAll('.browser')).toHaveLength(1);
        expect(side.walks).toEqual([['survey', { cause: 'navigation' }]]);
        expect(mobile.walks).toEqual([]);

        loadStarts(side, { cause: 'navigation', folder: 'survey' });
        await arrives(side, 'survey', [item('survey/a.jpg')]);
        expect(shown()).toEqual(['survey/a.jpg']);
        expect(explorerProps().isLoadingFiles).toBe(false);
        expect(h_.router.push).not.toHaveBeenCalled();
        expect(h_.router.replace).not.toHaveBeenCalled();
    });

    it('a tree that mounts for the phone layout walks by itself: the sidebar tree is not asked to walk', async () => {
        const browserWindow = resizableWindow(false);
        await open('/r/acme/site/files/survey');
        loadStarts(sidebar(), { cause: 'navigation', folder: 'survey' });

        browserWindow.resize(true);
        await flushPromises();
        const [side, mobile] = h_.trees;
        expect(side.walks).toEqual([]);
        expect(mobile.props.walkTarget()).toEqual({ folder: 'survey', cause: 'navigation' });
    });

    it('a tree that mounts later gets the folder the page is at as a reload', async () => {
        await open('/r/acme/site/files/survey');
        loadStarts(sidebar(), { cause: 'navigation', folder: 'survey' });
        await arrives(sidebar(), 'survey', [item('survey/a.jpg')]);

        expect(sidebar().props.walkTarget()).toEqual({ folder: 'survey', cause: 'reload' });
    });
});

// HubPanel renders its first pane (the sidebar tree) the first time it is shown, and the Browser tab's tree goes and comes
// back with the phone layout: a tree that mounts for the layout reads the folder again, which must not change the page
describe('ViewDataset when a phone rotates across the layout', () => {
    const LazyPanel = defineComponent({
        props: { mobileCollapsed: { type: Boolean, default: false } },
        setup(props, { slots }) {
            const firstShown = ref(!props.mobileCollapsed);
            watch(() => props.mobileCollapsed, collapsed => { if (!collapsed) firstShown.value = true; });
            return () => h('div', [firstShown.value ? slots.first?.() : null, slots.second?.()]);
        }
    });
    const picks = (tree, folder, files) => {
        tree.attrs.onCurrentUriChanged(`ddb://h/acme/site/${folder}`, { origin: 'select' });
        tree.attrs.onSelectionChanged(files, { selected: true, origin: 'select' });
    };

    it('keeps the file picked in the tree, and so the map, when the tree of the other layout mounts and reads the folder', async () => {
        const browserWindow = resizableWindow(true);
        const panel = stubs.Panel;
        stubs.Panel = LazyPanel;
        try {
            await open('/r/acme/site/files/survey');
            const [mobile] = h_.trees;
            const files = [item('survey/a.jpg'), item('survey/ortho.tif')];
            loadStarts(mobile, { cause: 'navigation', folder: 'survey' });
            await arrives(mobile, 'survey', files);
            picks(mobile, 'survey', [files[1]]);
            await flushPromises();
            expect(shown()).toEqual(['survey/ortho.tif']);

            // Landscape: the sidebar tree mounts (its first time) and walks to the folder of the page
            browserWindow.resize(false);
            await flushPromises();
            const side = h_.trees[1];
            expect(h_.trees).toHaveLength(2);
            loadStarts(side, { cause: 'reload', folder: 'survey' });
            expect(explorerProps().isLoadingFiles).toBe(false);
            await arrives(side, 'survey', [item('survey/a.jpg'), item('survey/ortho.tif')]);
            expect(shown()).toEqual(['survey/ortho.tif']);

            // Portrait again: the Browser tab's tree mounts again and walks to the folder
            browserWindow.resize(true);
            await flushPromises();
            const again = h_.trees[2];
            loadStarts(again, { cause: 'reload', folder: 'survey' });
            await arrives(again, 'survey', [item('survey/a.jpg'), item('survey/ortho.tif')]);
            expect(shown()).toEqual(['survey/ortho.tif']);
            expect(h_.router.push).not.toHaveBeenCalled();

            // What the user then does in it is the page's
            picks(again, 'survey', [files[0]]);
            await flushPromises();
            expect(shown()).toEqual(['survey/a.jpg']);
        } finally {
            stubs.Panel = panel;
        }
    });

    it('lets the user take over a tree that is still being adopted', async () => {
        const browserWindow = resizableWindow(true);
        const panel = stubs.Panel;
        stubs.Panel = LazyPanel;
        try {
            await open('/r/acme/site/files/survey');
            const [mobile] = h_.trees;
            loadStarts(mobile, { cause: 'navigation', folder: 'survey' });
            await arrives(mobile, 'survey', [item('survey/a.jpg')]);
            browserWindow.resize(false);
            await flushPromises();
            const side = h_.trees[1];
            loadStarts(side, { cause: 'reload', folder: 'survey' });
            // A folder the user opens before the walk arrived
            side.attrs.onCurrentUriChanged('ddb://h/acme/site/other', { origin: 'user' });
            side.attrs.onSelectionChanged([item('other/b.jpg')], { origin: 'user' });
            await flushPromises();
            expect(shown()).toEqual(['other/b.jpg']);
        } finally {
            stubs.Panel = panel;
        }
    });
});

describe('ViewDataset and Back or Forward', () => {
    it('walks the tree to the folder of the new address, as a navigation, with no entry', async () => {
        await open('/r/acme/site/files/survey');
        loadStarts(sidebar(), { cause: 'navigation', folder: 'survey' });
        await arrives(sidebar(), 'survey', [item('survey/a.jpg')]);

        Object.assign(h_.route, routeAt('/r/acme/site/files/other'));
        await nextTick();

        expect(sidebar().walks).toEqual([['other', { cause: 'navigation' }]]);
        expect(h_.router.push).not.toHaveBeenCalled();
        expect(h_.router.replace).not.toHaveBeenCalled();
    });

    it('does not walk for a change of the query only', async () => {
        await open('/r/acme/site/files/survey');
        loadStarts(sidebar(), { cause: 'navigation', folder: 'survey' });
        await arrives(sidebar(), 'survey', [item('survey/a.jpg')]);

        h_.route.query = { other: '1' };
        await nextTick();
        expect(sidebar().walks).toEqual([]);
    });
});
