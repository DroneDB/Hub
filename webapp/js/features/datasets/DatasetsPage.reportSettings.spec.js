/**
 * The Report settings button in the header of an organization: the rule of its row on the Organizations page (every
 * member has it, a visitor of a public organization does not), and the dialog, which an administrator of the
 * organization (or of the instance) edits and the other members read.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import PrimeVue from 'primevue/config';

const reg = vi.hoisted(() => ({
    admin: false,
    isAdmin: () => reg.admin,
    isLoggedIn: () => true,
    features: { get: () => false, value: () => undefined },
    Organization: null
}));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));

const { default: DatasetsPage } = await import('./DatasetsPage.vue');

const ADMINISTRATOR = { canRead: true, canWrite: true, canDelete: true, canManageMembers: true, isMember: true };
const VISITOR = { canRead: true, canWrite: false, canDelete: false, canManageMembers: false, isMember: false };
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
                ReportSettingsDialog: { name: 'ReportSettingsDialog', props: ['orgSlug', 'canEdit'], emits: ['close'], template: '<div />' }
            }
        }
    });
    await flushPromises();
}
const button = () => wrapper.find('.org-header button[aria-label="Report settings"]');
const dialog = () => wrapper.findComponent({ name: 'ReportSettingsDialog' });
async function open(permissions) {
    await render(permissions);
    await button().trigger('click');
    return dialog().props();
}

beforeEach(() => {
    globalThis.HubOptions = {};
    localStorage.clear();
    reg.admin = false;
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
});

describe('DatasetsPage: Report settings', () => {
    it('is in the header for a member who can only read, as the one action', async () => {
        await render(READER);
        expect(button().exists()).toBe(true);
        expect(wrapper.findAll('.org-actions button')).toHaveLength(1);
    });

    it.each([['a visitor of a public organization', VISITOR], ['nobody signed in', null]])('is not there for %s', async (_who, permissions) => {
        await render(permissions);
        expect(button().exists()).toBe(false);
    });

    it('opens editable for an administrator of the organization, and for one of the instance', async () => {
        expect(await open(ADMINISTRATOR)).toEqual({ orgSlug: 'acme', canEdit: true });
        wrapper.unmount();
        reg.admin = true;
        expect((await open(VISITOR)).canEdit).toBe(true);
    });

    it('opens read-only for another member, and for an administrator while the organizations are read-only', async () => {
        expect((await open(READER)).canEdit).toBe(false);
        wrapper.unmount();
        globalThis.HubOptions = { readOnlyOrgs: true };
        expect((await open(ADMINISTRATOR)).canEdit).toBe(false);
    });

    it('closes with the dialog', async () => {
        await open(ADMINISTRATOR);
        dialog().vm.$emit('close');
        await flushPromises();
        expect(dialog().exists()).toBe(false);
    });
});
