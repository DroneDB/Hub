/**
 * The Organizations page and the datasets page of an organization offer Edit organization, the logo of its dialog and
 * Members by the same rules (libs/organizationList): the permissions first, then the read-only organizations option and
 * member management. The Public organization is like any other for Edit and Members (the Registry lets its owner do
 * both) and is never offered for deletion.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { can, permissionsOfLevel } from '@/libs/datasetPermissions';
import { Features } from '@/libs/features';

const reg = vi.hoisted(() => ({
    memberManagement: true,
    isAdmin: () => false,
    isLoggedIn: () => true,
    getUsername: () => 'ann',
    features: { get: name => name === 'organizationMemberManagement' && reg.memberManagement, value: () => undefined },
    Organization: null,
    orgs: { getOrganizations: null }
}));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));

const { default: OrganizationsPage } = await import('./OrganizationsPage.vue');
const { default: DatasetsPage } = await import('@/features/datasets/DatasetsPage.vue');
const { _resetPrefListenersForTests } = await import('@/libs/preferences');

const STUBS = {
    OrganizationDialog: true, OrganizationMembersDialog: true, ReportSettingsDialog: true, DatasetDialog: true,
    ImportDatasetDialog: true, MessageDialog: true, DialogHost: true, Paginator: true, DatasetLocationsMap: true
};

// The organization as the Registry sends it to a member of `level` (its owner and an administrator get Admin)
const organization = (level, { slug = 'team', owner = 'bob' } = {}) => ({
    slug, name: slug, owner, isPublic: slug === 'public', datasetCount: 1,
    permissions: { ...permissionsOfLevel(level), canManageMembers: level >= 3 }
});

let wrapper;
beforeEach(() => {
    localStorage.clear();
    _resetPrefListenersForTests();
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    reg.memberManagement = true;
    delete globalThis.HubOptions;
    _resetPrefListenersForTests();
});

const dialogLogo = () => wrapper.findComponent({ name: 'OrganizationDialog' }).props('canManageLogo');
const has = (scope, label) => scope.find(`button[aria-label="${label}"]`).exists();

/** What the Organizations page offers on the row of `org`: Edit, the logo of the Edit dialog, Members and Delete. */
async function organizationsPage(org) {
    reg.orgs.getOrganizations = vi.fn(() => Promise.resolve([{ org }]));
    wrapper = mount(OrganizationsPage, {
        global: {
            plugins: [PrimeVue],
            mocks: { $router: { push: vi.fn() }, $notify: { error: vi.fn(), success: vi.fn() } },
            stubs: { ...STUBS, RouterLink: { template: '<a><slot /></a>' } }
        }
    });
    await flushPromises();
    const row = wrapper.findAll('.org-row').find(r => r.text().includes(org.slug));
    const offered = {
        edit: has(row, 'Edit organization'),
        members: has(row, 'Manage members'),
        delete: has(row, 'Delete organization')
    };
    // The dialog is opened whatever the button says, to read the logo rule on its own
    wrapper.vm.editOrganization(wrapper.vm.organizations.find(o => o.slug === org.slug));
    await flushPromises();
    const logo = dialogLogo();
    wrapper.unmount();
    wrapper = null;
    return { ...offered, logo };
}

/** What the header of the datasets page of `org` offers: Edit, the logo of the Edit dialog and Members. */
async function datasetsPage(org) {
    reg.Organization = vi.fn(() => ({
        info: () => Promise.resolve({ name: org.name, slug: org.slug, owner: org.owner, isPublic: org.isPublic, permissions: org.permissions }),
        datasetsPage: () => Promise.resolve({ items: [], total: 0 }),
        datasetLocations: vi.fn(() => Promise.resolve([])),
        datasets: () => Promise.resolve([])
    }));
    wrapper = mount(DatasetsPage, {
        global: {
            plugins: [PrimeVue],
            components: { RouterLink: RouterLinkStub },
            mocks: { $route: { params: { org: org.slug } }, $router: { push: vi.fn() }, $notify: { error: vi.fn(), success: vi.fn() } },
            stubs: { ...STUBS, EmptyState: true }
        }
    });
    await flushPromises();
    const offered = { edit: has(wrapper, 'Edit Organization'), members: has(wrapper, 'Manage members') };
    wrapper.vm.openOrgDialog();
    await flushPromises();
    const logo = dialogLogo();
    wrapper.unmount();
    wrapper = null;
    return { ...offered, logo };
}

/** The actions both pages offer, which must be the same: Edit, logo and Members. */
async function onBothPages(org) {
    const list = await organizationsPage(org);
    const header = await datasetsPage(org);
    const { edit, members, logo } = list;
    expect(header).toEqual({ edit, members, logo });
    return list;
}

describe('Edit organization, its logo and Members on the two pages', () => {
    describe.each([0, 1, 2, 3])('at level %s', level => {
        it.each([false, true])('agree with read-only organizations %s', async readOnlyOrgs => {
            globalThis.HubOptions = { readOnlyOrgs };
            const allowed = permissionsOfLevel(level);
            const shown = await onBothPages(organization(level));
            expect(shown.edit).toBe(can('organization.edit', allowed) && !readOnlyOrgs);
            expect(shown.logo).toBe(shown.edit);
            expect(shown.members).toBe(can('organization.manageMembers', allowed) && !readOnlyOrgs);
            expect(shown.delete).toBe(can('organization.delete', allowed) && !readOnlyOrgs);
        });
    });

    it('hide Edit, the logo and Members from an Admin when organizations are read-only, and show them without it', async () => {
        globalThis.HubOptions = { readOnlyOrgs: true };
        expect(await onBothPages(organization(3))).toEqual({ edit: false, logo: false, members: false, delete: false });
        globalThis.HubOptions = { readOnlyOrgs: false };
        expect(await onBothPages(organization(3))).toEqual({ edit: true, logo: true, members: true, delete: true });
    });

    it('hide Members, and only Members, when the instance does not manage members', async () => {
        globalThis.HubOptions = {};
        reg.memberManagement = false;
        expect(reg.features.get(Features.ORGANIZATION_MEMBER_MANAGEMENT)).toBe(false);
        expect(await onBothPages(organization(3))).toEqual({ edit: true, logo: true, members: false, delete: true });
    });

    it('offer the owner of the Public organization Edit, the logo and Members, and no Delete', async () => {
        globalThis.HubOptions = {};
        const publicOrg = organization(3, { slug: 'public', owner: 'ann' });
        expect(await onBothPages(publicOrg)).toEqual({ edit: true, logo: true, members: true, delete: false });
        globalThis.HubOptions = { readOnlyOrgs: true };
        expect(await onBothPages(publicOrg)).toEqual({ edit: false, logo: false, members: false, delete: false });
    });
});
