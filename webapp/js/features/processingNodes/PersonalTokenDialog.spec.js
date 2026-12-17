/**
 * The token of the user for a node the operator shares: the disclosure that the jobs run with their own token and
 * credits, the link to where a token is made, a blank field every time, the state the Registry gives back, the refusal
 * sentence, the interval of a 429, and for a stored token in any state Test again, Replace (a new save) and Remove.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { ApiError } from '@/libs/ddb/apiError';
import { nodeStateOf } from '@/libs/processingNodes/nodeState';

const hoisted = vi.hoisted(() => ({
    reg: { processingNodes: /** @type {any} */ ({}) },
    notify: { success: vi.fn(), error: vi.fn(), warn: vi.fn(), info: vi.fn() }
}));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: hoisted.reg }));
vi.mock('@/libs/notify', () => ({ notify: hoisted.notify }));

const { default: PersonalTokenDialog } = await import('./PersonalTokenDialog.vue');

const row = (over = {}) => ({
    id: 'lightning', title: 'WebODM Lightning', badge: 'Default', tokenHelpUrl: 'https://webodm.net/register',
    state: nodeStateOf({ needsToken: true, title: 'WebODM Lightning' }), ...over
});
const credential = (over = {}) => ({ configNodeId: 'lightning', title: 'WebODM Lightning', hasToken: true, verified: true, lastVerifyError: null, tokenHelpUrl: null, ...over });

let api;
let wrapper;

async function render(node = row()) {
    wrapper = mount(PersonalTokenDialog, { props: { node }, attachTo: document.body, global: { plugins: [PrimeVue] } });
    await flushPromises();
}
const body = () => document.body;
const buttonNamed = name => [...body().querySelectorAll('button')].find(b => b.textContent.trim() === name);
async function click(element) {
    element.click();
    await flushPromises();
}
async function typeToken(value) {
    const input = document.getElementById('personal-node-token');
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await flushPromises();
}
const saveButton = () => body().querySelector('button[data-confirm]');

beforeEach(() => {
    api = {
        saveCredential: vi.fn(async () => credential()),
        removeCredential: vi.fn(async () => undefined),
        testCredential: vi.fn(async () => ({ verified: true, lastVerifyError: null }))
    };
    hoisted.reg.processingNodes = api;
    Object.values(hoisted.notify).forEach(fn => fn.mockClear());
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
});

describe('PersonalTokenDialog', () => {
    it('says that the jobs run with the own token and credits of the user, and links where a token is made', async () => {
        await render();
        expect(body().querySelector('[data-test="token-disclosure"]').textContent).toBe('Jobs you start on this node run with your own token and use your own credits.');
        const link = body().querySelector('[data-test="token-help-link"]');
        expect(link.getAttribute('href')).toBe('https://webodm.net/register');
        expect(link.getAttribute('rel')).toContain('noopener');
        expect(body().textContent).toContain('Needs your token');
    });

    it('shows no link when the operator names no page for the token', async () => {
        await render(row({ tokenHelpUrl: '' }));
        expect(body().querySelector('[data-test="token-help-link"]')).toBeNull();
    });

    it('has a blank token field that does not echo, no autocomplete, and cannot save an empty token', async () => {
        await render();
        const input = document.getElementById('personal-node-token');
        expect(input.value).toBe('');
        expect(input.getAttribute('type')).toBe('password');
        expect(input.getAttribute('autocomplete')).toBe('off');
        expect(saveButton().disabled).toBe(true);
        await typeToken('  ');
        expect(saveButton().disabled).toBe(true);
    });

    it('saves the token for the id of the node, clears the field, and says what the node answered', async () => {
        await render();
        await typeToken('  my-token  ');
        await click(saveButton());
        expect(api.saveCredential).toHaveBeenCalledWith('lightning', 'my-token');
        expect(document.getElementById('personal-node-token').value).toBe('');
        expect(body().querySelector('[data-test="token-result"]').textContent).toContain('The node accepted your token.');
        expect(body().textContent).toContain('Verified');
        expect(wrapper.emitted('changed')).toHaveLength(1);
        // The answer has no token, and the dialog shows none
        expect(body().textContent).not.toContain('my-token');
    });

    it('shows the sentence of a token the node rejected, with the state of the row', async () => {
        api.saveCredential.mockResolvedValueOnce(credential({ verified: false, lastVerifyError: 'The node rejected the token.' }));
        await render();
        await typeToken('bad');
        await click(saveButton());
        expect(body().querySelector('[data-test="token-result"]').textContent).toContain('The node rejected the token.');
        expect(body().textContent).toContain('Token rejected');
    });

    it('shows the refusal under the field when nothing was stored', async () => {
        api.saveCredential.mockRejectedValueOnce(new ApiError('This URL does not answer as a NodeODX node.', 400));
        await render();
        await typeToken('x');
        await click(saveButton());
        expect(body().textContent).toContain('This URL does not answer as a NodeODX node.');
        expect(wrapper.emitted('changed')).toBeUndefined();
        // The token typed is still there to correct
        expect(document.getElementById('personal-node-token').value).toBe('x');
    });

    it('shows the refusal the Registry gives for the token under the field, by its field', async () => {
        api.saveCredential.mockRejectedValueOnce(new ApiError('One or more validation errors occurred.', 400, { errors: { token: ['Enter your token.'] } }));
        await render();
        await typeToken('x');
        await click(saveButton());
        expect(body().textContent).toContain('Enter your token.');
        expect(body().textContent).not.toContain('One or more validation errors occurred.');
    });

    it('shows the interval of a 429', async () => {
        api.saveCredential.mockRejectedValueOnce(new ApiError('Too Many Requests', 429, { retryAfter: 10 }));
        await render();
        await typeToken('x');
        await click(saveButton());
        expect(body().textContent).toContain('Try again in 10 seconds.');
    });

    it('offers Test again and Remove only for a node that has a token, and acts on the same node', async () => {
        await render(row({ state: nodeStateOf({ verified: true, title: 'WebODM Lightning' }) }));
        await click(buttonNamed('Test again'));
        expect(api.testCredential).toHaveBeenCalledWith('lightning');
        expect(body().querySelector('[data-test="token-result"]').textContent).toContain('The node accepted your token.');

        await click(buttonNamed('Remove token'));
        expect(api.removeCredential).toHaveBeenCalledWith('lightning');
        expect(body().textContent).toContain('Needs your token');
        expect(buttonNamed('Test again')).toBeUndefined();
        expect(buttonNamed('Remove token')).toBeUndefined();
        expect(wrapper.emitted('changed')).toHaveLength(2);
    });

    it('replaces a stored token that works: the field says so, the save goes to the same node, the state is the new one', async () => {
        api.saveCredential.mockResolvedValueOnce(credential({ verified: false, lastVerifyError: 'The node could not be reached: connection refused.' }));
        await render(row({ state: nodeStateOf({ verified: true, title: 'WebODM Lightning' }) }));
        expect(body().textContent).toContain('Replace your token');
        expect(body().textContent).toContain('The stored token is never shown. Paste a new one to replace it.');
        expect(document.getElementById('personal-node-token').value).toBe('');
        await typeToken('new-token');
        await click(saveButton());
        expect(api.saveCredential).toHaveBeenCalledWith('lightning', 'new-token');
        expect(body().querySelector('[data-test="token-result"]').textContent).toContain('The node could not be reached: connection refused.');
        expect(body().textContent).toContain('Not verified');
        // The token is still stored: it can be tested and removed
        expect(buttonNamed('Test again')).toBeDefined();
        expect(buttonNamed('Remove token')).toBeDefined();
    });

    it('tests and removes a stored token the node could not be reached with, and says what the test found', async () => {
        api.testCredential.mockResolvedValueOnce({ verified: false, lastVerifyError: 'The node rejected the token.' });
        await render(row({ state: nodeStateOf({ verified: false, lastVerifyError: 'The node could not be reached: connection refused.', title: 'WebODM Lightning' }) }));
        await click(buttonNamed('Test again'));
        expect(api.testCredential).toHaveBeenCalledWith('lightning');
        expect(body().querySelector('[data-test="token-result"]').textContent).toContain('The node rejected the token.');
        expect(body().textContent).toContain('Token rejected');
        await click(buttonNamed('Remove token'));
        expect(api.removeCredential).toHaveBeenCalledWith('lightning');
        expect(body().textContent).toContain('Needs your token');
    });

    it('has neither action for a node without a token', async () => {
        await render();
        expect(buttonNamed('Test again')).toBeUndefined();
        expect(buttonNamed('Remove token')).toBeUndefined();
    });

    it('says why a test failed, with the interval of a 429', async () => {
        api.testCredential.mockRejectedValueOnce(new ApiError('Too Many Requests', 429, { retryAfter: 5 }));
        await render(row({ state: nodeStateOf({ verified: true, title: 'x' }) }));
        await click(buttonNamed('Test again'));
        expect(body().querySelector('[data-test="token-result"]').textContent).toContain('Try again in 5 seconds.');
    });

    it('stores the token nowhere in the browser', async () => {
        const set = vi.spyOn(Storage.prototype, 'setItem');
        await render();
        await typeToken('secret-value');
        await click(saveButton());
        expect(set).not.toHaveBeenCalled();
        set.mockRestore();
    });

    it('closes with Close', async () => {
        await render();
        await click(buttonNamed('Close'));
        expect(wrapper.emitted('close')).toHaveLength(1);
    });
});
