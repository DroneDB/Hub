// @ts-check
/**
 * Keeps an overlay of the map (the label of a feature, the popup of a photo) inside the visible
 * map: not under the toolbar rail on the right (the `--map-rail-reserve`
 * token of the map, css/ol-controls.css), not above its top edge, not below its bottom edge, and, when asked, a popup
 * off the controls of the map (the zoom buttons). The edges are those of the part of the map on the screen
 * (`visibleMapBox`): a map that runs past the screen or out of a box that clips it (a page scrolled, a phone turned)
 * shows only that part.
 * `placeOverlay` is the rule, from numbers; `keepOverlayInView` reads the map and applies it; `panOverlayIntoView` moves
 * the map to show a placed overlay whole (off the controls when it was placed off them), `shiftOverlayIntoView` moves the
 * overlay instead, `overlayRoom` is the tallest a popup may be to fit there, `revealMap` scrolls the page to show the
 * map, and `trackPlacedSize` tells a move of the view that a change of the map's size made from a move of the user.
 */

/** What the tokens are when the map does not define them (the values of css/ol-controls.css) */
const FALLBACK_RAIL_PX = 64;
const FALLBACK_BOTTOM_PX = 64;
const FALLBACK_LEFT_PX = 64;
const FALLBACK_REM_PX = 16;

/** How far a popup moved clear of a control keeps from it, in px */
const CONTROL_CLEARANCE_PX = 8;

/**
 * @typedef {{ positioning: string, offset: number[], shift?: number, covers?: boolean }} Placement  an OpenLayers
 *   overlay's positioning and offset; `shift`: how far a centred overlay was moved sideways to stay in the map or clear
 *   of a control (px, + to the right), which the overlay takes back for what points at its anchor (the arrow of a
 *   popup); `covers`: no place beside its anchor keeps the popup off every control given (the map has to move), or
 *   inside the map with a move sideways of at most `maxShift`
 */

/** @typedef {{ left: number, top: number, right: number, bottom: number }} Box  a box in the pixels of the map */

/**
 * @typedef {Placement & { box: Box, visible: Box, controls?: Box[] }} PlacedOverlay  a placement that was applied: `box`
 *   where the overlay is now and `visible` the part of the map on the screen it was placed in, both in the pixels of the
 *   map; `controls` the controls it was kept off (clearOfControls), which a move of the map to show it keeps it off too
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
 * - above (a popup): when there is no room above the anchor it goes below it ('top-center', offset y mirrored, or the
 *   `oppositeOffsetY` of the base when what stands below its anchor differs from what stands above);
 * - beside (a label): when it would cross the top or the bottom edge it is aligned to that edge;
 * - centred, over a control of the map (`controls`, the zoom buttons for one): it is moved sideways just past the
 *   control, or put on the other side of its anchor, whichever keeps it in the map and off every control with the least
 *   move (the same side first); when none does, it stays where the rules above put it, with `covers`;
 * - centred, with a limit of the move sideways (`maxShift`: how far the arrow of a label follows its anchor): no place
 *   past the limit is taken, to stay in the map or off a control; when only such places are left, it `covers`.
 * The edges are those of `visible`, the part of the map on the screen (visibleMapBox), when it is given, else the map's;
 * the rail is still kept on the right.
 * @param {{ pixel: number[], size: number[], mapSize: number[], railReserve?: number, base: Placement & { oppositeOffsetY?: number }, controls?: Box[],
 *   visible?: Box | null, maxShift?: number }} input
 *   `pixel` the anchor in the map, `size` the overlay's width and height, `mapSize` the map's, `controls` the boxes of
 *   the controls of the map (mapControlBoxes), `visible` the part of the map on the screen, `maxShift` the most a centred
 *   overlay may be moved sideways (px; no limit by default).
 * @returns {Placement}
 */
export function placeOverlay({ pixel, size, mapSize, railReserve = FALLBACK_RAIL_PX, base, controls = [], visible = null, maxShift = Infinity }) {
    const [x, y] = pixel;
    const [width, height] = size;
    const area = placementArea(mapSize, railReserve, visible);
    const [vertical, horizontal] = base.positioning.split('-');
    let [offsetX, offsetY] = base.offset;
    // The offset on the other side of the anchor
    let otherY = base.oppositeOffsetY ?? -offsetY;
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
            [offsetY, otherY] = [otherY, offsetY];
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
    if (Math.abs(shift) > maxShift) return { ...placement, covers: true };
    if (h !== 'center' || (v !== 'top' && v !== 'bottom') || controls.length === 0) return placement;
    return clearOfControls({ x, y, width, height, area, controls, v, offsetX, offsetY, otherY, shift, maxShift, placement });
}

/**
 * Where an overlay may be: the part of the map on the screen (the whole map when it is not given) without the rail.
 * @param {number[]} mapSize
 * @param {number} railReserve
 * @param {Box | null} visible
 * @returns {Box}
 */
export function placementArea([mapWidth, mapHeight], railReserve, visible) {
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

/** Whether a box shares some area with one of `boxes`. @param {Box} box @param {Box[]} boxes */
export const overlapsAny = (box, boxes) => boxes.some(other => overlaps(box, other));

/**
 * The placement of a centred popup that covers no control: the one placeOverlay chose when it covers none, else a move
 * sideways that ends just past a control (the smallest first) on the side of the anchor placeOverlay chose, then on the
 * other side; each out of the rail and inside the map across. On the chosen side it may still reach past the top or the
 * bottom of a map lower than it (a phone turned): the map is moved to show it whole, and a move sideways keeps it off
 * the control it passed whatever that move is. The other side is taken only where it fits whole. None, or none within
 * `maxShift` of its anchor: the chosen placement, with `covers`.
 * @param {{ x: number, y: number, width: number, height: number, area: Box, controls: Box[],
 *   v: string, offsetX: number, offsetY: number, otherY: number, shift: number, maxShift: number, placement: Placement }} input
 *   `area` where the popup may be (placementArea); `offsetX`, `offsetY`, `shift` and `placement` what placeOverlay chose,
 *   `otherY` the offset on the other side of the anchor, `maxShift` the most it may be moved sideways
 * @returns {Placement}
 */
function clearOfControls({ x, y, width, height, area, controls, v, offsetX, offsetY, otherY, shift, maxShift, placement }) {
    const coversNone = (/** @type {Box} */ box) => !overlapsAny(box, controls);
    if (coversNone(popupBox(x, y, width, height, v, offsetX, offsetY))) return placement;
    // The offset before any move sideways, and the left edge of the popup there
    const unshifted = offsetX - shift;
    const centredLeft = x + unshifted - width / 2;
    const moves = [shift, ...controls.flatMap(control => [
        control.right + CONTROL_CLEARANCE_PX - centredLeft,
        control.left - CONTROL_CLEARANCE_PX - width - centredLeft
    ])].filter(move => Math.abs(move) <= maxShift).sort((a, b) => Math.abs(a - shift) - Math.abs(b - shift));
    const sides = [{ v, offsetY, whole: false }, { v: v === 'bottom' ? 'top' : 'bottom', offsetY: otherY, whole: true }];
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
 * @returns {number}
 */
export function tokenPx(element, name, fallback) {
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

/**
 * The width the zoom and selection buttons keep on the left of the map, in px (the `--map-left-reserve` token).
 * @param {import('ol/Map').default} map
 * @returns {number}
 */
export function mapLeftReserve(map) {
    return tokenPx(map.getTargetElement(), '--map-left-reserve', FALLBACK_LEFT_PX);
}

/**
 * The controls over a map: those of OpenLayers (zoom, rotation, attribution) and the Hub's buttons, all `.ol-control`,
 * the way back and name of the map viewer (`.map-title`), and what holds controls over the map (the layers with their opacity sliders,
 * `.map-bottom-panel`, the window of a video, `.map-video-panel`): a popup over them would hide what the user opened them
 * for, and one under them (the window is above the popups) would be hidden itself
 */
export const MAP_CONTROL_SELECTOR = '.ol-control, .map-bottom-panel, .map-video-panel, .map-title';

/**
 * The boxes of the controls shown over a map, in the pixels of the map (those of getPixelFromCoordinate): the controls
 * in the map and beside it in its `.map-container` (buttons and panels the page puts over the map). A hidden one (the
 * rotation button while the map points north) is left out.
 * @param {import('ol/Map').default} map
 * @returns {Box[]}
 */
export function mapControlBoxes(map) {
    const viewport = mapViewport(map);
    if (!viewport) return [];
    const scope = controlScope(map) ?? viewport;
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
const mapViewport = (/** @type {import('ol/Map').default} */ map) => map.getViewport?.() ?? map.getTargetElement?.() ?? null;

/** The `.map-container` that holds the map and what the page puts over it (its buttons and panels), if any */
const controlScope = (/** @type {import('ol/Map').default} */ map) => map.getTargetElement?.()?.closest?.('.map-container') ?? null;

/**
 * Calls `onChange` when the controls over a map change: a panel over it appears, goes or changes size (the layers
 * panel unfolded, a layer added to it), so that what keeps off the controls (the labels of the annotations) is placed again;
 * a move of the view is told by the map itself (moveend). The controls are those of mapControlBoxes in the map's
 * `.map-container`; one the page adds or takes away there is found when it does. Nothing without such a container.
 * @param {import('ol/Map').default} map
 * @param {() => void} onChange
 * @returns {() => void}  stops watching
 */
export function observeMapControls(map, onChange) {
    const scope = controlScope(map);
    if (!scope || typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') return () => {};
    /** @type {Set<Element>} */
    const watched = new Set();
    // A control observed is reported once at once, then on each change of its size
    const sizes = new ResizeObserver(() => onChange());
    const scan = () => {
        let gone = false;
        for (const control of watched) {
            if (control.isConnected) continue;
            watched.delete(control);
            sizes.unobserve(control);
            gone = true;
        }
        for (const control of scope.querySelectorAll(MAP_CONTROL_SELECTOR)) {
            if (watched.has(control)) continue;
            watched.add(control);
            sizes.observe(control);
        }
        if (gone) onChange();
    };
    // The page's panels are children of the container (shown and hidden by the page); the controls of OpenLayers stay
    const children = new MutationObserver(scan);
    children.observe(scope, { childList: true });
    scan();
    return () => {
        children.disconnect();
        sizes.disconnect();
        watched.clear();
    };
}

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
 *   map (mapControlBoxes), or says that it `covers` one; the placement then names the controls, so that a move of the map
 *   to show the overlay (panOverlayIntoView) keeps any overlay off them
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
    return { ...placement, box: overlayBox(pixel, [width, height], placement), visible, ...(clearOfControls ? { controls } : {}) };
}

/**
 * How far a placed overlay has to go ([dx, dy] in px, + to the right and down) to be whole in the part of the map on the
 * screen, `margin` px inside its edges: as little as it takes; for an overlay placed off the controls (its `controls`),
 * to the nearest place there that is off them too (clearSpotMove), when there is one. [0, 0] when it is whole there.
 * @param {{ box: Box, visible: Box, controls?: Box[] }} placed
 * @param {number} [margin]
 * @returns {number[]}
 */
export function moveIntoView({ box, visible, controls = [] }, margin = 0) {
    const along = (/** @type {number} */ start, /** @type {number} */ end, /** @type {number} */ low, /** @type {number} */ high) => {
        if (start < low) return low + margin - start;
        if (end > high) return high - margin - end;
        return 0;
    };
    return (controls.length ? clearSpotMove({ box, visible, controls, margin }) : null)
        ?? [along(box.left, box.right, visible.left, visible.right), along(box.top, box.bottom, visible.top, visible.bottom)];
}

/**
 * Moves the map, as little as it takes, so that a placed overlay (keepOverlayInView) is whole in the part of the map on
 * the screen, `margin` px inside its edges; as OpenLayers' Overlay.panIntoView does with the whole map, which shows an
 * overlay in the part of a map that is past the screen or clipped. An overlay placed off the controls (its `controls`)
 * is moved to the nearest place there that is off them too (clearSpotMove), when there is one. For a popup that points
 * at its pin (the pin moves with it).
 * @param {import('ol/Map').default} map
 * @param {PlacedOverlay} placed
 * @param {{ margin?: number, duration?: number }} [options]
 * @returns {boolean}  whether the map moves
 */
export function panOverlayIntoView(map, placed, { margin = 20, duration } = {}) {
    const [dx, dy] = moveIntoView(placed, margin);
    if (!dx && !dy) return false;
    const view = map.getView();
    const centre = view.getCenter();
    const centrePixel = centre && map.getPixelFromCoordinate(centre);
    if (!centrePixel) return false;
    // The overlay moves with the map: the centre of the view goes the other way
    view.animate({ center: map.getCoordinateFromPixel([centrePixel[0] - dx, centrePixel[1] - dy]), duration });
    return true;
}

/**
 * Moves a placed overlay itself, by its offset, as panOverlayIntoView would move the map: whole in the part of the map on
 * the screen and off its controls, with no move of the map, so its point stays where the user found it. For a popup that
 * stands apart from its point and may be anywhere around it (the photo popup, which the user can drag away too).
 * @param {import('ol/Overlay').default} overlay  placed (keepOverlayInView)
 * @param {PlacedOverlay} placed
 * @param {{ margin?: number }} [options]
 * @returns {boolean}  whether the overlay moves
 */
export function shiftOverlayIntoView(overlay, placed, { margin = 20 } = {}) {
    const [dx, dy] = moveIntoView(placed, margin);
    if (!dx && !dy) return false;
    overlay.setOffset([placed.offset[0] + dx, placed.offset[1] + dy]);
    return true;
}

/**
 * Where an overlay of the box `box` goes to be whole in `visible`, `margin` px inside its edges, and off every control
 * (CONTROL_CLEARANCE_PX from it), as the least move from where it is, in px ([dx, dy]: + to the right and down): [0, 0]
 * when it is whole in `visible` and off them already; null when no place there holds it. The places tried are where it
 * is, held inside the edges, and just past each side of each control, across and down: the nearest place that is free
 * is one of them.
 * @param {{ box: Box, visible: Box, controls?: Box[], margin?: number }} input
 * @returns {number[] | null}
 */
export function clearSpotMove({ box, visible, controls = [], margin = 0 }) {
    const inside = box.left >= visible.left && box.right <= visible.right && box.top >= visible.top && box.bottom <= visible.bottom;
    if (inside && !overlapsAny(box, controls)) return [0, 0];
    // A place it is moved to keeps the clearance from every control
    const kept = controls.map(({ left, top, right, bottom }) => ({
        left: left - CONTROL_CLEARANCE_PX, top: top - CONTROL_CLEARANCE_PX, right: right + CONTROL_CLEARANCE_PX, bottom: bottom + CONTROL_CLEARANCE_PX
    }));
    const coversNone = (/** @type {Box} */ candidate) => !overlapsAny(candidate, kept);
    const width = box.right - box.left;
    const height = box.bottom - box.top;
    const [lowX, highX] = [visible.left + margin, visible.right - margin - width];
    const [lowY, highY] = [visible.top + margin, visible.bottom - margin - height];
    if (highX < lowX || highY < lowY) return null;
    const held = (/** @type {number} */ value, /** @type {number} */ low, /** @type {number} */ high) => Math.min(Math.max(value, low), high);
    const xs = [held(box.left, lowX, highX), lowX, highX,
        ...controls.flatMap(control => [control.right + CONTROL_CLEARANCE_PX, control.left - CONTROL_CLEARANCE_PX - width])];
    const ys = [held(box.top, lowY, highY), lowY, highY,
        ...controls.flatMap(control => [control.bottom + CONTROL_CLEARANCE_PX, control.top - CONTROL_CLEARANCE_PX - height])];
    /** @type {{ move: number[], length: number } | null} */
    let best = null;
    for (const x of xs) {
        if (x < lowX || x > highX) continue;
        for (const y of ys) {
            if (y < lowY || y > highY) continue;
            if (!coversNone({ left: x, top: y, right: x + width, bottom: y + height })) continue;
            const move = [x - box.left, y - box.top];
            const length = Math.hypot(move[0], move[1]);
            if (!best || length < best.length) best = { move, length };
        }
    }
    return best ? best.move : null;
}

/**
 * The tallest an overlay `width` px wide may be to fit whole in `visible`, `margin` px inside its edges, and off every
 * control (CONTROL_CLEARANCE_PX from it): the longest stretch down that some place across leaves free (the places tried
 * are those of clearSpotMove). A popup kept to it can always be moved where it is whole and off the controls; one wider
 * than `visible` gets the whole height.
 * @param {{ width: number, visible: Box, controls?: Box[], margin?: number }} input
 * @returns {number}
 */
export function overlayRoom({ width, visible, controls = [], margin = 0 }) {
    const top = visible.top + margin;
    const bottom = visible.bottom - margin;
    const [lowX, highX] = [visible.left + margin, visible.right - margin - width];
    if (highX < lowX) return Math.max(0, bottom - top);
    const xs = [lowX, highX, ...controls.flatMap(control => [control.right + CONTROL_CLEARANCE_PX, control.left - CONTROL_CLEARANCE_PX - width])]
        .filter(x => x >= lowX && x <= highX);
    let room = 0;
    for (const x of xs) {
        // The controls across that place, top first, each with its clearance above and below
        const across = controls.filter(control => control.left < x + width && x < control.right)
            .map(control => [control.top - CONTROL_CLEARANCE_PX, control.bottom + CONTROL_CLEARANCE_PX])
            .sort((a, b) => a[0] - b[0]);
        let from = top;
        for (const [start, end] of across) {
            room = Math.max(room, Math.min(start, bottom) - from);
            from = Math.max(from, end);
        }
        room = Math.max(room, bottom - from);
    }
    return Math.max(0, room);
}

/**
 * Keeps a popup within the room of the part of the map on the screen (overlayRoom): its element gets the room as the
 * `--map-overlay-room` custom property (px), which its style takes as its max-height, scrolling or shrinking its body.
 * @param {import('ol/Map').default} map
 * @param {HTMLElement} element  the popup
 * @param {{ width?: number, margin?: number }} [options]  `width`: the widest the popup gets (its width now by default)
 * @returns {number | null}  the room; null while the map is not laid out
 */
export function fitOverlayToRoom(map, element, { width = element.offsetWidth, margin = 0 } = {}) {
    const visible = visibleMapBox(map);
    if (!visible) return null;
    const room = Math.floor(overlayRoom({ width, visible, controls: mapControlBoxes(map), margin }));
    element.style.setProperty(OVERLAY_ROOM_PROPERTY, `${room}px`);
    return room;
}

/** The custom property of a popup that holds the room it may take (fitOverlayToRoom) */
export const OVERLAY_ROOM_PROPERTY = '--map-overlay-room';

/**
 * The size of a map when its popup was last placed, to tell the moves of its view by their cause: a change of the
 * map's size (a phone turned, a window resized) moves the view without the user, and OpenLayers keeps the centre, so a
 * pin near an edge can fall out of the map. A popup is placed again and brought into view after such a move, never
 * closed: only a move of the user (a drag, a zoom) that takes its pin out of the map may close it.
 * @param {import('ol/Map').default} map
 * @returns {{ placed: () => void, resized: () => boolean }}  `placed`: the popup was placed at the size the map has
 *   now; `resized`: the map has another size than when the popup was last placed
 */
export function trackPlacedSize(map) {
    /** @type {number[] | null} */
    let size = null;
    return {
        placed() {
            const now = map.getSize();
            size = now ? [now[0], now[1]] : null;
        },
        resized() {
            const now = map.getSize();
            return !!now && (!size || now[0] !== size[0] || now[1] !== size[1]);
        }
    };
}
