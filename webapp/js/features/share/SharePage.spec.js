/**
 * The page of a share link: nothing of the dataset before the Registry confirms the link, the states of a link, and
 * where an open link leads.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { h } from 'vue';
import { createRouter, createWebHistory, RouterView } from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';
import PrimeVue from 'primevue/config';
import { ApiError } from '@/libs/ddb/apiError';
import { rememberToken, tokenFor } from '@/libs/shareLinks/tokenMemory';

const m = vi.hoisted(() => ({ open: vi.fn(), info: vi.fn(), loggedIn: false, logout: vi.fn() }));
vi.mock('@/libs/api/sharedRegistry', () => ({
    default: {
        openShareLink: (...args) => m.open(...args),
        Organization: org => ({ Dataset: ds => ({ org, ds, baseApi: `/orgs/${org}/ds/${ds}`, info: (...args) => m.info(...args) }) }),
        getUsername: () => (m.loggedIn ? 'ann' : null),
        isLoggedIn: () => m.loggedIn,
        isAdmin: () => false,
        logout: () => { m.logout(); m.loggedIn = false; return Promise.resolve(); },
        addEventListener: () => { },
        features: { get: () => null }
    }
}));

const { default: SharePage } = await import('./SharePage.vue');
const { ENDED_LINK_TEXT, UNKNOWN_LINK_TEXT, WRONG_PASSWORD_TEXT } = await import('./useShareVisit');

const Blank = { render: () => null };
let router;
let wrapper;

// What the page of the map and the page of the dataset find when they are set up
let arrival;
const Arrival = { setup() { arrival = { hash: window.location.hash, search: window.location.search, reveal: window.history.state?.reveal }; return () => null; } };

async function visit(address = '/s/tok') {
    router = createRouter({
        history: createWebHistory(),
        routes: [
            { path: '/r/:org/:ds', name: 'ViewDataset', component: Blank },
            { path: '/r/:org/:ds/files/:folder(.*)*', name: 'DatasetFolder', component: Arrival },
            { path: '/r/:org/:ds/view/:encodedPath/map', name: 'MapViewer', component: Arrival },
            { path: '/s/:token/:rest(.*)*', name: 'Share', component: SharePage },
            { path: '/:pathMatch(.*)*', name: 'NotFound', component: Blank }
        ]
    });
    await router.push(address);
    wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: [router, createPinia(), PrimeVue] } });
    await flushPromises();
}

const field = () => wrapper.find('#share-password');
const openButton = () => wrapper.find('button[type="submit"]');
async function send(password) {
    await field().setValue(password);
    await wrapper.find('form').trigger('submit');
    await flushPromises();
}
const opened = { state: 'open', orgSlug: 'acme', dsSlug: 'site' };

beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setActivePinia(createPinia());
    window.HubOptions = { appName: 'DroneDB' };
    m.loggedIn = false;
    m.open.mockReset();
    m.info.mockReset();
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
    vi.useRealTimers();
});

describe('the page of a share link', () => {
    it('shows only the loading indicator until the Registry answers, and no name in the title', async () => {
        m.open.mockReturnValue(new Promise(() => { }));
        await visit();
        expect(wrapper.text()).toBe('Loading');
        expect(wrapper.find('form').exists()).toBe(false);
        expect(document.title).toBe('Shared link - DroneDB');
    });

    it('opens a link without a password and goes to the page of the address, remembering the token', async () => {
        m.open.mockResolvedValue(opened);
        await visit('/s/tok/view/YS50aWY%3D/map?x=1#h');
        expect(router.currentRoute.value.fullPath).toBe('/r/acme/site/view/YS50aWY%3D/map?x=1#h');
        expect(m.open).toHaveBeenCalledWith('tok', undefined);
        expect(tokenFor({ org: 'acme', ds: 'site' })).toBe('tok');
    });

    it.each([
        ['the style of a raster', '/view/YS50aWY%3D/map', '?x=a%26b&x=%2B', '#path=ortho%2Bdtm.tif&formula=NDVI', undefined],
        ['the file to select', '/files/a', '?select=b%20c.jpg&x=%2B', '#k=%26', 'a/b c.jpg']
    ])('gives the page %s before it is set up, with the query and the hash as the link has them', async (_, page, search, hash, reveal) => {
        m.open.mockResolvedValue(opened);
        await visit(`/s/tok${page}${search}${hash}`);
        expect(window.location.pathname).toBe(`/r/acme/site${page}`);
        expect(arrival).toEqual({ hash, search: search.replace('select=b%20c.jpg&', ''), reveal });
        // The state is for that page: the next one does not get it
        await router.push('/r/acme/site/files/z');
        expect(window.history.state.reveal).toBeUndefined();
    });

    it('asks for the password, says when it is wrong with the focus still in the field, then opens', async () => {
        m.open.mockResolvedValueOnce({ state: 'password-required' });
        await visit();
        expect(document.activeElement).toBe(field().element);
        expect(wrapper.find('label').attributes('for')).toBe('share-password');

        m.open.mockRejectedValueOnce(new ApiError('Bad Request', 400, { errors: { password: ['x'] } }));
        await send('wrong password');
        const described = document.getElementById(field().attributes('aria-describedby'));
        expect(described.textContent).toBe(WRONG_PASSWORD_TEXT);
        expect(field().attributes('aria-invalid')).toBe('true');
        expect(wrapper.find('[role="alert"]').text()).toBe(WRONG_PASSWORD_TEXT);
        expect(document.activeElement).toBe(field().element);

        m.open.mockResolvedValueOnce(opened);
        await send('right password');
        expect(m.open).toHaveBeenLastCalledWith('tok', 'right password');
        expect(router.currentRoute.value.fullPath).toBe('/r/acme/site');
    });

    it('waits as long as the Registry says after too many attempts', async () => {
        vi.useFakeTimers();
        m.open.mockResolvedValueOnce({ state: 'password-required' });
        await visit();
        m.open.mockRejectedValueOnce(new ApiError('Too many', 429, { retryAfter: 2 }));
        await send('wrong password');
        expect(openButton().element.disabled).toBe(true);
        expect(wrapper.find('.field-error').text()).toContain('2 seconds');

        await vi.advanceTimersByTimeAsync(3000);
        expect(openButton().element.disabled).toBe(false);
        expect(wrapper.find('.field-error').exists()).toBe(false);
    });

    it.each([
        [404, UNKNOWN_LINK_TEXT],
        [410, ENDED_LINK_TEXT]
    ])('shows the state of a %i, with nothing to sign in with', async (status, text) => {
        m.open.mockRejectedValue(new ApiError('no', status));
        await visit();
        expect(wrapper.find('h1').text()).toBe(text);
        expect(wrapper.find('button').exists()).toBe(false);
        expect(wrapper.find('a').exists()).toBe(false);
    });

    it('offers Try again after a failure of the connection or of the server', async () => {
        m.open.mockRejectedValueOnce(new ApiError('Network error', 0)).mockResolvedValueOnce(opened);
        await visit();
        await wrapper.find('button').trigger('click');
        await flushPromises();
        expect(router.currentRoute.value.fullPath).toBe('/r/acme/site');
    });

    it('goes to the dataset without opening the link again while the browser has its session', async () => {
        rememberToken({ org: 'acme', ds: 'site' }, 'tok');
        m.info.mockResolvedValue([{ path: '', properties: { sharedLink: { hideDownloads: false, expiresAt: null } } }]);
        await visit('/s/tok/files/a?select=b.jpg');
        expect(m.open).not.toHaveBeenCalled();
        expect(router.currentRoute.value.fullPath).toBe('/r/acme/site/files/a');
        expect(m.info).toHaveBeenCalledWith({ cache: false, httpCache: 'no-store', skipUnauthorized: true });
    });

    it.each([
        ['refused', () => Promise.reject(new ApiError('no', 401))],
        ['of an open dataset', () => Promise.resolve([{ path: '', properties: {} }])],
        ['busy', () => Promise.reject(new ApiError('busy', 409, { datasetBusy: 'import' }))]
    ])('opens the link when the root entry of the remembered dataset is %s', async (_, root) => {
        rememberToken({ org: 'acme', ds: 'site' }, 'tok');
        m.info.mockImplementation(root);
        m.open.mockResolvedValue(opened);
        await visit();
        expect(m.open).toHaveBeenCalledWith('tok', undefined);
        expect(router.currentRoute.value.fullPath).toBe('/r/acme/site');
    });

    it('ends an account session the Registry refuses, and opens the link without it', async () => {
        m.loggedIn = true;
        m.open.mockRejectedValueOnce(new ApiError('Unauthorized', 401)).mockResolvedValueOnce(opened);
        await visit();
        expect(m.logout).toHaveBeenCalledOnce();
        expect(router.currentRoute.value.fullPath).toBe('/r/acme/site');
    });

    it('does nothing with an answer that arrives after the visitor left', async () => {
        let answer;
        m.open.mockReturnValue(new Promise(resolve => { answer = resolve; }));
        await visit();
        await router.push('/elsewhere');
        await flushPromises();
        answer(opened);
        await flushPromises();
        expect(router.currentRoute.value.fullPath).toBe('/elsewhere');
        expect(tokenFor({ org: 'acme', ds: 'site' })).toBeNull();
    });
});
