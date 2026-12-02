// @ts-check
/**
 * The Markdown source and its result scroll together: a line of the source and the block of the
 * result rendered from it are at the top of their sides at the same time.
 *
 * The result's blocks name the line of the source they start on (renderMarkdown `sourceLines`).
 * Those blocks are the anchors: a place between two of them (a long paragraph, a tall image, a
 * table) is interpolated between their lines and their heights, so the sides stay aligned whatever
 * the height of what a line renders to. Lines are 0-based and fractional (12.5: half way through
 * line 12).
 */
import { SOURCE_LINE_ATTR } from '@/libs/markdown';

/** @typedef {{ line: number, top: number }} Anchor  a line of the source and the top of its block in the result, in px */

/**
 * The anchors of a rendered result, from its top to its end, with a line and a top that both grow:
 * the start of the text (line 0 at 0) and its end (the last line at the bottom of the scroll) are
 * anchors too. A block inside another one (the paragraph of a list item) whose top is above an
 * anchor of an earlier line is left out, so the mapping never goes back.
 * @param {HTMLElement} scroller  the scrolling element of the result
 * @param {number} lineCount  the lines of the source
 * @returns {Anchor[]}
 */
export function anchorsOf(scroller, lineCount) {
    const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
    /** @type {Anchor[]} */
    const found = [...scroller.querySelectorAll(`[${SOURCE_LINE_ATTR}]`)].map(el => ({
        line: Number(el.getAttribute(SOURCE_LINE_ATTR)),
        top: el.getBoundingClientRect().top - origin
    }));
    found.sort((a, b) => a.line - b.line || a.top - b.top);
    return monotonic([
        { line: 0, top: 0 },
        ...found,
        { line: Math.max(lineCount, 0), top: Math.max(scroller.scrollHeight - scroller.clientHeight, 0) }
    ]);
}

/**
 * The anchors with both values growing. The first anchor (the start of the text) is kept; an anchor
 * whose line or top is not past the last one kept is dropped (the first anchor of a line wins), and
 * so is one that would pass the last anchor (the end of the text), which is kept after the others.
 * @param {Anchor[]} anchors  sorted by line, from the start of the text to its end
 * @returns {Anchor[]}
 */
export function monotonic(anchors) {
    if (anchors.length < 2) return anchors.slice();
    const end = anchors[anchors.length - 1];
    /** @type {Anchor[]} */
    const kept = [anchors[0]];
    for (const a of anchors.slice(1, -1)) {
        const last = kept[kept.length - 1];
        if (!Number.isFinite(a.line) || !Number.isFinite(a.top)) continue;
        if (a.line <= last.line || a.top < last.top || a.line >= end.line || a.top > end.top) continue;
        kept.push(a);
    }
    const last = kept[kept.length - 1];
    if (end.line > last.line && end.top >= last.top) kept.push(end);
    return kept;
}

/**
 * Interpolates `value` on the `from` side of the anchors to the `to` side; clamped to the first and the last anchor.
 * @param {Anchor[]} anchors
 * @param {number} value
 * @param {'line'|'top'} from
 * @param {'line'|'top'} to
 */
function interpolate(anchors, value, from, to) {
    if (!anchors.length) return 0;
    if (value <= anchors[0][from]) return anchors[0][to];
    for (let i = 1; i < anchors.length; i++) {
        const a = anchors[i - 1], b = anchors[i];
        if (value <= b[from]) {
            const span = b[from] - a[from];
            return span > 0 ? a[to] + (value - a[from]) / span * (b[to] - a[to]) : a[to];
        }
    }
    return anchors[anchors.length - 1][to];
}

/**
 * The scroll top of the result that shows a line of the source at its top.
 * @param {Anchor[]} anchors  of anchorsOf
 * @param {number} line  0-based, fractional
 */
export const resultTopForLine = (anchors, line) => interpolate(anchors, line, 'line', 'top');

/**
 * The line of the source (0-based, fractional) at the top of the result scrolled to `top`.
 * @param {Anchor[]} anchors  of anchorsOf
 * @param {number} top
 */
export const lineForResultTop = (anchors, top) => interpolate(anchors, top, 'top', 'line');

/**
 * The line of a CodeMirror editor (0-based, fractional) at the top of its scroll.
 * @param {import('@codemirror/view').EditorView} view
 */
export function editorTopLine(view) {
    const top = view.scrollDOM.scrollTop - view.documentPadding.top;
    if (top <= 0) return 0;
    const block = view.lineBlockAtHeight(top);
    const line = view.state.doc.lineAt(block.from).number - 1;
    return line + (block.height > 0 ? Math.min(Math.max((top - block.top) / block.height, 0), 1) : 0);
}

/**
 * The scroll top of a CodeMirror editor that shows a line (0-based, fractional) at its top.
 * @param {import('@codemirror/view').EditorView} view
 * @param {number} line
 */
export function editorTopForLine(view, line) {
    const doc = view.state.doc;
    const whole = Math.min(Math.max(Math.floor(line), 0), doc.lines - 1);
    const block = view.lineBlockAt(doc.line(whole + 1).from);
    const fraction = Math.min(Math.max(line - whole, 0), 1);
    return Math.max(block.top + fraction * block.height + view.documentPadding.top, 0);
}

/**
 * Keeps two scrolling elements together. Scrolling one moves the other to `follow(...)`; the
 * scroll event that move causes is recognised by the position it was moved to and goes no further,
 * so the sides never chase each other.
 * @param {{
 *   source: HTMLElement, result: HTMLElement,
 *   resultTopFor: () => number, sourceTopFor: () => number,
 *   enabled: () => boolean
 * }} options
 *   resultTopFor: where the result goes for the source's position now; sourceTopFor: the other way;
 *   enabled: whether the sides follow each other now (both shown)
 * @returns {{ syncResult: () => void, syncSource: () => void, dispose: () => void }}
 *   syncResult: move the result to the source (after a render or a resize); dispose: stop
 */
export function linkScroll({ source, result, resultTopFor, sourceTopFor, enabled }) {
    /** The position each side was moved to, until its scroll event comes */
    const moved = new Map();
    /** @param {HTMLElement} el @param {number} top */
    const moveTo = (el, top) => {
        const target = Math.round(top);
        if (Math.abs(el.scrollTop - target) < 1) return;
        el.scrollTop = target;
        // What the element took (it may stop at its end)
        moved.set(el, el.scrollTop);
    };
    /** @param {HTMLElement} el */
    const ownMove = el => {
        if (!moved.has(el)) return false;
        const expected = moved.get(el);
        moved.delete(el);
        return Math.abs(el.scrollTop - expected) < 1;
    };
    const syncResult = () => { if (enabled()) moveTo(result, resultTopFor()); };
    const syncSource = () => { if (enabled()) moveTo(source, sourceTopFor()); };
    const onSource = () => { if (!ownMove(source)) syncResult(); };
    const onResult = () => { if (!ownMove(result)) syncSource(); };
    source.addEventListener('scroll', onSource, { passive: true });
    result.addEventListener('scroll', onResult, { passive: true });
    return {
        syncResult,
        syncSource,
        dispose() {
            source.removeEventListener('scroll', onSource);
            result.removeEventListener('scroll', onResult);
            moved.clear();
        }
    };
}
