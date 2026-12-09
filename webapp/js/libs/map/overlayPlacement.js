// @ts-check
/**
 * Keeps an overlay of the map (the label of a feature, the popup of a point) inside the visible
 * map: not under the toolbar rail on the right (the `--map-rail-reserve`
 * token of the map, css/ol-controls.css), not above its top edge, not below its bottom edge, and, when asked, a popup
 * off the controls of the map (the zoom buttons).
 * `placeOverlay` is the rule, from numbers; `keepOverlayInView` reads the map and applies it.
 */

/** What the tokens are when the map does not define them (the values of css/ol-controls.css) */
const FALLBACK_RAIL_PX = 64;
const FALLBACK_BOTTOM_PX = 64;
const FALLBACK_REM_PX = 16;

/** How far a popup moved clear of a control keeps from it, in px */
const CONTROL_CLEARANCE_PX = 8;

/**
 * @typedef {{ positioning: string, offset: number[], shift?: number, covers?: boolean }} Placement  an OpenLayers
 *   overlay's positioning and offset; `shift`: how far a centred overlay was moved sideways to stay in the map or clear
 *   of a control (px, + to the right), which the overlay takes back for what points at its anchor (the arrow of a
 *   popup); `covers`: no place beside its anchor keeps the popup off every control given (the map has to move)
 */

/** @typedef {{ left: number, top: number, right: number, bottom: number }} Box  a box in the pixels of the map */

/**
 * Where an overlay goes so that it stays in the map. `base` is the placement it prefers: the
 * horizontal part ('left': the overlay is on the right of its anchor, 'right': on the left,
 * 'center') and the vertical part ('top': below the anchor, 'bottom': above it, 'center') of
 * an OpenLayers positioning ('center-left', 'bottom-center', ...).
 * - on the right: when the overlay would reach into the rail it goes to the left of the anchor
 *   ('center-right', offset x mirrored);
 * - centred (a popup): when it would cross the left edge of the map or reach into the rail it is moved sideways until it
 *   does not (`shift`); one wider than the room keeps its left edge in the map;
 * - above (a popup): when there is no room above the anchor it goes below it ('top-center', offset y mirrored);
 * - beside (a label): when it would cross the top or the bottom edge it is aligned to that edge;
 * - centred, over a control of the map (`controls`, the zoom buttons for one): it is moved sideways just past the
 *   control, or put on the other side of its anchor, whichever keeps it in the map and off every control with the least
 *   move (the same side first); when none does, it stays where the rules above put it, with `covers`.
 * @param {{ pixel: number[], size: number[], mapSize: number[], railReserve?: number, base: Placement, controls?: Box[] }} input
 *   `pixel` the anchor in the map, `size` the overlay's width and height, `mapSize` the map's, `controls` the boxes of
 *   the controls of the map (mapControlBoxes).
 * @returns {Placement}
 */
export function placeOverlay({ pixel, size, mapSize, railReserve = FALLBACK_RAIL_PX, base, controls = [] }) {
    const [x, y] = pixel;
    const [width, height] = size;
    const [mapWidth, mapHeight] = mapSize;
    const [vertical, horizontal] = base.positioning.split('-');
    let [offsetX, offsetY] = base.offset;
    let v = vertical;
    let h = horizontal;

    let shift = 0;
    if (h === 'left' && x + offsetX + width > mapWidth - railReserve) {
        h = 'right';
        offsetX = -offsetX;
    } else if (h === 'right' && x + offsetX - width < 0) {
        h = 'left';
        offsetX = -offsetX;
    } else if (h === 'center') {
        const start = x + offsetX - width / 2;
        const past = start + width - (mapWidth - railReserve);
        if (start < 0 || width > mapWidth - railReserve) shift = -start;
        else if (past > 0) shift = -past;
        offsetX += shift;
    }

    if (v === 'bottom') {
        // Above the anchor: its top is at y + offsetY - height
        if (y + offsetY - height < 0) {
            v = 'top';
            offsetY = -offsetY;
        }
    } else if (v === 'top') {
        if (y + offsetY + height > mapHeight) {
            v = 'bottom';
            offsetY = -offsetY;
        }
    } else if (v === 'center') {
        if (y - height / 2 < 0) v = 'top';
        else if (y + height / 2 > mapHeight) v = 'bottom';
    }

    const placement = { positioning: `${v}-${h}`, offset: [offsetX, offsetY], ...(shift ? { shift } : {}) };
    if (h !== 'center' || (v !== 'top' && v !== 'bottom') || controls.length === 0) return placement;
    return clearOfControls({ x, y, width, height, mapHeight, room: mapWidth - railReserve, controls, v, offsetX, offsetY, shift, placement });
}

/**
 * The box of a centred popup: above its anchor for 'bottom', below it for 'top'.
 * @returns {Box}
 */
function popupBox(/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ width, /** @type {number} */ height,
    /** @type {string} */ v, /** @type {number} */ offsetX, /** @type {number} */ offsetY) {
    const left = x + offsetX - width / 2;
    const top = v === 'bottom' ? y + offsetY - height : y + offsetY;
    return { left, top, right: left + width, bottom: top + height };
}

/** Whether two boxes share some area (touching edges do not). */
const overlaps = (/** @type {Box} */ a, /** @type {Box} */ b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * The placement of a centred popup that covers no control: the one placeOverlay chose when it covers none, else a move
 * sideways that ends just past a control (the smallest first) on the side of the anchor placeOverlay chose, then on the
 * other side; each out of the rail and inside the map across. On the chosen side it may still reach past the top or the
 * bottom of a map lower than it (a phone turned): the map is moved to show it whole, and a move sideways keeps it off
 * the control it passed whatever that move is. The other side is taken only where it fits whole. None: the chosen
 * placement, with `covers`.
 * @param {{ x: number, y: number, width: number, height: number, mapHeight: number, room: number, controls: Box[],
 *   v: string, offsetX: number, offsetY: number, shift: number, placement: Placement }} input  `room` the width of the map
 *   without the rail; `offsetX`, `offsetY`, `shift` and `placement` what placeOverlay chose
 * @returns {Placement}
 */
function clearOfControls({ x, y, width, height, mapHeight, room, controls, v, offsetX, offsetY, shift, placement }) {
    const coversNone = (/** @type {Box} */ box) => !controls.some(control => overlaps(box, control));
    if (coversNone(popupBox(x, y, width, height, v, offsetX, offsetY))) return placement;
    // The offset before any move sideways, and the left edge of the popup there
    const unshifted = offsetX - shift;
    const centredLeft = x + unshifted - width / 2;
    const moves = [shift, ...controls.flatMap(control => [
        control.right + CONTROL_CLEARANCE_PX - centredLeft,
        control.left - CONTROL_CLEARANCE_PX - width - centredLeft
    ])].sort((a, b) => Math.abs(a - shift) - Math.abs(b - shift));
    const sides = [{ v, offsetY, whole: false }, { v: v === 'bottom' ? 'top' : 'bottom', offsetY: -offsetY, whole: true }];
    for (const side of sides) {
        for (const move of moves) {
            const box = popupBox(x, y, width, height, side.v, unshifted + move, side.offsetY);
            if (box.left < 0 || box.right > room || !coversNone(box)) continue;
            if (side.whole && (box.top < 0 || box.bottom > mapHeight)) continue;
            return { positioning: `${side.v}-center`, offset: [unshifted + move, side.offsetY], ...(move ? { shift: move } : {}) };
        }
    }
    return { ...placement, covers: true };
}

/**
 * A length of a CSS custom property of the map in px ('4rem', '64px'); a fallback when it is not set.
 * @param {Element | null} element
 * @param {string} name
 * @param {number} fallback
 */
function tokenPx(element, name, fallback) {
    if (!element) return fallback;
    const value = getComputedStyle(element).getPropertyValue(name).trim();
    const number = parseFloat(value);
    if (!(number >= 0)) return fallback;
    if (value.endsWith('rem')) {
        const root = parseFloat(getComputedStyle(document.documentElement).fontSize);
        return number * (root > 0 ? root : FALLBACK_REM_PX);
    }
    return number;
}

/**
 * The width the toolbar rail keeps on the right of the map, in px (the `--map-rail-reserve` token).
 * @param {import('ol/Map').default} map
 * @returns {number}
 */
export function mapRailReserve(map) {
    return tokenPx(map.getTargetElement(), '--map-rail-reserve', FALLBACK_RAIL_PX);
}

/**
 * The height the bottom controls keep at the bottom of the map, in px (the `--map-bottom-reserve` token).
 * @param {import('ol/Map').default} map
 * @returns {number}
 */
export function mapBottomReserve(map) {
    return tokenPx(map.getTargetElement(), '--map-bottom-reserve', FALLBACK_BOTTOM_PX);
}

/** The controls over a map: those of OpenLayers (zoom, rotation, attribution) and the Hub's buttons, all `.ol-control` */
const MAP_CONTROL_SELECTOR = '.ol-control';

/**
 * The boxes of the controls shown over a map, in the pixels of the map (those of getPixelFromCoordinate): the controls
 * in the map and beside it in its `.map-container` (buttons the page puts over the map). A hidden one (the rotation
 * button while the map points north) is left out.
 * @param {import('ol/Map').default} map
 * @returns {Box[]}
 */
export function mapControlBoxes(map) {
    const viewport = map.getViewport?.() ?? map.getTargetElement();
    if (!viewport) return [];
    const scope = map.getTargetElement()?.closest('.map-container') ?? viewport;
    const origin = viewport.getBoundingClientRect();
    /** @type {Box[]} */
    const boxes = [];
    for (const control of scope.querySelectorAll(MAP_CONTROL_SELECTOR)) {
        const style = getComputedStyle(control);
        if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) continue;
        const box = control.getBoundingClientRect();
        if (!(box.width > 0) || !(box.height > 0)) continue;
        boxes.push({ left: box.left - origin.left, top: box.top - origin.top, right: box.right - origin.left, bottom: box.bottom - origin.top });
    }
    return boxes;
}

/**
 * Sets the positioning and the offset of an overlay from where its anchor is on the map now and
 * the size of its element, so it stays in view. Call it after the content and the position are
 * set, and again when the view moves. Nothing changes while the element has no size yet (not laid out).
 * @param {import('ol/Map').default} map
 * @param {import('ol/Overlay').default} overlay  positioned (setPosition)
 * @param {HTMLElement} element  the overlay's element
 * @param {Placement} base  the placement the overlay prefers (not the one it has now, which may be a flipped one)
 * @param {{ clearOfControls?: boolean }} [options]  clearOfControls: a centred popup also keeps off the controls of the
 *   map (mapControlBoxes), or says that it `covers` one
 * @returns {Placement | null}  what was set, null when nothing could be decided
 */
export function keepOverlayInView(map, overlay, element, base, { clearOfControls = false } = {}) {
    const coordinate = overlay.getPosition();
    const mapSize = map.getSize();
    if (!coordinate || !mapSize) return null;
    const pixel = map.getPixelFromCoordinate(coordinate);
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    if (!pixel || !(width > 0) || !(height > 0)) return null;
    const railReserve = mapRailReserve(map);
    const controls = clearOfControls ? mapControlBoxes(map) : [];
    const placement = placeOverlay({ pixel, size: [width, height], mapSize, railReserve, base, controls });
    overlay.setPositioning(/** @type {any} */ (placement.positioning));
    overlay.setOffset(placement.offset);
    return placement;
}
