// @ts-check
/**
 * The view of the drawing viewer as numbers: the part of the drawing the canvas shows, and what the keys and the cursor
 * make of it. The viewer's camera is orthographic and looks straight down, so a view is a centre and a width.
 */

/** A zoom key changes the width of the view by this factor. */
export const ZOOM_STEP = 1.25;

/** An arrow key moves the view by this share of its width (of its height for up and down). */
export const PAN_STEP = 0.15;

/**
 * @typedef {object} DrawingView
 * @property {number} x  centre, scene units
 * @property {number} y
 * @property {number} width  scene units
 * @property {number} height
 */

/**
 * The view of an orthographic camera.
 * @param {{ left: number, right: number, top: number, bottom: number, zoom: number, position: { x: number, y: number } }} camera
 * @returns {DrawingView}
 */
export function viewOfCamera(camera) {
    const zoom = camera.zoom || 1;
    return {
        x: camera.position.x,
        y: camera.position.y,
        width: (camera.right - camera.left) / zoom,
        height: (camera.top - camera.bottom) / zoom
    };
}

/**
 * The view after a zoom: the same centre, `factor` times closer (above 1) or farther (below 1).
 * @param {DrawingView} view
 * @param {number} factor
 * @returns {DrawingView}
 */
export function zoomedView(view, factor) {
    return { ...view, width: view.width / factor, height: view.height / factor };
}

/**
 * The view moved by shares of its own size: `right` and `up` are positive towards the right and the top of the drawing.
 * @param {DrawingView} view
 * @param {number} right
 * @param {number} up
 * @returns {DrawingView}
 */
export function pannedView(view, right, up) {
    return { ...view, x: view.x + right * view.width, y: view.y + up * view.height };
}

/** The keys of the view, as the direction they move it: zoom (a factor) or pan (shares of the view) */
const KEY_MOVES = Object.freeze(/** @type {Record<string, { zoom?: number, right?: number, up?: number }>} */ ({
    '+': { zoom: ZOOM_STEP },
    '=': { zoom: ZOOM_STEP },
    '-': { zoom: 1 / ZOOM_STEP },
    '_': { zoom: 1 / ZOOM_STEP },
    ArrowLeft: { right: -PAN_STEP },
    ArrowRight: { right: PAN_STEP },
    ArrowUp: { up: PAN_STEP },
    ArrowDown: { up: -PAN_STEP }
}));

/**
 * The view after a key, or null for a key that does not move it.
 * @param {DrawingView} view
 * @param {string} key  `KeyboardEvent.key`
 * @returns {DrawingView | null}
 */
export function viewAfterKey(view, key) {
    if (!Object.hasOwn(KEY_MOVES, key)) return null;
    const move = KEY_MOVES[key];
    if (move.zoom) return zoomedView(view, move.zoom);
    return pannedView(view, move.right ?? 0, move.up ?? 0);
}

/**
 * How many decimals a coordinate needs for the cursor to tell one pixel from the next: none where a pixel is a unit or
 * more, one where it is a tenth, and so on, up to 6.
 * @param {number} unitsPerPixel
 * @returns {number}
 */
export function coordinateDigits(unitsPerPixel) {
    if (!(unitsPerPixel > 0) || !Number.isFinite(unitsPerPixel)) return 2;
    return Math.min(6, Math.max(0, Math.ceil(-Math.log10(unitsPerPixel))));
}

/** What the readout says for a drawing whose units have no name. */
export const UNNAMED_UNITS = 'units';

/**
 * The name of the units the drawing is in (libddb's `vector.units`: "m", "mm", "ft"...), "units" when it has none.
 * @param {{ properties?: { vector?: { units?: string } } } | null | undefined} entry
 * @returns {string}
 */
export function unitsOf(entry) {
    const units = entry?.properties?.vector?.units;
    return typeof units === 'string' && units.trim() ? units.trim() : UNNAMED_UNITS;
}
