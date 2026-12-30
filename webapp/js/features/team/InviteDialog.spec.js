/**
 * The invite form: the addresses are checked before the request, a level without a free place cannot be chosen, the
 * values stay after a refusal, and the answer is shown for each address.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import Select from 'primevue/select';
import { ApiError } from '@/libs/ddb/apiError';

const reg = vi.hoisted(() => ({ team: { invite: null } }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));

const { default: InviteDialog } = await import('./InviteDialog.vue');

const PEOPLE = [{ email: 'bob@example.com', userName: 'bob', isOwner: false, organizations: [{ permissions: 1 }], invitations: [] }];
let wrapper;
async function render(props = {}) {
    wrapper = mount(InviteDialog, {
        props: {
            organizations: [{ slug: 'survey', name: 'Survey' }],
            limits: { maxEditors: 5, maxViewers: 50, editors: 1, viewers: 0 },
            people: PEOPLE,
            ...props
        },
        attachTo: document.body,
        global: { plugins: [PrimeVue] }
    });
    await flushPromises();
}
const $ = selector => document.querySelector(selector);
async function type(value) {
    const field = $('#invite-emails');
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await flushPromises();
}
async function send() {
    $('#inviteDialog [data-confirm]').click();
    await flushPromises();
}
const level = () => wrapper.findComponent(Select);

beforeEach(() => {
    globalThis.HubOptions = {};
    reg.team.invite = vi.fn(async () => ({ results: [{ email: 'kim@example.com', organization: 'survey', result: 'invited', sent: true }] }));
});
afterEach(() => {
    wrapper?.unmount();
    document.body.innerHTML = '';
});

describe('InviteDialog', () => {
    it('checks the addresses before any request', async () => {
        await render();
        await type('kim@example.com, nobody');
        await send();
        expect(document.body.textContent).toContain('Not an e-mail address: nobody');
        expect(reg.team.invite).not.toHaveBeenCalled();
    });

    it('invites the addresses to the organization and says what happened to each', async () => {
        await render();
        await type('kim@example.com');
        await send();
        expect(reg.team.invite).toHaveBeenCalledWith(['kim@example.com'], [{ slug: 'survey', permissions: 1 }]);
        expect(document.body.textContent).toContain('Survey: Invited');
        expect(document.body.textContent).toContain('E-mail sent.');
        expect($('[data-copy-link]')).toBeNull();
        expect(wrapper.emitted('invited')).toHaveLength(1);
    });

    it('offers Copy link in place of the e-mail when the answer has the link', async () => {
        reg.team.invite = vi.fn(async () => ({
            results: [{ email: 'kim@example.com', organization: 'survey', result: 'invited', sent: false, acceptUrl: 'https://hub.test/invite/t' }]
        }));
        await render();
        await type('kim@example.com');
        await send();
        expect($('.invitation-link input').value).toBe('https://hub.test/invite/t');
        expect($('[data-copy-link]')).not.toBeNull();
        expect(document.body.textContent).not.toContain('E-mail sent.');
    });

    it('keeps what was typed after a refusal', async () => {
        reg.team.invite = vi.fn(async () => { throw new ApiError('The plan allows 1 editor.', 409, { code: 'limit' }); });
        await render();
        await type('kim@example.com');
        await send();
        expect(document.body.textContent).toContain('The plan allows 1 editor.');
        expect($('#invite-emails').value).toBe('kim@example.com');
    });

    it('cannot choose an editor level when no editor place is free, unless the person is an editor already', async () => {
        await render({ limits: { maxEditors: 1, maxViewers: 20, editors: 1, viewers: 0 } });
        const disabled = () => level().props('options').filter(o => o.disabled).map(o => o.value);
        expect(disabled()).toEqual([1, 2, 3]);
        expect(level().find('[role="combobox"]').text()).toBe('Read Only');
        expect(document.body.textContent).toContain('The plan has no free place for an editor.');
        await type('bob@example.com');
        expect(disabled()).toEqual([]);
    });
});
