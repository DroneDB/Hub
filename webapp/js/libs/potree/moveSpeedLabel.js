// @ts-check
/**
 * The speed of the camera in the Navigation section of Potree's menu, written as the other numbers of the Hub: in the
 * browser's locale with one decimal ("305,0" in it-IT). Potree 1.8 writes it with toFixed(1), the en-US form in every
 * locale, when its menu is built and each time the speed changes. The vendored file stays as it is: this writes the
 * label again after Potree, on the same event, and once when the menu is there.
 */
import { formatNumber } from '@/libs/format';

/** The id of the label of the speed in Potree's menu */
export const MOVE_SPEED_LABEL = 'lblMoveSpeed';

/**
 * The text of a speed of the camera (the units of the cloud per second), one decimal.
 * @param {number} speed
 */
export const moveSpeedText = speed => formatNumber(speed, 1);

/**
 * Writes the speed label of Potree's menu in the locale, now and after each change of the speed (after Potree's own
 * listener, which the menu registered first).
 * @param {{ getMoveSpeed: () => number, addEventListener: Function, removeEventListener: Function }} viewer
 * @param {ParentNode | null | undefined} root  the element Potree built its menu in
 * @returns {() => void}  stops writing it
 */
export function localiseMoveSpeed(viewer, root) {
    const write = () => {
        const label = root?.querySelector(`#${MOVE_SPEED_LABEL}`);
        if (label) label.textContent = moveSpeedText(viewer.getMoveSpeed());
    };
    viewer.addEventListener('move_speed_changed', write);
    write();
    return () => viewer.removeEventListener('move_speed_changed', write);
}
