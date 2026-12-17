// @ts-check
/**
 * The ends of a table never stand alone on a page:
 *   - the title of a table stays on the page of its first two rows: when the library would leave the title, the header and
 *     one row at the bottom of a page, the title goes to the next page and the table with it;
 *   - the last row of a table never stands alone on a page under its repeated header: when the library would put it at
 *     the top of the next page, the row before it goes there too.
 * pdfmake has no rule for either (keepWithHeaderRows keeps the header with the first rows only, not what is before the
 * table), so the nodes are marked (they carry a `headlineLevel`, the property the library hands to pageBreakBefore for this
 * purpose: here a list of tags separated by spaces, since a row can be the end of both rules) and the pageBreakBefore of
 * the document moves a title or the row before the last one to the next page in those cases only: every other page break
 * stays where the library puts it.
 */

/** The title of a table, kept with the row FIRST */
const HEAD = 'keep-rows-head:';
const FIRST = 'keep-rows-first:';
/** The row before the last one, kept with the row LAST */
const TAIL = 'keep-rows-tail:';
const LAST = 'keep-rows-last:';
/** The tag that moves a node to the next page, and the tag of the node it keeps on its page */
const KEPT_WITH = Object.freeze({ [HEAD]: FIRST, [TAIL]: LAST });
/** How many rows the title of a table keeps on its page */
const ROWS_WITH_TITLE = 2;
/** What an empty cell of a marked row is written as: the library leaves an empty text out of the nodes it asks about */
const NO_BREAK_SPACE = '\u00a0';

let tables = 0;

/** The tags of a node. @param {any} node @returns {string[]} */
const tagsOf = node => (typeof node?.headlineLevel === 'string' ? node.headlineLevel.split(' ') : []);

/** A node with one tag more. @param {any} node @param {string} tag */
const mark = (node, tag) => ({
    ...node,
    ...(node.text === '' ? { text: NO_BREAK_SPACE } : {}),
    headlineLevel: [...tagsOf(node), tag].join(' ')
});

/** @param {any[]} row @param {string} tag */
const markRow = (row, tag) => row.map(cell => mark(cell, tag));

/**
 * The body with its two last rows marked, when it has at least three rows under its header (with two, the header would
 * stay alone instead).
 * @param {any[][]} body  the rows, the header rows first
 * @param {number} headerRows
 * @param {string} key  the table's
 */
function markLastRows(body, headerRows, key) {
    if (body.length - headerRows < 3) return body;
    return [...body.slice(0, -2), markRow(body[body.length - 2], TAIL + key), markRow(body[body.length - 1], LAST + key)];
}

/**
 * A table and its title, marked so that the title stays with the first two rows (the one row of a table of one) and the
 * last row with the one before it (a table of at least three rows under its header: with two, the header would stay alone
 * instead). A new table key each call, so the rows of one table are told apart from another's.
 * @param {any} title  the node of the title, written just before the table
 * @param {any[][]} body  the rows, the header rows first
 * @param {number} headerRows
 * @returns {{ title: any, body: any[][] }}
 */
export function keepTableTogether(title, body, headerRows) {
    const key = String(++tables);
    const rows = body.length - headerRows;
    if (rows < 1) return { title, body };
    const kept = headerRows + Math.min(ROWS_WITH_TITLE, rows) - 1;
    const marked = markLastRows(body, headerRows, key).map((row, i) => (i === kept ? markRow(row, FIRST + key) : row));
    return { title: mark(title, HEAD + key), body: marked };
}

/**
 * The pageBreakBefore of the document: true for a node that a rule moves to the next page (the title of a table, the row
 * before the last one) when the node it keeps on its page (the second row, the last row) would start the next page. A
 * node that is already the first of its page stays (moving it would leave the page empty).
 * @param {any} node  the node the library asks about (its nodeInfo)
 * @param {{ getFollowingNodesOnPage: () => any[], getNodesOnNextPage: () => any[], getPreviousNodesOnPage: () => any[] }} pages
 * @returns {boolean}
 */
export function keepRowsPageBreak(node, pages) {
    return tagsOf(node).some(tag => movesToNextPage(tag, pages));
}

/**
 * @param {string} tag  a tag of the node asked about
 * @param {{ getFollowingNodesOnPage: () => any[], getNodesOnNextPage: () => any[], getPreviousNodesOnPage: () => any[] }} pages
 */
function movesToNextPage(tag, { getFollowingNodesOnPage, getNodesOnNextPage, getPreviousNodesOnPage }) {
    const rule = Object.keys(KEPT_WITH).find(prefix => tag.startsWith(prefix));
    if (!rule) return false;
    const partner = KEPT_WITH[rule] + tag.slice(rule.length);
    const has = (/** @type {any} */ n, /** @type {string} */ t) => tagsOf(n).includes(t);
    if (getFollowingNodesOnPage().some(n => has(n, partner))) return false;
    if (!getNodesOnNextPage().some(n => has(n, partner))) return false;
    return getPreviousNodesOnPage().some(n => !has(n, tag));
}
