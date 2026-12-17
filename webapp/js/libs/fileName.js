// @ts-check

// What a file name cannot hold on a common file system: control characters and the characters of a path or a wildcard
// eslint-disable-next-line no-control-regex
const UNSAFE_IN_FILE_NAME = /[\u0000-\u001f\u007f-\u009f\\/:*?"<>|]/g;

/** The most characters of a name that go into a file name (the rest of the name is cut) */
const MAX_NAME_PART = 100;

/**
 * A name that a user or a file gives (a view, a dataset, a CRS), made fit for a part of a file name: each control
 * character and each of `\ / : * ? " < > |` becomes `_`, and at most 100 characters stay.
 * @param {unknown} name
 * @returns {string}
 */
export function safeFileNamePart(name) {
    const text = String(name ?? '').replace(UNSAFE_IN_FILE_NAME, '_');
    // By code point, so that a character outside the basic plane is never cut in two
    return Array.from(text).slice(0, MAX_NAME_PART).join('');
}

/**
 * The time part of the name of an export: the same for every export of the Hub.
 * @returns {string}
 */
export function exportTimeStamp() {
    return String(Date.now());
}
