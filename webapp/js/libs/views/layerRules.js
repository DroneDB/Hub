// @ts-check
/**
 * How a view's layers, split dividers, base file and elevation model change together. Every
 * layer change of the map viewer goes through these rules, so the bands always match the layers:
 *
 * - adding a layer puts it on top (index 0) and leaves the split as it is: off stays off, on
 *   stays on with equal bands for the new count (a view only starts split when it is opened
 *   from several files, see `startSplit`);
 * - removing a layer while split is on resets the bands to equal widths;
 * - removing down to one layer turns the split off and shows that layer;
 * - reordering and replacing a layer keep the band widths;
 * - the last layer stays, and so does a layer that would repeat another one;
 * - when the base file is removed or replaced, the base follows the layer that takes its place;
 * - the elevation model goes with its layer: it falls back to the default (null) when that
 *   layer is removed or replaced;
 * - the split takes at most MAX_SPLIT_LAYERS layers: it turns off when a layer would go over that, and cannot
 *   start above it;
 * - the split and the timeline are never on together: starting one turns the other off. The timeline needs two
 *   visible layers; its current stop is always a visible layer, and when that layer is hidden or removed the nearest
 *   earlier stop takes over (normalizeTimeline). A layer that is added or shown joins the stops and leaves the current
 *   stop as it is. A date goes with its layer: removed with it, dropped when another file takes its place.
 *
 * Each function returns a new state, or the same one when the change is refused; the input is
 * not changed.
 */
import { MAX_LAYERS, MAX_SPLIT_LAYERS, newLayer, splitFor, isRealDate, timelineStops } from './viewState';
import { normalizeTimeline, withoutTimeline } from './timelineStops';

/** @typedef {import('./viewState').ViewState} ViewState */
/** @typedef {import('./viewState').Layer} Layer */

/**
 * The state after a change of its layers: the bands match the layers (and the split is off over its limit), the
 * timeline is settled.
 * @param {ViewState} state
 * @param {Layer[]} layers
 * @param {Partial<ViewState>} [changes]  other fields that change with the layers
 * @returns {ViewState}
 */
function withLayers(state, layers, changes = {}) {
    const split = splitFor(layers.length, state.split.enabled && layers.length <= MAX_SPLIT_LAYERS);
    return normalizeTimeline({ ...state, ...changes, layers, split }, { previous: state });
}

/**
 * The elevation model, unless it is the layer at `path`, which is going away.
 * @param {ViewState} state @param {string} path
 */
function analysisWithout(state, path) {
    return state.analysis.target === path ? { target: null } : state.analysis;
}

/**
 * Puts a layer on top.
 * @param {ViewState} state @param {{ path: string, hash?: string }} file
 */
export function addLayer(state, { path, hash = '' }) {
    if (state.layers.length >= MAX_LAYERS || state.layers.some(l => l.path === path)) return state;
    return withLayers(state, [newLayer(path, { hash }), ...state.layers]);
}

/**
 * Takes a layer out; refused for the last one. The base file removed makes the first remaining
 * layer the base file.
 * @param {ViewState} state @param {number} index
 */
export function removeLayer(state, index) {
    if (state.layers.length <= 1 || index < 0 || index >= state.layers.length) return state;
    const removed = state.layers[index];
    let layers = state.layers.filter((_, i) => i !== index);
    // One layer left is what the map shows: it cannot be hidden
    if (layers.length === 1) layers = [{ ...layers[0], visible: true }];
    const base = removed.path === state.base.path ? { path: layers[0].path, hash: layers[0].hash } : state.base;
    return withLayers(state, layers, { base, analysis: analysisWithout(state, removed.path) });
}

/** @param {ViewState} state @param {number} from @param {number} to */
export function moveLayer(state, from, to) {
    const n = state.layers.length;
    if (from === to || from < 0 || to < 0 || from >= n || to >= n) return state;
    const layers = [...state.layers];
    const [moved] = layers.splice(from, 1);
    layers.splice(to, 0, moved);
    return { ...state, layers };
}

/**
 * Puts another file in a layer's place (a missing file picked again): same place, opacity and
 * visibility; the plant-health parameters go, as the new file may have other bands, and so does the date
 * the user set (it belonged to the other file).
 * @param {ViewState} state @param {number} index @param {{ path: string, hash?: string }} file
 */
export function replaceLayer(state, index, { path, hash = '' }) {
    if (index < 0 || index >= state.layers.length) return state;
    const old = state.layers[index];
    if (state.layers.some((l, i) => i !== index && l.path === path)) return state;
    const layers = state.layers.map((l, i) => (i === index ? newLayer(path, { hash, opacity: l.opacity, visible: l.visible }) : l));
    const changes = {
        base: old.path === state.base.path ? { path, hash } : state.base,
        // The same file picked again is still the elevation model
        analysis: path === old.path ? state.analysis : analysisWithout(state, old.path),
        // The new file takes the stop of the layer it replaces
        ...(state.timeline?.current === old.path ? { timeline: { current: path } } : {})
    };
    return normalizeTimeline({ ...state, ...changes, layers }, { previous: state });
}

/**
 * Turns the split on with equal bands, for a view that starts from several files, and the timeline off; nothing
 * happens below two layers or above the layers a split takes.
 * @param {ViewState} state
 */
export function startSplit(state) {
    const count = state.layers.length;
    if (count < 2 || count > MAX_SPLIT_LAYERS) return state;
    return { ...withoutTimeline(state), split: splitFor(count, true) };
}

/**
 * Turns the timeline on and the split off; nothing happens below two visible layers. It starts at `shown` (the layer
 * the map showed last, when it is a visible layer), else at the first stop.
 * @param {ViewState} state @param {string|null} [shown]
 */
export function startTimeline(state, shown = null) {
    const stops = timelineStops(state.layers);
    if (stops.length < 2) return state;
    const current = stops.some(s => s.path === shown) ? /** @type {string} */ (shown) : stops[0].path;
    return normalizeTimeline({ ...state, timeline: { current } }, { previous: state, preferTimeline: true });
}

/** @param {ViewState} state */
export function stopTimeline(state) {
    return withoutTimeline(state);
}

/**
 * Sets the date of a layer, or takes the one the user set away (`null`: the date in the path is back). A text that is
 * not a real YYYY-MM-DD date and a layer that is not there change nothing.
 * @param {ViewState} state @param {string} path @param {string|null} date
 */
export function setLayerDate(state, path, date) {
    if (date !== null && !isRealDate(date)) return state;
    const index = state.layers.findIndex(l => l.path === path);
    if (index < 0 || (state.layers[index].date ?? null) === date) return state;
    const layers = state.layers.map((l, i) => {
        if (i !== index) return l;
        const changed = { ...l };
        delete changed.date;
        return date ? { ...changed, date } : changed;
    });
    return { ...state, layers };
}

/**
 * Shows the stop at `path`; nothing happens when the timeline is off or the layer is not a stop.
 * @param {ViewState} state @param {string} path
 */
export function setTimelineCurrent(state, path) {
    if (!state.timeline || state.timeline.current === path) return state;
    if (!timelineStops(state.layers).some(s => s.path === path)) return state;
    return { ...state, timeline: { current: path } };
}

/**
 * Hides or shows a layer. With the timeline on, a layer that is shown joins the stops and one that is hidden leaves
 * them; the current stop changes only when its layer is hidden.
 * @param {ViewState} state @param {string} path @param {boolean} visible
 */
export function setLayerVisible(state, path, visible) {
    const index = state.layers.findIndex(l => l.path === path);
    if (index < 0 || state.layers[index].visible === visible) return state;
    const layers = state.layers.map((l, i) => (i === index ? { ...l, visible } : l));
    return normalizeTimeline({ ...state, layers }, { previous: state });
}
