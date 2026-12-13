/**
 * The Processing nodes button in the header of an organization: the rule of its row on the Organizations page (an
 * administrator, while the Registry offers stored nodes to the user), the dialog of the organization that is open, and
 * no button once the Registry refused the list.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import PrimeVue from 'primevue/config';

const reg = vi.hoisted(() => ({
    admin: false,
    nodesEnabled: true,
    isAdmin: () => reg.admin,
    isLoggedIn: () => true,
    features: { get: name => name === 'userNodesEnabled' && reg.nodesEnabled, value: () => undefined },
    Organization: null
}));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));

const { default: DatasetsPage } = await import('./DatasetsPage.vue');

const ADMINISTRATOR = { canRead: true, canWrite: true, canDelete: true, canManageMembers: true, isMember: true };
const READER = { canRead: true, canWrite: false, canDelete: false, canManageMembers: false, isMember: true };

let wrapper;

async function render(permissions) {
    reg.Organization = vi.fn(() => ({
        info: () => Promise.resolve({ slug: 'acme', name: 'Acme Drone Lab', permissions }),
        datasetsPage: () => Promise.resolve({ items: [], total: 0 })
    }));
    wrapper = mount(DatasetsPage, {
        global: {
            plugins: [PrimeVue],
            components: { RouterLink: RouterLinkStub },
            mocks: { $route: { params: { org: 'acme' } }, $router: { push: vi.fn() } },
            stubs: {
                DatasetDialog: true, ImportDatasetDialog: true, OrganizationDialog: true, OrganizationMembersDialog: true, MessageDialog: true, DialogHost: true, EmptyState: true, Paginator: true,
                ProcessingNodesDialog: { name: 'ProcessingNodesDialog', props: ['orgSlug', 'orgName'], emits: ['unavailable', 'close'], template: '<div />' }
            }
        }
    });
    await flushPromises();
}
const button = () => wrapper.find('.org-header button[aria-label="Processing nodes"]');
const dialog = () => wrapper.findComponent({ name: 'ProcessingNodesDialog' });

beforeEach(() => {
    globalThis.HubOptions = {};
    localStorage.clear();
    reg.admin = false;
    reg.nodesEnabled = true;
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
});

describe('DatasetsPage: Processing nodes', () => {
    it('is in the header for an administrator of the organization, and not for a reader', async () => {
        await render(ADMINISTRATOR);
        expect(button().exists()).toBe(true);
        wrapper.unmount();
        await render(READER);
        expect(button().exists()).toBe(false);
    });

    it('is there for the administrator of the instance, also when no other action is', async () => {
        reg.admin = true;
        await render(READER);
        expect(wrapper.findAll('.org-actions button')).toHaveLength(1);
        expect(button().exists()).toBe(true);
    });

    it('is not there when the Registry does not offer stored nodes to the user', async () => {
        reg.nodesEnabled = false;
        await render(ADMINISTRATOR);
        expect(button().exists()).toBe(false);
    });

    it('opens the dialog of the organization, and closes with it', async () => {
        await render(ADMINISTRATOR);
        expect(dialog().exists()).toBe(false);
        await button().trigger('click');
        expect(dialog().props()).toEqual({ orgSlug: 'acme', orgName: 'Acme Drone Lab' });
        dialog().vm.$emit('close');
        await flushPromises();
        expect(dialog().exists()).toBe(false);
    });

    it('goes when the Registry refuses the nodes of the organization, and the dialog stays to say it', async () => {
        await render(ADMINISTRATOR);
        await button().trigger('click');
        dialog().vm.$emit('unavailable');
        await flushPromises();
        expect(button().exists()).toBe(false);
        expect(dialog().exists()).toBe(true);
    });
});
