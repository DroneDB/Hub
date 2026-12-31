/*
 * Registry Client Library
 *
 * Request Body Handling:
 * - Objects are sent as JSON by default (Content-Type: application/json)
 * - FormData instances are sent as-is for file uploads and form submissions
 * - Strings are sent as plain text
 * - null and undefined values in objects are preserved correctly in JSON
 */

import Organization from './organization';
import RequestCache from './requestCache';
import { DEFAULT_REGISTRY } from './constants';
import { createHttpClient } from './http/httpClient';
import SysApi from './sysApi';
import ShareApi from './shareApi';
import AuthSession from './authSession';
import FeaturesService from './featuresService';
import AccountService from './accountService';
import TeamApi from './teamApi';
import BrandApi from './brandApi';
import AdminApi from './adminApi';
import OrganizationsApi from './organizationsApi';
import ProcessingNodesApi from './processingNodesApi';
import { PERMISSION_LEVELS } from '../generated/permissionMatrix';
import { permissionLevelName } from '../datasetPermissions';

const registries = new Map();

/**
 * Request-cache key of a GET: the endpoint, plus a query-style `~silent` marker for a
 * `skipUnauthorized` request, so a silent and a normal read never share one flight (the
 * 401 of a shared flight would reach the unauthorized handler, or not, by who asked first).
 * The marker sits after the path, so TTL rules (path without query) and invalidate(prefix)
 * still apply to it.
 * @param {string} endpoint @param {{ skipUnauthorized?: boolean }} options
 */
function cacheKeyOf(endpoint, options) {
    if (!options.skipUnauthorized) return endpoint;
    return endpoint + (endpoint.includes('?') ? '&' : '?') + '~silent';
}

/**
 * Whether the endpoint climbs out of its folder: a `..` that is a whole segment of the path or a whole value of the
 * query (`..`, `../`, `a/../b`, `?path=../x`). A name that only contains dots (`misc.../notes.md`) is a name.
 * @param {string} endpoint
 */
function hasParentSegment(endpoint) {
    return endpoint.split(/[/\\?&=#]/).some(segment => segment === '..');
}

export default class Registry {
    constructor(url = "https://" + DEFAULT_REGISTRY) {
        this.url = url;
        this.eventListeners = {};
        // Shared by every client of this origin
        this.requestCache = RequestCache.forOrigin(url);
        // Transport: auth header, timeout, parsing, ApiError
        // An answer that says the server ended the session: its HttpOnly cookie is expired by the server (authSession)
        this.http = createHttpClient({ baseUrl: url, getToken: () => this.getAuthToken(), onSessionEnded: () => this.session.endServerSession() });
        this.sys = new SysApi(this);
        this.processingNodes = new ProcessingNodesApi(this);
        this.share = new ShareApi(this);
        this.session = new AuthSession(this);
        this.features = new FeaturesService(this);
        this.account = new AccountService(this);
        this.team = new TeamApi(this);
        this.brand = new BrandApi(this);
        this.admin = new AdminApi(this);
        this.orgs = new OrganizationsApi(this);
    }

    /**
     * The shared client of a Registry URL (one per origin), so helpers do not build a new
     * client, with its own feature list and token refresh, on every call.
     * @param {string} url
     * @returns {Registry}
     */
    static forUrl(url) {
        if (!registries.has(url)) registries.set(url, new Registry(url));
        return registries.get(url);
    }

    // ---- session (authSession.js) ----

    login(username, password, xAuthToken = null) { return this.session.login(username, password, xAuthToken); }
    logout() { return this.session.logout(); }
    acceptInvitation(request) { return this.session.acceptInvitation(request); }
    changePwd(oldPassword, newPassword) { return this.session.changePwd(oldPassword, newPassword); }
    refreshToken() { return this.session.refreshToken(); }
    setAutoRefreshToken(seconds) { return this.session.setAutoRefreshToken(seconds); }
    setCredentials(username, token, expires) { return this.session.setCredentials(username, token, expires); }
    clearCredentials() { return this.session.clearCredentials(); }
    endServerSession() { return this.session.endServerSession(); }
    serverSessionEnded() { return this.session.serverSessionEnded(); }
    getAuthToken() { return this.session.getAuthToken(); }
    getAuthTokenExpiration() { return this.session.getAuthTokenExpiration(); }
    getUsername() { return this.session.getUsername(); }
    isAdmin() { return this.session.isAdmin(); }
    isLoggedIn() { return this.session.isLoggedIn(); }
    ensureLoggedIn() { return this.session.ensureLoggedIn(); }

    /** Drops the cached GET answers (all, or the endpoints starting with `prefix`). */
    invalidateCache(prefix = '') {
        this.requestCache.invalidate(prefix);
    }

    get remote() {
        return this.url.replace(/^https?:\/\//, "");
    }

    get secure() {
        return this.url.startsWith("https://");
    }

    async storageInfo() {
        if (this.ensureLoggedIn()) {
            const res = await this.getRequest(`/users/storage`);

            if (res.total == null) {
                return {
                    total: null,
                    used: res.used
                };
            } else {
                return {
                    total: res.total,
                    used: res.used,
                    free: res.total - res.used,
                    usedPercentage: res.used / res.total
                };
            }

        } else {
            throw new Error("not logged in");
        }
    }

    /**
     * The signed-in user as they see themselves, administrator or not: { userName, email, roles, organizations },
     * organizations the slugs of the ones they own or belong to.
     */
    currentUser() {
        return this.getRequest('/users/me', { cache: false });
    }

    /**
     * Whether the signed-in user can be sent e-mail: { canReceiveEmail, reason }, reason
     * 'emailDisabled' (the server sends none), 'noAddress' (the account has no address) or null.
     */
    notificationStatus() {
        return this.getRequest('/users/notifications/status', { cache: false });
    }

    /**
     * Opens a share link: `{ state: 'open', orgSlug, dsSlug }`, with the cookie of the link session, or
     * `{ state: 'password-required' }`. Its refusals are for the page of the link to show: none ends the account
     * session or sends to Login.
     * @param {string} token
     * @param {string} [password]
     */
    openShareLink(token, password) {
        return this.makeRequest('/share/links/open', { method: 'POST', body: { token, password }, skipUnauthorized: true });
    }

    // ==================== Features ====================

    // ==================== Organization Member Management ==

    /**
     * Permission level constants for organization members, keyed as the generated module names them
     * (ReadOnly, ReadWrite, ReadWriteDelete, Admin)
     */
    static get OrganizationPermissions() {
        return Object.fromEntries(PERMISSION_LEVELS.map(level => [level.key, level.value]));
    }

    /**
     * Gets the display name for a permission level
     * @param {number} permission - Permission level (0-3)
     * @returns {string} Human-readable permission name
     */
    static getPermissionName(permission) {
        return permissionLevelName(permission) || 'Unknown';
    }

    /**
     * One request to the Registry.
     *
     * makeRequest(endpoint, options) with options { method, body, contentType, responseType,
     * signal, headers, cache, readOnly, invalidate, onHeaders, skipUnauthorized }; the positional form makeRequest(endpoint, method, body,
     * contentType, responseType) still works.
     *
     * GETs go through the request cache (single flight, short read cache, conditional
     * requests); with a `signal`, only the reused descriptors do. `cache: false` skips it. Any other method drops the cached answers
     * (all, or the endpoints starting with `invalidate` when a write changes only those).
     * `signal` aborts the request (AbortError); requests time out after 5 minutes.
     * `onHeaders(headers)` receives the response headers (requests that skip the cache only).
     * `skipUnauthorized` keeps a 401 of a request the user did not start from the unauthorized
     * handler (it still rejects); it is part of the cache key.
     * @param {string} endpoint
     * @param {string | Record<string, any>} [methodOrOptions]
     * @param {any} [body] @param {string|null} [contentType] @param {string|null} [responseType]
     */
    async makeRequest(endpoint, methodOrOptions = "GET", body = null, contentType = null, responseType = null) {
        const options = typeof methodOrOptions === 'object' && methodOrOptions !== null
            ? methodOrOptions
            : { method: methodOrOptions, body, contentType, responseType };
        const method = (options.method || "GET").toUpperCase();

        // Input validation
        if (typeof endpoint !== 'string' || !endpoint) {
            throw new Error('Invalid endpoint: must be a non-empty string');
        }
        if (!endpoint.startsWith('/')) {
            throw new Error("Invalid endpoint: must start with '/'");
        }
        // Validate endpoint for dangerous patterns
        if (hasParentSegment(endpoint) || [...endpoint].some(c => c.charCodeAt(0) < 0x20)) {
            throw new Error('Invalid endpoint: contains dangerous characters or patterns');
        }

        if (method !== "GET") {
            // A write changes what the cached reads saw; a read sent as POST (`readOnly`) does not. The cache is
            // dropped when the write starts and again when it ends: a read that started while it ran may have
            // seen the old state, and must not be kept as the answer for the next seconds
            if (options.readOnly) return this._send(endpoint, method, options);
            const drop = () => this.requestCache.invalidate(options.invalidate ?? '');
            drop();
            return this._send(endpoint, method, options).finally(drop);
        }

        if (options.cache === false || options.responseType || options.onHeaders)
            return this._send(endpoint, method, options);

        const load = ({ etag }) => this._send(endpoint, method, { ...options, signal: undefined, etag, withMeta: true });
        const key = cacheKeyOf(endpoint, options);
        // A caller that can abort: the descriptors that are reused anyway are shared (the caller
        // stops waiting when it aborts); anything else gets its own request, which the abort
        // cancels, so aborting it cannot abort another caller
        if (options.signal) {
            return this.requestCache.keeps(key)
                ? this.requestCache.getAbortable(key, load, options.signal)
                : this._send(endpoint, method, options);
        }
        return this.requestCache.get(key, load);
    }

    // Sends one request; with `withMeta` resolves { value, etag, notModified } (request cache)
    _send(endpoint, method, options) {
        return this.http.send(endpoint, { ...options, method });
    }

    /** Request headers carrying the session token (for URLs fetched outside this client). */
    authHeaders(extra = {}) {
        return this.http.authHeaders(extra);
    }

    /**
     * An authenticated fetch() that returns the raw Response, for blobs, streams and
     * callers that treat HTTP statuses as results.
     * @param {string} endpoint  path starting with '/', or an absolute URL of this registry
     * @param {RequestInit} [init]
     * @returns {Promise<Response>}
     */
    fetchRaw(endpoint, init) {
        return this.http.fetchRaw(endpoint, init);
    }

    /**
     * @param {string} endpoint
     * @param {object} [options] { signal, headers, cache } (see makeRequest)
     */
    async getRequest(endpoint, options = {}) {
        return this.makeRequest(endpoint, { ...options, method: "GET" });
    }

    /**
     * Performs a GET request and returns the response as raw text.
     * Useful for downloading file contents where automatic JSON parsing should be bypassed.
     * @param {string} endpoint - API endpoint starting with '/'
     * @param {{ httpCache?: RequestCache }} [options] httpCache: the browser's HTTP cache mode of the fetch
     * @returns {Promise<string>} Response body as text
     */
    async getRequestAsText(endpoint, options = {}) {
        return this.makeRequest(endpoint, { ...options, method: "GET", responseType: 'text' });
    }

    async postRequest(endpoint, body = {}) {
        return this.makeRequest(endpoint, "POST", body);
    }

    async putRequest(endpoint, body = {}) {
        return this.makeRequest(endpoint, "PUT", body);
    }

    /**
     * @param {string} endpoint
     * @param {object} [body]
     * @param {{ invalidate?: string }} [options] invalidate: prefix of the cached GETs this write changes (default: all)
     */
    async patchRequest(endpoint, body = {}, { invalidate } = {}) {
        return this.makeRequest(endpoint, { method: "PATCH", body, invalidate });
    }

    async deleteRequest(endpoint, body = {}) {
        return this.makeRequest(endpoint, "DELETE", body);
    }

    // Methods for explicit FormData usage (for file uploads or when needed)
    async postFormData(endpoint, formData, options = {}) {
        if (!(formData instanceof FormData))
            throw new Error('Expected FormData instance');
        return this.makeRequest(endpoint, { ...options, method: "POST", body: formData });
    }

    async putFormData(endpoint, formData) {
        if (!(formData instanceof FormData))
            throw new Error('Expected FormData instance');
        return this.makeRequest(endpoint, "PUT", formData);
    }

    async deleteFormData(endpoint, formData) {
        if (!(formData instanceof FormData))
            throw new Error('Expected FormData instance');
        return this.makeRequest(endpoint, "DELETE", formData);
    }

    Organization(name) {
        return new Organization(this, name);
    }

    /**
     * Called with the error when a request (other than sign-in or token refresh) is
     * rejected with 401, or with a 403 that says the session has ended (a deactivated account:
     * `isUnauthorized` of apiError). The app decides what to do (end the session, go to Login).
     * @param {(error: Error) => void} handler
     */
    onUnauthorized(handler) {
        this.http.onUnauthorized(handler);
    }

    /**
     * Tells `listener` the endpoint of each parsed request the server refused (401, or a 403 that is not a session end),
     * apart from blob reads. Raw requests (`fetchRaw`) are not told.
     * @param {(endpoint: string) => void} listener
     * @returns {() => void}  removes the listener
     */
    onRefused(listener) {
        return this.http.onRefused(listener);
    }

    /**
     * Hands a session end that did not come through this client's requests to the unauthorized handler: a
     * refused token refresh, an upload request (it carries its own bearer header), a range read of a build file.
     * @param {Error} error
     */
    reportUnauthorized(error) {
        this.http.reportUnauthorized(error);
    }

    addEventListener(event, cb) {
        this.eventListeners[event] = this.eventListeners[event] || [];
        if (!this.eventListeners[event].find(e => e === cb)) {
            this.eventListeners[event].push(cb);
        }
    }

    removeEventListener(event, cb) {
        this.eventListeners[event] = this.eventListeners[event] || [];
        this.eventListeners[event] = this.eventListeners[event].filter(e => e !== cb);
    }

    emit(event, ...params) {
        if (this.eventListeners[event]) {
            this.eventListeners[event].forEach(listener => {
                listener(...params);
            });
        }
    }

    // ========== Extended User Management Methods ==========



}