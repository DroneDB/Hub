// @ts-check
/**
 * The detail of the bm3d 3D model viewer: how large an error on the screen a node of the model may
 * have before the viewer asks for the finer nodes below it. The viewer measures it in pixels, so a
 * smaller number draws a finer model and reads more data. These are the only places that hold the
 * labels of the choices and their error in pixels.
 */
import { PREF, prefChoice, prefOptions } from '@/libs/preferences';

/** @typedef {'high' | 'balanced' | 'saver'} DetailLevel */

/** The levels from the finest to the coarsest, which is the order of the keys. @type {Readonly<Record<DetailLevel, Readonly<{ label: string, targetErrorPixels: number }>>>} */
export const DETAIL_PRESETS = Object.freeze({
    high: Object.freeze({ label: 'High', targetErrorPixels: 0.5 }),
    balanced: Object.freeze({ label: 'Balanced', targetErrorPixels: 1 }),
    saver: Object.freeze({ label: 'Data saver', targetErrorPixels: 2 })
});

/** The levels in the order of the presets: the finest first. */
const LEVELS = /** @type {DetailLevel[]} */ (Object.keys(DETAIL_PRESETS));

/** The choices of the detail select in Preferences, in the order of the preference values. */
export const DETAIL_CHOICES = prefOptions(PREF.MODEL_DETAIL, Object.fromEntries(Object.entries(DETAIL_PRESETS).map(([level, { label }]) => [level, label])));

/**
 * The level a stored choice stands for: a value that is not a choice is read as the default.
 * @param {unknown} value
 * @returns {DetailLevel}
 */
export function detailLevelOf(value) {
    return /** @type {DetailLevel} */ (prefChoice(PREF.MODEL_DETAIL, value));
}

/**
 * The error on the screen, in pixels, that a stored choice stands for: a value that is not a
 * choice is read as the default.
 * @param {unknown} value
 * @returns {number}
 */
export function targetErrorOf(value) {
    return DETAIL_PRESETS[detailLevelOf(value)].targetErrorPixels;
}

/**
 * The next coarser level, which asks the device for less: High gives Balanced and Balanced gives
 * Data saver. The coarsest has none (null).
 * @param {DetailLevel} level
 * @returns {DetailLevel | null}
 */
export function lowerDetail(level) {
    return LEVELS[LEVELS.indexOf(level) + 1] ?? null;
}

/**
 * The coarser of two levels: the one that asks the device for less.
 * @param {DetailLevel} a
 * @param {DetailLevel} b
 * @returns {DetailLevel}
 */
export function coarserDetail(a, b) {
    return LEVELS.indexOf(a) > LEVELS.indexOf(b) ? a : b;
}
