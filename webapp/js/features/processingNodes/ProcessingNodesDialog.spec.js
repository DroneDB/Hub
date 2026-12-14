/**
 * The processing nodes of an organization, for its administrators: the list and the state of each node, Add (custom, or
 * a preset whose address is locked), Edit (an empty token keeps the stored one, a checkbox removes it, only what changed
 * is sent with the version that was read), Test, Remove after a question, the address checked before Save, the refusals
 * of the Registry at their fields, the disclosures and the warning of an http node, the import from another
 * organization, and the dialog of an organization the feature is off for.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import Select from 'primevue/select';
import { ApiError } from '@/libs/ddb/apiError';

const hoisted = vi.hoisted(() => ({
    reg: { features: { value: vi.fn(() => undefined) }, processingNodes: /** @type {any} */ ({}), sys: /** @type {any} */ ({}) },
    notify: { success: vi.fn(), error: vi.fn(), warn: vi.fn(), info: vi.fn() }
}));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: hoisted.reg }));
vi.mock('@/libs/notify', () => ({ notify: hoisted.notify }));

const { default: ProcessingNodesDialog } = await import('./ProcessingNodesDialog.vue');

const LIGHTNING = { id: 'webodm-lightning', title: 'WebODM Lightning', url: 'https://spark1.webodm.net', lockUrl: true, tokenHelpUrl: 'https://webodm.net/register' };
const node = (over = {}) => ({
    nodeId: 'o_aaaaaaaaaaaaaaaa', title: 'Studio box', provider: null, displayHost: '10.0.0.7:3000', verified: true, lastVerifyError: null,
    updatedBy: 'team-admin', updatedAtUtc: '2026-12-11T10:00:00Z', version: 2, source: 'org', ...over
});

let nodes;
let presets;
let importable;
let serverNodes;
let credentials;
let api;
let wrapper;

function makeApi() {
    return {
        list: vi.fn(async () => nodes.map(n => ({ ...n }))),
        presets: vi.fn(async () => presets),
        importable: vi.fn(async () => importable),
        credentials: vi.fn(async () => credentials),
        create: vi.fn(async (org, body) => {
            const row = node({ nodeId: `o_new${nodes.length}`, title: body.title, provider: body.provider ?? null, displayHost: 'new.example.com', version: 1 });
            nodes.push(row);
            return { ...row };
        }),
        update: vi.fn(async (org, id, body) => {
            const current = nodes.find(n => n.nodeId === id);
            if (body.version !== current.version) throw new ApiError('The node changed since you read it.', 409);
            Object.assign(current, { ...(body.title ? { title: body.title } : {}), version: current.version + 1 });
            return { ...current };
        }),
        remove: vi.fn(async (org, id) => { nodes = nodes.filter(n => n.nodeId !== id); }),
        test: vi.fn(async () => ({ verified: true, lastVerifyError: null })),
        importNode: vi.fn(async (org, body) => {
            const row = node({ nodeId: 'o_imported0', title: body.title, version: 1 });
            nodes.push(row);
            return { ...row };
        })
    };
}

async function render(props = {}) {
    wrapper = mount(ProcessingNodesDialog, { props: { orgSlug: 'acme', orgName: 'Acme Survey', ...props }, attachTo: document.body, global: { plugins: [PrimeVue] } });
    await flushPromises();
}

const body = () => document.body;
const text = () => body().textContent.replace(/\s+/g, ' ');
const buttonNamed = name => [...body().querySelectorAll('button')].find(b => b.getAttribute('aria-label') === name || b.textContent.trim() === name);
const field = id => document.getElementById(id);
const confirmButton = () => [...body().querySelectorAll('button[data-confirm]')].at(-1);
async function click(element) {
    element.click();
    await flushPromises();
}
async function type(id, value) {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await flushPromises();
}
const items = () => [...body().querySelectorAll('[data-test="node-item"]')];

beforeEach(() => {
    nodes = [node()];
    presets = [LIGHTNING];
    importable = [];
    serverNodes = [];
    credentials = [];
    api = makeApi();
    hoisted.reg.sys = { processingNodes: vi.fn(async () => serverNodes) };
    hoisted.reg.processingNodes = api;
    hoisted.reg.features.value.mockReturnValue(undefined);
    Object.values(hoisted.notify).forEach(fn => fn.mockClear());
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
});

describe('ProcessingNodesDialog: the list', () => {
    it('reads the nodes of the organization and shows each one with its host, its state and who last changed it', async () => {
        await render();
        expect(api.list).toHaveBeenCalledWith('acme');
        const [item] = items();
        expect(item.textContent).toContain('Studio box');
        expect(item.querySelector('[data-test="node-host"]').textContent).toBe('10.0.0.7:3000');
        expect(item.querySelector('[data-test="node-state"]').textContent).toContain('Verified');
        expect(item.querySelector('[data-test="node-changed"]').textContent).toContain('Last changed by team-admin');
        expect(item.querySelector('[data-test="node-insecure"]')).toBeNull();
    });

    it('says why a node is not verified, names the provider of a preset, and warns about an http node', async () => {
        nodes = [node({ verified: false, lastVerifyError: 'The node could not be reached: timed out after 30 s.', provider: 'webodm-lightning', insecure: true })];
        await render();
        const [item] = items();
        expect(item.textContent).toContain('Not verified');
        expect(item.textContent).toContain('The node could not be reached: timed out after 30 s.');
        expect(item.querySelector('[data-test="node-badge"]').textContent).toBe('WebODM Lightning');
        expect(item.querySelector('[data-test="node-insecure"]').textContent).toContain('The token travels unencrypted.');
    });

    it('shows the preset card and an empty state for an organization without nodes', async () => {
        nodes = [];
        await render();
        expect(body().querySelector('[data-test="empty"]')).not.toBeNull();
        expect(body().querySelector('[data-test="preset-card"]').textContent).toContain('WebODM Lightning');
    });

    it('shows no preset card when the server has switched the presets off', async () => {
        presets = [];
        await render();
        expect(body().querySelector('[data-test="preset-card"]')).toBeNull();
    });

    it('says that the nodes are not available, and tells the page, when the Registry refuses the list for the organization', async () => {
        api.list.mockRejectedValue(new ApiError('Forbidden', 403));
        await render();
        expect(body().querySelector('[data-test="unavailable"]')).not.toBeNull();
        expect(body().querySelector('[data-test="node-item"]')).toBeNull();
        expect(buttonNamed('Add node')).toBeUndefined();
        expect(wrapper.emitted('unavailable')).toHaveLength(1);
    });

    it('says why the list did not load and reads it again on Retry', async () => {
        api.list.mockRejectedValueOnce(new ApiError('Server error', 500));
        await render();
        expect(body().querySelector('[data-test="load-error"]').textContent).toContain('Server error');
        await click(buttonNamed('Retry'));
        expect(items()).toHaveLength(1);
    });

    it('shows no address and no token anywhere', async () => {
        await render();
        expect(text()).not.toMatch(/https?:\/\//);
        expect(body().querySelector('input[type="password"]')).toBeNull();
    });
});

describe('ProcessingNodesDialog: the nodes of the Hub', () => {
    const serverItems = () => [...body().querySelectorAll('[data-test="server-node"]')];

    it('lists the nodes every organization can use, without a button, and says that they need not be added', async () => {
        serverNodes = [{ id: '1', title: 'Office NodeODX' }];
        credentials = [{ configNodeId: 'lightning', title: 'Lightning for all', hasToken: false, verified: false, lastVerifyError: null }];
        await render();
        expect(body().querySelector('[data-test="server-nodes"]').textContent).toContain('you do not have to add them to each organization');
        expect(serverItems().map(i => i.querySelector('.node-title').textContent)).toEqual(['Office NodeODX', 'Lightning for all']);
        expect(body().querySelector('[data-test="server-nodes"]').querySelector('button')).toBeNull();
        // The nodes of the organization are a list of their own
        expect(items()).toHaveLength(1);
    });

    it('says that each user has a token for a shared node, and not the state of the token of this user', async () => {
        serverNodes = [{ id: '1', title: 'Office NodeODX' }];
        credentials = [{ configNodeId: 'lightning', title: 'Lightning for all', hasToken: false, verified: false, lastVerifyError: null }];
        await render();
        const [own, shared] = serverItems();
        expect(own.querySelector('[data-test="server-node-token"]')).toBeNull();
        expect(shared.querySelector('[data-test="server-node-token"]').textContent).toContain('Each user adds their own token');
        expect(shared.querySelector('[data-test="node-state"]')).toBeNull();
    });

    it('has no such section on a Hub without nodes, and keeps the nodes of the organization when that list fails', async () => {
        await render();
        expect(body().querySelector('[data-test="server-nodes"]')).toBeNull();
        wrapper.unmount();
        document.body.innerHTML = '';
        hoisted.reg.sys.processingNodes = vi.fn().mockRejectedValue(new ApiError('Server error', 500));
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await render();
        warn.mockRestore();
        expect(body().querySelector('[data-test="server-nodes"]')).toBeNull();
        expect(items()).toHaveLength(1);
        expect(body().querySelector('[data-test="load-error"]')).toBeNull();
    });
});

describe('ProcessingNodesDialog: add', () => {
    it('adds a preset with its address locked, the title of the preset, the disclosure and the link to get a token', async () => {
        nodes = [];
        await render();
        await click(buttonNamed('Add WebODM Lightning'));
        expect(field('node-url').value).toBe('https://spark1.webodm.net');
        expect(field('node-url').readOnly).toBe(true);
        expect(field('node-title').value).toBe('WebODM Lightning');
        expect(body().querySelector('label[for="node-title"]').textContent).toBe('Name');
        expect(body().querySelector('[data-test="org-disclosure"]').textContent).toBe('Everyone in this organization can run jobs with this token, using its credits and its concurrency limit.');
        expect(body().querySelector('[data-test="token-help-link"]').getAttribute('href')).toBe('https://webodm.net/register');

        await type('node-token', 'my-token');
        await click(confirmButton());
        // No address is sent for a locked preset
        expect(api.create).toHaveBeenCalledWith('acme', { title: 'WebODM Lightning', provider: 'webodm-lightning', token: 'my-token' });
        expect(items()).toHaveLength(1);
        expect(hoisted.notify.success).toHaveBeenCalled();
    });

    it('keeps Save disabled while the address is not valid, and says what is wrong in the sentence of the Registry', async () => {
        await render();
        await click(buttonNamed('Add node'));
        await type('node-title', 'My node');
        expect(confirmButton().disabled).toBe(true);

        for (const bad of ['node.example.com', 'https://user@node.example.com', 'https://node.example.com/?x=1', 'ftp://node.example.com']) {
            await type('node-url', bad);
            expect(confirmButton().disabled).toBe(true);
            expect(body().querySelector('#node-url-error').textContent).toBe('Enter a URL with a host and no user name, password, query, or fragment.');
        }
        await type('node-url', 'https://node.example.com');
        expect(body().querySelector('#node-url-error')).toBeNull();
        expect(confirmButton().disabled).toBe(false);
    });

    it('keeps Save disabled for a blank title', async () => {
        await render();
        await click(buttonNamed('Add node'));
        await type('node-url', 'https://node.example.com');
        expect(confirmButton().disabled).toBe(true);
        await type('node-title', 'Box');
        expect(confirmButton().disabled).toBe(false);
    });

    it('warns next to the token field, as soon as the address is http, that the token travels unencrypted', async () => {
        await render();
        await click(buttonNamed('Add node'));
        expect(body().querySelector('[data-test="insecure-warning"]')).toBeNull();
        await type('node-url', 'http://10.0.0.7:3000');
        expect(body().querySelector('[data-test="insecure-warning"]').textContent).toContain('The token travels unencrypted.');
        await type('node-url', 'https://10.0.0.7:3000');
        expect(body().querySelector('[data-test="insecure-warning"]')).toBeNull();
    });

    it('sends an http address whatever the feature list says, and shows the https refusal of the Registry under the address', async () => {
        // The feature list says nothing about http addresses: the Registry is the one that refuses them
        hoisted.reg.features.value.mockReturnValue(false);
        const sentence = 'Use an https URL: the token would travel unencrypted.';
        api.create.mockRejectedValueOnce(new ApiError(sentence, 400, { errors: { url: [sentence] } }));
        await render();
        await click(buttonNamed('Add node'));
        await type('node-title', 'Box');
        await type('node-url', 'http://10.0.0.7:3000');
        expect(body().querySelector('#node-url-error')).toBeNull();
        expect(body().querySelector('[data-test="insecure-warning"]').textContent).toContain('The token travels unencrypted.');
        expect(confirmButton().disabled).toBe(false);
        await click(confirmButton());
        expect(api.create).toHaveBeenCalledWith('acme', { title: 'Box', url: 'http://10.0.0.7:3000' });
        expect(body().querySelector('#node-url-error').textContent).toBe(sentence);
    });

    it('shows a refusal of the locked address of a preset under the address, and one of the provider in the form', async () => {
        api.create.mockRejectedValueOnce(new ApiError('This host is not allowed on this Hub.', 400, { errors: { url: ['This host is not allowed on this Hub.'] } }));
        await render();
        await click(buttonNamed('Add WebODM Lightning'));
        await click(confirmButton());
        expect(field('node-url').readOnly).toBe(true);
        expect(body().querySelector('#node-url-error').textContent).toBe('This host is not allowed on this Hub.');
        expect(field('node-url').getAttribute('aria-describedby')).toBe('node-url-error');

        // The provider has no place of its own: its refusal is in the form, next to the one of a field that has
        api.create.mockRejectedValueOnce(new ApiError('Invalid', 400, { errors: { title: ['A node with this name already exists.'], provider: ['Unknown provider.'] } }));
        await click(confirmButton());
        expect(body().querySelector('#node-title-error').textContent).toBe('A node with this name already exists.');
        expect(body().querySelector('[data-test="form-error"]').textContent).toContain('Unknown provider.');
        expect(body().querySelector('[data-test="form-error"]').textContent).not.toContain('Invalid');
    });

    it('sends the title, the address and the token, and says when the node could not be verified', async () => {
        api.create.mockResolvedValueOnce(node({ nodeId: 'o_x', title: 'Box', verified: false, lastVerifyError: 'The node rejected the token.' }));
        await render();
        await click(buttonNamed('Add node'));
        await type('node-title', ' Box ');
        await type('node-url', 'https://node.example.com');
        await type('node-token', 'abc');
        await click(confirmButton());
        expect(api.create).toHaveBeenCalledWith('acme', { title: 'Box', url: 'https://node.example.com', token: 'abc' });
        expect(hoisted.notify.warn).toHaveBeenCalledWith('The node rejected the token.', expect.anything());
    });

    it('shows the refusal of the Registry at its field, and clears it when the field is edited', async () => {
        api.create.mockRejectedValueOnce(new ApiError('Invalid', 400, { errors: { title: ['A node with this name already exists.'], url: ['This host is not allowed on this Hub.'] } }));
        await render();
        await click(buttonNamed('Add node'));
        await type('node-title', 'Box');
        await type('node-url', 'https://node.example.com');
        await click(confirmButton());
        expect(body().querySelector('#node-title-error').textContent).toBe('A node with this name already exists.');
        expect(body().querySelector('#node-url-error').textContent).toBe('This host is not allowed on this Hub.');
        await type('node-title', 'Box 2');
        expect(body().querySelector('#node-title-error')).toBeNull();
        expect(body().querySelector('#node-url-error')).not.toBeNull();
    });

    it('shows a refusal that names no field in the form, and the interval of a 429', async () => {
        api.create.mockRejectedValueOnce(new ApiError('This address is on a private or local network, which this Hub does not allow.', 400));
        await render();
        await click(buttonNamed('Add node'));
        await type('node-title', 'Box');
        await type('node-url', 'https://192.168.1.4');
        await click(confirmButton());
        expect(body().querySelector('[data-test="form-error"]').textContent).toContain('which this Hub does not allow');

        api.create.mockRejectedValueOnce(new ApiError('Too Many Requests', 429, { retryAfter: 10 }));
        await click(confirmButton());
        expect(body().querySelector('[data-test="form-error"]').textContent).toContain('Try again in 10 seconds.');
    });

    it('is busy while it asks the node: no second request, and no closing', async () => {
        let release;
        api.create.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(node({ nodeId: 'o_x', title: 'Box' })); }));
        await render();
        await click(buttonNamed('Add node'));
        await type('node-title', 'Box');
        await type('node-url', 'https://node.example.com');
        await click(confirmButton());
        expect(confirmButton().disabled).toBe(true);
        await click(confirmButton());
        expect(api.create).toHaveBeenCalledTimes(1);
        release();
        await flushPromises();
        expect(field('node-title')).toBeNull();
    });
});

describe('ProcessingNodesDialog: edit', () => {
    async function edit() {
        await render();
        await click(buttonNamed('Edit Studio box'));
    }

    it('shows the title, the host and who last changed the node, with the address and the token left empty', async () => {
        await edit();
        expect(field('node-title').value).toBe('Studio box');
        expect(field('node-url').value).toBe('');
        expect(field('node-url').placeholder).toBe('Leave empty to keep 10.0.0.7:3000');
        expect(field('node-token').value).toBe('');
        expect(body().querySelector('[data-test="last-changed"]').textContent).toContain('Last changed by team-admin');
        expect(body().querySelector('[data-test="org-disclosure"]')).not.toBeNull();
    });

    it('has nothing to save until something changes, and sends only what changed with the version that was read', async () => {
        await edit();
        expect(confirmButton().disabled).toBe(true);
        await type('node-title', 'Renamed');
        await click(confirmButton());
        expect(api.update).toHaveBeenCalledWith('acme', 'o_aaaaaaaaaaaaaaaa', { version: 2, title: 'Renamed' });
        expect(items()[0].textContent).toContain('Renamed');
    });

    it('keeps the stored token when the token field is empty, replaces it when one is typed, and removes it only on request', async () => {
        await edit();
        await type('node-title', 'Renamed');
        await click(confirmButton());
        expect(api.update.mock.calls.at(-1)[2]).not.toHaveProperty('token');

        await click(buttonNamed('Edit Renamed'));
        await type('node-token', 'new-token');
        await click(confirmButton());
        expect(api.update.mock.calls.at(-1)[2]).toEqual({ version: 3, token: 'new-token' });

        await click(buttonNamed('Edit Renamed'));
        await click(field('node-clear-token'));
        expect(field('node-token').disabled).toBe(true);
        await click(confirmButton());
        expect(api.update.mock.calls.at(-1)[2]).toEqual({ version: 4, token: null });
    });

    it('sends a new address only when one is typed, and checks it', async () => {
        await edit();
        await type('node-url', 'nope');
        expect(confirmButton().disabled).toBe(true);
        await type('node-url', 'https://other.example.com');
        expect(confirmButton().disabled).toBe(false);
        await click(confirmButton());
        expect(api.update.mock.calls.at(-1)[2]).toMatchObject({ version: 2, url: 'https://other.example.com' });
    });

    it('warns about the stored http address of the node while the field keeps it', async () => {
        nodes = [node({ insecure: true })];
        await edit();
        expect(body().querySelector('[data-test="insecure-warning"]').textContent).toContain('The token travels unencrypted.');
    });

    it('says that the node changed meanwhile on a 409, and reads it again on Reload', async () => {
        await edit();
        await type('node-title', 'Mine');
        // Someone else saved first
        nodes[0].version = 5;
        nodes[0].title = 'Theirs';
        await click(confirmButton());
        expect(body().querySelector('[data-test="form-error"]').textContent).toContain('The node changed since you read it.');
        await click(body().querySelector('[data-test="reload-node"]'));
        expect(field('node-title').value).toBe('Theirs');
        await type('node-title', 'Mine');
        await click(confirmButton());
        expect(api.update.mock.calls.at(-1)[2]).toEqual({ version: 5, title: 'Mine' });
    });

    it('lets the provider be changed to a preset, which locks the address and sends only the provider', async () => {
        await edit();
        expect(field('node-url').readOnly).toBe(false);
        wrapper.findAllComponents(Select).find(s => s.props('inputId') === 'node-provider').vm.$emit('update:modelValue', 'webodm-lightning');
        await flushPromises();
        expect(field('node-url').value).toBe('https://spark1.webodm.net');
        expect(field('node-url').readOnly).toBe(true);
        await click(confirmButton());
        expect(api.update.mock.calls.at(-1)[2]).toEqual({ version: 2, provider: 'webodm-lightning' });
    });

    it('makes a preset node a custom one by sending an empty provider (a missing or null one keeps the preset)', async () => {
        nodes = [node({ provider: 'webodm-lightning', displayHost: 'spark1.webodm.net' })];
        await edit();
        const providerSelect = () => wrapper.findAllComponents(Select).find(s => s.props('inputId') === 'node-provider');
        expect(field('node-url').readOnly).toBe(true);
        providerSelect().vm.$emit('update:modelValue', null);
        await flushPromises();
        expect(field('node-url').readOnly).toBe(false);
        expect(field('node-url').value).toBe('');
        await click(confirmButton());
        expect(api.update.mock.calls.at(-1)[2]).toEqual({ version: 2, provider: '' });
    });

    it('has nothing to save when the provider of a custom node is changed to a preset and back', async () => {
        await edit();
        const providerSelect = () => wrapper.findAllComponents(Select).find(s => s.props('inputId') === 'node-provider');
        providerSelect().vm.$emit('update:modelValue', 'webodm-lightning');
        await flushPromises();
        providerSelect().vm.$emit('update:modelValue', null);
        await flushPromises();
        // Back to custom, as the node is: nothing to save
        expect(confirmButton().disabled).toBe(true);
    });
});

describe('ProcessingNodesDialog: test and remove', () => {
    it('tests a saved node and shows the answer under it, with the state the Registry stored', async () => {
        nodes = [node({ verified: false, lastVerifyError: 'The node could not be reached: connection refused.' })];
        await render();
        await click(buttonNamed('Test Studio box'));
        expect(api.test).toHaveBeenCalledWith('acme', 'o_aaaaaaaaaaaaaaaa');
        expect(items()[0].querySelector('[data-test="test-result"]').textContent).toContain('The node answered and accepted the token.');
        expect(items()[0].querySelector('[data-test="node-state"]').textContent).toContain('Verified');
    });

    it('shows the sentence of a node that did not verify, and the interval of a 429', async () => {
        await render();
        api.test.mockResolvedValueOnce({ verified: false, lastVerifyError: 'The node rejected the token.' });
        await click(buttonNamed('Test Studio box'));
        expect(items()[0].querySelector('[data-test="test-result"]').textContent).toContain('The node rejected the token.');
        expect(items()[0].querySelector('[data-test="node-state"]').textContent).toContain('Token rejected');

        api.test.mockRejectedValueOnce(new ApiError('Too Many Requests', 429, { retryAfter: 7 }));
        await click(buttonNamed('Test Studio box'));
        expect(items()[0].querySelector('[data-test="test-result"]').textContent).toContain('Try again in 7 seconds.');
    });

    it('is busy while the test runs: its buttons are disabled', async () => {
        let release;
        api.test.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ verified: true, lastVerifyError: null }); }));
        await render();
        await click(buttonNamed('Test Studio box'));
        expect(buttonNamed('Edit Studio box').disabled).toBe(true);
        expect(buttonNamed('Remove Studio box').disabled).toBe(true);
        release();
        await flushPromises();
        expect(buttonNamed('Edit Studio box').disabled).toBe(false);
    });

    it('asks before it removes a node, and removes nothing on Cancel', async () => {
        await render();
        await click(buttonNamed('Remove Studio box'));
        expect(document.getElementById('confirmDialog').textContent).toContain('Studio box');
        await click(buttonNamed('Cancel'));
        expect(api.remove).not.toHaveBeenCalled();
        expect(items()).toHaveLength(1);

        await click(buttonNamed('Remove Studio box'));
        await click(buttonNamed('Remove node'));
        expect(api.remove).toHaveBeenCalledWith('acme', 'o_aaaaaaaaaaaaaaaa');
        expect(items()).toHaveLength(0);
    });

    it('leaves the node in the list and says why when the Registry refuses the removal', async () => {
        api.remove.mockRejectedValueOnce(new ApiError('Forbidden', 403));
        await render();
        await click(buttonNamed('Remove Studio box'));
        await click(buttonNamed('Remove node'));
        expect(items()).toHaveLength(1);
        expect(hoisted.notify.error).toHaveBeenCalledWith('Forbidden', expect.anything());
    });
});

describe('ProcessingNodesDialog: import', () => {
    const SOURCE = [{ orgSlug: 'alpha', orgName: 'Alpha Org', nodes: [{ nodeId: 'o_src', title: 'Alpha box', provider: null, displayHost: 'alpha.example.com', verified: true, lastVerifyError: null }] }];

    it('has no import button when no other organization has a node to import', async () => {
        await render();
        expect(buttonNamed('Import from another organization')).toBeUndefined();
    });

    it('imports a node with the title of the source, editable, and the disclosure of who can use the token', async () => {
        importable = SOURCE;
        await render();
        await click(buttonNamed('Import from another organization'));
        expect(field('import-title').value).toBe('Alpha box');
        expect(body().querySelector('label[for="import-title"]').textContent).toMatch(/^Name in /);
        expect(body().querySelector('[data-test="import-disclosure"]').textContent)
            .toBe('Everyone in Acme Survey can run jobs with this token, using the credits and the concurrency limit of its account, the same as in Alpha Org.');

        await type('import-title', 'Alpha copy');
        await click(confirmButton());
        expect(api.importNode).toHaveBeenCalledWith('acme', { sourceOrgSlug: 'alpha', sourceNodeId: 'o_src', title: 'Alpha copy' });
        expect(items()).toHaveLength(2);
    });

    it('shows a taken title under the title field', async () => {
        importable = SOURCE;
        api.importNode.mockRejectedValueOnce(new ApiError('Conflict', 409, { errors: { title: ['A node with this name already exists.'] } }));
        await render();
        await click(buttonNamed('Import from another organization'));
        await click(confirmButton());
        expect(body().querySelector('#import-title-error').textContent).toBe('A node with this name already exists.');
        expect(items()).toHaveLength(1);
    });

    it('shows a refusal of the address or the provider of the source in the form, next to a taken title under its field', async () => {
        importable = SOURCE;
        api.importNode.mockRejectedValueOnce(new ApiError('Invalid', 400, { errors: { title: ['A node with this name already exists.'], url: ['This host is not allowed on this Hub.'] } }));
        await render();
        await click(buttonNamed('Import from another organization'));
        await click(confirmButton());
        expect(body().querySelector('#import-title-error').textContent).toBe('A node with this name already exists.');
        expect(body().querySelector('[data-test="form-error"]').textContent.trim()).toBe('This host is not allowed on this Hub.');

        api.importNode.mockRejectedValueOnce(new ApiError('Unknown provider.', 400, { errors: { provider: ['Unknown provider.'] } }));
        await type('import-title', 'Alpha copy');
        await click(confirmButton());
        expect(body().querySelector('#import-title-error')).toBeNull();
        expect(body().querySelector('[data-test="form-error"]').textContent.trim()).toBe('Unknown provider.');
    });

    it('keeps Import disabled for a blank title', async () => {
        importable = SOURCE;
        await render();
        await click(buttonNamed('Import from another organization'));
        await type('import-title', '  ');
        expect(confirmButton().disabled).toBe(true);
    });

    it('never has a token to show: it sends the ids and the title only', async () => {
        importable = SOURCE;
        await render();
        await click(buttonNamed('Import from another organization'));
        await click(confirmButton());
        expect(Object.keys(api.importNode.mock.calls[0][1]).sort()).toEqual(['sourceNodeId', 'sourceOrgSlug', 'title']);
        expect(body().querySelector('input[type="password"]')).toBeNull();
    });
});
