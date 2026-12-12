// @ts-check
/**
 * Processing nodes beyond the operator's configuration (`reg.processingNodes`): the nodes an organization stores
 * (its administrators manage them, its writers use them), the personal tokens of a user for the nodes the operator
 * shares, the presets that prefill a node, and the import of a node from another organization. The nodes of the
 * operator's configuration stay on `reg.sys` (processingNodes, processingNodeOptions, processingNodeStatus).
 *
 * The Registry never sends the address of a node or a token: a node is told by its title and `displayHost`, and a
 * token goes in one direction only, in the body of a save. A user who may not use stored nodes (the feature is off for
 * them or for the organization) gets a 403 from every route here.
 */

/** @param {string} org */
const orgNodes = org => `/orgs/${encodeURIComponent(org)}/processingNodes`;
/** @param {string} org @param {string} nodeId */
const orgNode = (org, nodeId) => `${orgNodes(org)}/${encodeURIComponent(nodeId)}`;
const CREDENTIALS = '/users/processingNodeCredentials';
/** @param {string} nodeId */
const credential = nodeId => `${CREDENTIALS}/${encodeURIComponent(nodeId)}`;

/**
 * A node an organization stores, as the Registry lists it.
 * `insecure` (optional, true for an http address) is what lets the Hub warn that the token travels unencrypted.
 * @typedef {{ nodeId: string, title: string, provider: string | null, displayHost: string, verified: boolean,
 *   lastVerifyError: string | null, updatedBy: string | null, updatedAtUtc: string | null, version: number,
 *   source: 'org', hasToken?: boolean, insecure?: boolean }} OrgNode
 */
/** @typedef {{ configNodeId: string, title: string, hasToken: boolean, verified: boolean, lastVerifyError: string | null, tokenHelpUrl: string | null }} NodeCredential */
/** @typedef {{ id: string, title: string, url: string, lockUrl: boolean, tokenHelpUrl: string | null }} NodePreset */
/** @typedef {{ orgSlug: string, orgName: string, nodes: Array<{ nodeId: string, title: string, provider: string | null, displayHost: string, verified: boolean, lastVerifyError: string | null, insecure?: boolean }> }} ImportableOrg */

export default class ProcessingNodesApi {
    /** @param {import('./registry').default} registry */
    constructor(registry) {
        this.registry = registry;
    }

    // ---- The nodes of an organization ----

    /**
     * The nodes of the organization the user may use (a writer): never from the cache, the state changes with a run.
     * @param {string} org
     * @returns {Promise<OrgNode[]>}
     */
    list(org) {
        return this.registry.getRequest(orgNodes(org), { cache: false });
    }

    /**
     * Adds a node (an administrator). The Registry asks the node first: `url` is ignored for a preset whose address is locked.
     * @param {string} org @param {{ title: string, url?: string, token?: string, provider?: string | null }} node
     * @returns {Promise<OrgNode>}
     */
    create(org, node) {
        return this.registry.postRequest(orgNodes(org), node);
    }

    /**
     * Changes a node (an administrator). Send what changed with the `version` that was read: a token that is left out is
     * kept, `token: null` removes it, and a version that is no longer the current one is a 409.
     * @param {string} org @param {string} nodeId
     * @param {{ version: number, title?: string, url?: string, provider?: string | null, token?: string | null }} changes
     * @returns {Promise<OrgNode>}
     */
    update(org, nodeId, changes) {
        return this.registry.putRequest(orgNode(org, nodeId), changes);
    }

    /** Removes a node (an administrator); the tasks that ran on it keep their label. @param {string} org @param {string} nodeId */
    remove(org, nodeId) {
        return this.registry.deleteRequest(orgNode(org, nodeId));
    }

    /**
     * Asks the saved node whether it answers as a node with its token, and stores the answer.
     * @param {string} org @param {string} nodeId
     * @returns {Promise<{ verified: boolean, lastVerifyError: string | null }>}
     */
    test(org, nodeId) {
        return this.registry.makeRequest(`${orgNode(org, nodeId)}/test`, { method: 'POST' });
    }

    /** The options of a node a task can be started on (the organization's, or a shared one with the token of the user). @param {string} org @param {string} nodeId */
    options(org, nodeId) {
        return this.registry.getRequest(`${orgNode(org, nodeId)}/options`);
    }

    /** The reachability and the load of such a node; a node that does not answer is `reachable: false`. @param {string} org @param {string} nodeId */
    status(org, nodeId) {
        return this.registry.getRequest(`${orgNode(org, nodeId)}/status`, { cache: false });
    }

    /**
     * The nodes of the other organizations of which the user is an administrator, that can be copied here (an administrator).
     * @param {string} org
     * @returns {Promise<ImportableOrg[]>}
     */
    importable(org) {
        return this.registry.getRequest(`${orgNodes(org)}/importable`, { cache: false });
    }

    /**
     * Copies a node of another organization here: the token is copied by the Registry, never by the Hub.
     * @param {string} org @param {{ sourceOrgSlug: string, sourceNodeId: string, title: string }} source
     * @returns {Promise<OrgNode>}
     */
    importNode(org, source) {
        return this.registry.postRequest(`${orgNodes(org)}/import`, source);
    }

    // ---- The personal tokens of the signed-in user ----

    /**
     * One row for each node the operator shares between users: whether the user has stored a token for it, and its state.
     * @returns {Promise<NodeCredential[]>}
     */
    credentials() {
        return this.registry.getRequest(CREDENTIALS, { cache: false });
    }

    /**
     * Stores the token of the user for a shared node; the Registry asks the node with it first. The answer never has the token.
     * @param {string} nodeId @param {string} token
     * @returns {Promise<NodeCredential>}
     */
    saveCredential(nodeId, token) {
        return this.registry.putRequest(credential(nodeId), { token });
    }

    /** Removes the stored token (also when there is none). @param {string} nodeId */
    removeCredential(nodeId) {
        return this.registry.deleteRequest(credential(nodeId));
    }

    /**
     * Asks the shared node with the stored token and stores the answer.
     * @param {string} nodeId
     * @returns {Promise<{ verified: boolean, lastVerifyError: string | null }>}
     */
    testCredential(nodeId) {
        return this.registry.makeRequest(`${credential(nodeId)}/test`, { method: 'POST' });
    }

    // ---- Presets ----

    /**
     * The templates that prefill a node (an address that is locked, where the token comes from); none when the server has switched them off.
     * @returns {Promise<NodePreset[]>}
     */
    presets() {
        return this.registry.getRequest('/sys/processingNodes/presets', { cache: false });
    }
}
