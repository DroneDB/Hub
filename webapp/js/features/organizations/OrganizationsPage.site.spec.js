/**
 * The organizations page on a customer's site: the customer's organizations without a switch or an owner column, and,
 * for a user who has none there, where their own data is.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import OrganizationsApi from '@/libs/ddb/organizationsApi';

const SITE = { id: 'a', name: 'Acme Surveys' };
const reg = vi.hoisted(() => ({
    list: [], requests: /** @type {string[]} */ ([]),
    isAdmin: () => false,
    getUsername: () => 'kim',
    isLoggedIn: () => true,
    ensureLoggedIn: () => true,
    features: null,
    async getRequest(url) {
        this.requests.push(url);
        return this.list;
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
    reg.features = { get: () => false, value: name => ({ site: SITE, mainAddress: 'https://hub.dronedb.app' })[name] ?? null };
    reg.orgs = new OrganizationsApi(/** @type {any} */ (reg));
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    _resetPrefListenersForTests();
});

async function render(list) {
    reg.list = list;
    wrapper = mount(OrganizationsPage, {
        global: {
            plugins: [PrimeVue],
            mocks: { $router: { push: vi.fn() }, $route: { fullPath: '/r', params: {}, query: {} }, $notify: { error: vi.fn(), success: vi.fn() } },
            stubs: { DialogHost: true, Paginator: true, RouterLink: { props: ['to'], template: '<a><slot /></a>' } }
        }
    });
    await flushPromises();
}

describe('OrganizationsPage on a customer\'s site', () => {
    it('lists what the customer has that the user may open, with no switch, owner or Create', async () => {
        await render([{ slug: 'north', name: 'North Quarry', owner: 'acme', brandId: 'a' }, { slug: 'kim', name: 'Kim', owner: 'kim', brandId: 'k' }]);
        expect(reg.requests).toEqual(['/orgs']);
        expect(wrapper.text()).toContain('The organizations of Acme Surveys that you can open.');
        expect(wrapper.text()).toContain('North Quarry');
        expect(wrapper.text()).not.toContain('Kim');
        expect(wrapper.find('#organizations-show-all').exists()).toBe(false);
        expect(wrapper.find('.org-col-owner').exists()).toBe(false);
        expect(wrapper.text()).not.toContain('Create Organization');
    });

    it('says to a user of no team of the customer where their own data is', async () => {
        await render([{ slug: 'kim', name: 'Kim', owner: 'kim', brandId: 'k' }]);
        expect(wrapper.text()).toContain('You have no organization here');
        expect(wrapper.text()).toContain('Your account is not in a team of Acme Surveys.');
        expect(wrapper.find('a.site-action').attributes('href')).toBe('https://hub.dronedb.app');
        expect(wrapper.find('.org-page-header').exists()).toBe(false);
    });
});
