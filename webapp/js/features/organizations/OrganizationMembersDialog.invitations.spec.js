/**
 * The Members window on a server that invites: Invite in place of Add Member (which stays for who may add by user name),
 * the invitations of the organization, and the levels without a free place.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import Select from 'primevue/select';
import { ApiError } from '@/libs/ddb/apiError';

const h = vi.hoisted(() => ({ flags: {}, admin: false, reg: null }));
vi.mock('@/libs/api/sharedRegistry', () => {
    h.reg = {
        features: { get: name => !!h.flags[name], value: name => h.flags[name] ?? null },
        getUsername: () => 'ann',
        isAdmin: () => h.admin,
        orgs: {},
        team: {}
    };
    return { default: h.reg };
});

const { default: OrganizationMembersDialog } = await import('./OrganizationMembersDialog.vue');

const INVITATION = {
    id: 'i1', email: 'kim@example.com', organization: { slug: 'acme', name: 'Acme' }, permissions: 0, invitedBy: 'ann',
    createdAt: '2026-01-01T00:00:00Z', sentAt: null, expiresAt: '2026-01-08T00:00:00Z', state: 'open', sendCount: 0,
    canSendAgainAt: '2026-01-01T00:00:00Z'
};

let wrapper;
async function render() {
    wrapper = mount(OrganizationMembersDialog, {
        props: { orgSlug: 'acme', canManageMembers: true },
        attachTo: document.body,
        global: { plugins: [PrimeVue], mocks: { $notify: { success: vi.fn() } } }
    });
    await flushPromises();
}
const $ = selector => document.querySelector(selector);
const addByName = () => $('#organization-members-dialog-user');

beforeEach(() => {
    globalThis.HubOptions = {};
    h.flags = { organizationMemberManagement: true, invitations: true, addMemberByName: 'administrators' };
    h.admin = false;
    h.reg.orgs.getOrganizationMembers = vi.fn(async () => [{ userName: 'bob', email: 'bob@example.com', permissions: 0 }]);
    h.reg.team.getInvitations = vi.fn(async () => ({
        limits: { maxEditors: 1, maxViewers: 20, editors: 1, viewers: 2 }, invitations: [INVITATION]
    }));
});
afterEach(() => {
    wrapper?.unmount();
    document.body.innerHTML = '';
});

describe('OrganizationMembersDialog with invitations', () => {
    it('has Invite in place of Add Member, the use of the plan and the invitations', async () => {
        await render();
        expect(addByName()).toBeNull();
        expect($('[data-invite]')).not.toBeNull();
        expect($('[data-usage]').textContent).toBe('1 of 1 editor, 2 of 20 viewers in the whole account');
        const invitation = $('tr[data-invitation]').textContent;
        expect(invitation).toContain('kim@example.com');
        expect(invitation).toContain('Invitation, not sent');
        expect(document.querySelector('.p-dialog-title').textContent).toBe('Members of acme');
    });

    it.each([
        ['an administrator', true, 'administrators'],
        ['whoever manages the members, where the server says so', false, 'managers'],
        ['whoever manages the members of an older server', false, undefined]
    ])('keeps Add Member for %s', async (_, admin, addMemberByName) => {
        h.admin = admin;
        h.flags.addMemberByName = addMemberByName;
        await render();
        expect(addByName()).not.toBeNull();
    });

    it('disables the levels without a free place for a viewer', async () => {
        await render();
        const select = wrapper.findAllComponents(Select).find(s => s.props('ariaLabel') === 'Permissions of bob');
        expect(select.props('options').filter(o => o.disabled).map(o => o.value)).toEqual([1, 2, 3]);
        expect($('[data-full]').textContent).toContain('The plan has one editor, the owner.');
    });

    it('reads the members and the places again after a level changed', async () => {
        await render();
        h.reg.orgs.updateMemberPermissions = vi.fn(async () => {});
        h.reg.orgs.getOrganizationMembers = vi.fn(async () => [{ userName: 'bob', permissions: 1, isEditor: true }]);
        h.reg.team.getInvitations = vi.fn(async () => ({
            limits: { maxEditors: 5, maxViewers: 20, editors: 2, viewers: 1 }, invitations: []
        }));
        wrapper.findAllComponents(Select).find(s => s.props('ariaLabel') === 'Permissions of bob').vm.$emit('update:modelValue', 1);
        await flushPromises();
        expect($('[data-usage]').textContent).toBe('2 of 5 editors, 1 of 20 viewers in the whole account');
        expect(wrapper.vm.members[0].isEditor).toBe(true);
    });

    it('leaves the editor levels of a person who is an editor in another organization', async () => {
        h.reg.orgs.getOrganizationMembers = vi.fn(async () => [{ userName: 'bob', email: 'bob@example.com', permissions: 0, isEditor: true }]);
        await render();
        const select = wrapper.findAllComponents(Select).find(s => s.props('ariaLabel') === 'Permissions of bob');
        expect(select.props('options').filter(o => o.disabled)).toEqual([]);
    });

    it('takes Invite and the invitations away from who may not manage the members any more', async () => {
        await render();
        await wrapper.setProps({ canManageMembers: false });
        await flushPromises();
        expect($('[data-invite]')).toBeNull();
        expect($('tr[data-invitation]')).toBeNull();
    });

    it('keeps the members, and says why, when the plan of the owner has no team', async () => {
        h.reg.team.getInvitations = vi.fn(async () => { throw new ApiError('The plan has no team', 403); });
        await render();
        expect($('[data-team-error]').textContent).toContain('The plan has no team');
        expect($('[data-invite]')).toBeNull();
        expect(document.body.textContent).toContain('bob@example.com');
    });

    it('says nothing for an organization without an owner, which has no invitations', async () => {
        h.reg.team.getInvitations = vi.fn(async () => { throw new ApiError('No owner', 400); });
        await render();
        expect($('[data-team-error]')).toBeNull();
        expect($('[data-invite]')).toBeNull();
    });
});
