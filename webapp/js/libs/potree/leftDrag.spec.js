import { describe, it, expect, beforeEach } from 'vitest';
import { followLeftDrag } from './leftDrag';

const LEFT = 1;
const RIGHT = 2;
const MIDDLE = 4;

/** The orbit controls of Potree: a dispatcher whose drag listener reads the button of the drag. */
function makeViewer() {
    const seen = [];
    const controls = {
        _listeners: { drag: [e => { seen.push(e.drag.mouse); e.drag.startHandled = true; }] },
        addEventListener(type, fn) { this._listeners[type].push(fn); },
        removeEventListener(type, fn) { this._listeners[type].splice(this._listeners[type].indexOf(fn), 1); }
    };
    const domElement = document.createElement('canvas');
    return { viewer: { orbitControls: controls, renderer: { domElement } }, controls, domElement, seen };
}

describe('the mouse buttons of the point cloud viewer', () => {
    let preference;
    let parts;
    beforeEach(() => {
        preference = 'rotate';
        parts = makeViewer();
        followLeftDrag(parts.viewer, { track: (target, type, fn, options) => target.addEventListener(type, fn, options) }, () => preference);
    });

    /** What the controls take a drag for, which starts with a press of the mouse or with a finger. */
    function drag(mouse, { ctrlKey = false, touch = false } = {}) {
        parts.domElement.dispatchEvent(touch ? new Event('touchstart') : new MouseEvent('mousedown', { ctrlKey }));
        const e = { drag: { mouse } };
        parts.controls._listeners.drag.forEach(fn => fn(e));
        // The other listeners of the input see the button that was pressed, and what the controls noted on the drag
        expect(e.drag).toEqual({ mouse, startHandled: true });
        return parts.seen.pop();
    }

    // Potree rotates on LEFT and pans on RIGHT
    it.each([
        ['rotate', { left: LEFT, ctrlLeft: RIGHT, right: RIGHT, middle: MIDDLE, finger: LEFT }],
        ['pan', { left: RIGHT, ctrlLeft: LEFT, right: LEFT, middle: MIDDLE, finger: LEFT }]
    ])('left drag set to "%s"', (leftDrag, expected) => {
        preference = leftDrag;
        expect({
            left: drag(LEFT), ctrlLeft: drag(LEFT, { ctrlKey: true }), right: drag(RIGHT), middle: drag(MIDDLE), finger: drag(LEFT, { touch: true })
        }).toEqual(expected);
    });
});
