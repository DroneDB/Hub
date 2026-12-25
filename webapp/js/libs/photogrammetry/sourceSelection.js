// @ts-check
/**
 * What a photogrammetry run takes from the dataset, as the ticks of its window make it: `paths` (files and folders,
 * '' is the root) and `exclude` (what was unticked in them). For each file the nearest listed ancestor, or the file
 * itself, decides. Paths match on "/" boundaries, case-sensitive. A path is never in both lists, which the Registry
 * refuses.
 */
import ddb from 'ddb';

/**
 * @typedef {object} Selection
 * @property {string[]} sources  what the user started from
 * @property {string[]} paths
 * @property {string[]} exclude
 * @property {string[]} ticked  what the user ticked by hand
 * @typedef {'on'|'off'|'partial'} TickState
 */

/** A dataset path with "/" separators and none at its ends. @param {string|null|undefined} path */
export const normalizePath = path => String(path ?? '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

/** Whether `path` is inside `folder` (not the folder itself). @param {string} path @param {string} folder */
export const isUnder = (path, folder) => path !== folder && (folder === '' || path.startsWith(`${folder}/`));

const within = (/** @type {string} */ path, /** @type {string} */ folder) => path === folder || isUnder(path, folder);

const parentOf = (/** @type {string} */ path) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** Whether one of the folders above the path is in the set (thousands of paths: a lookup for each folder, not a search). */
export const isHeld = (/** @type {Set<string>} */ folders, /** @type {string} */ path) => {
    for (let at = path; at !== '';) {
        at = parentOf(at);
        if (folders.has(at)) return true;
    }
    return false;
};

/** The paths without repetitions and without those that another one holds, sorted. @param {string[]} paths */
function topmost(paths) {
    const unique = new Set(paths);
    return [...unique].filter(path => !isHeld(unique, path)).sort();
}

/** The source paths of the selected entries of the explorer: the dataset itself is ''. @param {any[]} files */
export const sourcePathsOf = files => topmost(files.map(f => (ddb.entry.isDatasetRoot(f.entry) ? '' : f.entry.path)));

/** @param {string[]} sources  @returns {Selection} */
export function createSelection(sources) {
    const paths = topmost(sources);
    return { sources: paths, paths: [...paths], exclude: [], ticked: [] };
}

/**
 * Whether the nearest listed ancestor of the path, or the path itself, sends it.
 * @param {{ paths: string[], exclude: string[] }} selection @param {string} path
 */
export function isSent({ paths, exclude }, path) {
    for (let at = path; ; at = parentOf(at)) {
        if (paths.includes(at)) return true;
        if (exclude.includes(at) || at === '') return false;
    }
}

/**
 * The tick of a row: partial when something inside it is decided the other way.
 * @param {{ paths: string[], exclude: string[] }} selection @param {string} path @returns {TickState}
 */
export function tickStateOf(selection, path) {
    const on = isSent(selection, path);
    if ((on ? selection.exclude : selection.paths).some(other => isUnder(other, path))) return 'partial';
    return on ? 'on' : 'off';
}

/**
 * The selection with a row and everything in it ticked or unticked. A tick inside the output folder that withOutput
 * leaves out ends that rule, so the selection itself then leaves out the rest of the folder.
 * @param {Selection} selection @param {string} path @param {boolean} on @param {string|null} [outputFolder]
 * @returns {Selection}
 */
export function setTick(selection, path, on, outputFolder) {
    const output = outputLeftOut(selection, outputFolder);
    const exclude = output && isUnder(path, output) ? [...selection.exclude, output] : selection.exclude;
    const others = (/** @type {string[]} */ list) => list.filter(other => !within(other, path));
    const next = { ...selection, paths: others(selection.paths), exclude: others(exclude), ticked: others(selection.ticked) };
    if (on) next.ticked.push(path);
    if (isSent(next, path) !== on) (on ? next.paths : next.exclude).push(path);
    return next;
}

/**
 * The tick of the whole source: every path the user started from.
 * @param {string[]} sources @param {{ paths: string[], exclude: string[] }} selection @returns {TickState}
 */
export function sourceTickOf(sources, { paths, exclude }) {
    if (!paths.length) return 'off';
    const listed = new Set(paths);
    return !exclude.length && sources.every(path => listed.has(path)) ? 'on' : 'partial';
}

/** The selection with the whole source ticked or unticked. @param {Selection} selection @param {boolean} on @returns {Selection} */
export function setSourceTick({ sources }, on) {
    const paths = on ? sources : [];
    return { sources, paths: [...paths], exclude: [], ticked: [...paths] };
}

/**
 * The selection with what the Registry proposes to leave out. It may propose a source itself, which then leaves the
 * paths.
 * @param {Selection} selection @param {string[]} exclude @returns {Selection}
 */
export function withDefaults(selection, exclude) {
    const listed = new Set(selection.paths);
    const left = new Set(exclude.filter(path => listed.has(path)));
    const stays = (/** @type {string} */ path) => !left.has(path) && !isHeld(left, path);
    return { ...selection, paths: selection.paths.filter(stays), exclude: exclude.filter(stays) };
}

/**
 * The output folder of the run when it is left out: it is inside the source and the user chose nothing in it (as a
 * source, or with a tick on it or around it), so a second run does not read the first one. Else ''.
 * @param {Selection} selection @param {string|null|undefined} outputFolder
 */
function outputLeftOut(selection, outputFolder) {
    const output = normalizePath(outputFolder);
    const leftOut = !!output
        && !selection.sources.some(path => within(path, output))
        && !selection.ticked.some(path => within(path, output) || isUnder(output, path))
        && selection.paths.some(path => isUnder(output, path))
        && isSent(selection, output);
    return leftOut ? output : '';
}

/**
 * What is sent: the selection without the output folder of the run, when that is left out (`output`, else '').
 * @param {Selection} selection @param {string|null|undefined} outputFolder
 * @returns {{ paths: string[], exclude: string[], output: string }}
 */
export function withOutput(selection, outputFolder) {
    const output = outputLeftOut(selection, outputFolder);
    const exclude = output ? [...selection.exclude.filter(path => !within(path, output)), output] : [...selection.exclude];
    return { paths: [...selection.paths].sort(), exclude: exclude.sort(), output };
}

/**
 * Whether a folder that is left out is in the dataset, as far as the items the Registry listed tell: one of them is the
 * folder, or holds it and is not sent whole. The output folder of a first run is not there yet.
 * @param {string} folder @param {{ path: string, state: string }[]} items
 */
export const isListed = (folder, items) => items.some(({ path, state }) =>
    path === folder || (isUnder(folder, path) && (state === 'partial' || state === 'excluded')));
