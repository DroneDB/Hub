// @ts-check
/**
 * `v-reason-tooltip="text"`: the tooltip of an action that is off, which says why (ActionButton, DisabledReason).
 * The `title` of the browser comes late, never for the keyboard and never on a touch screen, and a disabled
 * action is where the text is needed. This one shows
 *   - under the pointer of a mouse or a pen, after a short delay;
 *   - on keyboard focus, at once;
 *   - on a click or a tap, which would otherwise do nothing.
 * It goes when the pointer or the focus leaves, on Escape and on a press elsewhere. The pointer can move onto it
 * (WCAG 1.4.13). One shows at a time. An empty text shows nothing: the element then keeps its `title`, if it has one.
 *
 * It is for the eye only (aria-hidden): the element gives the reason to screen readers with aria-describedby.
 */
import { ListenerBag } from '@/libs/listenerBag';

/** Long enough not to flash while the pointer crosses a toolbar, shorter than the browser's title. */
export const SHOW_DELAY_MS = 250;
/** The time the pointer has to move from the element onto the tooltip. */
export const HIDE_DELAY_MS = 120;
// Between the element and its tooltip, and between the tooltip and the edge of the window
const GAP_PX = 4;
const MARGIN_PX = 4;

/**
 * @typedef {{ left: number, top: number, width: number, height: number }} Box
 * @typedef {{ bag: ListenerBag, text: string }} Bound
 */

/** @type {WeakMap<HTMLElement, Bound>} */
const bound = new WeakMap();
/** The tooltip on show. @type {{ el: HTMLElement, box: HTMLElement, bag: ListenerBag } | null} */
let shown = null;
/** @type {ReturnType<typeof setTimeout> | undefined} the pending show or hide */
let timer;

/**
 * Where the tooltip goes, in the window: centred under the element, above it when there is no room below,
 * and never past an edge.
 * @param {Box} anchor @param {{ width: number, height: number }} size @param {{ width: number, height: number }} view
 * @returns {{ left: number, top: number }}
 */
export function tooltipPosition(anchor, size, view) {
    const centred = anchor.left + (anchor.width - size.width) / 2;
    const left = Math.max(MARGIN_PX, Math.min(centred, view.width - size.width - MARGIN_PX));
    const below = anchor.top + anchor.height + GAP_PX;
    const above = anchor.top - GAP_PX - size.height;
    const fitsBelow = below + size.height <= view.height - MARGIN_PX;
    return { left, top: fitsBelow || above < MARGIN_PX ? below : above };
}

function place() {
    if (!shown) return;
    const { left, top } = tooltipPosition(shown.el.getBoundingClientRect(), shown.box.getBoundingClientRect(),
        { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight });
    shown.box.style.left = `${left}px`;
    shown.box.style.top = `${top}px`;
}

function hide() {
    clearTimeout(timer);
    if (!shown) return;
    const { el, box, bag } = shown;
    shown = null;
    bag.dispose();
    box.remove();
    el.removeAttribute('data-owns-escape');
}

function hideSoon() {
    clearTimeout(timer);
    timer = setTimeout(hide, HIDE_DELAY_MS);
}

const hasKeyboardFocus = (/** @type {HTMLElement} */ el) => el.matches(':focus-visible');

/** @param {HTMLElement} el */
function show(el) {
    clearTimeout(timer);
    const text = bound.get(el)?.text;
    if (!text || shown?.el === el) return;
    hide();

    const box = document.createElement('div');
    box.className = 'ddb-tooltip ddb-tooltip--dark ddb-tooltip--reason';
    box.setAttribute('aria-hidden', 'true');
    box.textContent = text;
    // Only what is inside the full screen element is drawn
    const full = document.fullscreenElement;
    (full?.contains(el) ? full : document.body).append(box);
    // Escape takes the tooltip away first, not the dialog around the element (composables/useOverlay.js)
    el.setAttribute('data-owns-escape', '');

    const bag = new ListenerBag();
    shown = { el, box, bag };
    bag.add(box, 'pointerenter', () => clearTimeout(timer));
    bag.add(box, 'pointerleave', hideSoon);
    bag.add(document, 'keydown', (/** @type {KeyboardEvent} */ e) => {
        if (e.key !== 'Escape') return;
        if (e.target === el) e.stopPropagation();
        hide();
    }, { capture: true });
    bag.add(document, 'pointerdown', (/** @type {PointerEvent} */ e) => {
        const at = /** @type {Node} */ (e.target);
        if (!el.contains(at) && !box.contains(at)) hide();
    }, { capture: true });
    // The focus can scroll its element into view: the tooltip follows it. Any other scroll takes it away
    bag.add(window, 'scroll', () => (hasKeyboardFocus(el) ? place() : hide()), { capture: true, passive: true });
    bag.add(window, 'resize', place);
    place();
}

/** @param {HTMLElement} el */
function bind(el) {
    const bag = new ListenerBag();
    // A finger has no hover: its tap is the click below
    bag.add(el, 'pointerenter', (/** @type {PointerEvent} */ e) => {
        if (e.pointerType === 'touch' || !bound.get(el)?.text) return;
        clearTimeout(timer);
        // From one tooltip to the next (along a toolbar) there is no second wait
        if (shown) show(el);
        else timer = setTimeout(() => show(el), SHOW_DELAY_MS);
    });
    bag.add(el, 'pointerleave', (/** @type {PointerEvent} */ e) => {
        if (e.pointerType === 'touch') return;
        if (!shown) clearTimeout(timer);
        else if (shown.el === el && !hasKeyboardFocus(el)) hideSoon();
    });
    bag.add(el, 'focus', () => { if (hasKeyboardFocus(el)) show(el); });
    bag.add(el, 'blur', () => { if (shown?.el === el) hide(); });
    bag.add(el, 'click', () => show(el));
    return bag;
}

export const vReasonTooltip = {
    /** @param {HTMLElement} el @param {{ value?: string }} binding */
    mounted(el, { value }) {
        bound.set(el, { bag: bind(el), text: value ?? '' });
    },
    /** @param {HTMLElement} el @param {{ value?: string }} binding */
    updated(el, { value }) {
        const state = bound.get(el);
        if (!state || state.text === (value ?? '')) return;
        state.text = value ?? '';
        if (shown?.el !== el) return;
        if (!state.text) return hide();
        shown.box.textContent = state.text;
        place();
    },
    /** @param {HTMLElement} el */
    beforeUnmount(el) {
        if (shown?.el === el) hide();
        bound.get(el)?.bag.dispose();
        bound.delete(el);
    }
};
