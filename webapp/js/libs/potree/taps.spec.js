/**
 * A tap on the view: one pointer released where it was pressed. A drag of the view, a pinch, a cancelled touch, a
 * press off the view, another mouse button, or a press while `ignore` holds is none.
 */
import { describe, it, expect, vi } from 'vitest';
import { trackTaps, TAP_MAX_MOVE_PX } from './taps';

function setup(ignore) {
    const canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    const listeners = new Map();
    const session = { track: vi.fn((target, type, fn, capture) => { listeners.set(type, { target, fn, capture }); }) };
    const onTap = vi.fn();
    trackTaps({ canvas, session, onTap, ...(ignore ? { ignore } : {}) });
    const send = (type, { id = 1, x = 100, y = 100, target = canvas, pointerType = 'touch', button = 0 } = {}) => {
        const event = new MouseEvent(type, { clientX: x, clientY: y, button });
        Object.defineProperties(event, { target: { value: target }, pointerId: { value: id }, pointerType: { value: pointerType } });
        listeners.get(type).fn(event);
        return event;
    };
    return { canvas, listeners, onTap, send };
}

describe('trackTaps', () => {
    it('hears the pointers in the capture of the document, before the handlers of the view', () => {
        const { canvas, listeners } = setup();
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
            expect(listeners.get(type)).toMatchObject({ target: canvas.ownerDocument, capture: true });
        }
    });

    it('calls onTap with the release of a press that did not move, from a finger or a mouse', () => {
        const { onTap, send } = setup();
        send('pointerdown');
        send('pointermove', { x: 100 + TAP_MAX_MOVE_PX });
        const up = send('pointerup', { x: 100 + TAP_MAX_MOVE_PX });
        expect(onTap).toHaveBeenCalledWith(up);
        send('pointerdown', { pointerType: 'mouse' });
        send('pointerup', { pointerType: 'mouse' });
        expect(onTap).toHaveBeenCalledTimes(2);
    });

    it('takes no drag of the view, no pinch, no cancelled touch and no right button for a tap', () => {
        const { onTap, send, canvas } = setup();
        send('pointerdown');
        send('pointermove', { x: 100 + TAP_MAX_MOVE_PX + 1 });
        send('pointerup', { x: 100 });
        // A second finger: the gesture is a pinch, whichever finger leaves last
        send('pointerdown', { id: 1 });
        send('pointerdown', { id: 2 });
        send('pointerup', { id: 2 });
        send('pointerup', { id: 1 });
        send('pointerdown');
        send('pointercancel');
        send('pointerup');
        send('pointerdown', { pointerType: 'mouse', button: 2 });
        send('pointerup', { pointerType: 'mouse', button: 2 });
        // A press off the view (a button over it)
        const button = document.createElement('button');
        send('pointerdown', { target: button });
        send('pointerup', { target: canvas });
        expect(onTap).not.toHaveBeenCalled();
    });

    it('takes no press for a tap while ignore holds at the press', () => {
        let drawing = true;
        const { onTap, send } = setup(() => drawing);
        send('pointerdown');
        drawing = false;
        send('pointerup');
        expect(onTap).not.toHaveBeenCalled();
        send('pointerdown');
        send('pointerup');
        expect(onTap).toHaveBeenCalledTimes(1);
    });
});
