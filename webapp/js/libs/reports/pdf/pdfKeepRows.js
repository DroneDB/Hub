// @ts-check
/**
 * The last row of a table never stands alone on a page under its repeated header: when the library would put it at the
 * top of the next page, the row before it goes there too. pdfmake has no rule for the end of a table (keepWithHeaderRows
 * keeps the header with the first rows only), so the two last rows are marked (their cells carry a `headlineLevel`, the
 * property the library hands to pageBreakBefore for this purpose) and the pageBreakBefore of the document moves the
 * row before the last one to the next page in that case only: every other page break stays where the library puts it.
 */

const TAIL = 'keep-rows-tail:';
const LAST = 'keep-rows-last:';
/** What an empty cell of a marked row is written as: the library leaves an empty text out of the nodes it asks about */
const NO_BREAK_SPACE = ' ';

let tables = 0;

/**
 * The body of a table with its two last rows marked, when it has at least three rows under its header (with two, the
 * header would stay alone instead). A new table key each call, so the rows of one table are told apart from another's.
 * @param {any[][]} body  the rows, the header rows first
 * @param {number} headerRows
 * @returns {any[][]}
 */
export function keepLastRowsTogether(body, headerRows) {
    if (body.length - headerRows < 3) return body;
    const key = String(++tables);
    const mark = (/** @type {any[]} */ row, /** @type {string} */ tag) => row.map(cell => ({
        ...cell,
        ...(cell.text === '' ? { text: NO_BREAK_SPACE } : {}),
        headlineLevel: tag + key
    }));
    return [...body.slice(0, -2), mark(body[body.length - 2], TAIL), mark(body[body.length - 1], LAST)];
}

/**
 * The pageBreakBefore of the document: true for a cell of the row before the last one of a table when the last row
 * would start the next page, so that the row goes with it. A row that is already the first of its page stays (moving it
 * would leave the page empty).
 * @param {any} node  the node the library asks about (its nodeInfo)
 * @param {{ getFollowingNodesOnPage: () => any[], getNodesOnNextPage: () => any[], getPreviousNodesOnPage: () => any[] }} pages
 * @returns {boolean}
 */
export function keepRowsPageBreak(node, { getFollowingNodesOnPage, getNodesOnNextPage, getPreviousNodesOnPage }) {
    const tag = node && node.headlineLevel;
    if (typeof tag !== 'string' || !tag.startsWith(TAIL)) return false;
    const last = LAST + tag.slice(TAIL.length);
    if (getFollowingNodesOnPage().some(n => n.headlineLevel === last)) return false;
    if (!getNodesOnNextPage().some(n => n.headlineLevel === last)) return false;
    return getPreviousNodesOnPage().some(n => n.headlineLevel !== tag);
}
