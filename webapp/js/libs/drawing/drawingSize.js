// @ts-check
/**
 * The size rule of the drawing viewer. dxf-viewer holds the whole file (as text and as parsed entities) in the memory
 * of the page, so a drawing above the limit is not downloaded: the viewer says so and offers the other viewers.
 */

/** The largest file the drawing viewer downloads: 100 MiB. */
export const MAX_DRAWING_BYTES = 100 * 1024 * 1024;

/**
 * A byte count from the text of a Content-Length header, or null when the header is missing or is no count.
 * @param {string | null | undefined} header
 * @returns {number | null}
 */
export function byteLengthOf(header) {
    return typeof header === 'string' && /^\s*\d+\s*$/.test(header) ? Number(header) : null;
}

/**
 * True when a file of `byteLength` bytes is more than the drawing viewer opens. An unknown length (null, undefined,
 * not a count) is not too large: the server sends the length of a file, so a missing one is no sign of size, and
 * refusing a drawing on it would be a false "too large".
 * @param {number | null | undefined} byteLength
 * @returns {boolean}
 */
export function isDrawingTooLarge(byteLength) {
    return typeof byteLength === 'number' && Number.isFinite(byteLength) && byteLength > MAX_DRAWING_BYTES;
}
