// @ts-check
/**
 * What the row of a map layer that is not drawn says (the layer panel, the label of a split band): one rule, so the
 * places that show a placeholder say the same. A layer whose file is built follows its build live; any other placeholder
 * says why it is not drawn, as it was resolved (libs/map/georasterLayers makes the placeholders).
 *
 * No Vue state and no dependency on the dataset: the panel that shows the rows reads it without the code that resolves
 * them.
 */
import { BUILD_WORDS } from '@/libs/build/entryBuild';
import { formatNumber } from '@/libs/format';

/** The word of a build that runs (with its progress when it reports one). */
export const BUILDING_WORD = 'Building';

/** The words of a build that failed. */
export const BUILD_FAILED_WORDS = 'Build failed';

/**
 * @typedef {object} LayerPlaceholder
 * @property {string} path  the dataset path of the file
 * @property {'missing' | 'building' | 'unavailable'} [kind]  why it is not drawn: no such file, its file is being built, or it cannot be read
 * @property {string} [name]  the name of the file (a layer whose file is built)
 * @property {object | null} [footprint]  where a layer whose file is built lies (its polygon), which the map can zoom to
 * @property {string} text  why it is not drawn, with its path, as it was resolved
 * @property {string} [shortText]  the same with the name of the file
 * @property {() => string | null} [phase]  the state of the build of a layer whose file is built, read now
 *   (libs/build/entryBuild shownBuildState)
 * @property {() => number | null} [progress]  how far that build is (0-100), or null
 */

/**
 * What the placeholder says now. A layer whose file is built says where its build is, by its `phase` read now:
 * "Queued", "Building 40 %" (or "Building" while the build reports no progress), "Build failed", and only the file once
 * the build is over otherwise: it succeeded, and the layer is read again and drawn, so the words of the state it was
 * resolved in ("Queued") never stay. Any other placeholder says why it is not drawn, as it was resolved ("Missing").
 * @param {LayerPlaceholder} placeholder
 * @param {{ short?: boolean }} [options]  name the file by its name (the narrow label of a split band), not by its path
 * @returns {string}
 */
export function placeholderText(placeholder, { short = false } = {}) {
    const { phase, progress } = placeholder;
    if (typeof phase !== 'function') return short ? (placeholder.shortText ?? placeholder.text) : placeholder.text;
    const file = short ? (placeholder.name ?? placeholder.path.split('/').pop() ?? placeholder.path) : placeholder.path;
    const state = phase();
    let word = null;
    if (state === 'queued') word = BUILD_WORDS.queued;
    else if (state === 'failed') word = BUILD_FAILED_WORDS;
    else if (state === 'building') {
        const percent = typeof progress === 'function' ? progress() : null;
        word = percent == null ? BUILDING_WORD : `${BUILDING_WORD} ${formatNumber(percent, 0)} %`;
    }
    return word ? `${word}: ${file}` : file;
}
