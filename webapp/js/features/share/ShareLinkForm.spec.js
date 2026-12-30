/**
 * The form of a share link: a refusal stays in the form with what was typed, a link changed by somebody else is read
 * again, and after a new link the address and the password show once.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { ApiError } from '@/libs/ddb/apiError';

const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@/composables/useNotify', () => ({ useNotify: () => notify }));
const clipboard = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('clipboard-copy', () => ({ default: clipboard }));

const { default: ShareLinkForm } = await import('./ShareLinkForm.vue');

const WindowStub = { props: ['title'], emits: ['close', 'confirm'], template: '<div><h2>{{ title }}</h2><slot /><slot name="footer" /></div>' };
const LINK = { id: 'l1', token: 'tok', name: 'Acme', hasPassword: false, hideDownloads: false, expiresAt: null, state: 'active', createdAt: '2027-01-02T10:00:00Z', version: 1 };

let wrapper;
let dataset;
function open(props = {}) {
    wrapper = mount(ShareLinkForm, {
        props: { dataset, ...props },
        attachTo: document.body,
        global: { plugins: [PrimeVue], stubs: { Window: WindowStub } }
    });
    return wrapper;
}
const field = label => wrapper.findAll('label').find(l => l.text().startsWith(label));
const input = label => wrapper.find(`[id="${field(label).attributes('for')}"]`);
const button = text => wrapper.findAll('button').find(b => b.text() === text);
async function press(text) {
    await button(text).trigger('click');
    await flushPromises();
}
const formError = () => wrapper.find('[data-testid="share-link-error"]');

beforeEach(() => {
    notify.success.mockClear();
    notify.error.mockClear();
    clipboard.mockReset().mockResolvedValue(undefined);
    dataset = { createShareLink: vi.fn(), updateShareLink: vi.fn(), getShareLinks: vi.fn() };
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
});

describe('ShareLinkForm', () => {
    it('says which item the link was opened for', () => {
        open({ item: { kind: 'report', name: 'Week 3', address: '/r/o/d/reports/r_1' } });
        expect(wrapper.find('[data-testid="share-link-scope"]').text()).toContain('not only this report');
    });

    it('shows the address and the password of a new link, once', async () => {
        dataset.createShareLink.mockResolvedValue({ ...LINK, hasPassword: true });
        open({ item: { kind: 'view', name: 'North', address: '/r/o/d/views/v_1' } });
        await press('Generate');
        const password = input('Password').element.value;
        expect(password).toHaveLength(16);
        // Shown, not masked: the editor has to send it
        expect(input('Password').attributes('type')).toBe('text');
        await press('Create link');

        expect(dataset.createShareLink).toHaveBeenCalledWith({ name: null, password, expiresAt: null, hideDownloads: false });
        const shown = wrapper.findAll('[data-testid="share-link-result"] input').map(i => i.element.value);
        expect(shown).toEqual([`${window.location.origin}/s/tok/views/v_1`, password]);
        expect(wrapper.emitted('close')).toBeUndefined();
        await press('Done');
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('says when the browser does not copy the password or the address', async () => {
        clipboard.mockRejectedValue(new Error('denied'));
        dataset.createShareLink.mockResolvedValue({ ...LINK, hasPassword: true });
        open();
        await press('Generate');
        await press('Copy password');
        expect(notify.error.mock.calls).toEqual([['The password could not be copied']]);
        await press('Create link');
        for (const copy of wrapper.findAll('[data-testid="share-link-result"] button')) await copy.trigger('click');
        await flushPromises();
        expect(notify.error.mock.calls.slice(1)).toEqual([['The link could not be copied'], ['The password could not be copied']]);
    });

    it('closes after a change that sets no password', async () => {
        dataset.updateShareLink.mockResolvedValue({ ...LINK, version: 2 });
        open({ link: LINK });
        await input('Name').setValue('Acme 2');
        await press('Save');
        expect(dataset.updateShareLink).toHaveBeenCalledWith('l1', { name: 'Acme 2', expiresAt: null, hideDownloads: false, version: 1 });
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('shows what is wrong with every field at once, sends nothing and takes the focus to the first one', async () => {
        open();
        const describedBy = label => input(label).attributes('aria-describedby').split(' ').map(id => document.getElementById(id)?.textContent.trim());
        expect(describedBy('Password')).toEqual(['8 to 128 characters.']);
        await input('Password').setValue('short12');
        await input('End date').setValue('2020-01-01');
        await press('Create link');

        expect(dataset.createShareLink).not.toHaveBeenCalled();
        const messages = ['The password must have 8 to 128 characters', 'The end date must be in the future'];
        expect(wrapper.findAll('.field-error').map(e => e.text())).toEqual(messages);
        // The error says what the hint says: it takes its place
        expect(describedBy('Password')).toEqual([messages[0]]);
        expect(wrapper.text()).not.toContain('8 to 128 characters.');
        expect(document.activeElement).toBe(input('Password').element);

        await input('Password').setValue('short123');
        expect(describedBy('Password')).toEqual(['8 to 128 characters.']);
    });

    it('keeps what was typed and shows a refusal at its field, else in the form', async () => {
        dataset.createShareLink.mockRejectedValueOnce(new ApiError('Bad Request', 400, { errors: { password: ['Not this one'] } }));
        open();
        await input('Name').setValue('Acme');
        await input('Password').setValue('abcdefgh');
        await press('Create link');
        expect(wrapper.find('.field-error').text()).toBe('Not this one');
        expect(input('Password').attributes('aria-invalid')).toBe('true');
        expect(formError().exists()).toBe(false);

        dataset.createShareLink.mockRejectedValueOnce(new ApiError('A dataset can have 50 share links', 409));
        await press('Create link');
        expect(formError().text()).toContain('A dataset can have 50 share links');
        expect(wrapper.find('[data-testid="share-link-reload"]').exists()).toBe(false);
        expect(input('Name').element.value).toBe('Acme');
        expect(input('Password').element.value).toBe('abcdefgh');
    });

    it('offers Reload for an old version, and then shows the stored values', async () => {
        dataset.updateShareLink.mockRejectedValue(new ApiError('The share link was changed', 409));
        dataset.getShareLinks.mockResolvedValue([{ ...LINK, name: 'Theirs', hideDownloads: true, version: 2 }]);
        open({ link: LINK });
        await input('Name').setValue('Mine');
        await press('Save');
        expect(input('Name').element.value).toBe('Mine');
        await press('Reload');
        expect(input('Name').element.value).toBe('Theirs');
        expect(formError().exists()).toBe(false);
        dataset.updateShareLink.mockResolvedValue({ ...LINK, version: 3 });
        await press('Save');
        expect(dataset.updateShareLink).toHaveBeenLastCalledWith('l1', { name: 'Theirs', expiresAt: null, hideDownloads: true, version: 2 });
    });
});
