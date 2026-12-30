/**
 * The organizations page of a visitor (no session): the Registry lists organizations to a signed-in user only, so the
 * page sends no list request (GET /orgs, /orgs?ownedOnly=true), which the Registry would refuse with a 401 and the
 * browser would log as an error, and shows the sign-in state. A signed-in user's page asks for the list as before.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import OrganizationsApi from '@/libs/ddb/organizationsApi';

const reg = vi.hoisted(() => ({
    signedIn: false,
    requests: /** @type {string[]} */ ([]),
    isAdmin: () => false,
    getUsername: () => null,
    isLoggedIn() { return this.signedIn; },
    ensureLoggedIn() { return this.signedIn; },
    features: { get: () => false },
    async getRequest(url) {
        this.requests.push(url);
        return [];
    },
    orgs: null
}));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));

const { default: OrganizationsPage } = await import('./OrganizationsPage.vue');
const { _resetPrefListenersForTests } = await import('@/libs/preferences');

let wrapper;
beforeEach(() => {
    globalThis.HubOptions = {};
    _resetPrefListenersForTests();
    localStorage.clear();
    reg.requests = [];
    reg.orgs = new OrganizationsApi(/** @type {any} */ (reg));
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    _resetPrefListenersForTests();
});

async function render() {
    wrapper = mount(OrganizationsPage, {
        global: {
            plugins: [PrimeVue],
            mocks: { $router: { push: vi.fn() }, $route: { fullPath: '/r', params: {}, query: {} }, $notify: { error: vi.fn(), success: vi.fn() } },
            stubs: {
                OrganizationDialog: true, OrganizationMembersDialog: true, MessageDialog: true, DialogHost: true,
                Paginator: true, RouterLink: { props: ['to'], template: '<a><slot /></a>' }
            }
        }
    });
    await flushPromises();
}

describe('OrganizationsPage of a visitor', () => {
    it('sends no request for the list and shows the sign-in state', async () => {
        reg.signedIn = false;
        await render();
        expect(reg.requests.filter(url => url.startsWith('/orgs'))).toEqual([]);
        expect(wrapper.vm.loadKind).toBe('sign-in');
        expect(wrapper.find('.org-list').exists()).toBe(false);
    });

    it('offers no new organization to an account without a plan', async () => {
        reg.signedIn = true;
        reg.account = { value: { guest: true } };
        await render();
        expect(wrapper.text()).not.toContain('Create Organization');
        delete reg.account;
    });

    it('asks for the list of a signed-in user', async () => {
        reg.signedIn = true;
        await render();
        expect(reg.requests).toEqual(['/orgs?ownedOnly=true']);
        expect(wrapper.vm.loadKind).toBeNull();
    });
});
