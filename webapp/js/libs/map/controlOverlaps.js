// @ts-check
/**
 * Checks the controls of a map page against one another: every control of the map (its buttons, links, fields, the
 * divider of a split) that is shown, where it is on the screen, which of them share some area, and which of them would
 * not take a click at their centre (what the browser finds there, document.elementFromPoint, is not the control or in
 * it): one hidden under another control, under a popup, or clipped away by a box that scrolls (a rail of tools whose
 * last button is past its end). For the specs of the map layouts and for a check of a page in a real browser; it reads
 * the page and changes nothing.
 *
 * The popups and labels of the features of a map (the OpenLayers overlays, `.ol-overlay-container`) are not controls:
 * they are placed off the controls (overlayPlacement.js), so one that covers a control is found on the control.
 */

/** What a user can press or move in a map */
export const MAP_PAGE_CONTROL_SELECTOR = [
    'button', 'a[href]', 'input:not([type="hidden"])', 'select', 'textarea',
    '[role="button"]', '[role="slider"]', '[role="separator"][tabindex]'
].join(', ');

/** The overlays of the features of a map (popups, labels): placed off the controls, not controls themselves */
const FEATURE_OVERLAY_SELECTOR = '.ol-overlay-container';

/** @typedef {{ left: number, top: number, right: number, bottom: number }} ScreenBox  a box in the pixels of the window */

/**
 * @typedef {{ element: Element, name: string, box: ScreenBox, shown: ScreenBox | null }} MapPageControl  `box` where the
 *   control is, `shown` the part of it on the screen (null: none, it is clipped away)
 */

/**
 * @typedef {{
 *   controls: MapPageControl[],
 *   overlaps: { a: string, b: string, area: number }[],
 *   blocked: { name: string, by: string, clipped: boolean }[]
 * }} ControlOverlapReport  `overlaps` the pairs of controls whose shown parts share some area (`area` in px²); `blocked`
 *   the controls that do not take a click at their centre, with what is there instead (`by`; the control itself for
 *   one whose centre shows), and whether the control is clipped (some or all of it cut off by the window or by a box
 *   that scrolls or clips it: a button past the end of a rail of tools)
 */

/**
 * How a control is named in a report: its label, else its title, else its text.
 * @param {Element} element
 * @returns {string}
 */
export function controlName(element) {
    const label = element.getAttribute('aria-label') || element.getAttribute('title') || element.textContent || '';
    const name = label.trim().replace(/\s+/g, ' ');
    return name || element.tagName.toLowerCase() + (element.className ? '.' + String(element.className).trim().split(/\s+/)[0] : '');
}

/**
 * Whether an element is drawn: it has a box and neither it nor what holds it is hidden.
 * @param {Element} element
 */
function isDrawn(element) {
    if (!element.getClientRects().length) return false;
    const style = getComputedStyle(element);
    if (style.visibility === 'hidden' || style.display === 'none') return false;
    for (let e = /** @type {Element | null} */ (element); e; e = e.parentElement) {
        if (parseFloat(getComputedStyle(e).opacity) === 0) return false;
    }
    return true;
}

/**
 * The box of an element as getBoundingClientRect gives it.
 * @param {Element} element
 * @returns {ScreenBox}
 */
function screenBoxOf(element) {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return { left, top, right, bottom };
}

/**
 * The part of an element that is on the screen: its box less what is past the window and out of each box around it that
 * clips what it holds (overflow other than visible: a rail that scrolls, a page that scrolls). Null when nothing is left.
 * @param {Element} element
 * @returns {ScreenBox | null}
 */
export function shownBox(element) {
    const box = screenBoxOf(element);
    let { left, top, right, bottom } = box;
    left = Math.max(left, 0);
    top = Math.max(top, 0);
    right = Math.min(right, window.innerWidth);
    bottom = Math.min(bottom, window.innerHeight);
    for (let e = element.parentElement; e && e !== document.documentElement; e = e.parentElement) {
        const style = getComputedStyle(e);
        const clipsX = style.overflowX !== 'visible';
        const clipsY = style.overflowY !== 'visible';
        if (!clipsX && !clipsY) continue;
        const port = e.getBoundingClientRect();
        // An element without a box of its own (display: contents) clips nothing
        if (!(port.width > 0) || !(port.height > 0)) continue;
        const innerLeft = port.left + e.clientLeft;
        const innerTop = port.top + e.clientTop;
        if (clipsX) {
            left = Math.max(left, innerLeft);
            right = Math.min(right, innerLeft + (e.clientWidth || port.width));
        }
        if (clipsY) {
            top = Math.max(top, innerTop);
            bottom = Math.min(bottom, innerTop + (e.clientHeight || port.height));
        }
    }
    return right > left && bottom > top ? { left, top, right, bottom } : null;
}

/**
 * The controls of a map page that are drawn, inside `root` (the page, or the `.map-container` of one map), the
 * innermost only: a control inside another (a button in a group that is a button too) is checked as itself.
 * @param {ParentNode} root
 * @returns {MapPageControl[]}
 */
export function mapPageControls(root) {
    const found = [...root.querySelectorAll(MAP_PAGE_CONTROL_SELECTOR)]
        .filter(element => !element.closest(FEATURE_OVERLAY_SELECTOR) && isDrawn(element));
    return found
        .filter(element => !found.some(other => other !== element && element.contains(other)))
        .map(element => ({ element, name: controlName(element), box: screenBoxOf(element), shown: shownBox(element) }));
}

/** Whether the part of a control on the screen is all of it (to a pixel: boxes in fractions of a pixel round) */
const isWhole = (/** @type {ScreenBox} */ shown, /** @type {ScreenBox} */ box) =>
    shown.left - box.left < 1 && shown.top - box.top < 1 && box.right - shown.right < 1 && box.bottom - shown.bottom < 1;

/** The area two boxes share, in px² (0 when they only touch). */
const sharedArea = (/** @type {ScreenBox} */ a, /** @type {ScreenBox} */ b) =>
    Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/**
 * Walks the controls of a map page (mapPageControls) and reports those that cover one another and those that a user
 * cannot press as they are: not whole on the screen, or with something else at their centre.
 * @param {ParentNode} root  the page, or the `.map-container` of one map
 * @param {{ elementFromPoint?: (x: number, y: number) => Element | null, minArea?: number }} [options]  `elementFromPoint`
 *   the browser's hit test (document.elementFromPoint by default); `minArea` the least shared area, in px², that counts
 *   as an overlap (1 by default: a box that rounds into its neighbour is no overlap)
 * @returns {ControlOverlapReport}
 */
export function controlOverlaps(root, { elementFromPoint = (x, y) => document.elementFromPoint(x, y), minArea = 1 } = {}) {
    const controls = mapPageControls(root);
    /** @type {ControlOverlapReport['overlaps']} */
    const overlaps = [];
    for (let i = 0; i < controls.length; i++) {
        for (let j = i + 1; j < controls.length; j++) {
            const a = controls[i].shown;
            const b = controls[j].shown;
            if (!a || !b) continue;
            const area = sharedArea(a, b);
            if (area >= minArea) overlaps.push({ a: controls[i].name, b: controls[j].name, area: Math.round(area) });
        }
    }
    /** @type {ControlOverlapReport['blocked']} */
    const blocked = [];
    for (const { element, name, box, shown } of controls) {
        // A user sees the whole control or what is at its centre instead: one cut by a box that clips it is not whole
        const whole = !!shown && isWhole(shown, box);
        const hit = elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
        if (whole && hit && (hit === element || element.contains(hit))) continue;
        const owner = hit?.closest?.(MAP_PAGE_CONTROL_SELECTOR) ?? hit;
        blocked.push({ name, by: owner ? controlName(owner) : 'nothing', clipped: !whole });
    }
    return { controls, overlaps, blocked };
}
