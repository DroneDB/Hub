// @ts-check
/**
 * What a drag with each mouse button does in the 3D viewers (point cloud, 3D model, splat and 3D viewer), as the user
 * prefers it (PREF.VIEWER_LEFT_DRAG): the left button rotates and the right one pans ('rotate'), or the other way round
 * ('pan', as in programs that move the ground with the left button). Ctrl + left drag is always what the right button
 * does, for a device with one button. One finger rotates whatever the preference is.
 */
import { PREF, prefOptions } from '@/libs/preferences';

/** The choices of the Preferences page. */
export const LEFT_DRAG_CHOICES = prefOptions(PREF.VIEWER_LEFT_DRAG, { rotate: 'Rotate', pan: 'Pan' });

/**
 * The actions of the mouse drags, by the names of the constrained orbit's buttons (constrainedOrbit.js).
 * @param {string} leftDrag  a value of PREF.VIEWER_LEFT_DRAG
 * @returns {{ left: 'orbit'|'pan', ctrlLeft: 'orbit'|'pan', right: 'orbit'|'pan' }}
 */
export function dragActions(leftDrag) {
    return leftDrag === 'pan'
        ? { left: 'pan', ctrlLeft: 'orbit', right: 'orbit' }
        : { left: 'orbit', ctrlLeft: 'pan', right: 'pan' };
}

/**
 * The first rows of the Controls help of a viewer (the gestures of ViewerShell).
 * @param {string} leftDrag
 */
export function dragGestures(leftDrag) {
    const pans = leftDrag === 'pan';
    return [
        { input: 'Left drag', action: pans ? 'Pan' : 'Rotate' },
        { input: 'Right drag or Ctrl + left drag', action: pans ? 'Rotate' : 'Pan' }
    ];
}

const ARCBALL_OPERATIONS = Object.freeze({ orbit: 'ROTATE', pan: 'PAN' });

/**
 * Sets the mouse drags of three.js ArcballControls. Read at every press, so it holds from the next drag on.
 * @param {{ setMouseAction: (operation: string, mouse: number, key?: string | null) => boolean }} arcball
 * @param {string} leftDrag
 */
export function setArcballDrag(arcball, leftDrag) {
    const { left, ctrlLeft, right } = dragActions(leftDrag);
    arcball.setMouseAction(ARCBALL_OPERATIONS[left], 0);
    arcball.setMouseAction(ARCBALL_OPERATIONS[ctrlLeft], 0, 'CTRL');
    arcball.setMouseAction(ARCBALL_OPERATIONS[right], 2);
}
