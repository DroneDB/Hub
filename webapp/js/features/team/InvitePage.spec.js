/**
 * The page of an invitation link: what each answer of the Registry turns it into, what it sends, and where the person
 * goes after joining.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { ApiError } from '@/libs/ddb/apiError';

const h = vi.hoisted(() => ({
    auth: null,
    replace: null,
    push: null,
    reg: { team: { openInvitation: null }, features: { value: () => null } }
}));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: h.reg }));
vi.mock('@/stores/auth', async () => {
    const { reactive } = await import('vue');
    h.auth = reactive({ isLoggedIn: false, username: '', feature: () => false, logout: null, acceptInvitation: null });
    return { useAuthStore: () => h.auth };
});
vi.mock('vue-router', () => ({
    useRoute: () => ({ params: { token: 'tok' } }),
    useRouter: () => ({ replace: h.replace, push: h.push })
}));

const { default: InvitePage } = await import('./InvitePage.vue');

const INVITATION = {
    email: 'kim@example.com', customer: 'Acme', invitedBy: 'ann',
    organizations: [{ name: 'Survey', permissions: 0 }], brand: null, signIn: 'website'
};
const refusal = (status, extra = {}) => new ApiError('The server says no', status, extra);

let wrapper;
async function render(invitation = INVITATION) {
    if (invitation) h.reg.team.openInvitation = vi.fn(() => Promise.resolve(invitation));
    wrapper = mount(InvitePage, { attachTo: document.body, global: { plugins: [PrimeVue], mocks: { $router: { push: h.push } } } });
    await flushPromises();
}
const find = selector => wrapper.find(selector);
const click = async selector => {
    await find(selector).trigger('click');
    await flushPromises();
};
async function type(selector, value) {
    await find(selector).setValue(value);
}
async function submit() {
    await find('form').trigger('submit');
    await flushPromises();
}
async function join(password = 'secret-1') {
    await type('input[name="password"]', password);
    await submit();
}

beforeEach(() => {
    globalThis.HubOptions = {};
    h.auth.isLoggedIn = false;
    h.auth.username = '';
    h.auth.logout = vi.fn(async () => { h.auth.isLoggedIn = false; });
    h.auth.acceptInvitation = vi.fn(async () => ({ username: 'kim', organizations: ['survey'] }));
    h.replace = vi.fn(() => Promise.resolve());
    h.push = vi.fn();
});
afterEach(() => {
    wrapper?.unmount();
    document.body.innerHTML = '';
});

describe('InvitePage: the link', () => {
    it.each([
        [404, 'gone', 'This invitation is no longer openIf you already joined, sign in.'],
        [410, 'ended', 'This invitation has ended'],
        [503, 'unavailable', 'Joining is not available at the moment'],
        [500, 'error', 'The server says no']
    ])('answered with %i shows the "%s" state', async (status, state, text) => {
        h.reg.team.openInvitation = vi.fn(() => Promise.reject(refusal(status)));
        await render(null);
        expect(find(`[data-state="${state}"]`).text()).toContain(text);
        expect(wrapper.text()).not.toContain('Acme');
    });

    it('offers Sign in for a link that is no longer open', async () => {
        h.reg.team.openInvitation = vi.fn(() => Promise.reject(refusal(404)));
        await render(null);
        await click('[data-sign-in]');
        expect(h.push).toHaveBeenCalledWith({ name: 'Login' });
    });

    it('shows who invites, the organization, the level in words and the address', async () => {
        await render();
        expect(wrapper.text()).toContain('Join Acme');
        expect(wrapper.text()).toContain('ann invites you');
        expect(wrapper.text()).toContain('kim@example.com');
        expect(find('.invite-organizations').text()).toContain('Survey');
        expect(find('.invite-level').text()).toContain('View and download');
        expect(find('.invite-level small').text()).toBe('Read Only');
    });
});

describe('InvitePage: a new account', () => {
    it('asks only for a password, sends it and opens the organization', async () => {
        await render();
        expect(wrapper.findAll('form input:not([readonly])')).toHaveLength(1);
        await join();
        expect(h.auth.acceptInvitation).toHaveBeenCalledWith({ token: 'tok', newPassword: 'secret-1' });
        expect(h.replace).toHaveBeenCalledWith({ name: 'Datasets', params: { org: 'survey' } });
    });

    it('opens the list of organizations when there is more than one', async () => {
        h.auth.acceptInvitation = vi.fn(async () => ({ username: 'kim', organizations: ['survey', 'plans'] }));
        await render();
        await join();
        expect(h.replace).toHaveBeenCalledWith({ name: 'Organizations' });
    });

    it('sends nothing without a password', async () => {
        await render();
        await submit();
        expect(h.auth.acceptInvitation).not.toHaveBeenCalled();
    });

    it('shows the user name the Registry made for a local account before going on', async () => {
        await render({ ...INVITATION, signIn: 'local' });
        await join();
        expect(find('[data-state="joined"]').text()).toContain('Your user name is kim');
        expect(h.replace).not.toHaveBeenCalled();
        await click('[data-continue]');
        expect(h.replace).toHaveBeenCalledWith({ name: 'Datasets', params: { org: 'survey' } });
    });

    it('turns into the sign-in form, with the address filled in, when the address has an account', async () => {
        h.auth.acceptInvitation = vi.fn(() => Promise.reject(refusal(409, { code: 'accountExists' })));
        await render({ ...INVITATION, signIn: 'local' });
        await join();
        expect(find('#invite-username').element.value).toBe('kim@example.com');
        expect(find('[data-notice]').text()).toContain('already has an account');
    });

    it('shows a refused password at the field', async () => {
        h.auth.acceptInvitation = vi.fn(() => Promise.reject(refusal(400, { errors: { newPassword: ['Too short'] } })));
        await render();
        await join();
        expect(wrapper.text()).toContain('Too short');
        expect(find('.form-error').exists()).toBe(false);
    });
});

describe('InvitePage: refusals of the acceptance', () => {
    it.each([
        [409, { code: 'limit' }, 'full', 'The team is full'],
        [503, {}, 'unavailable', 'Joining is not available at the moment']
    ])('answered with %i says so, and Try again sends the same request', async (status, extra, state, title) => {
        h.auth.acceptInvitation = vi.fn()
            .mockRejectedValueOnce(refusal(status, extra))
            .mockResolvedValue({ username: 'kim', organizations: ['survey'] });
        await render();
        await join();
        expect(find(`[data-state="${state}"]`).text()).toContain(title);
        expect(wrapper.text()).not.toContain('Acme');
        await click('[data-retry]');
        expect(h.auth.acceptInvitation).toHaveBeenLastCalledWith({ token: 'tok', newPassword: 'secret-1' });
        expect(h.replace).toHaveBeenCalled();
    });

    it('asks before joining with another address, then before closing data, and sends both yes', async () => {
        h.auth.acceptInvitation = vi.fn()
            .mockRejectedValueOnce(refusal(409, { code: 'otherAddress', accountName: 'kimberly', accountAddress: 'k@other.org' }))
            .mockRejectedValueOnce(refusal(409, { code: 'closesData', organizations: ['Old trial'] }))
            .mockResolvedValue({ username: 'kimberly', organizations: ['survey'] });
        await render();
        await click('[data-have-account]');
        await type('#invite-username', 'kimberly');
        await join();
        expect(wrapper.text()).toContain('kim@example.com');
        expect(wrapper.text()).toContain('k@other.org');
        await click('[data-confirm]');
        expect(wrapper.text()).toContain('Old trial');
        await click('[data-confirm]');
        expect(h.auth.acceptInvitation).toHaveBeenLastCalledWith(
            { token: 'tok', username: 'kimberly', password: 'secret-1', confirmAddress: true, confirmClose: true });
    });
});

describe('InvitePage: signed in', () => {
    beforeEach(() => {
        h.auth.isLoggedIn = true;
        h.auth.username = 'kim';
    });

    it('joins with the session', async () => {
        await render();
        expect(find('[data-join]').text()).toBe('Join as kim');
        await click('[data-join]');
        expect(h.auth.acceptInvitation).toHaveBeenCalledWith({ token: 'tok' });
    });

    it('signs out for another account', async () => {
        await render();
        await click('[data-other-account]');
        expect(h.auth.logout).toHaveBeenCalled();
        expect(find('#invite-username').exists()).toBe(true);
    });

    it('asks for the password when the session is not enough', async () => {
        h.auth.acceptInvitation = vi.fn(() => Promise.reject(refusal(409, { code: 'signInNeeded', accountName: 'kim' })));
        await render();
        await click('[data-join]');
        expect(h.auth.logout).toHaveBeenCalled();
        expect(find('#invite-username').element.value).toBe('kim');
    });
});

describe('InvitePage: a directory', () => {
    it('offers no new account', async () => {
        await render({ ...INVITATION, signIn: 'directory' });
        expect(find('#invite-username').exists()).toBe(true);
        expect(find('[data-no-account]').exists()).toBe(false);
    });
});
