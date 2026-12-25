/**
 * User, role, task and job administration: `reg.admin`.
 */

/** @typedef {import('@/libs/jobs/types').JobsSnapshot} JobsSnapshot */

/**
 * `endpoint` with the given values as its query; an absent or empty value is left out, a list is joined with commas.
 * @param {string} endpoint
 * @param {Record<string, unknown>} values
 */
function withQuery(endpoint, values) {
    const q = new URLSearchParams();
    for (const [key, value] of Object.entries(values)) {
        const text = Array.isArray(value) ? value.join(',') : value;
        if (text !== undefined && text !== null && text !== '') q.append(key, String(text));
    }
    const query = q.toString();
    return query ? `${endpoint}?${query}` : endpoint;
}

export default class AdminApi {
    /** @param {import('./registry').default} registry */
    constructor(registry) {
        this.registry = registry;
    }

    async users() {
        return await this.registry.getRequest(`/users`);
    }

    async userRoles() {
        return await this.registry.getRequest(`/users/roles`);
    }

    async addUser(username, password, roles = [], email = '') {
        return await this.registry.postRequest('/users', {
            userName: username,
            email: email,
            password,
            roles: roles
        });
    }

    /**
     * Deletes a user and optionally transfers their data to a successor.
     * @param {string} username - The username of the user to delete.
     * @param {string|null} successor - The username of the successor to transfer data to. If null, all data is deleted.
     * @param {string} conflictResolution - How to handle conflicts: 'HaltOnConflict' (0), 'Overwrite' (1), or 'Rename' (2). Default is 'Rename'.
     * @returns {Promise<Object>} Result object with deletion details.
     */
    async deleteUser(username, successor = null, conflictResolution = 'Rename') {
        let url = `/users/${encodeURIComponent(username)}`;
        const params = new URLSearchParams();

        if (successor) {
            params.append('successor', successor);
        }
        if (conflictResolution) {
            params.append('conflictResolution', conflictResolution);
        }

        const queryString = params.toString();
        if (queryString) {
            url += `?${queryString}`;
        }

        return await this.registry.deleteRequest(url);
    }

    // Get detailed user information
    async usersDetailed() {
        return await this.registry.getRequest('/users/detailed');
    }

    /**
     * Lists all tasks across all users and datasets (admin only). Every filter given applies.
     * @param {Object} [filter]
     * @param {string} [filter.toolId]
     * @param {string} [filter.state]
     * @param {string} [filter.userId]
     * @param {'node'} [filter.waiting] only the tasks that wait for a processing node
     * @param {string} [filter.queue]
     * @param {string} [filter.orgSlug]
     * @param {string} [filter.dsSlug]
     * @param {string} [filter.nodeId]
     * @param {string} [filter.created] a window of creation: 1h, 24h, 7d, 30d or `<from>..<to>` (UTC)
     * @param {string} [filter.finished] the same, of the finish
     * @param {boolean} [filter.slow] only the runs longer than the run p95 of their tool
     * @param {string} [filter.q] part of the path, target label, dataset or error message
     * @param {string[]} [filter.ids] only these tasks (at most 50)
     * @param {number} [filter.skip]
     * @param {number} [filter.take]
     * @param {string} [filter.sortField] the column to order by: createdAt (the default), state or toolId
     * @param {'asc'|'desc'} [filter.sortOrder] the direction (descending by default)
     * @returns {Promise<Object>} { items, total, skip, take }
     */
    async adminTasks({ toolId, state, userId, waiting, queue, orgSlug, dsSlug, nodeId, created, finished, slow, q, ids,
        skip = 0, take = 50, sortField, sortOrder } = {}) {
        return this.registry.getRequest(withQuery('/sys/tasks', {
            toolId, state, userId, waiting, queue, orgSlug, dsSlug, nodeId, created, finished, slow: slow ? '1' : null, q, ids,
            skip, take, sortField, sortOrder
        }));
    }

    // Jobs console

    /** The live picture of the jobs, as the event stream sends it. @returns {Promise<JobsSnapshot>} */
    async jobsOverview() {
        return this.registry.getRequest('/sys/jobs/overview');
    }

    /** The slot use and the throughput per queue. @returns {Promise<import('@/libs/jobs/types').JobsQueuesInfo>} */
    async jobsQueues() {
        return this.registry.getRequest('/sys/jobs/queues');
    }

    /**
     * Succeeded and failed tasks per time bucket.
     * @param {{ range: import('@/libs/jobs/types').MetricsRange, bucket?: string, group?: import('@/libs/jobs/types').MetricsGroup }} query
     * @returns {Promise<import('@/libs/jobs/types').JobsMetrics>}
     */
    async jobsMetrics({ range, bucket, group }) {
        return this.registry.getRequest(withQuery('/sys/jobs/metrics', { range, bucket, group }));
    }

    /** Who failed and who created most in the last 24 hours. @returns {Promise<import('@/libs/jobs/types').JobsTopMetrics>} */
    async jobsTopMetrics() {
        return this.registry.getRequest('/sys/jobs/metrics/top');
    }

    /**
     * The jobs that are not tasks, of one state at a time.
     * @param {{ state?: import('@/libs/jobs/types').SystemJobState, type?: import('@/libs/jobs/types').SystemJobType,
     *   queue?: string, from?: number }} [query]  from: the `next` of the previous answer
     * @returns {Promise<import('@/libs/jobs/types').SystemJobPage>}
     */
    async jobsSystem({ state, type, queue, from } = {}) {
        return this.registry.getRequest(withQuery('/sys/jobs/system', { state, type, queue, from }));
    }

    /**
     * Everything about one job, task or system job. 404 when nothing knows it.
     * @param {string} id
     * @returns {Promise<import('@/libs/jobs/types').JobDetail>}
     */
    async jobDetail(id) {
        if (!id) throw new Error('Invalid job id');
        return this.registry.getRequest(`/sys/jobs/${encodeURIComponent(id)}`);
    }

    /** @returns {Promise<import('@/libs/jobs/types').RecurringJob[]>} */
    async jobsRecurring() {
        return this.registry.getRequest('/sys/jobs/recurring');
    }

    /**
     * Starts a recurring job now.
     * @param {string} id
     * @returns {Promise<{ jobId: string }>}
     */
    async triggerRecurringJob(id) {
        if (!id) throw new Error('Invalid recurring job id');
        return this.registry.postRequest(`/sys/jobs/recurring/${encodeURIComponent(id)}/trigger`, {});
    }

    /** The hosts, their budgets and the processing nodes. @returns {Promise<import('@/libs/jobs/types').JobsServersInfo>} */
    async jobsServers() {
        return this.registry.getRequest('/sys/jobs/servers');
    }

    /**
     * One action on several jobs. A refusal of one does not stop the others.
     * @param {import('@/libs/jobs/types').JobActionName} action
     * @param {string[]} ids  1 to 20: the caller sends a longer selection in batches
     * @returns {Promise<import('@/libs/jobs/types').JobActionResults>}
     */
    async jobsActions(action, ids) {
        return this.registry.postRequest('/sys/jobs/actions', { action, ids });
    }

    /**
     * The failed tasks of a window, grouped by their error.
     * @param {import('@/libs/jobs/types').FailuresRange} [range]
     * @returns {Promise<import('@/libs/jobs/types').FailureReport>}
     */
    async jobsFailures(range) {
        return this.registry.getRequest(withQuery('/sys/jobs/failures', { range }));
    }

    /** The tables of the job storage. @returns {Promise<import('@/libs/jobs/types').JobsStorageInfo>} */
    async jobsStorage() {
        return this.registry.getRequest('/sys/jobs/storage');
    }

    /**
     * Deletes a concluded task from the global admin task list (admin only).
     * @param {string} id Task id
     * @returns {Promise<Object>} { deleted }
     */
    async adminDeleteTask(id) {
        if (!id) throw new Error('Invalid task id');
        return this.registry.postRequest(`/sys/tasks/${encodeURIComponent(id)}/delete`, {});
    }

    /**
     * Updates a user (admin only): the roles and, when given, the e-mail address. An `undefined` e-mail is left out of the
     * request, and the Registry keeps the address as it is (also when it manages the profile itself); an empty one removes it.
     * @param {string} userName
     * @param {string|undefined} email
     * @param {string[]} roles
     */
    async updateUser(userName, email, roles) {
        /** @type {{ email?: string, roles: string[] }} */
        const body = { roles };
        if (email !== undefined) body.email = email;
        return await this.registry.putRequest(`/users/${encodeURIComponent(userName)}`, body);
    }

    /**
     * Sets or removes the storage quota of a user. Only the quota key of the user's metadata is sent: the Registry
     * merges it into the metadata, which keeps its other keys. This is the one place that names the key (`MagicStrings.MaxStorageKey`).
     * @param {string} userName
     * @param {number|null} megabytes  the quota in MB; null removes it (no limit)
     */
    async setUserQuota(userName, megabytes) {
        return await this.registry.postRequest(`/users/${encodeURIComponent(userName)}/meta`, { maxStorageMB: megabytes ?? null });
    }

    /**
     * Disables a user: they can no longer sign in (the server adds the system role 'deactivated').
     * 204; 404 for an unknown user, 400 for your own account or the last active admin.
     * @param {string} userName
     */
    async disableUser(userName) {
        return await this.registry.postRequest(`/users/${encodeURIComponent(userName)}/disable`, {});
    }

    /**
     * Enables a disabled user (the server removes the system role 'deactivated'). 204; 404 for an unknown user.
     * @param {string} userName
     */
    async enableUser(userName) {
        return await this.registry.postRequest(`/users/${encodeURIComponent(userName)}/enable`, {});
    }

    // Role management
    async createRole(roleName) {
        return await this.registry.postRequest('/users/roles', {roleName: roleName});
    }

    async deleteRole(roleName) {
        return await this.registry.deleteRequest(`/users/roles/${encodeURIComponent(roleName)}`);
    }

    // User organization management
    async getUserOrganizations(userName) {
        return await this.registry.getRequest(`/users/${encodeURIComponent(userName)}/orgs`);
    }

    async addUserToOrganization(userName, orgSlug, permissions) {
        return await this.registry.postRequest(`/users/${encodeURIComponent(userName)}/orgs`, {
            orgSlug,
            permissions
        });
    }

    async removeUserFromOrganization(userName, orgSlug) {
        return await this.registry.deleteRequest(`/users/${encodeURIComponent(userName)}/orgs/${encodeURIComponent(orgSlug)}`);
    }

    async updateUserOrganizationPermissions(userName, orgSlug, permissions) {
        return await this.registry.putRequest(`/users/${encodeURIComponent(userName)}/orgs/${encodeURIComponent(orgSlug)}`, {
            permissions
        });
    }

    // User storage info
    async getUserStorageInfo(userName) {
        return await this.registry.getRequest(`/users/${encodeURIComponent(userName)}/storage`);
    }

    // Change user password (admin function)
    async changeUserPassword(userName, currentPassword, newPassword) {
        const result = await this.registry.putRequest(`/users/${encodeURIComponent(userName)}/changepwd`, {
            currentPassword,
            newPassword
        });
        // PUT /users/{userName}/changepwd returns 200 OK with empty body on success
        return result || {}; // Return empty object if result is null/undefined
    }
}
