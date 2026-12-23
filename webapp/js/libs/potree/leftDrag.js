// @ts-check
/**
 * The mouse buttons of Potree's orbit navigation, which rotates with the left one and pans with the right one, as the
 * user prefers them (libs/views/leftDrag.js). The vendored Potree files stay as they are: the listener of its orbit
 * controls sees the other button while it handles a drag that is to do the other thing. The navigation modes that the
 * user picks in the Potree menu (Earth, Fly) keep their own buttons.
 */
import { dragActions } from '@/libs/views/leftDrag';

// Potree's bits of the buttons of a drag
const LEFT = 0b0001;
const RIGHT = 0b0010;

/**
 * @param {any} viewer  the Potree viewer
 * @param {{ track: Function }} session  owner of the listeners (removed when the viewer closes)
 * @param {() => string} leftDrag  the preference, read at every drag
 */
export function followLeftDrag(viewer, session, leftDrag) {
    const controls = viewer.orbitControls;
    const surface = viewer.renderer.domElement;
    // How the drag under way started: Potree reports one finger as the left button, and says nothing of Ctrl
    let touch = false;
    let ctrl = false;
    session.track(surface, 'touchstart', () => { touch = true; }, { capture: true, passive: true });
    session.track(surface, 'mousedown', (/** @type {MouseEvent} */ e) => {
        touch = false;
        ctrl = e.ctrlKey || e.metaKey;
    }, { capture: true });

    const buttonFor = (/** @type {number} */ pressed) => {
        if (touch || (pressed !== LEFT && pressed !== RIGHT)) return pressed;
        const { left, ctrlLeft, right } = dragActions(leftDrag());
        const action = pressed === RIGHT ? right : ctrl ? ctrlLeft : left;
        return action === 'orbit' ? LEFT : RIGHT;
    };

    for (const listener of [...(controls._listeners?.drag ?? [])]) {
        controls.removeEventListener('drag', listener);
        controls.addEventListener('drag', (/** @type {any} */ e) => {
            // The drag is shared with the other listeners of the input: it has its own button again after this one
            const { drag } = e;
            const pressed = drag.mouse;
            drag.mouse = buttonFor(pressed);
            try {
                listener(e);
            } finally {
                drag.mouse = pressed;
            }
        });
    }
}
