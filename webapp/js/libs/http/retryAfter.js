// @ts-check
/**
 * retryAfter - the `Retry-After` header of a refused request (429, 503): how many seconds the server asks the
 * client to wait, read in one place, and that wait as a person reads it.
 */

/**
 * The seconds of a `Retry-After` value (RFC 9110 delay-seconds); null without one. The HTTP-date form is not read:
 * the Registry only ever sends a number of seconds.
 * @param {string|null|undefined} headerValue
 * @returns {number|null}
 */
export function parseRetryAfterSeconds(headerValue) {
    if (!headerValue) return null;
    const n = Number(headerValue);
    return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * A wait as the Registry words it: whole seconds under a minute ("45 seconds", "1 second"), whole minutes from a
 * minute on, rounded up so the text never promises less than the server asks ("5 minutes" for 300 or 299).
 * @param {number} seconds
 * @returns {string}
 */
export function waitText(seconds) {
    const s = Math.max(1, Math.ceil(seconds));
    if (s < 60) return `${s} ${s === 1 ? 'second' : 'seconds'}`;
    const m = Math.ceil(s / 60);
    return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
}
