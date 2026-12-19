/**
 * A 401 while listing organisations ends the session and goes to Login: the page leaves
 * 401s to the app's handler (reg.onUnauthorized -> handleUnauthorized) instead of showing
 * a "Temporary authentication issue".
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { ApiError } from '@/libs/ddb/apiError';
import { can, permissionsOfLevel } from '@/libs/datasetPermissions';

const reg = vi.hoisted(() => ({
    isAdmin: () => false,
    getUsername: () => 'ann',
    // Every feature is on but the stored processing nodes, which have a spec of their own (OrganizationsPage.processingNodes)
    features: { get: name => name !== 'userNodesEnabled' },
    orgs: { getOrganizations: null }
}));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));

const { default: Organizations } = await import('./OrganizationsPage.vue');
const { default: OrganizationDialog } = await import('./OrganizationDialog.vue');

function fakeView() {
    return {
        showAll: false,
        $router: { push: vi.fn(() => Promise.resolve()) },
        $notify: { error: vi.fn() }
    };
}

describe('Organizations.fetchOrganizations', () => {
    it('keeps a 401 for the sign-in state (no error box): the app handler signs a session out', async () => {
        reg.orgs.getOrganizations = vi.fn(() => Promise.reject(new ApiError('Token expired', 401)));
        const vm = fakeView();

        await Organizations.methods.fetchOrganizations.call(vm);

        expect(vm.$notify.error).not.toHaveBeenCalled();
        expect(vm.loadError.status).toBe(401);
    });

    it('shows other errors', async () => {
        reg.orgs.getOrganizations = vi.fn(() => Promise.reject(new ApiError('Boom', 500)));
        const vm = fakeView();

        await Organizations.methods.fetchOrganizations.call(vm);

        expect(vm.$notify.error).toHaveBeenCalledWith('Boom');
    });
});

describe('Organizations.onMembersPermissionsChanged', () => {
    const { onMembersPermissionsChanged, fetchOrganizations } = Organizations.methods;
    const OLD = { slug: 'acme', permissions: { canManageMembers: true, isMember: true } };
    function membersView() {
        const vm = { ...fakeView(), membersDialogOpen: true, selectedOrgForMembers: OLD, organizations: [OLD] };
        vm.fetchOrganizations = () => fetchOrganizations.call(vm);
        return vm;
    }

    it('follows the fresh row of the organization', async () => {
        reg.orgs.getOrganizations = vi.fn(() => Promise.resolve([{ org: { slug: 'acme', permissions: { canManageMembers: false } } }]));
        const vm = membersView();
        await onMembersPermissionsChanged.call(vm);
        expect(vm.selectedOrgForMembers.permissions.canManageMembers).toBe(false);
    });

    it('turns read-only when the list cannot be read again (the old row is not trusted)', async () => {
        reg.orgs.getOrganizations = vi.fn(() => Promise.reject(new ApiError('Boom', 500)));
        const vm = membersView();
        await onMembersPermissionsChanged.call(vm);
        expect(vm.selectedOrgForMembers.slug).toBe('acme');
        expect(vm.selectedOrgForMembers.permissions.canManageMembers).toBe(false);
    });

    it('turns read-only when a later request superseded the answer', async () => {
        reg.orgs.getOrganizations = vi.fn(() => Promise.resolve([{ org: OLD }]));
        const vm = membersView();
        const pending = onMembersPermissionsChanged.call(vm);
        vm._organizationsRequest += 1;
        await pending;
        expect(vm.selectedOrgForMembers.permissions.canManageMembers).toBe(false);
    });
});

describe('handleUnauthorized', () => {
    const router = path => {
        window.history.replaceState({}, '', path);
        return {
            currentRoute: { value: { name: path === '/login' ? 'Login' : 'Organizations', fullPath: path } },
            push: vi.fn(() => Promise.resolve())
        };
    };

    it('ends the session and signs in again, told why, coming back afterwards', async () => {
        const { handleUnauthorized } = await import('@/libs/authRoutes');
        const r = router('/r');
        const auth = { isLoggedIn: true, logout: vi.fn() };
        handleUnauthorized(r, auth);
        expect(auth.logout).toHaveBeenCalledOnce();
        expect(r.push).toHaveBeenCalledWith({ name: 'Login', query: { redirect: '/r', notice: 'expired' } });
    });

    it('comes back to the address as it is now, not to the one the route was opened at', async () => {
        const { handleUnauthorized } = await import('@/libs/authRoutes');
        const { replaceQueryKeys } = await import('@/libs/routeQuery');
        const r = router('/r/o/d/view/abc/map?t=1');
        // A map adds its layers without a navigation: the route keeps the address it opened at
        replaceQueryKeys({ layer: ['a'] });
        handleUnauthorized(r, { isLoggedIn: true, logout: vi.fn() });
        expect(r.push).toHaveBeenCalledWith({ name: 'Login', query: { redirect: '/r/o/d/view/abc/map?t=1&layer=a', notice: 'expired' } });
    });

    it('leaves a visitor without a session on the page, which shows the sign-in state', async () => {
        const { handleUnauthorized } = await import('@/libs/authRoutes');
        const r = router('/r/acme/private-ds');
        const auth = { isLoggedIn: false, logout: vi.fn() };
        handleUnauthorized(r, auth);
        expect(r.push).not.toHaveBeenCalled();
        expect(auth.logout).not.toHaveBeenCalled();
    });

    it('does nothing on the Login page', async () => {
        const { handleUnauthorized } = await import('@/libs/authRoutes');
        const r = router('/login');
        handleUnauthorized(r, { isLoggedIn: false, logout: vi.fn() });
        expect(r.push).not.toHaveBeenCalled();
    });
});

// What the page and the dialog show of Public organizations, readable for everyone and listed on request
describe('Public organizations', () => {
    let wrapper;
    afterEach(() => {
        wrapper?.unmount();
        wrapper = null;
        localStorage.clear();
    });

    async function renderPage(orgs, { readOnlyOrgs = false } = {}) {
        globalThis.HubOptions = { readOnlyOrgs };
        localStorage.clear();
        reg.orgs.getOrganizations = vi.fn(() => Promise.resolve(orgs.map(org => ({ org }))));
        wrapper = mount(Organizations, {
            global: {
                plugins: [PrimeVue],
                mocks: { $router: { push: vi.fn() }, $notify: { error: vi.fn() } },
                stubs: { OrganizationDialog: true, OrganizationMembersDialog: true, MessageDialog: true, DialogHost: true, Paginator: true, RouterLink: { template: '<a><slot /></a>' } }
            }
        });
        await flushPromises();
    }
    const card = slug => wrapper.findAll('.org-row').find(c => c.text().includes(slug));
    const actions = slug => card(slug).findAll('.org-row-actions button').map(b => b.attributes('aria-label'));

    it('shows no write action on a Public organization the user can only read', async () => {
        const readOnly = { canRead: true, canWrite: false, canDelete: false, canManageMembers: false };
        const owner = { canRead: true, canWrite: true, canDelete: true, canManageMembers: true, isMember: true };
        await renderPage([
            { slug: 'mine', name: 'Mine', owner: 'ann', isPublic: false, permissions: owner },
            { slug: 'open', name: 'Open', owner: 'bob', isPublic: true, permissions: readOnly }
        ]);
        expect(reg.orgs.getOrganizations).toHaveBeenCalledWith(true);
        expect(actions('Mine')).toEqual(['Manage members', 'Report settings', 'Edit organization', 'Delete organization']);
        expect(actions('Open')).toEqual([]);
        expect(card('Open').text()).toContain('Public');
    });

    it('keeps the place of each action on every row, so the buttons line up (an empty place where one does not apply)', async () => {
        const owner = { canRead: true, canWrite: true, canDelete: true, canManageMembers: true, isMember: true };
        const member = { canRead: true, canWrite: false, canDelete: false, canManageMembers: false, isMember: true };
        await renderPage([
            { slug: 'mine', name: 'Mine', owner: 'ann', isPublic: false, permissions: owner },
            { slug: 'team', name: 'Team', owner: 'bob', isPublic: false, permissions: member, datasetCount: 2 }
        ]);
        const places = slug => card(slug).findAll('.org-row-buttons > *')
            .map(el => el.classes('row-action-placeholder') ? null : el.attributes('aria-label'));
        expect(places('Mine')).toEqual(['Manage members', 'Report settings', 'Edit organization', 'Delete organization']);
        expect(places('Team')).toEqual([null, 'Report settings', null, null]);
    });

    it('keeps no place for an action that no row of the list has', async () => {
        const member = { canRead: true, canWrite: false, canDelete: false, canManageMembers: false, isMember: true };
        await renderPage([{ slug: 'team', name: 'Team', owner: 'bob', isPublic: false, permissions: member, datasetCount: 2 }]);
        expect(card('Team').findAll('.org-row-buttons > *').map(el => el.attributes('aria-label'))).toEqual(['Report settings']);
    });

    it('draws the delete of a card as a text button, not a solid one, and keeps the edit outlined', async () => {
        const owner = { canRead: true, canWrite: true, canDelete: true, canManageMembers: true, isMember: true };
        await renderPage([{ slug: 'mine', name: 'Mine', owner: 'ann', isPublic: false, permissions: owner }]);
        const del = card('Mine').find('button[aria-label="Delete organization"]');
        expect(del.classes()).toEqual(expect.arrayContaining(['p-button-danger', 'p-button-text']));
        expect(card('Mine').find('button[aria-label="Edit organization"]').classes()).toContain('p-button-outlined');
    });

    it.each([
        ['a user', false, 'Show public', 'the public ones'],
        ['an administrator', true, 'Show all', 'every organization']
    ])('names the switch after what it adds for %s, also in the empty default list, which offers to create one', async (_who, admin, label, added) => {
        reg.isAdmin = () => admin;
        try {
            await renderPage([]);
            expect(wrapper.find('label[for="organizations-show-all"]').text()).toBe(label);
            expect(wrapper.find('[data-org-empty-hint]').text())
                .toBe(`You don't own or belong to any organization yet. Turn on ${label} to see ${added}.`);
            expect(wrapper.find('[data-org-empty-create]').exists()).toBe(true);
        } finally {
            reg.isAdmin = () => false;
        }
    });

    it('shows a visitor without a session the sign-in state, with no cards and no Create', async () => {
        globalThis.HubOptions = {};
        localStorage.clear();
        reg.orgs.getOrganizations = vi.fn(() => Promise.reject(new ApiError('Unauthorized', 401)));
        window.history.replaceState({}, '', '/r');
        const LinkStub = { props: ['to'], template: '<a :data-to="JSON.stringify(to)"><slot /></a>' };
        wrapper = mount(Organizations, {
            global: {
                plugins: [PrimeVue],
                mocks: { $router: { push: vi.fn() }, $notify: { error: vi.fn() } },
                stubs: { OrganizationDialog: true, OrganizationMembersDialog: true, MessageDialog: true, DialogHost: true, Paginator: true, RouterLink: LinkStub }
            }
        });
        await flushPromises();
        expect(wrapper.find('h1').text()).toBe('Sign in to open this page');
        expect(wrapper.findAll('h1')).toHaveLength(1);
        expect(wrapper.text()).not.toContain('No organizations');
        expect(wrapper.text()).not.toContain('Create Organization');
        expect(wrapper.find('[aria-label="Create organization"]').exists()).toBe(false);
        expect(wrapper.find('.org-list').exists()).toBe(false);
        const links = wrapper.findAll('a').map(a => [a.text(), JSON.parse(a.attributes('data-to'))]);
        expect(links).toEqual([['Sign in', { name: 'Login', query: { redirect: '/r' } }]]);
        window.history.replaceState({}, '', '/');
    });

    it('offers no create action in the empty list when organizations are read-only', async () => {
        await renderPage([], { readOnlyOrgs: true });
        expect(wrapper.find('[data-org-empty-hint]').exists()).toBe(true);
        expect(wrapper.find('[data-org-empty-create]').exists()).toBe(false);
    });

    it('the dialog explains Public under its checkbox', async () => {
        wrapper = mount(OrganizationDialog, {
            props: { mode: 'new', save: vi.fn() },
            global: { plugins: [PrimeVue], stubs: { Window: { template: '<div><slot /></div>' } } }
        });
        await flushPromises();
        const hint = wrapper.find('#organization-dialog-public-hint');
        expect(hint.text()).toBe('Anyone, signed in or not, can see this organization and its public datasets.');
        expect(wrapper.find('#orgPublic').attributes('aria-describedby')).toBe('organization-dialog-public-hint');
    });
});

// Edit organization and Delete organization are for an Admin of the organization (its owner and an administrator of the
// instance have the admin permission from the server): a Read/Write/Delete member edits datasets, not the organization
describe('the actions of an organization at each level of the user', () => {
    let wrapper;
    afterEach(() => {
        wrapper?.unmount();
        wrapper = null;
        localStorage.clear();
    });

    const LEVELS = [[0, 'Read Only'], [1, 'Read/Write'], [2, 'Read/Write/Delete'], [3, 'Admin']];
    // The booleans of an organization as the Registry sends them for a member of the level
    const dto = level => ({ ...permissionsOfLevel(level), canManageMembers: level >= 3 });

    async function renderPage(orgs, { readOnlyOrgs = false } = {}) {
        globalThis.HubOptions = { readOnlyOrgs };
        localStorage.clear();
        reg.orgs.getOrganizations = vi.fn(() => Promise.resolve(orgs.map(org => ({ org }))));
        wrapper = mount(Organizations, {
            global: {
                plugins: [PrimeVue],
                mocks: { $router: { push: vi.fn() }, $notify: { error: vi.fn() } },
                stubs: { OrganizationDialog: true, OrganizationMembersDialog: true, MessageDialog: true, DialogHost: true, Paginator: true, RouterLink: { template: '<a><slot /></a>' } }
            }
        });
        await flushPromises();
    }
    const row = slug => wrapper.findAll('.org-row').find(c => c.text().includes(slug));
    const actions = slug => row(slug).findAll('.org-row-actions button').map(b => b.attributes('aria-label'));
    const member = (level, slug = 'team', extra = {}) => ({ slug, name: slug, owner: 'bob', isPublic: false, permissions: dto(level), datasetCount: 2, ...extra });

    describe.each(LEVELS)('at level %s (%s)', (level) => {
        it('has Members, Edit and Delete exactly when their rows of the matrix allow them', async () => {
            await renderPage([member(level)]);
            const shown = actions('team');
            const allowed = permissionsOfLevel(level);
            expect(shown.includes('Manage members')).toBe(can('organization.manageMembers', allowed));
            expect(shown.includes('Edit organization')).toBe(can('organization.edit', allowed));
            expect(shown.includes('Delete organization')).toBe(can('organization.delete', allowed));
            expect(shown.includes('Edit organization')).toBe(level === 3);
            expect(shown.includes('Delete organization')).toBe(level === 3);
        });
    });

    it('shows a Read/Write/Delete member neither Edit nor Delete of the organization', async () => {
        await renderPage([member(2)]);
        expect(actions('team')).toEqual(['Report settings']);
    });

    it('lets the feature switches hide what the permissions allow: read-only organizations, member management off', async () => {
        await renderPage([member(3, 'mine')], { readOnlyOrgs: true });
        expect(actions('mine')).toEqual(['Report settings']);
        wrapper.unmount();
        reg.features.get = () => false;
        try {
            await renderPage([member(3, 'mine')]);
            expect(actions('mine')).toEqual(['Report settings', 'Edit organization', 'Delete organization']);
        } finally {
            reg.features.get = name => name !== 'userNodesEnabled';
        }
    });

    // The Registry lets the owner of the Public organization edit it and refuses its deletion
    it('offers Edit but never Delete on the Public organization, whatever the user may do', async () => {
        await renderPage([member(3, 'public', { isPublic: true })]);
        expect(actions('public')).toEqual(['Manage members', 'Report settings', 'Edit organization']);
    });

    it('takes the admin permission from canManageMembers when an older Registry sends no canAdmin', async () => {
        const older = { canRead: true, canWrite: true, canDelete: true, canManageMembers: true, isMember: true };
        await renderPage([member(3, 'old', { permissions: older })]);
        expect(actions('old')).toEqual(['Manage members', 'Report settings', 'Edit organization', 'Delete organization']);
    });
});
