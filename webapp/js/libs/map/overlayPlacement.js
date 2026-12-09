// @ts-check
/**
 * Keeps an overlay of the map (the label of a feature, the popup of a point) inside the visible
 * map: not under the toolbar rail on the right (the `--map-rail-reserve`
 * token of the map, css/ol-controls.css), not above its top edge, not below its bottom edge, and, when asked, a popup
 * off the controls of the map (the zoom buttons). The edges are those of the part of the map on the screen
 * (`visibleMapBox`): a map that runs past the screen or out of a box that clips it (a page scrolled, a phone turned)
 * shows only that part.
 * `placeOverlay` is the rule, from numbers; `keepOverlayInView` reads the map and applies it; `panOverlayIntoView` moves
 * the map to show a placed overlay whole, and `revealMap` scrolls the page to show the map.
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
 * @typedef {Placement & { box: Box, visible: Box }} PlacedOverlay  a placement that was applied: `box` where the overlay
 *   is now and `visible` the part of the map on the screen it was placed in, both in the pixels of the map
 */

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
 * The edges are those of `visible`, the part of the map on the screen (visibleMapBox), when it is given, else the map's;
 * the rail is still kept on the right.
 * @param {{ pixel: number[], size: number[], mapSize: number[], railReserve?: number, base: Placement, controls?: Box[],
 *   visible?: Box | null }} input
 *   `pixel` the anchor in the map, `size` the overlay's width and height, `mapSize` the map's, `controls` the boxes of
 *   the controls of the map (mapControlBoxes), `visible` the part of the map on the screen.
 * @returns {Placement}
 */
export function placeOverlay({ pixel, size, mapSize, railReserve = FALLBACK_RAIL_PX, base, controls = [], visible = null }) {
    const [x, y] = pixel;
    const [width, height] = size;
    const area = placementArea(mapSize, railReserve, visible);
    const [vertical, horizontal] = base.positioning.split('-');
    let [offsetX, offsetY] = base.offset;
    let v = vertical;
    let h = horizontal;

    let shift = 0;
    if (h === 'left' && x + offsetX + width > area.right) {
        h = 'right';
        offsetX = -offsetX;
    } else if (h === 'right' && x + offsetX - width < area.left) {
        h = 'left';
        offsetX = -offsetX;
    } else if (h === 'center') {
        const start = x + offsetX - width / 2;
        const past = start + width - area.right;
        if (start < area.left || width > area.right - area.left) shift = area.left - start;
        else if (past > 0) shift = -past;
        offsetX += shift;
    }

    if (v === 'bottom') {
        // Above the anchor: its top is at y + offsetY - height
        if (y + offsetY - height < area.top) {
            v = 'top';
            offsetY = -offsetY;
        }
    } else if (v === 'top') {
        if (y + offsetY + height > area.bottom) {
            v = 'bottom';
            offsetY = -offsetY;
        }
    } else if (v === 'center') {
        if (y - height / 2 < area.top) v = 'top';
        else if (y + height / 2 > area.bottom) v = 'bottom';
    }

    const placement = { positioning: `${v}-${h}`, offset: [offsetX, offsetY], ...(shift ? { shift } : {}) };
    if (h !== 'center' || (v !== 'top' && v !== 'bottom') || controls.length === 0) return placement;
    return clearOfControls({ x, y, width, height, area, controls, v, offsetX, offsetY, shift, placement });
}

/**
 * Where an overlay may be: the part of the map on the screen (the whole map when it is not given) without the rail.
 * @param {number[]} mapSize
 * @param {number} railReserve
 * @param {Box | null} visible
 * @returns {Box}
 */
function placementArea([mapWidth, mapHeight], railReserve, visible) {
    const shown = visible ?? { left: 0, top: 0, right: mapWidth, bottom: mapHeight };
    return { ...shown, right: Math.min(shown.right, mapWidth - railReserve) };
}

/**
 * The box of an overlay placed at `pixel`, in the pixels of the map: where OpenLayers puts an element of `size` with
 * this positioning and offset.
 * @param {number[]} pixel
 * @param {number[]} size
 * @param {Placement} placement
 * @returns {Box}
 */
export function overlayBox([x, y], [width, height], { positioning, offset: [offsetX, offsetY] }) {
    const [v, h] = positioning.split('-');
    const left = x + offsetX - (h === 'right' ? width : h === 'center' ? width / 2 : 0);
    const top = y + offsetY - (v === 'bottom' ? height : v === 'center' ? height / 2 : 0);
    return { left, top, right: left + width, bottom: top + height };
}

/** The box of a centred popup: above its anchor for 'bottom', below it for 'top'. */
const popupBox = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ width, /** @type {number} */ height,
    /** @type {string} */ v, /** @type {number} */ offsetX, /** @type {number} */ offsetY) =>
    overlayBox([x, y], [width, height], { positioning: `${v}-center`, offset: [offsetX, offsetY] });

/** Whether two boxes share some area (touching edges do not). */
const overlaps = (/** @type {Box} */ a, /** @type {Box} */ b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * The placement of a centred popup that covers no control: the one placeOverlay chose when it covers none, else a move
 * sideways that ends just past a control (the smallest first) on the side of the anchor placeOverlay chose, then on the
 * other side; each out of the rail and inside the map across. On the chosen side it may still reach past the top or the
 * bottom of a map lower than it (a phone turned): the map is moved to show it whole, and a move sideways keeps it off
 * the control it passed whatever that move is. The other side is taken only where it fits whole. None: the chosen
 * placement, with `covers`.
 * @param {{ x: number, y: number, width: number, height: number, area: Box, controls: Box[],
 *   v: string, offsetX: number, offsetY: number, shift: number, placement: Placement }} input  `area` where the popup may
 *   be (placementArea); `offsetX`, `offsetY`, `shift` and `placement` what placeOverlay chose
 * @returns {Placement}
 */
function clearOfControls({ x, y, width, height, area, controls, v, offsetX, offsetY, shift, placement }) {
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
            if (box.left < area.left || box.right > area.right || !coversNone(box)) continue;
            if (side.whole && (box.top < area.top || box.bottom > area.bottom)) continue;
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
    const viewport = mapViewport(map);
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

/** The element OpenLayers draws the map in (its viewport), whose box the pixels of the map start at */
const mapViewport = (/** @type {import('ol/Map').default} */ map) => map.getViewport?.() ?? map.getTargetElement();

/**
 * The part of the screen the page is shown in, in the pixels of the window (those of getBoundingClientRect): the
 * visual viewport (a phone's keyboard or a pinch zoom leave a part of the page out), else the window.
 * @returns {Box}
 */
function screenBox() {
    const visual = window.visualViewport;
    if (visual && visual.width > 0 && visual.height > 0) {
        return { left: visual.offsetLeft, top: visual.offsetTop, right: visual.offsetLeft + visual.width, bottom: visual.offsetTop + visual.height };
    }
    return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
}

/**
 * The part of a map that is on the screen, in the pixels of the map: its box less what runs past the screen and out of
 * each box around it that clips what it holds (overflow other than visible: a page that scrolls, a panel). An element
 * without a box (display: contents) clips nothing. Null when the map has no box yet (not laid out).
 * @param {import('ol/Map').default} map
 * @returns {Box | null}
 */
export function visibleMapBox(map) {
    const viewport = mapViewport(map);
    if (!viewport) return null;
    const origin = viewport.getBoundingClientRect();
    if (!(origin.width > 0) || !(origin.height > 0)) return null;
    let { left, top, right, bottom } = screenBox();
    left = Math.max(left, origin.left);
    top = Math.max(top, origin.top);
    right = Math.min(right, origin.right);
    bottom = Math.min(bottom, origin.bottom);
    for (let element = viewport.parentElement; element && element !== document.documentElement; element = element.parentElement) {
        const style = getComputedStyle(element);
        const clipsX = style.overflowX !== 'visible';
        const clipsY = style.overflowY !== 'visible';
        if (!clipsX && !clipsY) continue;
        const box = element.getBoundingClientRect();
        if (!(box.width > 0) || !(box.height > 0)) continue;
        // What it clips to is the box inside its borders, without its scroll bars
        const innerLeft = box.left + element.clientLeft;
        const innerTop = box.top + element.clientTop;
        if (clipsX) {
            left = Math.max(left, innerLeft);
            right = Math.min(right, innerLeft + element.clientWidth);
        }
        if (clipsY) {
            top = Math.max(top, innerTop);
            bottom = Math.min(bottom, innerTop + element.clientHeight);
        }
    }
    // Nothing on the screen: an empty box at the nearest point
    right = Math.max(left, right);
    bottom = Math.max(top, bottom);
    return { left: left - origin.left, top: top - origin.top, right: right - origin.left, bottom: bottom - origin.top };
}

/**
 * How far to scroll a box along one axis so that the span `start`..`end` shows in `portStart`..`portEnd`: none when it
 * does, else the least, its start first when it is longer than the port.
 */
const scrollToShow = (/** @type {number} */ start, /** @type {number} */ end, /** @type {number} */ portStart, /** @type {number} */ portEnd) => {
    if (start < portStart) return start - portStart;
    if (end > portEnd) return Math.min(end - portEnd, start - portStart);
    return 0;
};

/**
 * Scrolls the boxes around a map that the user can scroll (overflow auto or scroll: a page that scrolls itself), the
 * innermost first, by the least that shows the whole map, or its top and left part when it is larger than one of them.
 * A box that clips without a scroll bar (overflow hidden) is left as it is: the user could not scroll it back. The Hub's
 * pages scroll in their own root, not in the window.
 * @param {import('ol/Map').default} map
 */
export function revealMap(map) {
    const viewport = mapViewport(map);
    for (let element = viewport?.parentElement; element && element !== document.documentElement; element = element.parentElement) {
        const style = getComputedStyle(element);
        const scrollsX = /^(auto|scroll)$/.test(style.overflowX);
        const scrollsY = /^(auto|scroll)$/.test(style.overflowY);
        if (!scrollsX && !scrollsY) continue;
        const shown = viewport.getBoundingClientRect();
        const port = element.getBoundingClientRect();
        const portLeft = port.left + element.clientLeft;
        const portTop = port.top + element.clientTop;
        if (scrollsX) element.scrollLeft += scrollToShow(shown.left, shown.right, portLeft, portLeft + element.clientWidth);
        if (scrollsY) element.scrollTop += scrollToShow(shown.top, shown.bottom, portTop, portTop + element.clientHeight);
    }
}

/**
 * Sets the positioning and the offset of an overlay from where its anchor is on the map now and
 * the size of its element, so it stays in view: in the part of the map on the screen (visibleMapBox). Call it after the
 * content and the position are set, and again when the view moves. Nothing changes while the element has no size yet
 * (not laid out).
 * @param {import('ol/Map').default} map
 * @param {import('ol/Overlay').default} overlay  positioned (setPosition)
 * @param {HTMLElement} element  the overlay's element
 * @param {Placement} base  the placement the overlay prefers (not the one it has now, which may be a flipped one)
 * @param {{ clearOfControls?: boolean }} [options]  clearOfControls: a centred popup also keeps off the controls of the
 *   map (mapControlBoxes), or says that it `covers` one
 * @returns {PlacedOverlay | null}  what was set, with where the overlay is now; null when nothing could be decided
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
    const visible = visibleMapBox(map) ?? { left: 0, top: 0, right: mapSize[0], bottom: mapSize[1] };
    const placement = placeOverlay({ pixel, size: [width, height], mapSize, railReserve, base, controls, visible });
    overlay.setPositioning(/** @type {any} */ (placement.positioning));
    overlay.setOffset(placement.offset);
    return { ...placement, box: overlayBox(pixel, [width, height], placement), visible };
}

/**
 * Moves the map, as little as it takes, so that a placed overlay (keepOverlayInView) is whole in the part of the map on
 * the screen, `margin` px inside its edges; as OpenLayers' Overlay.panIntoView does with the whole map, which shows an
 * overlay in the part of a map that is past the screen or clipped.
 * @param {import('ol/Map').default} map
 * @param {PlacedOverlay} placed
 * @param {{ margin?: number, duration?: number }} [options]
 * @returns {boolean}  whether the map moves
 */
export function panOverlayIntoView(map, { box, visible }, { margin = 20, duration } = {}) {
    const along = (/** @type {number} */ start, /** @type {number} */ end, /** @type {number} */ low, /** @type {number} */ high) => {
        if (start < low) return start - low - margin;
        if (end > high) return end - high + margin;
        return 0;
    };
    const dx = along(box.left, box.right, visible.left, visible.right);
    const dy = along(box.top, box.bottom, visible.top, visible.bottom);
    if (!dx && !dy) return false;
    const view = map.getView();
    const centre = view.getCenter();
    const centrePixel = centre && map.getPixelFromCoordinate(centre);
    if (!centrePixel) return false;
    view.animate({ center: map.getCoordinateFromPixel([centrePixel[0] + dx, centrePixel[1] + dy]), duration });
    return true;
}
