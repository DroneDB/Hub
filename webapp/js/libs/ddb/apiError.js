// @ts-check
/**
 * Error raised for a failed Registry request. `status` is the HTTP status
 * (0 for network errors and timeouts); `message` is the server's error text when it
 * sent one. Callers test the status, never the message.
 */
class ApiError extends Error {
    /**
     * @param {string} message
     * @param {number} [status]
     * @param {object} [extra]  extra fields (server JSON body, originalError, ...)
     */
    constructor(message, status = 0, extra = {}) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        Object.assign(this, extra);
    }
}

/** @param {unknown} e @param {number} status */
const hasStatus = (e, status) => !!e && typeof e === 'object' && /** @type {any} */ (e).status === status;

/**
 * The one rule for "the server ended this session": a refusal (403) whose problem body carries `sessionEnded: true`
 * (a deactivated account). The member is absent on every plain refusal, so nothing else counts: not a 403 with no
 * member, with `false`, with a body that is no JSON, or any other status.
 * @param {number|undefined} status
 * @param {unknown} problem  the parsed body of the response, or an error that carries its members
 * @returns {boolean}
 */
export function endsSession(status, problem) {
    return status === 403 && !!problem && typeof problem === 'object' && /** @type {any} */ (problem).sessionEnded === true;
}

/** What a session-ended refusal says, and all it says: no detail of the server, no name of an account or dataset. */
export const SESSION_ENDED_TEXT = 'The session has ended';

/** The error of a session-ended refusal: the same for every request, whatever the body said. */
export function sessionEndedError() {
    return new ApiError(SESSION_ENDED_TEXT, 403, { sessionEnded: true, noRetry: true });
}

/** The server ended the session of the request (see endsSession). @param {unknown} e */
export const isSessionEnded = e => !!e && typeof e === 'object' && endsSession(/** @type {any} */ (e).status, e);

/** The server refused the request's content (its `message` says why). @param {unknown} e */
export const isBadRequest = e => hasStatus(e, 400);
/** The session is not accepted: a 401, or a session-ended refusal, which the Hub treats as one. @param {unknown} e */
export const isUnauthorized = e => hasStatus(e, 401) || isSessionEnded(e);
/** The account has no active plan or trial (402: its `message` says what to do). @param {unknown} e */
export const isPaymentRequired = e => hasStatus(e, 402);
/** The server cannot do this now (503: its `message` says why), a later try may work. @param {unknown} e */
export const isServiceUnavailable = e => hasStatus(e, 503);
/** A plain refusal: the session is fine, the user may not do this (a session-ended 403 is not one). @param {unknown} e */
export const isForbidden = e => hasStatus(e, 403) && !isSessionEnded(e);
/** Over a limit of the server (429): `retryAfter`, when the server sent it, is how many seconds to wait. @param {unknown} e */
export const isTooManyRequests = e => hasStatus(e, 429);
/** The thing asked for is not there (a status of 0, a network failure or a timeout, says nothing about it). @param {unknown} e */
export const isNotFound = e => hasStatus(e, 404);
/**
 * The request got no answer at all: the network failed or it timed out (status 0). The server did not say anything, so
 * this is not an error of the server (a 5xx, a body that does not parse, which have the status of the answer).
 * @param {unknown} e
 */
export const isUnanswered = e => hasStatus(e, 0);

/**
 * The dataset is busy: an import or a rescan of its index runs, and the Registry refuses every request on it but its
 * delete and its tasks (409, with the problem extensions `datasetBusy`, the kind, and `taskId`).
 * @param {unknown} e
 * @returns {{ kind: string, taskId: string | null, progress: null } | null}  the busy state, as the dataset list gives
 *   it (without the progress, which the answer does not carry), or null for any other error
 */
export function datasetBusyOf(e) {
    if (!hasStatus(e, 409)) return null;
    const { datasetBusy, taskId } = /** @type {any} */ (e);
    if (typeof datasetBusy !== 'string' || !datasetBusy) return null;
    return { kind: datasetBusy, taskId: typeof taskId === 'string' && taskId ? taskId : null, progress: null };
}

/**
 * An address the app cannot read (a file path in a viewer link that does not decode): the page
 * shows the "invalid link" state, not the error text.
 */
class InvalidLinkError extends Error {
    /** @param {string} message */
    constructor(message) {
        super(message);
        this.name = 'InvalidLinkError';
    }
}

/**
 * The page states of a primary resource that did not load: ResourceState shows one
 * for each, with its own text and ways out.
 */
export const LoadErrorKind = Object.freeze({
    NOT_FOUND: 'not-found',
    NO_ACCESS: 'no-access',
    SIGN_IN: 'sign-in',
    INVALID_LINK: 'invalid-link',
    // The dataset is busy (datasetBusyOf): it opens when its import or rescan ends
    BUSY: 'busy'
});

/**
 * The page state of the error of a page's primary resource (the organization, the dataset, the
 * file of a viewer), or null for an error that is none of them (a network failure, a 500): the
 * page shows that one's message. A 401 means sign in: with a session, the unauthorized handler
 * has already sent the user to Login. A session-ended refusal is the same: never "no access", which would tell a
 * deactivated account what it may not read.
 * @param {unknown} e
 * @returns {string|null}  a LoadErrorKind value
 */
export function loadErrorKind(e) {
    if (e instanceof InvalidLinkError) return LoadErrorKind.INVALID_LINK;
    if (isNotFound(e)) return LoadErrorKind.NOT_FOUND;
    if (isForbidden(e)) return LoadErrorKind.NO_ACCESS;
    if (isUnauthorized(e)) return LoadErrorKind.SIGN_IN;
    if (datasetBusyOf(e)) return LoadErrorKind.BUSY;
    return null;
}

export { ApiError, InvalidLinkError };
