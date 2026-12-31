/**
 * The invite form: the addresses are checked before the request, a level without a free place cannot be chosen, the
 * values stay after a refusal, and the answer is shown for each address.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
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
const $$ = selector => [...document.querySelectorAll(selector)];
const body = () => document.body.textContent;
/** Types into the address field and leaves it, which makes the chips */
async function type(value) {
    const field = $('#invite-emails');
    field.value = value;
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new Event('blur'));
    await flushPromises();
}
const chips = () => $$('.address-text').map(chip => chip.textContent);
const sendButton = () => $('#inviteDialog [data-confirm]');
async function send() {
    sendButton().click();
    await flushPromises();
}
const disabledLevels = () => $$('input[name="invite-level"]').filter(radio => radio.disabled).map(radio => Number(radio.id.split('-').at(-1)));

beforeEach(() => {
    globalThis.HubOptions = {};
    reg.team.invite = vi.fn(async () => ({ results: [{ email: 'kim@example.com', organization: 'survey', result: 'invited', sent: true }] }));
});
afterEach(() => {
    wrapper?.unmount();
    document.body.innerHTML = '';
});

describe('InviteDialog', () => {
    it('makes a chip of each address, and takes one away', async () => {
        await render();
        await type('kim@example.com, lee@example.com');
        expect(chips()).toEqual(['kim@example.com', 'lee@example.com']);
        expect(sendButton().textContent.trim()).toBe('Send 2 invitations');
        expect($('[data-after]').textContent).toBe('After this: 1 of 5 editors, 2 of 50 viewers.');
        $('[aria-label="Remove kim@example.com"]').click();
        await flushPromises();
        expect(chips()).toEqual(['lee@example.com']);
    });

    it('ends an address with Enter without sending the form', async () => {
        await render();
        const field = $('#invite-emails');
        field.value = 'kim@example.com';
        field.dispatchEvent(new Event('input'));
        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await flushPromises();
        expect(chips()).toEqual(['kim@example.com']);
        expect(reg.team.invite).not.toHaveBeenCalled();
    });

    it('says which address is not complete, and sends nothing', async () => {
        await render();
        await type('kim@example.com nobody');
        expect(body()).toContain('nobody is not a complete e-mail address.');
        expect(sendButton().disabled).toBe(true);
    });

    it('asks for an address when Send is pressed without one', async () => {
        await render();
        await send();
        expect(body()).toContain('Enter at least one e-mail address.');
        expect(reg.team.invite).not.toHaveBeenCalled();
    });

    it('invites the addresses to the organization and says what happened to each', async () => {
        await render();
        await type('kim@example.com');
        await send();
        // Read Only is chosen to start with
        expect(reg.team.invite).toHaveBeenCalledWith(['kim@example.com'], [{ slug: 'survey', permissions: 0 }]);
        expect(body()).toContain('1 person gets an e-mail now.');
        expect($('.invite-results').textContent).toContain('Survey');
        expect($('.invite-results').textContent).toContain('Invited');
        expect($('[data-copy-link]')).toBeNull();
        expect(wrapper.emitted('invited')).toHaveLength(1);
        $('[data-more]').click();
        await flushPromises();
        expect(chips()).toEqual([]);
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
        expect(body()).toContain('This server sends no e-mail.');
        expect(body()).not.toContain('gets an e-mail');
        expect($('.invite-results')).toBeNull();
    });

    it('keeps what was typed after a refusal', async () => {
        reg.team.invite = vi.fn(async () => { throw new ApiError('The plan allows 1 editor.', 409, { code: 'limit' }); });
        await render();
        await type('kim@example.com');
        await send();
        expect(body()).toContain('The plan allows 1 editor.');
        expect(chips()).toEqual(['kim@example.com']);
    });

    it('cannot choose an editor level when no editor place is free, unless the person is an editor already', async () => {
        await render({ limits: { maxEditors: 1, maxViewers: 20, editors: 1, viewers: 0 } });
        expect(disabledLevels()).toEqual([1, 2, 3]);
        expect($('#invite-level-0').checked).toBe(true);
        expect($('[data-full]').textContent).toContain('The plan has one editor, the owner. You can still invite 20 viewers.');
        await type('bob@example.com');
        expect(disabledLevels()).toEqual([]);
    });
});
