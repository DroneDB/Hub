/**
 * The tasks of a dataset are for the members of its organization: the dataset page of a signed-in user who is not a member
 * of a public organization (GET /orgs gives canRead and no isMember) and of a visitor sends no task request at all (list,
 * event stream, task), and has no Tasks tab; a Read Only member reads them. The page, the task store, the build manager
 * and the access check are the real ones (main.js installs the check); the client is a fake that records every address.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils';
import { ref, reactive } from 'vue';
import { createPinia } from 'pinia';
import PrimeVue from 'primevue/config';
import ddb from 'ddb';

const h_ = vi.hoisted(() => ({ dataset: null, route: null }));

vi.mock('vue-router', async importOriginal => ({
    ...(await importOriginal()),
    useRoute: () => h_.route, useRouter: () => ({ replace: vi.fn(async () => {}) }), onBeforeRouteLeave: vi.fn(), onBeforeRouteUpdate: vi.fn()
}));
vi.mock('@/libs/api/sharedRegistry', () => ({
    default: {
        Organization: () => ({ Dataset: () => h_.dataset, readableInfo: async () => null }),
        isLoggedIn: () => true,
        getUsername: () => 'u',
        features: { value: () => null, get: () => false }
    }
}));
vi.mock('@/libs/sse', () => ({ openEventStream: vi.fn(opts => { h_.streams.push(opts.url); }) }));
vi.mock('@/composables/useDatasetListing', () => ({
    useDatasetListing: () => ({
        files: ref([]), selected: ref([]), currentPath: ref(null), isLoading: ref(false), unreadable: ref(false), addEntry: vi.fn(), removed: vi.fn()
    })
}));
vi.mock('@/composables/useDatasetActions', () => ({
    useDatasetActions: () => ({ showError: vi.fn(), confirmBuild: vi.fn(), move: vi.fn(), upload: vi.fn(), remove: vi.fn() })
}));
vi.mock('@/composables/useDatasetClipboard', () => ({ useDatasetClipboard: () => ({}) }));
vi.mock('@/composables/useOpenItem', () => ({ useOpenItem: () => ({ openItem: vi.fn() }) }));
vi.mock('@/composables/useDatasetShortcuts', () => ({ useDatasetShortcuts: vi.fn() }));
vi.mock('@/composables/useBuildEvents', () => ({ useBuildEvents: () => ({ watchBuildEvents: vi.fn(), handleBuildStarted: vi.fn(), handleBuildError: vi.fn() }) }));
vi.mock('@/composables/useHeavyTask', () => ({ useHeavyTask: () => ({ runHeavyTask: vi.fn() }) }));
vi.mock('@/features/viewers/splat/useSplatDownloads', () => ({ useSplatDownloads: () => ({ download: vi.fn() }) }));
vi.mock('@/composables/useViewActions', () => ({ useViewActions: () => ({ rename: vi.fn(), remove: vi.fn() }) }));
vi.mock('@/features/viewers/map/DatasetMap.vue', () => ({ default: { render: () => null } }));
vi.mock('./TaskHistory.vue', async () => {
    const vue = await import('vue');
    return { __esModule: true, default: vue.defineComponent({ render: () => vue.h('div', { class: 'tasks-stub' }) }) };
});

const { default: ViewDataset } = await import('./ViewDataset.vue');
const { default: taskMonitor } = await import('@/libs/tasks/taskMonitor');
const { mayReadTasks } = await import('@/libs/tasks/taskAccess');
const { default: Dataset } = await import('@/libs/ddb/dataset');

const T = ddb.entry.type;
const ROOT = { path: 'ddb://h/acme/site', type: T.DRONEDB, size: 1, properties: { entries: 1, permissions: { canRead: true, canWrite: false } } };
const nothing = { inheritAttrs: false, props: ['dataset', 'dialogs'], render: () => null };
const stubs = {
    FileBrowser: nothing, Message: nothing, Loader: nothing, RouterLink: RouterLinkStub, DialogHost: nothing,
    ClipboardPanel: nothing, DatasetLightbox: nothing, Explorer: nothing, TableView: nothing, DetailPanel: nothing
};

/**
 * A client of the Registry that records every address it is asked for: the user (signed in or not) and the organization
 * as GET /orgs gives it.
 */
function fakeRegistry({ loggedIn, organization }) {
    const asked = [];
    const answer = url => {
        if (url === '/orgs' || url === '/orgs/public') return organization ? [organization] : [];
        if (url.includes('/tasks')) return [{ taskId: 't1', toolId: 'build', state: 'Processing', path: 'a.tif' }];
        if (url.includes('/meta/')) return [];
        return [ROOT];
    };
    const request = url => { asked.push(url); return Promise.resolve(answer(url)); };
    const registry = {
        url: 'https://hub.test', remote: 'hub.test', secure: true, asked,
        isLoggedIn: () => loggedIn, authHeaders: () => ({}), addEventListener: () => {},
        getRequest: request, postRequest: request, postFormData: request, fetchRaw: request
    };
    registry.Organization = org => ({ readableInfo: async () => (await request(loggedIn ? '/orgs' : '/orgs/public')).find(o => o.slug === org) ?? null });
    return registry;
}

let wrapper;
let registry;
async function open({ loggedIn = true, organization }) {
    registry = fakeRegistry({ loggedIn, organization });
    h_.dataset = new Dataset(registry, 'acme', 'site');
    h_.route = reactive({ params: { org: 'acme', ds: 'site' }, query: {}, hash: '' });
    window.history.replaceState(null, '', '/r/acme/site');
    document.body.insertAdjacentHTML('beforeend', '<div id="app"></div>');
    wrapper = mount(ViewDataset, { attachTo: document.getElementById('app'), global: { stubs, plugins: [createPinia(), PrimeVue] } });
    await flushPromises();
    await vi.advanceTimersByTimeAsync(130000);
    await flushPromises();
}
const taskRequests = () => registry.asked.filter(url => /\/tasks(\/|\?|$)/.test(url));
const tabs = () => wrapper.findAll('[role="tab"]').map(t => t.text());

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    window.HubOptions = { appName: 'DroneDB' };
    h_.streams = [];
    // As main.js does
    taskMonitor.setAccessCheck(mayReadTasks);
});
afterEach(() => {
    wrapper?.unmount();
    document.getElementById('app')?.remove();
    taskMonitor.setAccessCheck(null);
    vi.useRealTimers();
});

describe('the dataset page and the tasks of a dataset', () => {
    it('sends no task request for a signed-in user who only reads a public organization, and has no Tasks tab', async () => {
        await open({ organization: { slug: 'acme', isPublic: true, permissions: { canRead: true, isMember: false } } });
        expect(registry.asked).toContain('/orgs');
        expect(taskRequests()).toEqual([]);
        expect(h_.streams).toEqual([]);
        expect(tabs()).not.toContain('Tasks');
    });

    it('sends no request at all about tasks or organizations for a visitor', async () => {
        await open({ loggedIn: false, organization: null });
        expect(taskRequests()).toEqual([]);
        expect(h_.streams).toEqual([]);
        expect(tabs()).not.toContain('Tasks');
    });

    it('reads the tasks of a Read Only member, with the Tasks tab', async () => {
        await open({ organization: { slug: 'acme', isPublic: true, permissions: { canRead: true, isMember: true } } });
        expect(taskRequests().length).toBeGreaterThan(0);
        expect(tabs()).toContain('Tasks');
    });
});
