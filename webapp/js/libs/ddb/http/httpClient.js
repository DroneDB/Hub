// @ts-check
/**
 * HTTP transport of the Registry client: one
 * authenticated request, its timeout and abort signal, body encoding, response parsing
 * and typed errors (ApiError). Registry adds the request cache and the API methods.
 *
 *   const http = createHttpClient({ baseUrl, getToken, onUnauthorized });
 *   await http.send('/orgs');                          // parsed JSON / text / blob
 *   const res = await http.fetchRaw('/orgs/a/ds/b/download?path=x');   // raw Response
 *
 * Every authenticated request goes through here, so the Authorization header is built
 * in one place.
 */
import { ApiError, endsSession, isForbidden, isSessionEnded, isUnauthorized, sessionEndedError } from '../apiError';
import { parseRetryAfterSeconds } from '@/libs/http/retryAfter';

const DEFAULT_TIMEOUT_MS = 300000;

/** Default error text per HTTP status, when the server's body carries none. */
const STATUS_TEXT = {
    400: 'Bad Request',
    401: 'Unauthorized',
    403: 'Forbidden',
    404: 'Not found',
    422: 'Unprocessable Entity',
    429: 'Too Many Requests',
    500: 'Internal Server Error',
    502: 'Bad Gateway',
    503: 'Service Unavailable'
};

/**
 * The Authorization header for a session token (the only place it is built).
 * @param {string|null|undefined} token
 * @returns {Record<string, string>}
 */
export function bearer(token) {
    return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * One signal that aborts when any of `signals` does. AbortSignal.any where the browser has it; a controller wired to
 * each signal where it does not (older Safari and Firefox), so the timeout is never lost. The wiring stays: the
 * caller's abort must still stop a body that is being read after the headers came.
 * @param {AbortSignal[]} signals
 * @returns {AbortSignal}
 */
export function anySignal(signals) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') return AbortSignal.any(signals);
    const controller = new AbortController();
    for (const signal of signals) {
        if (signal.aborted) {
            controller.abort(signal.reason);
            break;
        }
        // lifetime: element (the signal that it listens to goes with the request that owns it)
        signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
    }
    return controller.signal;
}

/** @returns {never} */
function fail(message, status, extra = {}) {
    throw new ApiError(message, status, extra);
}

/**
 * Error text of a failed (non-2xx) response: an RFC 9457 ProblemDetails body (`detail`,
 * then `title`) or the legacy `{ error }` body. Reading both lets the Hub run against a
 * Registry before and after its ProblemDetails switch.
 * @param {unknown} json @returns {string|null}
 */
export function failureMessageOf(json) {
    if (!json || typeof json !== 'object') return null;
    const j = /** @type {any} */ (json);
    // The text as the server wrote it, without the spaces around it (a detail can end with one)
    const text = [j.detail, j.error, j.message, j.title].find(value => typeof value === 'string' && value.trim());
    return text ? text.trim() : null;
}

/** @param {Response} response */
const contentTypeOf = response => (response.headers.get('Content-Type') || '').toLowerCase();

/** `application/json` and structured `+json` types such as `application/problem+json`. */
export const isJsonType = (/** @type {string} */ contentType) =>
    contentType.includes('application/json') || contentType.includes('+json');

/**
 * Body of a successful response, by content type. The Registry reports errors only with a
 * non-2xx status, so a 2xx body is data even when it has an `error` or `message` field (the
 * status of a failed task carries its error that way).
 * @param {Response} response
 * @param {number} status
 * @param {string|null} responseType  'text' or 'blob' to force the type
 */
async function parseBody(response, status, responseType) {
    const contentType = contentTypeOf(response);
    try {
        // A forced type wins over the content type: a task result asked for as a Blob may be GeoJSON
        if (responseType === 'text') return await response.text();
        if (responseType === 'blob') return await response.blob();

        if (isJsonType(contentType)) {
            return await response.json();
        }

        if (contentType.includes('text/')) return await response.text();

        if (!contentType.trim()) {
            const text = await response.text();
            if (!text || !text.trim()) return true;
            if (text.trim().startsWith('{') || text.trim().startsWith('[')) {
                try {
                    return JSON.parse(text);
                } catch {
                    return text;
                }
            }
            return text;
        }

        if (contentType.includes('image/') || contentType.includes('application/octet-stream')) {
            return await response.blob();
        }

        return await response.text();
    } catch (error) {
        if (error.status) throw error;
        fail(`Failed to parse response: ${error.message}`, status, { originalError: error });
    }
}

/**
 * The message a failed response's body is, when it is one: the body of a `text/plain` response
 * (the Registry writes its plain messages that way). Any other body is a page of a proxy or of
 * the web server (a 413, a 502, a 404 in HTML), not a message to show, and `fallback` is used.
 * @param {unknown} body
 * @param {string|null|undefined} contentType
 * @param {string} fallback  the text for the status
 * @returns {string}
 */
export function bodyMessageOf(body, contentType, fallback) {
    const plain = (contentType || '').toLowerCase().includes('text/plain');
    return plain && typeof body === 'string' && body.trim() ? body.trim() : fallback;
}

/**
 * Throw the ApiError for a non-2xx response, with the server's message when it sent one, and the seconds of its
 * `Retry-After` as `retryAfter` when it asks the client to wait (a 429, a 503).
 * @param {Response} response
 * @param {number} status
 * @returns {Promise<never>}
 */
async function throwFor(response, status) {
    const fallback = STATUS_TEXT[status]
        ?? (status >= 500 ? 'Server Error' : status >= 400 ? 'Client Error' : 'Unexpected Response');
    const retryAfter = parseRetryAfterSeconds(response.headers.get('Retry-After'));
    const wait = retryAfter === null ? {} : { retryAfter };
    try {
        if (isJsonType(contentTypeOf(response))) {
            const json = await response.json();
            // The answer of a dead session says that and nothing else, whatever the body carried
            if (endsSession(status, json)) throw sessionEndedError();
            fail(failureMessageOf(json) || fallback, status, { ...json, ...wait });
        }
        // The page of a proxy or of the web server is HTML, not a message (the Registry's own 404 says what is missing)
        const text = await response.text();
        fail(bodyMessageOf(text, contentTypeOf(response), fallback), status, wait);
    } catch (error) {
        if (error.status) throw error;
        fail(fallback, status, wait);
    }
}

/**
 * Whether a refusal that the caller reads itself (a Response, not an error) is a session-ended one. The body is
 * read from a clone: the caller still gets the response as it came.
 * @param {Response} response
 * @returns {Promise<boolean>}
 */
export async function isSessionEndedResponse(response) {
    if (response.status !== 403 || !isJsonType(contentTypeOf(response))) return false;
    try {
        return endsSession(response.status, await response.clone().json());
    } catch {
        // A body that does not parse is a plain refusal
        return false;
    }
}

/**
 * @param {Response} response
 * @param {string} method
 * @param {string|null} responseType
 */
async function handleResponse(response, method, responseType) {
    const status = response.status;
    if (status >= 200 && status < 300) {
        if (status === 204 || method.toUpperCase() === 'HEAD') return true;
        return parseBody(response, status, responseType);
    }
    return throwFor(response, status);
}

/**
 * Request body and headers for `body` (FormData as is, strings as text, objects as JSON).
 * @param {Record<string, string>} headers  completed in place
 * @param {unknown} body
 * @param {string|null|undefined} contentType  explicit Content-Type
 */
function encodeBody(headers, body, contentType) {
    if (body === null || body === undefined) return undefined;
    if (contentType) {
        headers['Content-Type'] = contentType;
        return contentType === 'application/json' ? JSON.stringify(body) : /** @type {any} */ (body);
    }
    if (body instanceof FormData) return body;
    if (typeof body === 'string') {
        headers['Content-Type'] = 'text/plain';
        return body;
    }
    if (typeof body === 'object') {
        headers['Content-Type'] = 'application/json';
        return JSON.stringify(body);
    }
    return /** @type {any} */ (body);
}

/**
 * @typedef {object} SendOptions
 * @property {string} [method]
 * @property {unknown} [body]
 * @property {string|null} [contentType]
 * @property {string|null} [responseType]  'text' | 'blob'
 * @property {AbortSignal} [signal]
 * @property {Record<string, string>} [headers]
 * @property {string} [etag]  sent as If-None-Match
 * @property {boolean} [withMeta]  resolve { value, etag, notModified } (request cache)
 * @property {RequestCache} [httpCache]  the browser's HTTP cache mode of the fetch (`'no-store'`: past it, as the
 *   range reads of libs/http/rangeRequests go); the browser's default when not given
 * @property {(headers: Headers) => void} [onHeaders]
 * @property {boolean} [skipUnauthorized]  a request the user did not start (a header look-up,
 *   an optional side file): its 401/403 rejects as usual but never reaches the unauthorized
 *   handler, so it cannot send the visitor to Login
 */

/**
 * @param {{ baseUrl: string, getToken: () => (string|null), onUnauthorized?: (error: Error) => void, onSessionEnded?: () => unknown, timeoutMs?: number }} config
 *   onSessionEnded: called for every answer that says the server ended the session (whoever holds the session now), but
 *   the one of the sign-out that expires its cookie
 */
export function createHttpClient({ baseUrl, getToken, onUnauthorized, onSessionEnded, timeoutMs = DEFAULT_TIMEOUT_MS }) {
    let unauthorizedHandler = onUnauthorized || null;
    /** @type {Set<(endpoint: string) => void>} */
    const refusalListeners = new Set();

    /** @param {Record<string, string>} [extra] @returns {Record<string, string>} */
    function authHeaders(extra = {}) {
        return { ...extra, ...bearer(getToken()) };
    }

    /**
     * The one decision on a request that ended with a session the server does not accept (a 401, or a session-ended
     * 403: see isUnauthorized): tell the unauthorized handler, unless the request is the sign-in or a token refresh,
     * one the user did not start (`skipUnauthorized`), or one sent with a session that is gone by now (a sign-in or
     * a sign-out came in between: its answer is the old session's).
     * @param {unknown} error
     * @param {string} endpoint
     * @param {string|null} sentWith  the token the request was sent with
     * @param {boolean} [skip]
     */
    function reportEnd(error, endpoint, sentWith, skip = false) {
        // The sign-out that expires the cookie of an ended session is never a session end itself
        if (endpoint.startsWith('/users/logout')) return;
        // Whatever the request and whoever holds the session now: the cookie of the ended session goes (onSessionEnded)
        if (isSessionEnded(error)) onSessionEnded?.();
        // A session the server ended is told even for a request the user did not start: no other answer will be different
        if (!isUnauthorized(error) || !unauthorizedHandler || (skip && !isSessionEnded(error))) return;
        if (endpoint.startsWith('/users/authenticate') || getToken() !== sentWith) return;
        unauthorizedHandler(/** @type {Error} */ (error));
    }

    /**
     * fetch() with the session's Authorization header, a timeout and the caller's signal.
     * Network failures and timeouts become ApiError with status 0; an abort by the
     * caller stays an AbortError.
     * @param {string} endpoint  path starting with '/', or an absolute URL of this registry
     * @param {RequestInit} [init]
     * @returns {Promise<Response>}
     */
    async function fetchWithSession(endpoint, init = {}) {
        const timeout = new AbortController();
        const timeoutId = setTimeout(() => timeout.abort(), timeoutMs);
        const callerSignal = init.signal || null;
        const signal = callerSignal ? anySignal([callerSignal, timeout.signal]) : timeout.signal;
        const url = endpoint.startsWith('/') ? `${baseUrl}${endpoint}` : endpoint;
        try {
            return await fetch(url, { ...init, headers: authHeaders(/** @type {Record<string, string>} */ (init.headers || {})), signal });
        } catch (fetchError) {
            if (fetchError.name === 'AbortError') {
                if (callerSignal?.aborted) throw fetchError;
                fail(`Request timed out after ${timeoutMs / 1000}s`, 0, { originalError: fetchError });
            }
            fail(`Network error: ${fetchError.message}`, 0, { originalError: fetchError });
        } finally {
            clearTimeout(timeoutId);
        }
    }

    /**
     * The raw Response of an authenticated request, for the callers that read the status themselves (blobs, streams,
     * probes). Their answers do not pass the failure path of `send`, so a session-ended refusal is told to the
     * unauthorized handler here, as `send` tells it: the caller still gets the response, and sees a refusal.
     * @param {string} endpoint  path starting with '/', or an absolute URL of this registry
     * @param {RequestInit} [init]
     * @returns {Promise<Response>}
     */
    async function fetchRaw(endpoint, init = {}) {
        const sentWith = getToken();
        const response = await fetchWithSession(endpoint, init);
        if (await isSessionEndedResponse(response)) reportEnd(sessionEndedError(), endpoint, sentWith);
        return response;
    }

    /**
     * One request, parsed. A 401 or a session-ended 403 (reportEnd says which are not) is reported to the
     * unauthorized handler before it is thrown.
     * @param {string} endpoint
     * @param {SendOptions} [options]
     */
    async function send(endpoint, options = {}) {
        const method = (options.method || 'GET').toUpperCase();
        // The session this request is sent for: a 401 of a request sent before a sign-in is the old session's
        const sentWith = getToken();
        try {
            const headers = { ...(options.headers || {}) };
            if (options.etag) headers['If-None-Match'] = options.etag;
            const body = encodeBody(headers, options.body, options.contentType);

            const response = await fetchWithSession(endpoint, {
                method, headers, body, signal: options.signal,
                ...(options.httpCache ? { cache: options.httpCache } : {})
            });
            options.onHeaders?.(response.headers);

            if (options.withMeta) {
                if (response.status === 304) return { value: undefined, notModified: true };
                const value = await handleResponse(response, method, options.responseType ?? null);
                return { value, etag: response.headers.get('ETag') || undefined };
            }
            return await handleResponse(response, method, options.responseType ?? null);
        } catch (error) {
            reportEnd(error, endpoint, sentWith, options.skipUnauthorized);
            if (options.responseType !== 'blob' && (error.status === 401 || isForbidden(error)))
                refusalListeners.forEach(listener => listener(endpoint));
            if (error.status !== undefined || error.name === 'AbortError') throw error;
            fail(`Request failed: ${error.message}`, 0, { originalError: error });
        }
    }

    return {
        send,
        fetchRaw,
        authHeaders,
        /** @param {((error: Error) => void)|null} handler */
        onUnauthorized(handler) { unauthorizedHandler = handler; },
        /** @param {(endpoint: string) => void} listener  told each refusal of `send` (401, plain 403) but of a blob read */
        onRefused(listener) {
            refusalListeners.add(listener);
            return () => { refusalListeners.delete(listener); };
        },
        /** A session end (401, or a session-ended 403) of a request made elsewhere (token refresh, uploads, range reads). @param {Error} error */
        reportUnauthorized(error) {
            if (isSessionEnded(error)) onSessionEnded?.();
            unauthorizedHandler?.(error);
        }
    };
}
