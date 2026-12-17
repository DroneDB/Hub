// @ts-check
/**
 * The icon of each severity: the same glyph wherever the Hub says something with a severity (a message box, a note in
 * a panel of the map, a toast).
 *
 * An error is the circled exclamation mark and not the circled cross: the cross would stand beside the × that closes the
 * box, and it already means Stop (STOP_ICON in libs/glyphs.js).
 */

const INFO = 'fa-solid fa-circle-info';

/** @type {Record<string, string>} */
const ICONS = {
    info: INFO,
    success: 'fa-solid fa-circle-check',
    warn: 'fa-solid fa-triangle-exclamation',
    error: 'fa-solid fa-circle-exclamation'
};

/**
 * The class of the icon of a severity, for an <i>. A severity without an icon of its own has the one of info.
 * @param {string} [severity]
 * @returns {string}
 */
export const severityIcon = severity => ICONS[severity ?? ''] ?? INFO;
