// @ts-check
/**
 * What the drawing viewer tells while it loads and when it cannot show the file.
 */
import { formatBytes } from '@/libs/format';

/** The loading phases, in the order a load goes through them. */
export const PHASES = Object.freeze(['font', 'download', 'parse', 'prepare']);

/** The phases dxf-viewer reports, as the viewer's own: it reads the blob the Hub downloaded, which is no download. */
const VIEWER_PHASES = Object.freeze(/** @type {Record<string, string | null>} */ ({
    font: 'font', fetch: null, parse: 'parse', prepare: 'prepare'
}));

/**
 * The phase of the viewer for a phase dxf-viewer reports, or null for one that says nothing new (and for a name it does not
 * know: a later version of the library may add one).
 * @param {string} name
 * @returns {string | null}
 */
export function phaseOfViewer(name) {
    return Object.hasOwn(VIEWER_PHASES, name) ? VIEWER_PHASES[name] : null;
}

/**
 * The line of the loading indicator for a phase.
 * @param {string | null} phase
 * @param {number} [done]  bytes so far (the download)
 * @param {number | null} [total]  bytes in all, null when the server did not say
 * @returns {string}
 */
export function phaseText(phase, done = 0, total = null) {
    switch (phase) {
        case 'font': return 'Loading the font...';
        case 'download': return total ? `Downloading the drawing: ${formatBytes(done)} of ${formatBytes(total)}` : `Downloading the drawing: ${formatBytes(done)}`;
        case 'parse': return 'Reading the drawing...';
        case 'prepare': return 'Preparing the drawing...';
        default: return 'Loading the drawing...';
    }
}

/** What the viewer says for a drawing over the size limit. */
export const TOO_LARGE_TEXT = 'This drawing is too large to open here';

/**
 * The message for a drawing that cannot be shown: the file name and the reason, which is the message of the error (the
 * library's own errors say "Error: " first, and a worker's come as text).
 * @param {string} name
 * @param {unknown} error
 * @returns {string}
 */
export function failureMessage(name, error) {
    const text = error instanceof Error ? error.message : String(error ?? '');
    const reason = text.replace(/^(?:[A-Za-z]*Error:\s*)+/, '').trim().replace(/\.$/, '');
    return `${name} cannot be shown as a drawing: ${reason || 'the file could not be read'}`;
}
