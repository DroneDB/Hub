/**
 * The signed-in session of a Registry client: sign-in
 * and sign-out, the JWT and its expiry in storage, the same-origin cookie, the refresh
 * timer. `Registry` keeps the public methods (reg.login(), reg.getAuthToken(), ...) and
 * delegates here.
 */
import { ApiError, isUnauthorized } from './apiError';
import { safeStorage as storage } from '../preferences';

const refreshTimers = {};

/** How long sign-in waits for the Registry to expire its auth cookie before going on without it. */
export const EXPIRE_COOKIE_TIMEOUT_MS = 5000;

const throwError = (msg, status, extraData = {}) => {
    throw new ApiError(msg, status, extraData);
};

// Credit https://stackoverflow.com/a/38552302
function parseJwt(token) {
    if (!token) return {};
    try {
        const parts = token.split('.');
        if (parts.length !== 3) return {};
        const base64Url = parts[1];
        if (!base64Url) return {};
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const jsonPayload = decodeURIComponent(atob(base64).split('').map(function (c) {
            return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
        }).join(''));
        return JSON.parse(jsonPayload);
    } catch {
        return null;
    }
}

export default class AuthSession {
    /** @param {import('./registry').default} registry */
    constructor(registry) {
        this.registry = registry;
        this._refreshPromise = null;
        // Counts the sessions: bumped when the credentials are cleared and when a sign-in starts a new one, so that the
        // answer of a request made for an earlier session is recognised
        this._epoch = 0;
        // The request that asks the server to expire its cookie, while it runs: the callers share it
        this._expiringCookie = null;
        // The expiry of the cookie of a session the server ended: once, until the next sign-in
        this._endedCookie = null;
    }

    // Login
    async login(username, password, xAuthToken = null) {
        const formData = new FormData();
        if (username) formData.append('username', username);
        if (password) formData.append('password', password);
        if (xAuthToken) formData.append('token', xAuthToken);

        try {
            const res = await this.registry.postFormData('/users/authenticate', formData);

            if (res && res.token) {
                return await this._startSession(res);
            } else {
                throw new Error(res?.error || "Cannot login: Invalid response");
            }
        } catch (e) {
            if (e.status) {
                // Re-throw API errors
                throw e;
            } else {
                throw new Error(`Cannot login: ${e.message}`, { cause: e });
            }
        }
    }

    /**
     * Accepts an invitation. The answer is the one of a sign-in (with the `organizations` joined), and it starts the
     * session as one does. A refusal is for the page of the invitation to show: none ends the current session or sends
     * to Login.
     * @param {Record<string, any>} request  token, and how the person joins (libs/team, useInvitationVisit)
     */
    async acceptInvitation(request) {
        const res = await this.registry.makeRequest('/invitations/accept', { method: 'POST', body: request, skipUnauthorized: true });
        if (!res?.token) throw new Error('Cannot accept the invitation: Invalid response');
        return this._startSession(res);
    }

    /** Starts the session of the answer of a sign-in: `{ username, token, expires }`. */
    async _startSession(res) {
        // A server-set (HttpOnly) cookie of the previous user would silently win over the
        // one setCredentials writes: have it expired first
        await this.expireServerCookie();
        this._epoch++;
        // What was read of the account belongs to the session before
        this.registry.account?.clear();
        this.setCredentials(res.username, res.token, res.expires);
        this.setAutoRefreshToken();
        this.registry.emit("login", res.username);
        return res;
    }

    async changePwd(oldPassword, newPassword) {
        const formData = new FormData();
        formData.append('oldPassword', oldPassword);
        formData.append('newPassword', newPassword);
        const res = await this.registry.postFormData('/users/changePwd', formData);
        if (res.token) {
            this.setCredentials(this.getUsername(), res.token, res.expires);
        } else {
            throwError(res.error || `Cannot change password: ${JSON.stringify(res)}`, res.status);
        }
    }

    async refreshToken() {
        if (!this.ensureLoggedIn()) {
            throw new Error("logged out");
        }

        // If a refresh is already in-flight, return the same promise
        if (this._refreshPromise) {
            return this._refreshPromise;
        }

        this._refreshPromise = this._doRefreshToken();

        try {
            return await this._refreshPromise;
        } finally {
            this._refreshPromise = null;
        }
    }

    async _doRefreshToken() {
        // The answer belongs to the session that asked: one that signed out, or was replaced by another user's, meanwhile
        // must not be signed in again, nor have its token stored for the next user, nor be ended by a refusal. The
        // session is the stored one, which every tab of the site shares: another tab that signed out (no token now) or
        // signed another user in ended it too, which the count of this tab's sessions does not see
        const epoch = this._epoch;
        const tokenKey = `${this.registry.url}_jwt_token`;
        const sentToken = storage.getItem(tokenKey);
        const user = this._getUsernameFromStorage();
        const ended = () => epoch !== this._epoch || storage.getItem(tokenKey) === null || this._getUsernameFromStorage() !== user;
        // Another tab renewed the session of the same user meanwhile: its token stands, and an answer to the old one
        // neither replaces it nor ends the session
        const renewedElsewhere = () => storage.getItem(tokenKey) !== sentToken;
        try {
            const res = await this.registry.postRequest('/users/authenticate/refresh');
            if (ended()) throw new Error("logged out");
            if (renewedElsewhere()) return;

            if (res.token) {
                // The answer names the user as the server has it now: an administrator may have renamed them
                const name = res.username || user;
                this.setCredentials(name, res.token, res.expires);
                // A new name is told as a sign-in is (the auth store reads it again); other tabs see the new token
                if (name !== user) this.registry.emit("login", name);
            } else {
                throwError(res.error || "Cannot refresh token: Invalid response", res.status || 400);
            }
        } catch (error) {
            if (ended()) throw new Error("logged out", { cause: error });
            if (renewedElsewhere()) return;
            // A 401, or the 403 of a session the server ended (a disabled account)
            if (isUnauthorized(error)) {
                this.endRefusedSession(error);
                throw new Error("logged out", { cause: error });
            }
            throw error;
        }
    }

    /**
     * The server no longer accepts the session (its refresh was refused): it ends as a sign-out does, with the
     * 'logout' event (what the session's listeners, the uploads among them, hear). The app's unauthorized handler
     * goes first (main.js: handleUnauthorized signs out and sends the user to Login with the "expired" notice);
     * when it has not ended the session (no handler yet at boot, where boot() says why; the Login page), it is
     * ended here, once.
     * @param {Error} error
     */
    endRefusedSession(error) {
        this.registry.reportUnauthorized(error);
        if (this._getUsernameFromStorage() !== null || storage.getItem(`${this.registry.url}_jwt_token`) !== null) this.logout();
    }

    setAutoRefreshToken(seconds = 3600) {
        if (refreshTimers[this.registry.url]) {
            clearTimeout(refreshTimers[this.registry.url]);
            delete refreshTimers[this.registry.url];
        }

        refreshTimers[this.registry.url] = setTimeout(async () => {
            try {
                await this.refreshToken();
                this.setAutoRefreshToken(seconds);
            } catch (e) {
                console.error(e);

                // Try again later, unless we're logged out
                if (e.message !== "logged out") {
                    this.setAutoRefreshToken(seconds);
                }
            }
        }, seconds * 1000);
    }

    /** @returns {Promise<void>} the server's cookie is expired (or could not be: best effort) */
    logout() {
        // Clear the auto-refresh timer
        if (refreshTimers[this.registry.url]) {
            clearTimeout(refreshTimers[this.registry.url]);
            delete refreshTimers[this.registry.url];
        }
        // Clear cached features, and what was read of the account
        this.registry.features.clear();
        this.registry.account?.clear();
        this.clearCredentials();
        const cookieExpired = this.expireServerCookie();
        this.registry.emit("logout");
        return cookieExpired;
    }

    /**
     * The server sets the auth cookie HttpOnly on a Basic auth sign-in, and script can neither
     * clear nor overwrite that one (the browser drops a script-written cookie of the same name):
     * ask the Registry to expire it. Best effort: the returned promise always resolves, at the
     * latest after EXPIRE_COOKIE_TIMEOUT_MS (the request is then aborted). Sign-in awaits it
     * before writing its own cookie; sign-out does not wait. A session the server ended is the other
     * reason: its cookie makes every request answer that the session ended, the sign-in page's too,
     * until the server expires it. Callers while it runs share the one request.
     * @returns {Promise<void>}
     */
    expireServerCookie() {
        if (!this._isSameOrigin()) return Promise.resolve();
        if (this._expiringCookie) return this._expiringCookie;
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), EXPIRE_COOKIE_TIMEOUT_MS);
        this._expiringCookie = this.registry.fetchRaw('/users/logout', { method: 'POST', signal: abort.signal })
            .then(() => { }, () => { /* best effort */ })
            .finally(() => {
                clearTimeout(timer);
                this._expiringCookie = null;
            });
        return this._expiringCookie;
    }

    /**
     * The server ended the session (an answer said `sessionEnded`): its cookie is expired by the server, once for every
     * answer that says so, until the next sign-in (the answers of the requests sent before the expiry arrive after it).
     * @returns {Promise<void>}
     */
    endServerSession() {
        if (!this._endedCookie) this._endedCookie = this.expireServerCookie();
        return this._endedCookie;
    }

    /** @returns {Promise<void> | null} the expiry of the cookie of a session the server ended (endServerSession), or null */
    serverSessionEnded() {
        return this._endedCookie;
    }

    /** Whether this registry is the page's origin, so the auth cookie is the page's. */
    _isSameOrigin() {
        return typeof window !== "undefined" && window.location.origin === this.registry.url;
    }

    setCredentials(username, token, expires) {
        // A new session: one that the server ends later has its cookie expired again
        this._endedCookie = null;
        // Cached answers belong to the previous identity
        if (storage.getItem(`${this.registry.url}_username`) !== username) this.registry.invalidateCache();
        storage.setItem(`${this.registry.url}_username`, username);
        storage.setItem(`${this.registry.url}_jwt_token`, token);
        storage.setItem(`${this.registry.url}_jwt_token_expires`, expires);

        // Set cookie if the URL matches the current window
        if (this._isSameOrigin()) {
            const expiresDate = new Date(expires * 1000).toUTCString();
            const isSecure = window.location.protocol === 'https:';
            document.cookie = `jwtToken=${token};expires=${expiresDate};path=/;SameSite=Strict${isSecure ? ';Secure' : ''}`;
        }
    }

    getAuthToken() {
        const expiration = this.getAuthTokenExpiration();
        if (expiration && expiration > new Date()) {
            return storage.getItem(`${this.registry.url}_jwt_token`);
        }
        return null;
    }

    /**
     * Get username from storage without triggering side effects.
     * Used internally to avoid circular calls with isLoggedIn().
     */
    _getUsernameFromStorage() {
        return storage.getItem(`${this.registry.url}_username`);
    }

    getUsername() {
        if (this.ensureLoggedIn()) {
            return this._getUsernameFromStorage();
        }
        return null;
    }

    isAdmin() {
        if (this.ensureLoggedIn()) {
            const token = this.getAuthToken();
            if (!token)
                return false;

            const decoded = parseJwt(token);
            if (!decoded)
                return false;

            return decoded.admin === true;
        }
        return false;
    }

    getAuthTokenExpiration() {
        const expires = storage.getItem(`${this.registry.url}_jwt_token_expires`);
        if (expires) {
            return new Date(expires * 1000);
        }
        return null;
    }

    clearCredentials() {
        this._epoch++;
        this.registry.invalidateCache();
        storage.removeItem(`${this.registry.url}_jwt_token`);
        storage.removeItem(`${this.registry.url}_jwt_token_expires`);
        storage.removeItem(`${this.registry.url}_username`);

        // Clear cookie if needed
        if (this._isSameOrigin()) {
            document.cookie = `jwtToken=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
        }
    }

    /**
     * Pure check: returns true if the user has a valid, non-expired token.
     * No side effects.
     */
    isLoggedIn() {
        return this.getAuthToken() !== null && this.getAuthTokenExpiration() > new Date();
    }

    /**
     * Check login status and clear stale credentials if expired.
     * Use this when you want to enforce logout on expiration.
     */
    ensureLoggedIn() {
        const loggedIn = this.isLoggedIn();
        if (!loggedIn) this.clearCredentials();
        return loggedIn;
    }
}
