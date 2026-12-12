/**
 * The saved views on the dataset page: read from meta/get/views (not from the dataset info),
 * given to the folder tree and the details panel, read again from the server when the window
 * is focused and after a rename or delete, absent from the page when they cannot be read at
 * first, and kept as they were when a read again fails.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { ref, h, defineComponent, onMounted } from 'vue';
import { createPinia } from 'pinia';

const h_ = vi.hoisted(() => ({ dataset: null, actions: null, listReports: null, reportActions: null }));

vi.mock('vue-router', () => ({ useRouter: () => ({ replace: vi.fn() }), useRoute: () => ({ params: { org: 'org', ds: 'ds' } }), onBeforeRouteLeave: vi.fn(), onBeforeRouteUpdate: vi.fn() }));
vi.mock('@/libs/api/sharedRegistry', () => ({
    default: {
        Organization: () => ({ Dataset: () => h_.dataset }),
        isLoggedIn: () => true,
        getUsername: () => 'user',
        features: { value: () => null, get: () => false }
    }
}));
vi.mock('@/libs/build/buildManager', () => ({
    default: { registerDataset: vi.fn(), unregisterDataset: vi.fn(), loadBuilds: () => Promise.resolve() }
}));
vi.mock('@/composables/useDatasetListing', () => ({
    useDatasetListing: () => ({
        files: ref([]), selected: ref([]), currentPath: ref(null), isLoading: ref(false), unreadable: ref(false), addEntry: vi.fn(), removed: vi.fn()
    })
}));
vi.mock('@/composables/useDatasetActions', () => ({ useDatasetActions: () => ({ showError: vi.fn(), confirmBuild: vi.fn(), move: vi.fn(), upload: vi.fn() }) }));
vi.mock('@/composables/useDatasetClipboard', () => ({ useDatasetClipboard: () => ({}) }));
vi.mock('@/composables/useOpenItem', () => ({ useOpenItem: () => ({ openItem: vi.fn() }) }));
vi.mock('@/composables/useDatasetShortcuts', () => ({ useDatasetShortcuts: vi.fn() }));
vi.mock('@/composables/useBuildEvents', () => ({ useBuildEvents: () => ({ watchBuildEvents: vi.fn(), handleBuildStarted: vi.fn(), handleBuildError: vi.fn() }) }));
vi.mock('@/composables/useHeavyTask', () => ({ useHeavyTask: () => ({ runHeavyTask: vi.fn() }) }));
vi.mock('@/features/viewers/splat/useSplatDownloads', () => ({ useSplatDownloads: () => ({ download: vi.fn() }) }));
vi.mock('@/composables/useViewActions', () => ({
    useViewActions: opts => {
        h_.actions = { opts, rename: vi.fn(), remove: vi.fn() };
        return h_.actions;
    }
}));
// The reports are read through their own store (the views spec follows the views' reads of the meta list)
vi.mock('@/libs/reports/reportStore', async importOriginal => ({ ...await importOriginal(), listReports: (...args) => h_.listReports(...args) }));
vi.mock('@/features/reports/useReportActions', () => ({
    useReportActions: opts => {
        h_.reportActions = { opts, create: vi.fn(), edit: vi.fn(), duplicate: vi.fn(), remove: vi.fn() };
        return h_.reportActions;
    }
}));
vi.mock('@/features/viewers/map/DatasetMap.vue', () => ({ default: { render: () => null } }));
vi.mock('./TaskHistory.vue', () => ({ default: { render: () => null } }));

const { default: ViewDataset } = await import('./ViewDataset.vue');

const item = (id, uid, name, path = 'ortho.tif') => ({
    id, mtime: 1, data: JSON.stringify({
        v: 1, uid, name, base: { path, hash: '' }, layers: [{ path, hash: '', opacity: 1, visible: true, vizParams: null }],
        split: { on: false, positions: [1] }, view: null, display: { basemap: null }, analysis: { target: null }
    })
});

// The tree and the details panel only record what the page gives them
const FileBrowserStub = defineComponent({
    props: {
        views: { type: Array, default: () => [] },
        reports: { type: Array, default: () => [] },
        unreadableReports: { type: Array, default: () => [] },
        canWrite: Boolean,
        dataset: { type: Object, default: null },
        rootNodes: { type: Function, default: null }
    },
    // The tree asks for the root of the dataset when it mounts, as the real one does
    setup(props) { onMounted(() => props.rootNodes?.()); },
    render() { return h('div', { class: 'browser' }, this.views.map(v => v.name).join('|')); }
});
const slotted = { render() { return h('div', [this.$slots.first?.(), this.$slots.second?.()]); } };
const nothing = { inheritAttrs: false, props: ['dataset', 'dialogs'], render: () => null };
const stubs = {
    FileBrowser: FileBrowserStub, Panel: slotted, TabSwitcher: slotted, Message: nothing, Loader: nothing,
    DialogHost: nothing, ClipboardPanel: nothing, DatasetLightbox: nothing, Explorer: nothing, TableView: nothing, DetailPanel: nothing
};

let wrapper;
const mountPage = async () => {
    document.body.insertAdjacentHTML('beforeend', '<div id="app"></div>');
    wrapper = mount(ViewDataset, { global: { stubs, plugins: [createPinia()] } });
    await flushPromises();
};
const shown = () => wrapper.findComponent(FileBrowserStub).props('views').map(v => v.name);

beforeEach(() => {
    window.HubOptions = { appName: 'DroneDB' };
    h_.listReports = vi.fn(() => Promise.resolve({ reports: [], unreadable: [] }));
    h_.dataset = {
        info: vi.fn(() => Promise.resolve([])),
        metaGet: vi.fn(() => Promise.resolve([item('1', 'v_bbbbbbbb', 'Beta'), item('2', 'v_aaaaaaaa', 'Alpha')]))
    };
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

describe('ViewDataset saved views', () => {
    it('reads them with meta/get/views once the dataset answered, and gives the tree the list sorted by name', async () => {
        let answer;
        h_.dataset.info = vi.fn(() => new Promise(resolve => { answer = resolve; }));
        await mountPage();
        // A busy dataset would refuse them: not asked before the dataset answered
        expect(h_.dataset.metaGet).not.toHaveBeenCalled();
        answer([]);
        await flushPromises();
        expect(h_.dataset.metaGet).toHaveBeenCalledTimes(1);
        expect(h_.dataset.metaGet.mock.calls[0][0]).toBe('views');
        expect(shown()).toEqual(['Alpha', 'Beta']);
    });

    it('reads the list again from the server, not from the cache, when the window is focused', async () => {
        await mountPage();
        h_.dataset.metaGet.mockResolvedValueOnce([item('3', 'v_cccccccc', 'Gamma')]);
        window.dispatchEvent(new Event('focus'));
        await flushPromises();
        expect(h_.dataset.metaGet).toHaveBeenCalledTimes(2);
        expect(h_.dataset.metaGet.mock.calls[1]).toEqual(['views', '', { cache: false }]);
        expect(shown()).toEqual(['Gamma']);
    });

    it('reads the list again from the server after a rename or a delete', async () => {
        await mountPage();
        h_.dataset.metaGet.mockResolvedValueOnce([item('4', 'v_aaaaaaaa', 'Alpha, renamed')]);
        h_.actions.opts.onChanged();
        await flushPromises();
        expect(h_.dataset.metaGet.mock.calls[1]).toEqual(['views', '', { cache: false }]);
        expect(shown()).toEqual(['Alpha, renamed']);
    });

    it('ends up with the answer of the latest read when an older one is slower', async () => {
        await mountPage();
        let slow;
        h_.dataset.metaGet.mockImplementationOnce(() => new Promise(resolve => { slow = resolve; }));
        h_.dataset.metaGet.mockResolvedValueOnce([item('5', 'v_dddddddd', 'Newest')]);
        window.dispatchEvent(new Event('focus'));
        h_.actions.opts.onChanged();
        await flushPromises();
        slow([item('6', 'v_eeeeeeee', 'Stale')]);
        await flushPromises();
        expect(shown()).toEqual(['Newest']);
    });

    it('has no views when the dataset has none (a 404)', async () => {
        h_.dataset.metaGet.mockRejectedValue(Object.assign(new Error('No metadata found for key views'), { status: 404 }));
        await mountPage();
        expect(shown()).toEqual([]);
        expect(console.error).not.toHaveBeenCalled();
    });

    it('shows no views and logs when the list cannot be read, and the page stays', async () => {
        h_.dataset.metaGet.mockRejectedValue(Object.assign(new Error('boom'), { status: 500 }));
        await mountPage();
        expect(shown()).toEqual([]);
        expect(console.error).toHaveBeenCalledWith('Cannot load the saved views:', expect.any(Error));
        expect(wrapper.find('.browser').exists()).toBe(true);
    });

    it('keeps the last list when a read again (on focus, after a rename or a delete) fails', async () => {
        await mountPage();
        h_.dataset.metaGet.mockRejectedValueOnce(Object.assign(new Error('offline'), { status: 0 }));
        window.dispatchEvent(new Event('focus'));
        await flushPromises();
        expect(shown()).toEqual(['Alpha', 'Beta']);
        h_.dataset.metaGet.mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 500 }));
        h_.actions.opts.onChanged();
        await flushPromises();
        expect(shown()).toEqual(['Alpha', 'Beta']);
        expect(console.error).toHaveBeenCalledWith('Cannot load the saved views:', expect.any(Error));
    });

    it('gives the tree the rename and delete of the view actions', async () => {
        await mountPage();
        const browser = wrapper.findComponent(FileBrowserStub);
        browser.vm.$emit('renameView', { uid: 'v_aaaaaaaa' });
        browser.vm.$emit('deleteView', { uid: 'v_aaaaaaaa' });
        expect(h_.actions.rename).toHaveBeenCalledWith({ uid: 'v_aaaaaaaa' });
        expect(h_.actions.remove).toHaveBeenCalledWith({ uid: 'v_aaaaaaaa' });
    });
});

describe('ViewDataset reports', () => {
    const report = (uid, name) => ({ id: uid, uid, name, data: {} });
    const browser = () => wrapper.findComponent(FileBrowserStub);

    it('reads them with the store of the reports once the dataset answered, and gives the tree the reports and the unreadable ones', async () => {
        h_.listReports.mockResolvedValue({ reports: [report('r_aaaaaaaa', 'Alpha')], unreadable: [{ id: '9', uid: null, name: null, error: 'not an object' }] });
        let answer;
        h_.dataset.info = vi.fn(() => new Promise(resolve => { answer = resolve; }));
        await mountPage();
        expect(h_.listReports).not.toHaveBeenCalled();
        answer([]);
        await flushPromises();
        expect(h_.listReports).toHaveBeenCalledTimes(1);
        expect(browser().props('reports').map(r => r.name)).toEqual(['Alpha']);
        expect(browser().props('unreadableReports')).toHaveLength(1);
    });

    it('reads them again from the server when the window is focused and after a change by the report actions', async () => {
        await mountPage();
        window.dispatchEvent(new Event('focus'));
        await flushPromises();
        expect(h_.listReports).toHaveBeenLastCalledWith(h_.dataset, { fresh: true });
        h_.listReports.mockClear();
        h_.reportActions.opts.onChanged();
        await flushPromises();
        expect(h_.listReports).toHaveBeenCalledWith(h_.dataset, { fresh: true });
    });

    it('keeps the last list when a read again fails, and logs', async () => {
        h_.listReports.mockResolvedValueOnce({ reports: [report('r_aaaaaaaa', 'Alpha')], unreadable: [] });
        await mountPage();
        h_.listReports.mockRejectedValueOnce(new Error('offline'));
        window.dispatchEvent(new Event('focus'));
        await flushPromises();
        expect(browser().props('reports').map(r => r.name)).toEqual(['Alpha']);
        expect(console.error).toHaveBeenCalledWith('Cannot load the reports:', expect.any(Error));
    });

    it('gives the tree the new, edit, duplicate and delete of the report actions', async () => {
        await mountPage();
        const entry = report('r_aaaaaaaa', 'Alpha');
        browser().vm.$emit('newReport');
        browser().vm.$emit('editReport', entry);
        browser().vm.$emit('duplicateReport', entry);
        browser().vm.$emit('deleteReport', entry);
        expect(h_.reportActions.create).toHaveBeenCalledWith();
        expect(h_.reportActions.edit).toHaveBeenCalledWith(entry);
        expect(h_.reportActions.duplicate).toHaveBeenCalledWith(entry);
        expect(h_.reportActions.remove).toHaveBeenCalledWith(entry);
    });
});
