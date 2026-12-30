/**
 * The people of an owner account and the invitations to them: `reg.team`. The reads are not cached: a list is read again
 * after each change, and a second administrator may have changed it.
 */
import { ApiError } from './apiError';

export default class TeamApi {
    /** @param {import('./registry').default} registry */
    constructor(registry) {
        this.registry = registry;
    }

    /** Without a session nothing is sent: the caller gets the refusal the Registry would answer. */
    _requireSession() {
        if (!this.registry.ensureLoggedIn()) throw new ApiError('Not signed in', 401);
    }

    async _read(endpoint) {
        this._requireSession();
        return this.registry.getRequest(endpoint, { cache: false });
    }

    /** `{ limits, people, invitations, organizations }` of the signed-in owner. */
    getPeople() {
        return this._read('/team/people');
    }

    /** Removes a person from every organization of the owner. @param {string} userName */
    async removePerson(userName) {
        this._requireSession();
        return this.registry.deleteRequest(`/team/people/${encodeURIComponent(userName)}`);
    }

    /** `{ limits, invitations }` of one organization. @param {string} orgSlug */
    getInvitations(orgSlug) {
        return this._read(`/orgs/${encodeURIComponent(orgSlug)}/invitations`);
    }

    /**
     * @param {string[]} emails
     * @param {{ slug: string, permissions: number }[]} organizations
     * @returns {Promise<{ results: { email: string, organization: string, result: 'invited'|'replaced'|'alreadyMember', sent: boolean, acceptUrl?: string }[] }>}
     */
    async invite(emails, organizations) {
        this._requireSession();
        return this.registry.postRequest('/team/invitations', { emails, organizations });
    }

    /** @param {string} id @param {number} permissions */
    async changeInvitation(id, permissions) {
        this._requireSession();
        return this.registry.putRequest(`/team/invitations/${encodeURIComponent(id)}`, { permissions });
    }

    /** Sends the invitation again, with a new link; the answer has `acceptUrl` when the server sends no e-mail. @param {string} id */
    async sendInvitation(id) {
        this._requireSession();
        return this.registry.postRequest(`/team/invitations/${encodeURIComponent(id)}/send`);
    }

    /** @param {string} id */
    async cancelInvitation(id) {
        this._requireSession();
        return this.registry.deleteRequest(`/team/invitations/${encodeURIComponent(id)}`);
    }

    /**
     * The activity records, newest first: of the whole account, or of one organization.
     * @param {{ org?: string, before?: string|number, limit?: number }} [options]  before: the id of the oldest record
     *   already read
     */
    getActivity({ org, before, limit } = {}) {
        const query = new URLSearchParams();
        if (before !== undefined && before !== null) query.set('before', String(before));
        if (limit) query.set('limit', String(limit));
        const path = org ? `/orgs/${encodeURIComponent(org)}/activity` : '/team/activity';
        const search = query.toString();
        return this._read(search ? `${path}?${search}` : path);
    }

    /**
     * What an invitation link offers, without a session. Its refusals are for the page of the invitation to show: none
     * ends the account session or sends to Login.
     * @param {string} token
     */
    openInvitation(token) {
        return this.registry.makeRequest('/invitations/open', { method: 'POST', body: { token }, skipUnauthorized: true });
    }
}
