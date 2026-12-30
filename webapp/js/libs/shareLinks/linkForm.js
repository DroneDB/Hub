// @ts-check
/**
 * The values of the form of a share link, what they send, and how a link is named. The end date of a link is an instant;
 * the form takes a day, and the link ends at the end of it in the time zone of the browser.
 */
import { formatDateTime } from '@/libs/format';

/**
 * @typedef {object} ShareLink  as the Registry sends it
 * @property {string} id
 * @property {string} token
 * @property {string|null} [name]
 * @property {boolean} hasPassword
 * @property {boolean} hideDownloads
 * @property {string|null} [expiresAt]
 * @property {'active'|'ended'} state
 * @property {string} createdAt
 * @property {string} [createdBy]
 * @property {number} version
 */

/** @typedef {{ name: string, password: string, removePassword: boolean, endDate: string, hideDownloads: boolean }} LinkValues */

export const NAME_MAX_LENGTH = 100;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export const GENERATED_PASSWORD_LENGTH = 16;
// Without the characters that are read as another one (0 and O, 1, l and I): a password is read out or typed
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

/** A random password, each character of the alphabet as likely as another. */
export function newLinkPassword() {
    // The bytes from the last whole multiple of the alphabet up would favour its first characters: they are drawn again
    const limit = 256 - (256 % PASSWORD_ALPHABET.length);
    const bytes = new Uint8Array(GENERATED_PASSWORD_LENGTH);
    let password = '';
    while (password.length < GENERATED_PASSWORD_LENGTH) {
        crypto.getRandomValues(bytes);
        for (const byte of bytes) {
            if (byte < limit && password.length < GENERATED_PASSWORD_LENGTH) password += PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length];
        }
    }
    return password;
}

/** A link is called by its name; one without a name by when it was made. @param {ShareLink} link */
export function linkLabel(link) {
    return link.name || `Link created on ${formatDateTime(link.createdAt)}`;
}

/** The links that open. @param {ShareLink[]} links */
export const activeLinks = links => links.filter(link => link.state === 'active');

/**
 * The day of an instant in the time zone of the browser, as a date field holds it; '' for none.
 * @param {string|null|undefined} instant
 */
export function localDateOf(instant) {
    const date = instant ? new Date(instant) : null;
    if (!date || Number.isNaN(date.getTime())) return '';
    const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/**
 * The end of a day of the browser's time zone, or null for a text that is no date. It is the instant before the next day
 * begins, not 23:59 of the day: a change to or from daylight saving time can take that time out of the day, and the
 * browser would read it as a time of the next one.
 * @param {string} day  "YYYY-MM-DD"
 * @returns {string|null}  ISO 8601, UTC
 */
export function endOfLocalDay(day) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!match) return null;
    const next = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1);
    return new Date(next.getTime() - 1).toISOString();
}

/** The time zone the end date is read in. */
export const localTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * The values the form starts from: those of the link, or of a new one (download buttons shown, no password, no end date).
 * @param {ShareLink | null} link
 * @returns {LinkValues}
 */
export function linkValues(link) {
    return {
        name: link?.name ?? '',
        password: '',
        removePassword: false,
        endDate: localDateOf(link?.expiresAt),
        hideDownloads: link?.hideDownloads ?? false
    };
}

/**
 * The end date to send. An unchanged day sends the stored instant as it came: worked out again, in the time zone of an
 * editor who is elsewhere, it would move the end of the link.
 * @param {string} day  the date field
 * @param {string|null|undefined} stored  the end date the link has
 */
function endDateOf(day, stored) {
    if (stored && day === localDateOf(stored)) return stored;
    return day ? endOfLocalDay(day) : null;
}

/**
 * What is wrong with the values, by the field of the request: every field at once, where the Registry names the first one
 * it refuses. The end date a link has may stay, also when it has passed.
 * @param {LinkValues} values
 * @param {ShareLink | null} link  as it was read; null for a new one
 * @returns {{ password?: string, expiresAt?: string }}  none when nothing is
 */
export function linkProblems(values, link) {
    /** @type {{ password?: string, expiresAt?: string }} */
    const problems = {};
    const { length } = values.password;
    if (length && !values.removePassword && (length < PASSWORD_MIN_LENGTH || length > PASSWORD_MAX_LENGTH)) {
        problems.password = `The password must have ${PASSWORD_MIN_LENGTH} to ${PASSWORD_MAX_LENGTH} characters`;
    }
    const stored = link?.expiresAt;
    const end = endDateOf(values.endDate, stored);
    if (values.endDate && !end) problems.expiresAt = 'Enter a valid date';
    else if (end && end !== stored && Date.parse(end) <= Date.now()) problems.expiresAt = 'The end date must be in the future';
    return problems;
}

/** @param {LinkValues} values */
export function createRequest(values) {
    return {
        name: values.name.trim() || null,
        ...(values.password ? { password: values.password } : {}),
        expiresAt: endDateOf(values.endDate, null),
        hideDownloads: values.hideDownloads
    };
}

/**
 * The change of a link: the three settings as they are now, and its password only when it changes.
 * @param {LinkValues} values
 * @param {ShareLink} link  as it was read
 */
export function updateRequest(values, link) {
    const password = values.removePassword ? { removePassword: true } : values.password ? { password: values.password } : {};
    return {
        name: values.name.trim() || null,
        expiresAt: endDateOf(values.endDate, link.expiresAt),
        hideDownloads: values.hideDownloads,
        version: link.version,
        ...password
    };
}
