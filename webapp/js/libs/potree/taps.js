// @ts-check
/**
 * The taps on the view of the point cloud viewer: a press of one pointer (a finger, a pen or a mouse button) released
 * where it was pressed. A press that moves the view (a drag, a second finger for a pinch) is no tap. Potree's input
 * handler calls preventDefault() on touchstart, so a finger sends the viewer no click: the pointer events are the ones
 * that tell a tap, seen in the capture of the document before Potree's handlers.
 */

/** A pointer released this far (CSS px) or less from where it was pressed is a tap; more is a drag of the view. */
export const TAP_MAX_MOVE_PX = 10;

/**
 * Calls `onTap` with the release of every tap on the canvas.
 * @param {object} ctx
 * @param {HTMLElement} ctx.canvas  the view
 * @param {{ track: Function }} ctx.session  owner of the listeners (removed when the viewer closes)
 * @param {(event: PointerEvent) => void} ctx.onTap
 * @param {() => boolean} [ctx.ignore]  a press while this holds is no tap (a press that places a point of a measure: its
 *   release may end the measure before onTap would hear it)
 */
export function trackTaps({ canvas, session, onTap, ignore = () => false }) {
    const doc = canvas.ownerDocument ?? document;
    /** The pointers pressed on the canvas, by id */
    const down = /** @type {Map<number, { clientX: number, clientY: number }>} */ (new Map());
    // Whether the gesture of the pointers down is still one tap
    let tap = false;
    /** @param {PointerEvent} e */
    const moved = e => {
        const start = down.get(e.pointerId);
        return !!start && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > TAP_MAX_MOVE_PX;
    };
    session.track(doc, 'pointerdown', (/** @type {PointerEvent} */ e) => {
        if (e.target !== canvas || (e.pointerType === 'mouse' && e.button !== 0)) return;
        // A second pointer: a pinch or a pan of the view
        tap = down.size === 0 && !ignore();
        down.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
    }, true);
    session.track(doc, 'pointermove', (/** @type {PointerEvent} */ e) => { if (tap && moved(e)) tap = false; }, true);
    session.track(doc, 'pointerup', (/** @type {PointerEvent} */ e) => {
        if (!down.has(e.pointerId)) return;
        const isTap = tap && !moved(e) && down.size === 1 && e.target === canvas;
        down.delete(e.pointerId);
        if (isTap) {
            tap = false;
            onTap(e);
        }
    }, true);
    session.track(doc, 'pointercancel', (/** @type {PointerEvent} */ e) => {
        down.delete(e.pointerId);
        tap = false;
    }, true);
}
