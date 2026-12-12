/**
 * The Processing nodes button of an organization row: an administrator of the organization has it, while the Registry
 * offers stored nodes to the user; a member who is not an administrator, a user the feature is off for, and an
 * organization the Registry refused the list for do not.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';

const reg = vi.hoisted(() => ({
    admin: false,
    nodesEnabled: true,
    isAdmin: () => reg.admin,
    getUsername: () => 'ann',
    features: { get: name => name === 'userNodesEnabled' && reg.nodesEnabled },
    orgs: { getOrganizations: null }
}));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));

const { default: OrganizationsPage } = await import('./OrganizationsPage.vue');

const permissions = (canWrite, canManageMembers, isMember = true) => ({ canRead: true, canWrite, canDelete: false, canManageMembers, isMember });
const ORGS = [
    { slug: 'owned', name: 'Owned', owner: 'ann', isPublic: false, datasetCount: 2, permissions: permissions(true, true) },
    { slug: 'reader', name: 'Reader', owner: 'bob', isPublic: false, datasetCount: 3, permissions: permissions(false, false) },
    { slug: 'visited', name: 'Visited', owner: 'bob', isPublic: true, permissions: permissions(false, false, false) }
];

let wrapper;

async function render() {
    globalThis.HubOptions = { readOnlyOrgs: false };
    localStorage.clear();
    reg.orgs.getOrganizations = vi.fn(() => Promise.resolve(ORGS.map(org => ({ org }))));
    wrapper = mount(OrganizationsPage, {
        global: {
            plugins: [PrimeVue],
            mocks: { $router: { push: vi.fn() }, $notify: { error: vi.fn() } },
            stubs: {
                OrganizationDialog: true, OrganizationMembersDialog: true, MessageDialog: true, DialogHost: true, Paginator: true, ReportSettingsDialog: true,
                ProcessingNodesDialog: { name: 'ProcessingNodesDialog', props: ['orgSlug', 'orgName'], emits: ['unavailable', 'close'], template: '<div data-test="nodes-dialog" :data-org="orgSlug" :data-name="orgName" />' },
                RouterLink: { template: '<a><slot /></a>' }
            }
        }
    });
    await flushPromises();
}
const card = slug => wrapper.findAll('.org-row').find(c => c.text().includes(slug));
const nodesButton = slug => card(slug).find('button[aria-label="Processing nodes"]');

beforeEach(() => {
    reg.admin = false;
    reg.nodesEnabled = true;
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    localStorage.clear();
});

describe('OrganizationsPage: Processing nodes', () => {
    it('is on the row of an organization the user administers, and on no other', async () => {
        await render();
        expect(nodesButton('Owned').exists()).toBe(true);
        expect(nodesButton('Reader').exists()).toBe(false);
        expect(nodesButton('Visited').exists()).toBe(false);
    });

    it('is for the administrator of the instance in any organization they can see', async () => {
        reg.admin = true;
        await render();
        expect(nodesButton('Reader').exists()).toBe(true);
        expect(nodesButton('Visited').exists()).toBe(true);
    });

    it('is nowhere when the Registry does not offer stored nodes to the user', async () => {
        reg.nodesEnabled = false;
        await render();
        expect(wrapper.findAll('button[aria-label="Processing nodes"]')).toHaveLength(0);
    });

    it('opens the dialog of that organization, and closes with it', async () => {
        await render();
        await nodesButton('Owned').trigger('click');
        const dialog = wrapper.find('[data-test="nodes-dialog"]');
        expect(dialog.attributes('data-org')).toBe('owned');
        expect(dialog.attributes('data-name')).toBe('Owned');
        wrapper.findComponent({ name: 'ProcessingNodesDialog' }).vm.$emit('close');
        await flushPromises();
        expect(wrapper.find('[data-test="nodes-dialog"]').exists()).toBe(false);
    });

    it('takes the button away from an organization the Registry refused the nodes for', async () => {
        await render();
        await nodesButton('Owned').trigger('click');
        wrapper.findComponent({ name: 'ProcessingNodesDialog' }).vm.$emit('unavailable');
        wrapper.findComponent({ name: 'ProcessingNodesDialog' }).vm.$emit('close');
        await flushPromises();
        expect(nodesButton('Owned').exists()).toBe(false);
    });
});
