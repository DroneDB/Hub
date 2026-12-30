/**
 * The People page: its states, the invitations of a person under their name, what a removal asks and sends, and the
 * invite form that opens from it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { ApiError } from '@/libs/ddb/apiError';

const h = vi.hoisted(() => ({
    auth: null,
    route: { params: {}, path: '/people' },
    reg: {
        features: { get: () => true, value: () => null },
        team: {},
        orgs: {}
    }
}));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: h.reg }));
vi.mock('@/stores/auth', async () => {
    const { reactive } = await import('vue');
    h.auth = reactive({ account: null, feature: () => true, refreshAccount: async () => {} });
    return { useAuthStore: () => h.auth };
});
vi.mock('vue-router', () => ({
    useRoute: () => h.route,
    useRouter: () => ({ replace: vi.fn() })
}));

const { default: PeoplePage } = await import('./PeoplePage.vue');

const ACCOUNT = { service: true, team: true, branding: true, guest: false, ownsOrganizations: true };
const OWNER = { userName: 'ann', email: 'ann@example.com', isOwner: true, isEditor: true, organizations: [] };
const invitation = (id, over = {}) => ({
    id, email: 'kim@example.com', organization: { slug: 'survey', name: 'Survey' }, permissions: 0, invitedBy: 'ann',
    createdAt: '2026-01-01T00:00:00Z', sentAt: '2026-01-01T00:00:00Z', expiresAt: '2026-01-08T00:00:00Z', state: 'open',
    sendCount: 1, canSendAgainAt: '2026-01-01T00:05:00Z', ...over
});
const data = (over = {}) => ({
    limits: { maxEditors: 5, maxViewers: 50, editors: 2, viewers: 1 },
    people: [OWNER, { userName: 'bob', email: 'bob@example.com', isOwner: false, isEditor: true, organizations: [{ slug: 'survey', name: 'Survey', permissions: 1 }] }],
    invitations: [invitation('i1')],
    organizations: [{ slug: 'survey', name: 'Survey' }],
    ...over
});

let wrapper;
async function render() {
    wrapper = mount(PeoplePage, {
        attachTo: document.body,
        global: { plugins: [PrimeVue], stubs: { ResourceState: { props: ['kind'], template: '<div :data-kind="kind" />' }, RouterLink: true } }
    });
    await flushPromises();
}
const body = () => document.body.textContent;
const $ = selector => document.querySelector(selector);
async function press(selector) {
    $(selector).click();
    await flushPromises();
}

beforeEach(() => {
    globalThis.HubOptions = { plansUrl: 'https://example.com/plans' };
    h.auth.account = { ...ACCOUNT };
    h.reg.team.getPeople = vi.fn(async () => data());
    h.reg.team.removePerson = vi.fn(async () => true);
    h.reg.team.cancelInvitation = vi.fn(async () => true);
    h.reg.orgs.removeOrganizationMember = vi.fn(async () => true);
});
afterEach(() => {
    wrapper?.unmount();
    document.body.innerHTML = '';
});

describe('PeoplePage states', () => {
    it('explains a team, with the plans page, to a plan without one, and reads nothing', async () => {
        h.auth.account = { ...ACCOUNT, team: false };
        await render();
        expect(body()).toContain('Your plan does not include this.');
        expect($('a.plans-link').getAttribute('href')).toBe('https://example.com/plans');
        expect(h.reg.team.getPeople).not.toHaveBeenCalled();
    });

    it('is not there for a guest', async () => {
        h.auth.account = { ...ACCOUNT, service: false, guest: true };
        await render();
        expect($('[data-kind="not-found"]')).not.toBeNull();
    });

    it('asks to invite the first person while there is only the owner', async () => {
        h.reg.team.getPeople = vi.fn(async () => data({ people: [OWNER], invitations: [] }));
        await render();
        expect(body()).toContain('Invite your first person');
        expect($('table')).toBeNull();
    });

    it('shows an error with Try again', async () => {
        h.reg.team.getPeople = vi.fn().mockRejectedValueOnce(new ApiError('Server Error', 500)).mockResolvedValue(data());
        await render();
        expect(body()).toContain('Server Error');
        await press('[data-retry]');
        expect($('[data-person="bob"]')).not.toBeNull();
    });
});

describe('PeoplePage list', () => {
    it('shows the use of the plan, each member once, and the invitations of an address together', async () => {
        h.reg.team.getPeople = vi.fn(async () => data({
            invitations: [invitation('i1'), invitation('i2', { email: 'bob@example.com' }), invitation('i3', { email: 'KIM@example.com' })]
        }));
        await render();
        expect($('[data-usage]').textContent).toContain('2 of 5');
        expect($('[data-usage]').textContent).toContain('1 of 50');
        expect([...document.querySelectorAll('tr[data-person]')].map(tr => tr.dataset.person)).toEqual(['ann', 'bob']);
        expect($('[data-person="bob"]').textContent).toContain('Editor');
        // The owner has no action
        expect($('[data-person="ann"] button')).toBeNull();
        // The two of kim are one block, which names the address once
        const blocks = [...document.querySelectorAll('.invitation-table tbody')];
        expect(blocks.map(block => block.querySelectorAll('tr').length)).toEqual([2, 1]);
        expect(blocks[0].querySelectorAll('strong:not(.visually-hidden)')).toHaveLength(1);
    });

    it('disables Invite, with the reason and the plans page, when no place is free', async () => {
        h.reg.team.getPeople = vi.fn(async () => data({ limits: { maxEditors: 1, maxViewers: 0, editors: 1, viewers: 0 } }));
        await render();
        expect($('[data-invite]').getAttribute('aria-disabled')).toBe('true');
        expect($('[data-full]').textContent).toContain('The plan has no free place.');
        expect($('[data-full] a').getAttribute('href')).toBe('https://example.com/plans');
    });

    it('keeps Invite while a viewer place is free', async () => {
        h.reg.team.getPeople = vi.fn(async () => data({ limits: { maxEditors: 1, maxViewers: 20, editors: 1, viewers: 0 } }));
        await render();
        expect($('[data-invite]').getAttribute('aria-disabled')).toBeNull();
        expect($('[data-full]').textContent).toContain('editor');
    });

    it('removes a person from one organization, or from all, after a question', async () => {
        await render();
        await press('[data-manage]');
        await press('[data-remove]');
        expect(h.reg.orgs.removeOrganizationMember).not.toHaveBeenCalled();
        await press('#confirmDialog [data-confirm]');
        expect(h.reg.orgs.removeOrganizationMember).toHaveBeenCalledWith('survey', 'bob');
        await press('[data-remove-all]');
        await press('#confirmDialog [data-confirm]');
        expect(h.reg.team.removePerson).toHaveBeenCalledWith('bob');
        expect(h.reg.team.getPeople).toHaveBeenCalledTimes(3);
    });

    it('cancels an invitation after a question, and shows a refusal over the list read again', async () => {
        h.reg.team.cancelInvitation = vi.fn(async () => { throw new ApiError('Not allowed', 403); });
        await render();
        await press('[data-cancel-invitation]');
        await press('#confirmDialog [data-confirm]');
        expect(h.reg.team.cancelInvitation).toHaveBeenCalledWith('i1');
        expect(h.reg.team.getPeople).toHaveBeenCalledTimes(2);
        expect(body()).toContain('Not allowed');
    });

    it('offers the link of an invitation sent again on a server without e-mail', async () => {
        h.reg.team.sendInvitation = vi.fn(async () => ({ ...invitation('i1'), acceptUrl: 'https://hub.test/invite/new' }));
        await render();
        await press('[data-send-again]');
        expect($('#invitationLinkDialog input').value).toBe('https://hub.test/invite/new');
        expect($('#invitationLinkDialog [data-copy-link]')).not.toBeNull();
    });
});
