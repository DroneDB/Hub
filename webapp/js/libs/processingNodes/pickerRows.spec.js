/**
 * The rows of the processing node picker: the order of the Registry (the operator's nodes, the shared ones, the
 * organization's), one state for each, no deduplication by host, the first row a task can start on as the default,
 * the routes of the options and the status of each source, and the picker of a Registry without stored nodes, which
 * is the picker it always was.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { NODE_TOKEN_REJECTED } from './nodeSentences';
import { buildPickerRows, defaultNodeId, hasUserRows, loadNodeOptions, loadNodeStatus, loadPickerRows, nodeActionRows, rowOf, tokenActionLabel, userNodesEnabled } from './pickerRows';

const config = [{ id: 'default', title: 'Hub node' }, { id: 'second', title: 'Second node' }];
const credentials = [
    { configNodeId: 'lightning', title: 'WebODM Lightning', hasToken: false, verified: false, lastVerifyError: null, tokenHelpUrl: 'https://webodm.net/register' },
    { configNodeId: 'lightning-eu', title: 'Lightning EU', hasToken: true, verified: true, lastVerifyError: null, tokenHelpUrl: null }
];
const orgNodes = [
    { nodeId: 'o_aaaaaaaaaaaaaaaa', title: 'Studio box', provider: null, displayHost: '10.0.0.7:3000', verified: false, lastVerifyError: 'The node could not be reached: timed out after 30 s.', insecure: true },
    { nodeId: 'o_bbbbbbbbbbbbbbbb', title: 'Studio box', provider: null, displayHost: '10.0.0.7:3000', verified: true, lastVerifyError: null },
    { nodeId: 'o_cccccccccccccccc', title: 'Old token', provider: 'webodm-lightning', displayHost: 'spark1.webodm.net', verified: false, lastVerifyError: NODE_TOKEN_REJECTED }
];

describe('buildPickerRows', () => {
    const rows = buildPickerRows({ config, credentials, orgNodes });

    it('lists the operator nodes, then the shared ones, then the organization nodes, each group in the order the Registry gave', () => {
        expect(rows.map(r => r.id)).toEqual(['default', 'second', 'lightning', 'lightning-eu', 'o_aaaaaaaaaaaaaaaa', 'o_bbbbbbbbbbbbbbbb', 'o_cccccccccccccccc']);
        expect(rows.map(r => r.source)).toEqual(['config', 'config', 'shared', 'shared', 'org', 'org', 'org']);
    });

    it('names the source of each row: Default for the operator nodes, Organization for the organization ones', () => {
        expect(rows.map(r => r.badge)).toEqual(['Default', 'Default', 'Default', 'Default', 'Organization', 'Organization', 'Organization']);
    });

    it('shows the host of an organization node and no other host', () => {
        expect(rows.map(r => r.host)).toEqual(['', '', '', '', '10.0.0.7:3000', '10.0.0.7:3000', 'spark1.webodm.net']);
    });

    it('keeps rows that share a host and a title apart, never merging them', () => {
        expect(rows.filter(r => r.host === '10.0.0.7:3000')).toHaveLength(2);
        expect(new Set(rows.map(r => r.id)).size).toBe(rows.length);
    });

    it('gives each row one state', () => {
        expect(rows.map(r => r.state.kind)).toEqual(['configured', 'configured', 'needsToken', 'verified', 'unverified', 'verified', 'tokenRejected']);
        expect(rowOf(rows, 'o_aaaaaaaaaaaaaaaa').state.reason).toBe('The node could not be reached: timed out after 30 s.');
    });

    it('cannot submit to a node that needs a token or whose token was rejected, and can to any other', () => {
        expect(rows.map(r => r.submittable)).toEqual([true, true, false, true, true, true, false]);
    });

    it('carries the page where a token is made, and the http mark of a node, to the rows that have them', () => {
        expect(rowOf(rows, 'lightning').tokenHelpUrl).toBe('https://webodm.net/register');
        expect(rowOf(rows, 'lightning-eu').tokenHelpUrl).toBe('');
        expect(rows.filter(r => r.insecure).map(r => r.id)).toEqual(['o_aaaaaaaaaaaaaaaa']);
    });

    it('labels an operator node as the picker always did: title and id', () => {
        expect(rows[0].label).toBe('Hub node (default)');
        expect(rows[0].value).toBe('default');
    });
});

describe('defaultNodeId', () => {
    it('is the first row a task can start on', () => {
        expect(defaultNodeId(buildPickerRows({ config, credentials, orgNodes }))).toBe('default');
        expect(defaultNodeId(buildPickerRows({ credentials, orgNodes }))).toBe('lightning-eu');
    });

    it('skips the rows that cannot be used, up to an organization node that can', () => {
        expect(defaultNodeId(buildPickerRows({ credentials: [credentials[0]], orgNodes }))).toBe('o_aaaaaaaaaaaaaaaa');
    });

    it('is nothing when every row needs a token or has had it rejected: no default, the window does not start', () => {
        expect(defaultNodeId(buildPickerRows({ credentials: [credentials[0]], orgNodes: [orgNodes[2]] }))).toBeUndefined();
    });

    it('is nothing for no rows', () => {
        expect(defaultNodeId([])).toBeUndefined();
        expect(defaultNodeId(undefined)).toBeUndefined();
    });
});

describe('hasUserRows', () => {
    it('is true once a row is not one of the operator nodes', () => {
        expect(hasUserRows(buildPickerRows({ config }))).toBe(false);
        expect(hasUserRows(buildPickerRows({ config, orgNodes }))).toBe(true);
        expect(hasUserRows(undefined)).toBe(false);
    });
});

describe('nodeActionRows', () => {
    const rows = buildPickerRows({ config, credentials, orgNodes });

    it('lists every shared row whatever its state, and the organization rows that are not verified, in the order of the picker', () => {
        expect(nodeActionRows(rows).map(r => r.id)).toEqual(['lightning', 'lightning-eu', 'o_aaaaaaaaaaaaaaaa', 'o_cccccccccccccccc']);
    });

    it('keeps a verified organization row listed while it is named (the answer of its test stays in view)', () => {
        expect(nodeActionRows(rows, { o_bbbbbbbbbbbbbbbb: { severity: 'success', text: 'x' } }).map(r => r.id))
            .toEqual(['lightning', 'lightning-eu', 'o_aaaaaaaaaaaaaaaa', 'o_bbbbbbbbbbbbbbbb', 'o_cccccccccccccccc']);
    });

    it('lists no operator node, and nothing for no rows', () => {
        expect(nodeActionRows(buildPickerRows({ config }), { default: true })).toEqual([]);
        expect(nodeActionRows(undefined)).toEqual([]);
    });
});

describe('tokenActionLabel', () => {
    const rows = buildPickerRows({ credentials: [...credentials, { ...credentials[1], configNodeId: 'rejected', lastVerifyError: NODE_TOKEN_REJECTED, verified: false },
        { ...credentials[1], configNodeId: 'down', verified: false, lastVerifyError: 'The node could not be reached: connection refused.' }] });

    it('adds a token the user has not stored, replaces a rejected one, and opens the stored one in any other state', () => {
        expect(rows.map(tokenActionLabel)).toEqual(['Add your token', 'Your token', 'Replace your token', 'Your token']);
    });
});

function registryOf({ enabled = true, orgList = () => Promise.resolve(orgNodes), credentialList = () => Promise.resolve(credentials) } = {}) {
    return {
        features: { get: vi.fn(name => name === 'userNodesEnabled' && enabled) },
        sys: {
            processingNodes: vi.fn(() => Promise.resolve(config)),
            processingNodeOptions: vi.fn(id => Promise.resolve([{ name: `sys-${id}` }])),
            processingNodeStatus: vi.fn(id => Promise.resolve({ reachable: true, id }))
        },
        processingNodes: {
            list: vi.fn(orgList),
            credentials: vi.fn(credentialList),
            options: vi.fn((org, id) => Promise.resolve([{ name: `org-${org}-${id}` }])),
            status: vi.fn((org, id) => Promise.resolve({ reachable: true, org, id }))
        }
    };
}

describe('loadPickerRows', () => {
    afterEach(() => vi.restoreAllMocks());

    it('merges the three lists of a Registry that offers stored nodes, for the organization of the dataset', async () => {
        const registry = registryOf();
        const rows = await loadPickerRows(registry, 'acme');
        expect(rows.map(r => r.id)).toHaveLength(7);
        expect(registry.processingNodes.list).toHaveBeenCalledWith('acme');
        expect(registry.processingNodes.credentials).toHaveBeenCalledTimes(1);
    });

    it('asks only for the nodes of the operator when stored nodes are off: the same rows, the same labels, no other request', async () => {
        const registry = registryOf({ enabled: false });
        const rows = await loadPickerRows(registry, 'acme');
        expect(rows.map(r => r.label)).toEqual(['Hub node (default)', 'Second node (second)']);
        expect(rows.every(r => r.source === 'config' && r.state.kind === 'configured')).toBe(true);
        expect(registry.processingNodes.list).not.toHaveBeenCalled();
        expect(registry.processingNodes.credentials).not.toHaveBeenCalled();
    });

    it('treats a Registry without a feature list, as the older ones and the test doubles are, as stored nodes off', async () => {
        const registry = { sys: { processingNodes: vi.fn(() => Promise.resolve([{ id: 'n1', title: 'Node' }])) } };
        expect(userNodesEnabled(registry)).toBe(false);
        expect((await loadPickerRows(registry, 'acme')).map(r => r.id)).toEqual(['n1']);
    });

    it('shows only the nodes of the operator when the Registry refuses the list for the organization (stored nodes are off for it), without a warning', async () => {
        // A shared node is submitted through the organization too, so it would be refused at the submit
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const registry = registryOf({ orgList: () => Promise.reject(Object.assign(new Error('Forbidden'), { status: 403 })) });
        const rows = await loadPickerRows(registry, 'acme');
        expect(rows.map(r => r.source)).toEqual(['config', 'config']);
        expect(rows.map(r => r.label)).toEqual(['Hub node (default)', 'Second node (second)']);
        expect(warn).not.toHaveBeenCalled();
    });

    it('keeps the shared nodes when the list of the organization fails for another reason, with a warning', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const registry = registryOf({ orgList: () => Promise.reject(Object.assign(new Error('Server error'), { status: 500 })) });
        const rows = await loadPickerRows(registry, 'acme');
        expect(rows.map(r => r.source)).toEqual(['config', 'config', 'shared', 'shared']);
        expect(warn).toHaveBeenCalledTimes(1);
    });

    it('leaves out the rows of a list that failed, with a warning, and keeps the others', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const registry = registryOf({ credentialList: () => Promise.reject(Object.assign(new Error('Server error'), { status: 500 })) });
        const rows = await loadPickerRows(registry, 'acme');
        expect(rows.map(r => r.source)).toEqual(['config', 'config', 'org', 'org', 'org']);
        expect(warn).toHaveBeenCalledTimes(1);
    });

    it('fails as before when the nodes of the operator do not load', async () => {
        const registry = registryOf();
        registry.sys.processingNodes.mockRejectedValue(new Error('down'));
        await expect(loadPickerRows(registry, 'acme')).rejects.toThrow('down');
    });

    it('stores nothing in the browser', async () => {
        const set = vi.spyOn(Storage.prototype, 'setItem');
        await loadPickerRows(registryOf(), 'acme');
        expect(set).not.toHaveBeenCalled();
    });
});

describe('the options and the status of a row', () => {
    const rows = buildPickerRows({ config, credentials, orgNodes });

    it('are read for the operator nodes from the routes they always had', async () => {
        const registry = registryOf();
        expect(await loadNodeOptions(registry, 'acme', rows, 'default')).toEqual([{ name: 'sys-default' }]);
        expect(await loadNodeStatus(registry, 'acme', rows, 'default')).toEqual({ reachable: true, id: 'default' });
        expect(registry.processingNodes.options).not.toHaveBeenCalled();
        expect(registry.processingNodes.status).not.toHaveBeenCalled();
    });

    it('are read for an organization node and a shared node from the routes of the organization', async () => {
        const registry = registryOf();
        expect(await loadNodeOptions(registry, 'acme', rows, 'o_bbbbbbbbbbbbbbbb')).toEqual([{ name: 'org-acme-o_bbbbbbbbbbbbbbbb' }]);
        expect(await loadNodeStatus(registry, 'acme', rows, 'lightning-eu')).toEqual({ reachable: true, org: 'acme', id: 'lightning-eu' });
        expect(registry.sys.processingNodeOptions).not.toHaveBeenCalled();
        expect(registry.sys.processingNodeStatus).not.toHaveBeenCalled();
    });

    it('go to the routes of the operator for an id that is in no row (the list was not read)', async () => {
        const registry = registryOf();
        await loadNodeOptions(registry, 'acme', undefined, 'local');
        await loadNodeStatus(registry, 'acme', [], 'local');
        expect(registry.sys.processingNodeOptions).toHaveBeenCalledWith('local');
        expect(registry.sys.processingNodeStatus).toHaveBeenCalledWith('local');
    });
});
