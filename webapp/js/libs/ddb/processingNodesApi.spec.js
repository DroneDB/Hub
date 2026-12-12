/**
 * The client of the processing node routes (`reg.processingNodes`): the path, the method and the body of each route,
 * ids and slugs encoded, the lists read fresh, and a token sent in the body of a save and nowhere else.
 */
import { describe, it, expect, vi } from 'vitest';
import ProcessingNodesApi from './processingNodesApi';
import Registry from './registry';

function apiWith() {
    const registry = {
        getRequest: vi.fn((url, options) => Promise.resolve({ get: url, options })),
        postRequest: vi.fn((url, body) => Promise.resolve({ post: url, body })),
        putRequest: vi.fn((url, body) => Promise.resolve({ put: url, body })),
        deleteRequest: vi.fn(url => Promise.resolve({ del: url })),
        makeRequest: vi.fn((url, options) => Promise.resolve({ url, options }))
    };
    return { registry, api: new ProcessingNodesApi(/** @type {any} */ (registry)) };
}

describe('processing nodes of an organization', () => {
    it('lists them fresh', async () => {
        const { api, registry } = apiWith();
        await api.list('acme');
        expect(registry.getRequest).toHaveBeenCalledWith('/orgs/acme/processingNodes', { cache: false });
    });

    it('adds one with the body it is given, to the collection', async () => {
        const { api, registry } = apiWith();
        await api.create('acme', { title: 'Box', url: 'https://box.example.com', token: 't0ken' });
        expect(registry.postRequest).toHaveBeenCalledWith('/orgs/acme/processingNodes', { title: 'Box', url: 'https://box.example.com', token: 't0ken' });
    });

    it('changes one with the version and what changed, and a token that is null stays null', async () => {
        const { api, registry } = apiWith();
        await api.update('acme', 'o_abc', { version: 3, title: 'New' });
        await api.update('acme', 'o_abc', { version: 4, token: null });
        expect(registry.putRequest).toHaveBeenNthCalledWith(1, '/orgs/acme/processingNodes/o_abc', { version: 3, title: 'New' });
        expect(registry.putRequest).toHaveBeenNthCalledWith(2, '/orgs/acme/processingNodes/o_abc', { version: 4, token: null });
    });

    it('removes one, tests one without a body, and reads its options and status', async () => {
        const { api, registry } = apiWith();
        await api.remove('acme', 'o_abc');
        await api.test('acme', 'o_abc');
        await api.options('acme', 'o_abc');
        await api.status('acme', 'o_abc');
        expect(registry.deleteRequest).toHaveBeenCalledWith('/orgs/acme/processingNodes/o_abc');
        expect(registry.makeRequest).toHaveBeenCalledWith('/orgs/acme/processingNodes/o_abc/test', { method: 'POST' });
        expect(registry.getRequest).toHaveBeenCalledWith('/orgs/acme/processingNodes/o_abc/options');
        expect(registry.getRequest).toHaveBeenCalledWith('/orgs/acme/processingNodes/o_abc/status', { cache: false });
    });

    it('lists what can be imported fresh, and imports with the source and the title', async () => {
        const { api, registry } = apiWith();
        await api.importable('beta');
        await api.importNode('beta', { sourceOrgSlug: 'acme', sourceNodeId: 'o_abc', title: 'Box' });
        expect(registry.getRequest).toHaveBeenCalledWith('/orgs/beta/processingNodes/importable', { cache: false });
        expect(registry.postRequest).toHaveBeenCalledWith('/orgs/beta/processingNodes/import', { sourceOrgSlug: 'acme', sourceNodeId: 'o_abc', title: 'Box' });
    });

    it('encodes the slug and the id', async () => {
        const { api, registry } = apiWith();
        await api.status('a/b', 'x y');
        expect(registry.getRequest).toHaveBeenCalledWith('/orgs/a%2Fb/processingNodes/x%20y/status', { cache: false });
    });
});

describe('the personal tokens', () => {
    it('lists them fresh', async () => {
        const { api, registry } = apiWith();
        await api.credentials();
        expect(registry.getRequest).toHaveBeenCalledWith('/users/processingNodeCredentials', { cache: false });
    });

    it('saves a token in the body of the save of one node, and removes and tests it by the same path', async () => {
        const { api, registry } = apiWith();
        await api.saveCredential('lightning', 'my-token');
        await api.removeCredential('lightning');
        await api.testCredential('lightning');
        expect(registry.putRequest).toHaveBeenCalledWith('/users/processingNodeCredentials/lightning', { token: 'my-token' });
        expect(registry.deleteRequest).toHaveBeenCalledWith('/users/processingNodeCredentials/lightning');
        expect(registry.makeRequest).toHaveBeenCalledWith('/users/processingNodeCredentials/lightning/test', { method: 'POST' });
    });

    it('never puts a token in a path', async () => {
        const { api, registry } = apiWith();
        await api.saveCredential('lightning', 'secret-value');
        const urls = [...registry.putRequest.mock.calls, ...registry.getRequest.mock.calls].map(call => call[0]);
        expect(urls.some(url => url.includes('secret-value'))).toBe(false);
    });
});

describe('presets and the Registry client', () => {
    it('reads the presets fresh', async () => {
        const { api, registry } = apiWith();
        await api.presets();
        expect(registry.getRequest).toHaveBeenCalledWith('/sys/processingNodes/presets', { cache: false });
    });

    it('is on the Registry as reg.processingNodes, and the routes of the operator stay on reg.sys', () => {
        const reg = new Registry('https://hub.example.com');
        expect(reg.processingNodes).toBeInstanceOf(ProcessingNodesApi);
        expect(typeof reg.sys.processingNodes).toBe('function');
        expect(typeof reg.sys.processingNodeOptions).toBe('function');
    });
});
