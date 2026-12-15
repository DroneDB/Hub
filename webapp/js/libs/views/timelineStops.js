// @ts-check
/**
 * The stops of the timeline of a map view, and the one rule that keeps its state valid.
 *
 * A stop is a visible layer; the stops are in ascending date order (the date the user set, else the one in the
 * path, never the modification time of the file). The date rules and the order live in `viewState` (the dataset page
 * needs them to open a view and must not load this module); they are re-exported here for the code that works on
 * the timeline.
 *
 * `normalizeTimeline` is the only place that decides what the timeline looks like after a change of the layers, so
 * every rule and every state that comes in (the map reports the user's changes as complete states) is settled by it:
 * the timeline is off below two visible layers, and its current stop is always a visible layer.
 */
import { timelineStops, splitFor } from './viewState';

export { dateFromPath, layerDate, timelineStops, isRealDate } from './viewState';

/** @typedef {import('./viewState').ViewState} ViewState */
/** @typedef {import('./viewState').Layer} Layer */

/**
 * The stop to show when `current` is no longer one: the nearest earlier stop that still exists, else the first.
 * "Earlier" is in the order of the stops before the change.
 * @param {{ path: string }[]} stops  the stops now
 * @param {{ path: string }[]} previousStops  the stops before the change
 * @param {string} current  the path that is no longer a stop
 * @returns {string|null}
 */
export function nearestEarlierStop(stops, previousStops, current) {
    const now = new Set(stops.map(s => s.path));
    const at = previousStops.findIndex(s => s.path === current);
    for (let i = at - 1; i >= 0; i--) {
        if (now.has(previousStops[i].path)) return previousStops[i].path;
    }
    return stops.length ? stops[0].path : null;
}

/** @param {ViewState} state @returns {ViewState} */
export function withoutTimeline(state) {
    if (!state.timeline) return state;
    const rest = { ...state };
    delete rest.timeline;
    return rest;
}

/**
 * The state with its timeline settled:
 * - off when fewer than two layers are visible;
 * - when the split is on as well, one of them goes: the split, when `preferTimeline` is set (the caller just turned the
 *   timeline on), else the timeline (a state that comes in keeps the split the user sees);
 * - a current stop that is not a visible layer becomes the nearest earlier stop (in the order of `previous`, the state
 *   before the change), else the first stop.
 * It returns the same object when nothing changes.
 * @param {ViewState} state
 * @param {{ previous?: ViewState|null, preferTimeline?: boolean }} [options]
 * @returns {ViewState}
 */
export function normalizeTimeline(state, { previous = null, preferTimeline = false } = {}) {
    if (!state.timeline) return state;
    const stops = timelineStops(state.layers);
    if (stops.length < 2) return withoutTimeline(state);

    let next = state;
    if (state.split.enabled) {
        if (!preferTimeline) return withoutTimeline(state);
        next = { ...next, split: splitFor(state.layers.length, false) };
    }
    const { current } = state.timeline;
    if (stops.some(s => s.path === current)) return next;
    const path = nearestEarlierStop(stops, previous ? timelineStops(previous.layers) : [], current);
    return path ? { ...next, timeline: { current: path } } : withoutTimeline(next);
}
