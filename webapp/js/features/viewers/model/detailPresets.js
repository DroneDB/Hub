// @ts-check
/**
 * The detail of the bm3d 3D model viewer: how large an error on the screen a node of the model may
 * have before the viewer asks for the finer nodes below it. The viewer measures it in pixels, so a
 * smaller number draws a finer model and reads more data. These are the only places that hold the
 * labels of the choices and their error in pixels.
 */
import { PREF, prefChoice, prefOptions } from '@/libs/preferences';

/** @typedef {'high' | 'balanced' | 'saver'} DetailLevel */

/** @type {Readonly<Record<DetailLevel, Readonly<{ label: string, targetErrorPixels: number }>>>} */
export const DETAIL_PRESETS = Object.freeze({
    high: Object.freeze({ label: 'High', targetErrorPixels: 0.5 }),
    balanced: Object.freeze({ label: 'Balanced', targetErrorPixels: 1 }),
    saver: Object.freeze({ label: 'Data saver', targetErrorPixels: 2 })
});

/** The choices of the detail select in Preferences, in the order of the preference values. */
export const DETAIL_CHOICES = prefOptions(PREF.MODEL_DETAIL, Object.fromEntries(Object.entries(DETAIL_PRESETS).map(([level, { label }]) => [level, label])));

/**
 * The error on the screen, in pixels, that a stored choice stands for: a value that is not a
 * choice is read as the default.
 * @param {unknown} value
 * @returns {number}
 */
export function targetErrorOf(value) {
    return DETAIL_PRESETS[/** @type {DetailLevel} */ (prefChoice(PREF.MODEL_DETAIL, value))].targetErrorPixels;
}
