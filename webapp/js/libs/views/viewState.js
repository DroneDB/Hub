// @ts-check
/**
 * The state of a map view: what the map viewer shows, and what a saved view keeps.
 *
 * A view is a base file (the file the viewer was opened on, any type the map shows), an ordered
 * list of georaster layers with their settings (index 0 is the top layer and the leftmost split
 * band), the split mode and dividers, the map position, the basemap and the elevation model of
 * the analysis tools.
 *
 * Whether the base file is a georaster is not stored: it is one exactly when `layers` lists it.
 * A georaster base is always one of the layers and a base of another type never is, so a state
 * with no layers has a base that is not a georaster. (The type of a file is not known here, so
 * a validator cannot tell a vector base with layers from a georaster base with the same
 * layers; the callers that know the type use `defaultState` and `buildEntryState`.)
 *
 * A base that is not a georaster but is drawn as a raster (a GeoImage) has no layer to hold its
 * style, so the base keeps it: `base.vizParams`, optional like the style of a layer. A state
 * without it (every view saved before it existed) draws the base with its plain tiles.
 *
 * A state read from the dataset meta or from the browser history is validated before use: other
 * users write the meta and a history entry can be edited.
 */

import { MAX_LAYERS, MAX_SPLIT_LAYERS } from './viewLimits';

export { MAX_LAYERS, MAX_SPLIT_LAYERS };
export const VIEW_VERSION = 1;
export const MAX_NAME_LENGTH = 100;
// A saved view is one item of the dataset meta
export const MAX_VIEW_BYTES = 16 * 1024;
export const MAX_VIEWS = 100;

/** @typedef {{ path: string, hash: string, opacity: number, visible: boolean, vizParams: Record<string, any>|null, date?: string }} Layer  `date`: YYYY-MM-DD, only one the user set */
/** @typedef {{ path: string, hash: string, vizParams?: Record<string, any> }} BaseFile  `vizParams`: the style of a base that is no layer, only when it has one */
/** @typedef {{ center: number[], zoom: number, rotation: number }} MapPosition */
/**
 * @typedef {{ v: number, base: BaseFile, layers: Layer[], split: { enabled: boolean, positions: number[] },
 *             view: MapPosition|null, display: { basemap: string|null }, analysis: { target: string|null },
 *             timeline?: { current: string } }} ViewState
 *   `timeline` is there only while the timeline is on (never together with the split); `current` is the path of a visible layer
 */

const WORKING_KEYS = ['v', 'base', 'layers', 'split', 'view', 'display', 'analysis', 'timeline'];
// Fields that are absent, not null, when they are off: a view saved before they existed has none
const OPTIONAL_KEYS = ['timeline'];

/**
 * A dataset-relative path that cannot reach outside the dataset of the route.
 * @param {unknown} path
 */
export function isSafeLayerPath(path) {
    if (typeof path !== 'string' || !path.length || path.startsWith('/') || path.includes('://') || path.includes('\\')) return false;
    return path.split('/').every(segment => segment !== '..' && segment !== '');
}

/** Dividers that give n bands the same width. @param {number} n */
export function equalPositions(n) {
    return Array.from({ length: Math.max(0, n - 1) }, (_, i) => (i + 1) / n);
}

/**
 * @param {string} path
 * @param {Partial<Layer>} [options]
 * @returns {Layer}
 */
export function newLayer(path, { hash = '', opacity = 1, visible = true, vizParams = null, date } = {}) {
    return date ? { path, hash, opacity, visible, vizParams, date } : { path, hash, opacity, visible, vizParams };
}

// ---- Dates and stops ---------------------------------------------------------------------
// Here, not in the timeline module: `validateState` checks the dates and `buildEntryState` orders the stops, and the
// dataset page loads this module (it validates the saved views it lists), so the timeline module stays out of it.
// libs/views/timelineStops re-exports these for the code that works on the timeline.

const FIRST_YEAR = 1990;
const LAST_YEAR = 2099;

/**
 * Whether a text is a real calendar date written YYYY-MM-DD.
 * @param {unknown} text
 */
export function isRealDate(text) {
    const m = typeof text === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(text) : null;
    if (!m) return false;
    const date = new Date(Date.UTC(2000, 0, 1));
    date.setUTCFullYear(+m[1], +m[2] - 1, +m[3]);
    return date.getUTCFullYear() === +m[1] && date.getUTCMonth() === +m[2] - 1 && date.getUTCDate() === +m[3];
}

// Four digits, a separator (the same twice, or none), two and two digits, with no other digit next to them
const PATH_DATE = /(?:^|\D)(\d{4})([-_.]?)(\d{2})\2(\d{2})(?!\d)/g;

/**
 * The date in a path, as YYYY-MM-DD, or null: YYYY-MM-DD, YYYY_MM_DD, YYYY.MM.DD or YYYYMMDD that is a real date from
 * 1990-01-01 to 2099-12-31. The file name is read first, then the folders from the nearest one up; the first match wins.
 * @param {string} path
 * @returns {string|null}
 */
export function dateFromPath(path) {
    const segments = String(path).split('/').reverse();
    for (const segment of segments) {
        for (const m of segment.matchAll(PATH_DATE)) {
            const text = `${m[1]}-${m[3]}-${m[4]}`;
            if (+m[1] >= FIRST_YEAR && +m[1] <= LAST_YEAR && isRealDate(text)) return text;
        }
    }
    return null;
}

/**
 * The date of a layer: the one the user set, else the one in its path, else null. Never the modification time of the file.
 * @param {{ path: string, date?: string|null }} layer
 * @returns {string|null}
 */
export function layerDate(layer) {
    return layer.date || dateFromPath(layer.path);
}

/**
 * The stops of a timeline: the visible layers in ascending date order. Layers with the same date keep their layer order
 * and those with no date come last, in layer order.
 * @template {{ path: string, visible: boolean, date?: string|null }} T
 * @param {T[]} layers
 * @returns {T[]}
 */
export function timelineStops(layers) {
    const dated = layers.filter(l => l.visible !== false).map(l => ({ layer: l, date: layerDate(l) }));
    const rank = /** @param {string|null} d */ d => (d === null ? '\uffff' : d);
    // Array.prototype.sort is stable: equal keys stay in layer order
    return dated.sort((a, b) => (rank(a.date) < rank(b.date) ? -1 : rank(a.date) > rank(b.date) ? 1 : 0)).map(x => x.layer);
}

/**
 * The split of `count` layers: off, or on with equal bands (never below two layers).
 * @param {number} count @param {boolean} enabled
 */
export function splitFor(count, enabled) {
    const on = enabled && count >= 2;
    return { enabled: on, positions: on ? equalPositions(count) : [] };
}

/**
 * A file opened with the settings it has by default: its own georaster as the only layer, or no
 * layer when it is another type; split off, no saved position, the user's basemap and the
 * default elevation model.
 * @param {BaseFile} base
 * @param {{ baseIsGeoraster: boolean }} options
 * @returns {ViewState}
 */
export function defaultState(base, { baseIsGeoraster }) {
    return {
        v: VIEW_VERSION,
        base: { path: base.path, hash: base.hash },
        layers: baseIsGeoraster ? [newLayer(base.path, { hash: base.hash })] : [],
        split: splitFor(0, false),
        view: null,
        display: { basemap: null },
        analysis: { target: null }
    };
}

/**
 * The view that a file route opens with: the base file, then the files of the `add` values, in
 * order. A path that is not safe, repeats a layer (or is the base file when that is not a
 * georaster) or goes over the layer limit is left out. With two to six layers the split is on
 * with equal bands; with seven or more it is off and the timeline is on, at the first stop. An added
 * file has no known hash yet.
 * @param {BaseFile} base
 * @param {unknown[]} addPaths  decoded dataset paths
 * @param {{ baseIsGeoraster: boolean }} options
 * @returns {ViewState}
 */
export function buildEntryState(base, addPaths, { baseIsGeoraster }) {
    const state = defaultState(base, { baseIsGeoraster });
    const seen = new Set([base.path]);
    for (const path of addPaths) {
        if (state.layers.length >= MAX_LAYERS) break;
        if (typeof path !== 'string' || !isSafeLayerPath(path) || seen.has(path)) continue;
        seen.add(path);
        state.layers.push(newLayer(path));
    }
    const count = state.layers.length;
    state.split = splitFor(count, count >= 2 && count <= MAX_SPLIT_LAYERS);
    if (count > MAX_SPLIT_LAYERS) state.timeline = { current: timelineStops(state.layers)[0].path };
    return state;
}

/** The working fields of a state or saved item (no identity, name or audit fields). @param {any} item */
export function workingState(item) {
    /** @type {any} */
    const state = {};
    for (const k of WORKING_KEYS) {
        if (!OPTIONAL_KEYS.includes(k) || (item[k] !== undefined && item[k] !== null)) state[k] = item[k];
    }
    return /** @type {ViewState} */ (state);
}

const isNumber = /** @param {unknown} x */ x => typeof x === 'number' && Number.isFinite(x);
const isObject = /** @param {unknown} x */ x => !!x && typeof x === 'object' && !Array.isArray(x);

/**
 * Whether a style draws anything: an object with at least one setting.
 * @param {unknown} vizParams
 * @returns {vizParams is Record<string, any>}
 */
const hasStyle = vizParams => isObject(vizParams) && Object.keys(vizParams).length > 0;

/**
 * The base file with the style it is drawn with; a style that draws nothing is no style, so the
 * base of a file nobody styled is the same whether the state came from a saved view or a map.
 * @param {BaseFile} base @param {Record<string, any>|null|undefined} vizParams
 * @returns {BaseFile}
 */
export function baseWithStyle(base, vizParams) {
    /** @type {BaseFile} */
    const file = { path: base.path, hash: base.hash };
    return hasStyle(vizParams) ? { ...file, vizParams: { ...vizParams } } : file;
}

/**
 * Why `state` is not a valid view, or null when it is. A state of a later version is not
 * checked further: `newerVersion` says so.
 * @param {any} state
 * @returns {{ error: string|null, newerVersion: boolean }}
 */
export function validateState(state) {
    const fail = /** @param {string} error */ error => ({ error, newerVersion: false });
    if (!isObject(state)) return fail('not an object');
    if (!Number.isInteger(state.v) || state.v < 1) return fail('no version');
    if (state.v > VIEW_VERSION) return { error: null, newerVersion: true };

    const { base, layers, split, view, display, analysis } = state;
    if (!isObject(base) || !isSafeLayerPath(base.path)) return fail('the base file path is not valid');
    if (typeof base.hash !== 'string') return fail('the base file hash is not valid');
    if (base.vizParams !== undefined && base.vizParams !== null && !isObject(base.vizParams)) return fail('the base file style is not valid');

    if (!Array.isArray(layers) || layers.length > MAX_LAYERS) return fail(`at most ${MAX_LAYERS} layers`);
    const paths = new Set();
    for (const l of layers) {
        if (!isObject(l) || !isSafeLayerPath(l.path)) return fail('a layer path is not valid');
        if (paths.has(l.path)) return fail('a layer is listed twice');
        paths.add(l.path);
        if (typeof l.hash !== 'string') return fail('a layer hash is not valid');
        if (!isNumber(l.opacity) || l.opacity < 0 || l.opacity > 1) return fail('a layer opacity is not valid');
        if (typeof l.visible !== 'boolean') return fail('a layer visibility is not valid');
        if (l.vizParams !== null && !isObject(l.vizParams)) return fail('a layer style is not valid');
        if (l.date !== undefined && l.date !== null && !isRealDate(l.date)) return fail('a layer date is not valid');
    }

    if (!isObject(split) || typeof split.enabled !== 'boolean' || !Array.isArray(split.positions)) return fail('split is not valid');
    if (split.enabled) {
        if (layers.length > MAX_SPLIT_LAYERS) return fail(`split compare takes at most ${MAX_SPLIT_LAYERS} layers`);
        if (layers.length < 2 || split.positions.length !== layers.length - 1) return fail('split dividers do not match the layers');
        let previous = 0;
        for (const p of split.positions) {
            if (!isNumber(p) || p <= previous || p >= 1) return fail('split dividers are not valid');
            previous = p;
        }
    } else if (split.positions.length) {
        return fail('split dividers without split');
    }

    const { timeline } = state;
    if (timeline !== undefined && timeline !== null) {
        const visible = layers.filter(/** @param {any} l */ l => l.visible);
        if (!isObject(timeline) || typeof timeline.current !== 'string') return fail('the timeline is not valid');
        if (split.enabled) return fail('the timeline and split compare are both on');
        if (visible.length < 2) return fail('the timeline needs two visible layers');
        if (!visible.some(/** @param {any} l */ l => l.path === timeline.current)) return fail('the current stop is not a visible layer');
    }

    if (view !== null) {
        if (!isObject(view) || !Array.isArray(view.center) || view.center.length !== 2 || !view.center.every(isNumber)
            || !isNumber(view.zoom) || !isNumber(view.rotation)) return fail('the map position is not valid');
    }
    if (!isObject(display) || (display.basemap !== null && typeof display.basemap !== 'string')) return fail('display is not valid');
    if (!isObject(analysis) || (analysis.target !== null && !paths.has(analysis.target))) return fail('the elevation model is not one of the layers');
    return { error: null, newerVersion: false };
}

/** @param {any} value */
function rounded(value) {
    if (typeof value === 'number') return Math.round(value * 1000) / 1000;
    if (Array.isArray(value)) return value.map(rounded);
    if (isObject(value)) {
        /** @type {Record<string, any>} */
        const out = {};
        for (const k of Object.keys(value).sort()) out[k] = rounded(value[k]);
        return out;
    }
    return value;
}

/**
 * Whether two states show the same view: the map position and the audit fields do not count,
 * numbers count to 3 decimals, a state without a basemap matches any (it uses the basemap
 * the user prefers, which the map then shows and reports), and a base file without a style is the
 * same as one whose style draws nothing. Whether the timeline is on and the dates of the layers count, the stop it
 * shows does not (`sameStop`); a view with no timeline and no dates is the same as one that says null for them.
 * @param {ViewState} a @param {ViewState} b
 */
export function sameView(a, b) {
    const anyBasemap = !a.display?.basemap || !b.display?.basemap;
    /** @param {ViewState} s */
    const strip = s => {
        const { timeline, ...working } = workingState(s);
        return rounded({
            ...working,
            layers: s.layers.map(({ date, ...layer }) => (date ? { ...layer, date } : layer)),
            timeline: timeline ? true : undefined,
            base: baseWithStyle(s.base, s.base.vizParams),
            view: null,
            display: anyBasemap ? null : s.display
        });
    };
    return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
}

/** Whether two states show the same stop of the timeline (none when it is off). @param {ViewState} a @param {ViewState} b */
export function sameStop(a, b) {
    return (a.timeline?.current ?? null) === (b.timeline?.current ?? null);
}

/** Whether two map positions are the same (numbers to 3 decimals). @param {MapPosition|null} a @param {MapPosition|null} b */
export function samePosition(a, b) {
    return JSON.stringify(rounded(a)) === JSON.stringify(rounded(b));
}

/**
 * A view of georasters, the first one on top: it is the base (the map opens on it) and the others
 * are layers below it, split or timeline on as for a file opened with added layers. Null with no georaster.
 * @param {{ path: string, hash?: string }[]} rasters  top first
 * @returns {ViewState|null}
 */
export function georasterState(rasters) {
    if (!rasters.length) return null;
    const [first, ...others] = rasters;
    return buildEntryState({ path: first.path, hash: first.hash || '' }, others.map(r => r.path), { baseIsGeoraster: true });
}
