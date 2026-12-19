// @ts-check
/**
 * The menu beside Save of the 3D viewers (OverlayMenu items): what deletes saved measurements, which is seldom wanted and
 * cannot be undone. The ones that cannot be shown come first: deleting them keeps the rest and turns Save on again.
 * @param {{ unplaced: boolean, saved: boolean, busy: boolean }} state  `unplaced`: there are saved measurements that cannot
 *   be shown and the user may save; `saved`: there are saved measurements and the user may delete; `busy`: the file is
 *   being written
 */
export function savedMeasurementActions({ unplaced, saved, busy }) {
    const action = (/** @type {string} */ key, /** @type {string} */ label, /** @type {string} */ icon) => ({ key, label, icon, danger: true, disabled: busy });
    return [
        ...(unplaced ? [action('delete-unplaced', 'Delete measurements not shown', 'fa-solid fa-eye-slash')] : []),
        ...(saved ? [action('delete-saved', 'Delete saved measurements', 'fa-solid fa-trash')] : [])
    ];
}
