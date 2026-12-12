/**
 * The processing node picker of the photogrammetry window with the nodes of the organization and the tokens of the
 * user: the rows in the Registry's order, one state each, the default (the first row a task can start on, none when
 * no row can be), a row that cannot be used is not selectable and waits for its action, every shared row opens the
 * token dialog whatever its state, an organization node that is not verified can be tested by a writer, the options
 * and the status of each source from its own route, and the window of a Registry without stored nodes, which is the
 * one it always was.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ApiError } from '@/libs/ddb/apiError';
import { setActivePinia, createPinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import Select from 'primevue/select';
import TaskHistory from './TaskHistory.vue';
import { permissionsOfLevel } from '@/libs/datasetPermissions';

vi.mock('@/libs/tasks/taskMonitor', () => ({
    default: { forceRefresh: vi.fn(() => Promise.resolve()), on: vi.fn(), off: vi.fn(), getTasks: vi.fn(() => []) },
    datasetKey: vi.fn()
}));
beforeEach(() => setActivePinia(createPinia()));

const CONFIG = [{ id: 'default', title: 'Hub node' }];
const SHARED_NEEDS_TOKEN = { configNodeId: 'lightning', title: 'WebODM Lightning', hasToken: false, verified: false, lastVerifyError: null, tokenHelpUrl: 'https://webodm.net/register' };
const SHARED_VERIFIED = { configNodeId: 'lightning', title: 'WebODM Lightning', hasToken: true, verified: true, lastVerifyError: null, tokenHelpUrl: null };
const SHARED_REJECTED = { configNodeId: 'lightning', title: 'WebODM Lightning', hasToken: true, verified: false, lastVerifyError: 'The node rejected the token.', tokenHelpUrl: null };
const ORG_OK = { nodeId: 'o_aaaaaaaaaaaaaaaa', title: 'Studio box', provider: null, displayHost: '10.0.0.7:3000', verified: true, lastVerifyError: null };
const ORG_HTTP = { ...ORG_OK, nodeId: 'o_bbbbbbbbbbbbbbbb', title: 'Plain box', verified: false, lastVerifyError: 'The node could not be reached: connection refused.', insecure: true };

const UNVERIFIED_OTHER = () => ({ ...ORG_OK, nodeId: 'o_dddddddddddddddd', title: 'Other box', verified: false, lastVerifyError: 'The node has not answered yet.' });

let wrapper;
afterEach(() => wrapper?.unmount());

function datasetOf({ enabled = true, config = CONFIG, credentials = [], orgNodes = [] } = {}) {
    return {
        org: 'acme', ds: 'ds', getTaskTools: vi.fn(() => Promise.resolve([])),
        registry: {
            features: { get: vi.fn(name => name === 'userNodesEnabled' && enabled) },
            sys: {
                processingNodes: vi.fn(() => Promise.resolve(config)),
                processingNodeOptions: vi.fn(() => Promise.resolve([{ name: 'sys-option' }])),
                processingNodeStatus: vi.fn(() => Promise.resolve({ reachable: true }))
            },
            processingNodes: {
                list: vi.fn(() => Promise.resolve(orgNodes)),
                credentials: vi.fn(() => Promise.resolve(credentials)),
                options: vi.fn(() => Promise.resolve([{ name: 'org-option' }])),
                status: vi.fn(() => Promise.resolve({ reachable: true })),
                test: vi.fn(() => Promise.resolve({ verified: true, lastVerifyError: null }))
            }
        }
    };
}

async function render(dataset) {
    wrapper = mount(TaskHistory, {
        props: { dataset, permissions: permissionsOfLevel(1) },
        global: {
            plugins: [PrimeVue],
            stubs: {
                TasksTable: true, TaskLogDialog: true, DialogHost: true, FolderPicker: true,
                // The window shows its content whether or not it is "open"
                Window: { template: '<div><slot /><slot name="footer" /></div>' },
                PersonalTokenDialog: { name: 'PersonalTokenDialog', props: ['node'], emits: ['changed', 'close'], template: '<div data-test="token-dialog" :data-node="node.id" />' }
            }
        }
    });
    await flushPromises();
    return wrapper;
}
// The select of the processing node (the filter bar has selects of its own)
const picker = () => wrapper.findAllComponents(Select).find(s => s.props('inputId') === 'task-history-processing-node') ?? { exists: () => false };
const buttonLabelled = text => wrapper.findAll('button').find(b => b.text().includes(text));

describe('the picker of a Registry that offers stored nodes', () => {
    it('lists the rows in the order of the Registry and starts on the first one a task can start on', async () => {
        await render(datasetOf({ credentials: [SHARED_NEEDS_TOKEN], orgNodes: [ORG_OK, ORG_HTTP] }));
        expect(picker().props('options').map(o => o.id)).toEqual(['default', 'lightning', 'o_aaaaaaaaaaaaaaaa', 'o_bbbbbbbbbbbbbbbb']);
        expect(wrapper.vm.photogrammetryForm.nodeId).toBe('default');
    });

    it('does not let a row that needs a token or has its token rejected be selected', async () => {
        await render(datasetOf({ credentials: [SHARED_NEEDS_TOKEN], orgNodes: [ORG_OK] }));
        const disabled = picker().props('options').filter(o => picker().props('optionDisabled')(o)).map(o => o.id);
        expect(disabled).toEqual(['lightning']);
    });

    it('starts on an organization node when the operator nodes are all unusable', async () => {
        await render(datasetOf({ config: [], credentials: [SHARED_NEEDS_TOKEN], orgNodes: [ORG_OK] }));
        expect(wrapper.vm.photogrammetryForm.nodeId).toBe('o_aaaaaaaaaaaaaaaa');
        expect(buttonLabelled('Start').attributes('disabled')).toBeUndefined();
    });

    it('selects nothing and does not start when no row can be used, and still offers the action that fixes the row', async () => {
        const dataset = datasetOf({ config: [], credentials: [SHARED_NEEDS_TOKEN], orgNodes: [] });
        await render(dataset);
        expect(wrapper.vm.photogrammetryForm.nodeId).toBeUndefined();
        expect(wrapper.vm.startDisabled).toBe(true);
        expect(buttonLabelled('Start').attributes('disabled')).toBeDefined();
        expect(buttonLabelled('Check Node').attributes('disabled')).toBeDefined();
        // The row, with its state, and the button that opens the token dialog
        expect(wrapper.find('[data-test="node-actions"]').text()).toContain('Needs your token');
        expect(wrapper.find('[data-test="node-actions"]').text()).toContain('Add your token for WebODM Lightning to use this node.');
        // No options are read for no node
        wrapper.vm.openPhotogrammetryDialog();
        await flushPromises();
        expect(dataset.registry.sys.processingNodeOptions).not.toHaveBeenCalled();
        expect(dataset.registry.processingNodes.options).not.toHaveBeenCalled();
    });

    it('opens the token dialog for a shared node from its row, and reads the rows again when the token changed', async () => {
        const dataset = datasetOf({ credentials: [SHARED_NEEDS_TOKEN], orgNodes: [] });
        await render(dataset);
        expect(wrapper.find('[data-test="token-dialog"]').exists()).toBe(false);
        await wrapper.find('[data-test="node-token-action"]').trigger('click');
        expect(wrapper.find('[data-test="token-dialog"]').attributes('data-node')).toBe('lightning');

        dataset.registry.processingNodes.credentials.mockResolvedValue([{ ...SHARED_NEEDS_TOKEN, hasToken: true, verified: true }]);
        wrapper.findComponent({ name: 'PersonalTokenDialog' }).vm.$emit('changed');
        await flushPromises();
        expect(wrapper.vm.photogrammetryNodes.find(n => n.id === 'lightning').submittable).toBe(true);
        // Nothing was selected: the node that can be used now is
        expect(wrapper.vm.photogrammetryForm.nodeId).toBe('default');
        wrapper.findComponent({ name: 'PersonalTokenDialog' }).vm.$emit('close');
        await flushPromises();
        expect(wrapper.find('[data-test="token-dialog"]').exists()).toBe(false);
    });

    it('offers to replace the token of a shared node whose token was rejected', async () => {
        await render(datasetOf({ credentials: [SHARED_REJECTED] }));
        const action = wrapper.find('[data-test="node-token-action"]');
        expect(action.text()).toContain('Replace your token');
        expect(wrapper.find('[data-test="node-actions"]').text()).toContain('Token rejected');
    });

    it('offers no token action for an organization node whose token was rejected: its administrators fix it, a writer can test it', async () => {
        await render(datasetOf({ orgNodes: [{ ...ORG_OK, verified: false, lastVerifyError: 'The node rejected the token.' }] }));
        expect(wrapper.find('[data-test="node-actions"]').text()).toContain('Token rejected');
        expect(wrapper.find('[data-test="node-token-action"]').exists()).toBe(false);
        expect(wrapper.find('[data-test="node-test-action"]').exists()).toBe(true);
    });

    it('says the source and the host of the selected row, and warns about an http node', async () => {
        await render(datasetOf({ orgNodes: [ORG_HTTP] }));
        wrapper.vm.photogrammetryForm.nodeId = 'o_bbbbbbbbbbbbbbbb';
        await flushPromises();
        const selected = wrapper.find('[data-test="selected-node"]');
        expect(selected.find('[data-test="node-badge"]').text()).toBe('Organization');
        expect(selected.find('[data-test="node-host"]').text()).toBe('10.0.0.7:3000');
        expect(selected.find('[data-test="node-state"]').text()).toContain('Not verified');
        expect(selected.text()).toContain('The node could not be reached: connection refused.');
        expect(selected.find('[data-test="node-insecure"]').text()).toContain('The token travels unencrypted.');
    });

    it('keeps two rows of the same host and title apart', async () => {
        await render(datasetOf({ orgNodes: [ORG_OK, { ...ORG_OK, nodeId: 'o_cccccccccccccccc' }] }));
        expect(picker().props('options').map(o => o.id)).toEqual(['default', 'o_aaaaaaaaaaaaaaaa', 'o_cccccccccccccccc']);
    });

    it('sends the id of the selected row and nothing else about the node', async () => {
        await render(datasetOf({ orgNodes: [ORG_OK] }));
        wrapper.vm.photogrammetryForm.nodeId = 'o_aaaaaaaaaaaaaaaa';
        wrapper.vm.photogrammetryForm.newDatasetName = 'x';
        const params = wrapper.vm._buildSubmitParams();
        expect(params.nodeId).toBe('o_aaaaaaaaaaaaaaaa');
        expect(Object.keys(params).filter(k => /url|token|host/i.test(k))).toEqual([]);
    });
});

describe('the token of the user for a shared node that works', () => {
    const rowOfNode = id => wrapper.find(`[data-test="node-action-row"][data-node="${id}"]`);

    it('is offered from the row of a verified shared node, which is also selectable, and opens the token dialog', async () => {
        await render(datasetOf({ credentials: [SHARED_VERIFIED] }));
        expect(picker().props('options').filter(o => picker().props('optionDisabled')(o))).toEqual([]);
        const row = rowOfNode('lightning');
        expect(row.text()).toContain('Verified');
        const action = row.find('[data-test="node-token-action"]');
        expect(action.text()).toBe('Your token');
        await action.trigger('click');
        expect(wrapper.find('[data-test="token-dialog"]').attributes('data-node')).toBe('lightning');
    });

    it('is offered for a stored token the node could not be reached with, and the row stays usable', async () => {
        await render(datasetOf({ credentials: [{ ...SHARED_VERIFIED, verified: false, lastVerifyError: 'The node could not be reached: connection refused.' }] }));
        expect(rowOfNode('lightning').find('[data-test="node-token-action"]').text()).toBe('Your token');
        expect(wrapper.vm.photogrammetryNodes.find(n => n.id === 'lightning').submittable).toBe(true);
    });

    it('reads the rows again when the dialog removed the token: the row needs a token again and the form leaves it', async () => {
        const dataset = datasetOf({ config: [], credentials: [SHARED_VERIFIED], orgNodes: [ORG_OK] });
        await render(dataset);
        expect(wrapper.vm.photogrammetryForm.nodeId).toBe('lightning');
        await rowOfNode('lightning').find('[data-test="node-token-action"]').trigger('click');
        dataset.registry.processingNodes.credentials.mockResolvedValue([SHARED_NEEDS_TOKEN]);
        wrapper.findComponent({ name: 'PersonalTokenDialog' }).vm.$emit('changed');
        await flushPromises();
        expect(rowOfNode('lightning').find('[data-test="node-token-action"]').text()).toBe('Add your token');
        expect(wrapper.vm.photogrammetryForm.nodeId).toBe('o_aaaaaaaaaaaaaaaa');
    });
});

describe('the Test of an organization node in the picker', () => {
    const rowOfNode = id => wrapper.find(`[data-test="node-action-row"][data-node="${id}"]`);
    const UNVERIFIED = { ...ORG_OK, verified: false, lastVerifyError: 'The node could not be reached: connection refused.' };

    it('is offered for an organization node that is not verified, and for no verified or operator node', async () => {
        await render(datasetOf({ orgNodes: [ORG_OK, UNVERIFIED_OTHER()] }));
        expect(wrapper.findAll('[data-test="node-test-action"]')).toHaveLength(1);
        expect(rowOfNode('o_dddddddddddddddd').find('[data-test="node-test-action"]').attributes('aria-label')).toBe('Test Other box');
        expect(rowOfNode('o_aaaaaaaaaaaaaaaa').exists()).toBe(false);
        expect(rowOfNode('default').exists()).toBe(false);
    });

    it('asks the Registry to test the node, shows what it answered, and reads the rows again for the state it stored', async () => {
        const dataset = datasetOf({ orgNodes: [UNVERIFIED] });
        await render(dataset);
        expect(rowOfNode('o_aaaaaaaaaaaaaaaa').text()).toContain('Not verified');
        dataset.registry.processingNodes.list.mockResolvedValue([ORG_OK]);
        const reads = dataset.registry.processingNodes.list.mock.calls.length;
        await rowOfNode('o_aaaaaaaaaaaaaaaa').find('[data-test="node-test-action"]').trigger('click');
        await flushPromises();
        expect(dataset.registry.processingNodes.test).toHaveBeenCalledWith('acme', 'o_aaaaaaaaaaaaaaaa');
        expect(dataset.registry.processingNodes.list.mock.calls.length).toBe(reads + 1);
        // The row is verified now, and stays listed with the answer
        const row = rowOfNode('o_aaaaaaaaaaaaaaaa');
        expect(row.find('[data-test="node-state"]').text()).toContain('Verified');
        expect(row.find('[data-test="node-test-result"]').text()).toContain('The node answered and accepted the token.');
        expect(wrapper.vm.testingNodeId).toBeNull();
    });

    it('shows the sentence the Registry stored when the node is still not verified, and makes a rejected node usable once it is verified', async () => {
        const rejected = { ...ORG_OK, verified: false, lastVerifyError: 'The node rejected the token.' };
        const dataset = datasetOf({ config: [], orgNodes: [rejected] });
        dataset.registry.processingNodes.test.mockResolvedValueOnce({ verified: false, lastVerifyError: 'The node rejected the token.' });
        await render(dataset);
        expect(wrapper.vm.photogrammetryForm.nodeId).toBeUndefined();
        await rowOfNode('o_aaaaaaaaaaaaaaaa').find('[data-test="node-test-action"]').trigger('click');
        await flushPromises();
        expect(rowOfNode('o_aaaaaaaaaaaaaaaa').find('[data-test="node-test-result"]').text()).toContain('The node rejected the token.');
        expect(wrapper.vm.photogrammetryForm.nodeId).toBeUndefined();

        // An administrator fixed the token meanwhile: the next test verifies it, and the form selects the node
        dataset.registry.processingNodes.list.mockResolvedValue([ORG_OK]);
        await rowOfNode('o_aaaaaaaaaaaaaaaa').find('[data-test="node-test-action"]').trigger('click');
        await flushPromises();
        expect(wrapper.vm.photogrammetryForm.nodeId).toBe('o_aaaaaaaaaaaaaaaa');
        expect(buttonLabelled('Start').attributes('disabled')).toBeUndefined();
    });

    it('says how long to wait after a 429, and reads nothing again', async () => {
        const dataset = datasetOf({ orgNodes: [UNVERIFIED] });
        dataset.registry.processingNodes.test.mockRejectedValueOnce(new ApiError('Too Many Requests', 429, { retryAfter: 7 }));
        await render(dataset);
        const reads = dataset.registry.processingNodes.list.mock.calls.length;
        await rowOfNode('o_aaaaaaaaaaaaaaaa').find('[data-test="node-test-action"]').trigger('click');
        await flushPromises();
        expect(rowOfNode('o_aaaaaaaaaaaaaaaa').find('[data-test="node-test-result"]').text()).toContain('Too many attempts. Try again in 7 seconds.');
        expect(dataset.registry.processingNodes.list.mock.calls.length).toBe(reads);
    });

    it('shows the refusal of the Registry, and drops a node that is gone', async () => {
        const dataset = datasetOf({ orgNodes: [UNVERIFIED] });
        dataset.registry.processingNodes.test.mockRejectedValueOnce(new ApiError('Use an https URL: the token would travel unencrypted.', 400));
        await render(dataset);
        await rowOfNode('o_aaaaaaaaaaaaaaaa').find('[data-test="node-test-action"]').trigger('click');
        await flushPromises();
        expect(rowOfNode('o_aaaaaaaaaaaaaaaa').find('[data-test="node-test-result"]').text()).toContain('Use an https URL: the token would travel unencrypted.');

        dataset.registry.processingNodes.test.mockRejectedValueOnce(new ApiError('Not found', 404));
        dataset.registry.processingNodes.list.mockResolvedValue([]);
        await rowOfNode('o_aaaaaaaaaaaaaaaa').find('[data-test="node-test-action"]').trigger('click');
        await flushPromises();
        expect(rowOfNode('o_aaaaaaaaaaaaaaaa').exists()).toBe(false);
    });

    it('tests one node at a time', async () => {
        const dataset = datasetOf({ orgNodes: [UNVERIFIED, UNVERIFIED_OTHER()] });
        let release;
        dataset.registry.processingNodes.test.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ verified: false, lastVerifyError: 'x' }); }));
        await render(dataset);
        await rowOfNode('o_aaaaaaaaaaaaaaaa').find('[data-test="node-test-action"]').trigger('click');
        expect(rowOfNode('o_dddddddddddddddd').find('[data-test="node-test-action"]').attributes('disabled')).toBeDefined();
        await wrapper.vm.testOrgNode(wrapper.vm.photogrammetryNodes.find(n => n.id === 'o_dddddddddddddddd'));
        expect(dataset.registry.processingNodes.test).toHaveBeenCalledTimes(1);
        release();
        await flushPromises();
        expect(rowOfNode('o_dddddddddddddddd').find('[data-test="node-test-action"]').attributes('disabled')).toBeUndefined();
    });

    it('forgets the answers when the window is opened again', async () => {
        await render(datasetOf({ orgNodes: [UNVERIFIED] }));
        await rowOfNode('o_aaaaaaaaaaaaaaaa').find('[data-test="node-test-action"]').trigger('click');
        await flushPromises();
        expect(wrapper.find('[data-test="node-test-result"]').exists()).toBe(true);
        wrapper.vm.openPhotogrammetryDialog();
        await flushPromises();
        expect(wrapper.find('[data-test="node-test-result"]').exists()).toBe(false);
    });
});

describe('the options and the status of the selected row', () => {
    it('come from the route of the operator for an operator node, and from the route of the organization for the others', async () => {
        const dataset = datasetOf({ orgNodes: [ORG_OK] });
        await render(dataset);
        wrapper.vm.openPhotogrammetryDialog();
        await flushPromises();
        expect(dataset.registry.sys.processingNodeOptions).toHaveBeenCalledWith('default');

        wrapper.vm.photogrammetryForm.nodeId = 'o_aaaaaaaaaaaaaaaa';
        wrapper.vm.onNodeChanged();
        await flushPromises();
        expect(dataset.registry.processingNodes.options).toHaveBeenCalledWith('acme', 'o_aaaaaaaaaaaaaaaa');
        expect(wrapper.vm.availableOdmOptions).toEqual([{ name: 'org-option' }]);

        await wrapper.vm.checkNode({ silent: true });
        expect(dataset.registry.processingNodes.status).toHaveBeenCalledWith('acme', 'o_aaaaaaaaaaaaaaaa');
        expect(dataset.registry.sys.processingNodeStatus).not.toHaveBeenCalled();
    });

    it('ignore the answer for a node the user left meanwhile', async () => {
        const dataset = datasetOf({ orgNodes: [ORG_OK] });
        let release;
        dataset.registry.processingNodes.options.mockImplementation(() => new Promise(resolve => { release = () => resolve([{ name: 'late' }]); }));
        await render(dataset);
        wrapper.vm.photogrammetryForm.nodeId = 'o_aaaaaaaaaaaaaaaa';
        const pending = wrapper.vm.loadOdmOptions();
        wrapper.vm.photogrammetryForm.nodeId = 'default';
        release();
        await pending;
        expect(wrapper.vm.availableOdmOptions).not.toEqual([{ name: 'late' }]);
    });
});

describe('the window of a Registry that does not offer stored nodes', () => {
    it('is the window it always was: the rows of the operator, no source, no state, no extra request', async () => {
        const dataset = datasetOf({ enabled: false, config: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], credentials: [SHARED_NEEDS_TOKEN], orgNodes: [ORG_OK] });
        await render(dataset);
        expect(picker().props('options').map(o => o.label)).toEqual(['A (a)', 'B (b)']);
        expect(wrapper.vm.photogrammetryForm.nodeId).toBe('a');
        expect(wrapper.find('[data-test="selected-node"]').exists()).toBe(false);
        expect(wrapper.find('[data-test="node-actions"]').exists()).toBe(false);
        expect(wrapper.find('[data-test="node-test-action"]').exists()).toBe(false);
        expect(wrapper.find('[data-test="node-badge"]').exists()).toBe(false);
        expect(buttonLabelled('Start').attributes('disabled')).toBeUndefined();
        expect(dataset.registry.processingNodes.list).not.toHaveBeenCalled();
        expect(dataset.registry.processingNodes.credentials).not.toHaveBeenCalled();
    });

    it('shows a single node as its title and id, as before', async () => {
        await render(datasetOf({ enabled: false, config: [{ id: 'only', title: 'Only node' }] }));
        expect(picker().exists()).toBe(false);
        expect(wrapper.find('.pg-node-details').text()).toContain('Only node');
        expect(wrapper.find('.pg-node-details').text()).toContain('ID: only');
    });

    it('offers no button for no node at all', async () => {
        await render(datasetOf({ enabled: false, config: [] }));
        expect(wrapper.vm.showPhotogrammetryButton).toBe(false);
    });

    it('is the same when the Registry refuses the list of the organization (stored nodes are off for it)', async () => {
        const dataset = datasetOf({ config: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }] });
        dataset.registry.processingNodes.list.mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }));
        await render(dataset);
        expect(picker().props('options').map(o => o.id)).toEqual(['a', 'b']);
        expect(wrapper.find('[data-test="selected-node"]').exists()).toBe(false);
    });
});
