// @ts-check
/**
 * pickerRows - the rows of the processing node picker of the photogrammetry window.
 *
 * The rows come in the order the Registry gives the nodes: the nodes of the operator's configuration (as before),
 * then the shared ones that every user pays with their own token, then the nodes of the organization. A node that
 * looks like another (the same host) is a row of its own: it is the title and the source that tell who pays. Each
 * row has one state (libs/processingNodes/nodeState); a row that needs the token of the user, or whose token was
 * rejected, cannot be submitted, and the default is the first row that can.
 *
 * When the server does not offer stored nodes (the feature is off, or the organization has none to offer) the list is
 * the operator's nodes alone, with the shape and the labels it had before, and no other request is made. When the
 * Registry refuses the list of the organization (stored nodes are off for it), the list is the operator's nodes too:
 * a task on a shared node is submitted for the organization as well, and would be refused.
 *
 * The rows are never stored in the browser: they are read again each time the window needs them.
 */
import { Features } from '@/libs/features';
import { configuredState, nodeStateOf, NODE_STATE } from './nodeState';

/** @typedef {'config' | 'shared' | 'org'} NodeSource */
/**
 * @typedef {object} PickerRow
 * @property {string} id  the id the task is submitted with
 * @property {string} value  the same, for the select
 * @property {string} title
 * @property {string} label  the text of the option
 * @property {NodeSource} source  config: the operator's node, shared: the operator's node with the token of each user, org: the organization's
 * @property {string} badge  the source as the picker names it: Default or Organization
 * @property {string} host  `displayHost` of an organization node, '' for the others
 * @property {import('./nodeState').NodeState} state
 * @property {boolean} submittable
 * @property {boolean} insecure  the node is an http address: its token travels unencrypted
 * @property {string} tokenHelpUrl  where a user gets a token for a shared node ('' when the operator names none)
 */

export const SOURCE_BADGE = Object.freeze({ config: 'Default', shared: 'Default', org: 'Organization' });

/** @param {{ id: string | number, title: string }} node @returns {PickerRow} */
function configRow(node) {
    const state = configuredState();
    return {
        id: String(node.id), value: String(node.id), title: node.title, label: `${node.title} (${node.id})`, source: 'config',
        badge: SOURCE_BADGE.config, host: '', state, submittable: state.submittable, insecure: false, tokenHelpUrl: ''
    };
}

/** @param {import('@/libs/ddb/processingNodesApi').NodeCredential} credential @returns {PickerRow} */
function sharedRow(credential) {
    const state = nodeStateOf({ needsToken: !credential.hasToken, verified: credential.verified, lastVerifyError: credential.lastVerifyError, title: credential.title });
    return {
        id: credential.configNodeId, value: credential.configNodeId, title: credential.title, label: `${credential.title} (${credential.configNodeId})`,
        source: 'shared', badge: SOURCE_BADGE.shared, host: '', state, submittable: state.submittable, insecure: false, tokenHelpUrl: credential.tokenHelpUrl || ''
    };
}

/** @param {import('@/libs/ddb/processingNodesApi').OrgNode} node @returns {PickerRow} */
function orgRow(node) {
    const state = nodeStateOf({ verified: node.verified, lastVerifyError: node.lastVerifyError, title: node.title });
    return {
        id: node.nodeId, value: node.nodeId, title: node.title, label: `${node.title} (${node.displayHost})`, source: 'org',
        badge: SOURCE_BADGE.org, host: node.displayHost, state, submittable: state.submittable, insecure: node.insecure === true, tokenHelpUrl: ''
    };
}

/**
 * The rows, in the order the Registry lists them.
 * @param {{ config?: Array<{ id: string | number, title: string }>, credentials?: import('@/libs/ddb/processingNodesApi').NodeCredential[],
 *   orgNodes?: import('@/libs/ddb/processingNodesApi').OrgNode[] }} lists
 * @returns {PickerRow[]}
 */
export function buildPickerRows({ config = [], credentials = [], orgNodes = [] }) {
    return [...config.map(configRow), ...credentials.map(sharedRow), ...orgNodes.map(orgRow)];
}

/**
 * The id the window starts on: the first row a task can be submitted to. None when no row can be (every node needs a
 * token or has had it rejected): the window selects nothing and does not start.
 * @param {readonly PickerRow[] | null | undefined} rows
 * @returns {string | undefined}
 */
export const defaultNodeId = rows => (rows ?? []).find(row => row.submittable)?.id;

/** The row of an id, if the list has it. @param {readonly PickerRow[] | null | undefined} rows @param {string | undefined} id */
export const rowOf = (rows, id) => (rows ?? []).find(row => row.id === id);

/**
 * The rows listed under the select, each with the one thing the user can do for it: every shared node (the token of
 * the user is added, tested, replaced or removed there, whatever its state), and every organization node that is not
 * verified (a writer may ask the Registry to test it). An organization node that is verified stays in the list while
 * `kept` names it, so the answer of a test that verified it stays in view. The operator's nodes have nothing to do.
 * @param {readonly PickerRow[] | null | undefined} rows
 * @param {Readonly<Record<string, unknown>>} [kept]  the ids of organization rows to keep listed (truthy values)
 * @returns {PickerRow[]}
 */
export const nodeActionRows = (rows, kept = {}) => (rows ?? []).filter(row => row.source === 'shared'
    || (row.source === 'org' && (row.state.kind !== NODE_STATE.VERIFIED || Boolean(kept[row.id]))));

/**
 * The label of the button that opens the token dialog of a shared row: add a token the user has not stored, replace
 * one the node rejected, or see to the one that is stored (test, replace, remove).
 * @param {PickerRow} row
 */
export function tokenActionLabel(row) {
    if (row.state.kind === NODE_STATE.NEEDS_TOKEN) return 'Add your token';
    if (row.state.kind === NODE_STATE.TOKEN_REJECTED) return 'Replace your token';
    return 'Your token';
}

/** Whether the rows show what is new (a source, a state): some row is not one of the operator's nodes. @param {readonly PickerRow[] | null | undefined} rows */
export const hasUserRows = rows => (rows ?? []).some(row => row.source !== 'config');

/**
 * Whether the Registry offers stored nodes to the signed-in user (the part of the answer that needs no organization).
 * A client of an older Registry has no such field, and a test double no feature list: both mean no.
 * @param {any} registry
 */
export const userNodesEnabled = registry => registry?.features?.get?.(Features.USER_NODES_ENABLED) === true;

/**
 * The answer of a request the list can do without: its rows, or none, and whether the Registry refused it. A refusal
 * (403) is the Registry saying that the feature is off for the user or the organization, and is not worth a warning.
 * @template T
 * @param {Promise<T[]>} request
 * @returns {Promise<{ rows: T[], refused: boolean }>}
 */
async function listOrNone(request) {
    try {
        return { rows: (await request) || [], refused: false };
    } catch (e) {
        const refused = /** @type {any} */ (e)?.status === 403;
        if (!refused) console.warn('Failed to load processing nodes:', e);
        return { rows: [], refused };
    }
}

/**
 * The rows of the picker for a dataset of `org`. The operator's nodes are read as before (a failure is the caller's);
 * the personal tokens and the organization's nodes only when the Registry offers them, and each failure leaves out its
 * own rows. A refusal of the organization's list leaves out the shared nodes too: the submit of a task names the
 * organization, which the Registry refuses them for.
 * @param {any} registry
 * @param {string} org
 * @returns {Promise<PickerRow[]>}
 */
export async function loadPickerRows(registry, org) {
    const config = (await registry.sys.processingNodes()) || [];
    if (!userNodesEnabled(registry)) return buildPickerRows({ config });
    const [credentials, orgNodes] = await Promise.all([
        listOrNone(registry.processingNodes.credentials()),
        listOrNone(registry.processingNodes.list(org))
    ]);
    if (orgNodes.refused) return buildPickerRows({ config });
    return buildPickerRows({ config, credentials: credentials.rows, orgNodes: orgNodes.rows });
}

/**
 * The rows of the operator's nodes alone, which every organization can use without adding them: the ones with a token of
 * their own, then the shared ones. A list that does not load leaves out its own rows.
 * @param {any} registry
 * @returns {Promise<PickerRow[]>}
 */
export async function loadServerRows(registry) {
    const [config, credentials] = await Promise.all([listOrNone(registry.sys.processingNodes()), listOrNone(registry.processingNodes.credentials())]);
    return buildPickerRows({ config: config.rows, credentials: credentials.rows });
}

/**
 * The options of the node a row stands for: the operator's own nodes through the route they always had, the others
 * through the route of the organization (which dials the node with the token of the organization or of the user).
 * @param {any} registry @param {string} org @param {readonly PickerRow[] | null | undefined} rows @param {string} nodeId
 */
export function loadNodeOptions(registry, org, rows, nodeId) {
    const row = rowOf(rows, nodeId);
    return row && row.source !== 'config' ? registry.processingNodes.options(org, nodeId) : registry.sys.processingNodeOptions(nodeId);
}

/** The status of the node a row stands for, by the same routes as its options. @param {any} registry @param {string} org @param {readonly PickerRow[] | null | undefined} rows @param {string} nodeId */
export function loadNodeStatus(registry, org, rows, nodeId) {
    const row = rowOf(rows, nodeId);
    return row && row.source !== 'config' ? registry.processingNodes.status(org, nodeId) : registry.sys.processingNodeStatus(nodeId);
}
