// @ts-check
/**
 * The order in which the page learned what it knows of a build: a listing of entries asked for, a build task seen to
 * end. One counter of the page, so "which came later" compares two numbers of one clock and never the time of the server
 * with the time of the browser.
 *
 * A listing is marked with the moment it was asked for: what its entries say is at least that new. A build task that the
 * page saw end after that moment is newer than the build status the entries say (libs/build/entryBuild).
 */

let last = 0;

/** The next moment of the page's clock. @returns {number} */
export function nextReadMark() {
    return ++last;
}

/**
 * Where the mark lives on an entry: a property that is not enumerable, so a copy, a JSON text or an equality check of the
 * entry does not see it, and that a reactive proxy of the entry reads and writes as any other (a view that decided by the
 * mark decides again when it changes).
 */
const LISTED = Symbol('listedMark');

/**
 * @param {any} entry
 * @param {number | undefined} mark  the moment the listing that gave the entry was asked for, or undefined when unknown
 */
function setListedMark(entry, mark) {
    if (!entry || typeof entry !== 'object') return;
    if (!Object.prototype.hasOwnProperty.call(entry, LISTED)) {
        if (!Object.isExtensible(entry)) return;
        Object.defineProperty(entry, LISTED, { value: undefined, writable: true, configurable: true, enumerable: false });
    }
    entry[LISTED] = mark;
}

/**
 * Marks the entries of a listing with the moment it was asked for.
 * @template T
 * @param {T} entries  the answer of a listing (an array of entries; anything else is returned as it is)
 * @param {number} mark  nextReadMark() taken before the request was sent
 * @returns {T}
 */
export function markListed(entries, mark) {
    if (Array.isArray(entries)) for (const entry of entries) setListedMark(entry, mark);
    return entries;
}

/**
 * The moment the listing that gave the entry was asked for, or null when it is not known (an entry the page made itself).
 * @param {any} entry
 * @returns {number | null}
 */
export function listedMark(entry) {
    if (!entry || typeof entry !== 'object') return null;
    const mark = entry[LISTED];
    return typeof mark === 'number' ? mark : null;
}

/**
 * The entry the page holds takes the build fields of a fresh listing: it takes its mark too, as what it says of the build
 * is now as new as that listing (none when the fresh entry has none).
 * @param {any} held
 * @param {any} fresh
 */
export function copyListedMark(held, fresh) {
    const mark = listedMark(fresh);
    if (mark !== null || listedMark(held) !== null) setListedMark(held, mark ?? undefined);
}
