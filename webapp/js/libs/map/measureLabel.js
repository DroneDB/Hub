// @ts-check
/**
 * The label of a measurement or a point annotation on the map: one for points, lines and areas, whoever makes it (the
 * measure control, the import of a file, the stockpile, contour and profile tools). Small at rest (the name and the
 * value, the colour of the annotation as its accent); open, it also shows the description and its buttons. All the
 * labels of a map are placed together, off the controls of the map and off each other.
 */
import Overlay from 'ol/Overlay';
import { toLonLat } from 'ol/proj';
import { LineString, Point, Polygon } from 'ol/geom';
import { unByKey } from 'ol/Observable';
import { copyText } from '@/composables/useCopyText';
import { latLonText, latLonDmsText } from '@/libs/format';
import { renderMarkdown } from '@/libs/markdown';
import { safeColour } from '@/libs/map/measurementColour';
import { isAnnotationType } from '@/libs/map/annotationIds';
import { ANALYSIS_MEASUREMENT_TYPES } from '@/libs/map/analysisStyles';
import {
    placeOverlay, overlayBox, overlapsAny, placementArea, moveIntoView, mapRailReserve, mapControlBoxes, visibleMapBox, observeMapControls
} from '@/libs/map/overlayPlacement';
import { lineInView, areaInView } from '@/libs/map/partInView';

export const LABEL_CLASS = 'ol-label';
/** The class of a label that shows its description and buttons: its annotation is hovered, tapped or selected */
export const LABEL_OPEN_CLASS = 'ol-label-open';
/** The class of the open label of the annotation under the pointer: it is drawn over the other open ones too */
export const LABEL_HOVERED_CLASS = 'ol-label-hovered';
/** The class of a label that shows only while it is open, whatever the labels of the map do (labelShowsOnHover) */
export const LABEL_HOVER_ONLY_CLASS = 'ol-label-hover-only';
/** The class of a label below its anchor: its arrow points up */
export const LABEL_BELOW_CLASS = 'ol-label-below';
/**
 * The class of a label left out while nothing of its annotation is in view, or while no place beside it keeps it off the
 * controls and the other labels: as the names of a map that would overlap are left out, it shows again once the view or
 * the controls leave it a place. Its shape and its reference stay on the map.
 */
export const LABEL_LEFT_OUT_CLASS = 'ol-label-left-out';
/** The class of a label whose point is being dragged by its move handle */
export const LABEL_MOVING_CLASS = 'ol-label-moving';
/** The CSS property that moves the arrow of a label from its middle (px), back to the anchor the label was moved away from */
export const LABEL_ARROW_SHIFT = '--ol-label-arrow-shift';
/** The CSS property that carries the colour of the annotation */
export const LABEL_ACCENT = '--ol-label-accent';

/** The class of a map (on its viewport) whose labels show only while open (css/map-labels.css) */
export const LABELS_ON_HOVER_CLASS = 'ol-labels-on-hover';
/** The class of a map (on its viewport) whose labels take no pointer events: a tool, the edit mode or a drawing has them */
export const LABELS_INERT_CLASS = 'ol-labels-inert';
/** The class of a map (on its viewport) whose annotations and measurements are all hidden */
export const ANNOTATIONS_HIDDEN_CLASS = 'ol-annotations-hidden';

/** How far a label stands from its anchor, above or below it (px) */
const LABEL_GAP_PX = 12;
/** How far below its anchor a label starts when a reference is drawn there (measureControl's badge, 16 px under it) */
const BELOW_REFERENCE_PX = 34;
/**
 * The arrow of a label stands out of its box by 0.5rem (css/map-labels.css, .ol-label::after): the box another label
 * keeps off reaches that far above and below, so no arrow points into another label
 */
const ARROW_PX = 8;
/**
 * How near the end of its label the arrow stays (css/map-labels.css, 0.75rem: off the rounded corner): a label moved
 * sideways by more than half its width less this points beside its anchor
 */
const ARROW_END_PX = 12;
/** How long the copy button shows its check mark after a copy */
const COPIED_FEEDBACK_MS = 1500;

/**
 * Whether the label of a measurement shows only while its feature is hovered: the measurements a tool makes (the contours,
 * by the hundred) and the analysis overlays (a stockpile, a profile), which would cover the map.
 * @param {unknown} measurementType
 */
export const labelShowsOnHover = measurementType =>
    !isAnnotationType(measurementType) || ANALYSIS_MEASUREMENT_TYPES.includes(/** @type {any} */ (measurementType));

/**
 * Whether a measurement is shown: a hidden group gives its features an empty style.
 * @param {import('ol/Feature').default} feature
 */
export function isFeatureShown(feature) {
    const style = feature.getStyle?.();
    return !(Array.isArray(style) && style.length === 0);
}

/**
 * Whether a label is on show on its map, as css/map-labels.css says (a label left out for lack of room aside).
 * @param {HTMLElement} element  the label
 * @param {Element | null | undefined} viewport  the viewport of its map
 */
export function isLabelShown(element, viewport) {
    const map = (/** @type {string} */ name) => !!viewport?.classList?.contains(name);
    if (element.style.display === 'none' || map(ANNOTATIONS_HIDDEN_CLASS)) return false;
    return element.classList.contains(LABEL_OPEN_CLASS)
        || !(element.classList.contains(LABEL_HOVER_ONLY_CLASS) || map(LABELS_ON_HOVER_CLASS));
}

/**
 * The label under a pointer event of a map, or null. The labels let events through to the map (so that a wheel or a drag
 * on one moves the map): a press or a hover there is the label's, not that of what is drawn under it.
 * @param {{ originalEvent?: { target?: EventTarget | null } | null }} event
 * @returns {Element | null}
 */
export function labelAt({ originalEvent }) {
    const target = originalEvent?.target;
    return target instanceof Element ? target.closest(`.${LABEL_CLASS}`) : null;
}

/**
 * The measurement whose label is under a pointer event of a map, or null.
 * @param {{ originalEvent?: { target?: EventTarget | null } | null }} event
 * @param {import('ol/source/Vector').default} source  the measurements
 * @returns {import('ol/Feature').default | null}
 */
export function labelFeatureAt(event, source) {
    const label = labelAt(event);
    return (label && source.getFeatures().find(f => f.get('measureTooltipElement') === label)) || null;
}

/**
 * Where the label of a measurement hangs while that place is in view (anchorInView): a point, the inside of an area, the
 * end of a line.
 * @param {import('ol/geom').Geometry | undefined} geometry
 * @returns {number[] | undefined}
 */
function labelAnchor(geometry) {
    if (geometry instanceof Point) return geometry.getCoordinates();
    if (geometry instanceof Polygon) return geometry.getInteriorPoint().getCoordinates();
    if (geometry instanceof LineString) return geometry.getLastCoordinate();
    return undefined;
}

/**
 * The buttons of a label: copy of the coordinates of a point for everyone, and move (a point), edit and delete for
 * whoever may change the measurement.
 * @param {boolean} point
 * @param {boolean} editable
 */
function actionsHtml(point, editable) {
    const button = (/** @type {string} */ action, /** @type {string} */ name, /** @type {string} */ icon, title = name) =>
        `<button type="button" class="ol-label-${action}" title="${title}" aria-label="${name}"><i class="${icon}" aria-hidden="true"></i></button>`;
    return [
        editable && point ? button('move', 'Move point', 'fa-solid fa-up-down-left-right', 'Move point: drag this handle to the new place') : '',
        editable ? button('edit', 'Edit annotation', 'fa-solid fa-pencil') : '',
        point ? button('copy', 'Copy coordinates', 'fa-regular fa-copy') : '',
        editable ? button('delete', point ? 'Delete point' : 'Delete annotation', 'fa-solid fa-trash') : ''
    ].join('');
}

/**
 * Writes what a label says from its feature: texts, the colour and the title of the copy button, never the elements, so
 * the buttons and their handlers stay. Names, values and descriptions may come from a file another user wrote: texts
 * are set as text, the description is Markdown rendered and sanitised for a text from outside (no raw HTML, no image
 * loaded, web links only, in a new tab), and only a hexadecimal colour is used.
 * @param {HTMLElement} element
 * @param {import('ol/Feature').default} feature
 */
function writeLabel(element, feature) {
    const part = (/** @type {string} */ name) => /** @type {HTMLElement | null} */ (element.querySelector(`.ol-label-${name}`));
    const set = (/** @type {string} */ name, /** @type {unknown} */ text) => {
        const node = part(name);
        if (node) node.textContent = text ? String(text) : '';
    };
    const accent = safeColour(feature.get('stroke'));
    if (accent) element.style.setProperty(LABEL_ACCENT, accent);
    else element.style.removeProperty(LABEL_ACCENT);

    const name = feature.get('name');
    set('name', name);

    const geometry = feature.getGeometry();
    if (geometry instanceof Point) {
        const [lon, lat] = toLonLat(geometry.getCoordinates());
        // A point has no value: one without a name shows its coordinates (the same in degrees, minutes, seconds as tooltip)
        set('value', name ? '' : latLonText(lat, lon));
        const value = part('value');
        if (value) value.title = name ? '' : latLonDmsText(lat, lon);
        const copy = part('copy');
        if (copy) copy.title = `Copy coordinates: ${latLonText(lat, lon)}`;
    } else {
        set('value', feature.get('tooltipText'));
    }

    const description = part('description');
    const text = feature.get('description');
    if (description) description.innerHTML = text ? renderMarkdown(text, { allowImages: false }) : '';
}

/**
 * @typedef {import('ol/Feature').default} OlFeature
 * @typedef {{ onEdit: (feature: OlFeature) => void, onDelete: (feature: OlFeature) => void, onMoved: (feature: OlFeature, from: number[]) => void, editable?: boolean }} LabelActions
 * onMoved: the point was dragged to another place by the move handle (`from`: its map coordinates before);
 * editable: false for a user who cannot write the dataset (true by default)
 */

/**
 * The move handle of a point's label: dragging it moves the point by the distance the pointer moves, so the label,
 * which hangs from its point, stays under the pointer. The point is at its new place when the handle is released
 * (`onMoved`); Esc or a cancelled pointer put it back. The pointer is captured by the handle while it drags, so the
 * map does not pan and the moves keep coming when the pointer leaves the handle.
 * @param {import('ol/Map').default} map
 * @param {HTMLElement} element
 * @param {Overlay} overlay  the overlay of the label, at the point
 * @param {OlFeature} feature
 * @param {LabelActions['onMoved']} onMoved
 */
function wireMoveHandle(map, element, overlay, feature, onMoved) {
    const handle = /** @type {HTMLElement} */ (element.querySelector('.ol-label-move'));
    const point = () => /** @type {Point} */ (feature.getGeometry());
    /** @type {{ pointerId: number, from: number[], start: number[], moved: boolean } | null} */
    let drag = null;

    const place = (/** @type {number[]} */ coordinate) => {
        point().setCoordinates(coordinate);
        overlay.setPosition(coordinate);
    };
    const end = (/** @type {boolean} */ keep) => {
        if (!drag) return;
        const { pointerId, from, moved } = drag;
        drag = null;
        document.removeEventListener('keydown', onKey, true);
        element.classList.remove(LABEL_MOVING_CLASS);
        if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
        if (!moved) return;
        if (keep) onMoved(feature, from);
        else place(from);
    };
    const onKey = (/** @type {KeyboardEvent} */ e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        end(false);
    };

    // lifetime: element (the handle of this label goes with it)
    handle.addEventListener('pointerdown', e => {
        if (e.button !== 0 || drag) return;
        e.preventDefault();
        e.stopPropagation();
        drag = { pointerId: e.pointerId, from: point().getCoordinates(), start: map.getEventCoordinate(e), moved: false };
        handle.setPointerCapture(e.pointerId);
        element.classList.add(LABEL_MOVING_CLASS);
        // Esc while dragging puts the point back; removed by end()
        document.addEventListener('keydown', onKey, true);
    });
    // lifetime: element (the handle of this label goes with it)
    handle.addEventListener('pointermove', e => {
        if (!drag || e.pointerId !== drag.pointerId) return;
        const at = map.getEventCoordinate(e);
        drag.moved = true;
        place([drag.from[0] + at[0] - drag.start[0], drag.from[1] + at[1] - drag.start[1]]);
    });
    // lifetime: element (the handle of this label goes with it)
    handle.addEventListener('pointerup', e => { if (drag && e.pointerId === drag.pointerId) end(true); });
    // lifetime: element (the handle of this label goes with it)
    handle.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.pointerId) end(false); });
    // A press is a drag, not a click
    // lifetime: element (the handle of this label goes with it)
    handle.addEventListener('click', e => e.preventDefault());
}

/**
 * @param {import('ol/Map').default} map
 * @param {HTMLElement} element
 * @param {Overlay} overlay
 * @param {OlFeature} feature
 * @param {LabelActions} actions
 */
function wireActions(map, element, overlay, feature, { onEdit, onDelete, onMoved }) {
    const button = (/** @type {string} */ action) => /** @type {HTMLElement | null} */ (element.querySelector(`.ol-label-${action}`));
    if (button('move')) wireMoveHandle(map, element, overlay, feature, onMoved);
    // lifetime: element (the buttons of this label go with it)
    button('edit')?.addEventListener('click', e => { e.preventDefault(); onEdit(feature); });
    // lifetime: element (the buttons of this label go with it)
    button('delete')?.addEventListener('click', e => { e.preventDefault(); onDelete(feature); });
    const copy = button('copy');
    // lifetime: element (the buttons of this label go with it)
    copy?.addEventListener('click', e => {
        e.preventDefault();
        const [lon, lat] = toLonLat(/** @type {Point} */ (feature.getGeometry()).getCoordinates());
        copyText(latLonText(lat, lon)).then(() => {
            const icon = copy.querySelector('i');
            if (!icon) return;
            icon.className = 'fa-solid fa-check';
            // lifetime: defer (restores the icon of a button that may be gone; harmless then)
            setTimeout(() => { icon.className = 'fa-regular fa-copy'; }, COPIED_FEEDBACK_MS);
        });
    });
}

// ---- Placement ---------------------------------------------------------------------------

/**
 * The labels a map has, and the listeners that keep them in view: one `moveend` listener, one listener of the map's
 * overlays and one watch of its controls for the whole map, however many labels there are. `boxes`: where the labels on
 * show were placed, each with its arrow; that of a label open under the pointer alone stays the one it has at rest.
 * `placedOpen`: the labels that were open when they were all placed, so the others are around their larger boxes.
 * @typedef {{ element: HTMLElement, feature: OlFeature }} MapLabel
 * @typedef {{ labels: Map<Overlay, MapLabel>, boxes: Map<Overlay, import('./overlayPlacement').Box>, placedOpen: Set<Overlay>, keys: import('ol/events').EventsKey[], renderKey: any, stopControls: () => void }} MapLabels
 */
/** @type {WeakMap<import('ol/Map').default, MapLabels>} */
const labelsOfMap = new WeakMap();

/** Where each label on show is at rest: it grows from there when it opens, and goes back there when it closes. @type {WeakMap<HTMLElement, import('./overlayPlacement').Placement>} */
const restingAt = new WeakMap();
/**
 * Where each open label is, and the resolution of the view then: its side and its place stay until it closes, so it does
 * not flicker, or until a zoom, which brings the annotations nearer to each other or takes them apart.
 * @type {WeakMap<HTMLElement, { placement: import('./overlayPlacement').Placement, resolution: number | undefined }>}
 */
const heldAt = new WeakMap();

/**
 * Which of the labels of a map comes first when two would cover each other: the one under the pointer,
 * then an open one, then the label of the annotation the user opened or selected last (a tap or a click on it or on its
 * label, a measurement drawn, edited or moved, one selected in the list of measurements), then the others in the order of
 * their features (the order they were first shown in: the order of the features of the file). Kept on the feature, so a
 * label made again keeps its rank.
 */
/** @type {WeakMap<OlFeature, number>} */
const pickedAt = new WeakMap();
/** @type {WeakMap<OlFeature, number>} */
const shownFirstAt = new WeakMap();
let picks = 0;
let firstShows = 0;

/** @param {Map<Overlay, MapLabel>} labels @returns {[Overlay, MapLabel][]} */
function byRank(labels) {
    const has = (/** @type {MapLabel} */ l, /** @type {string} */ name) => Number(l.element.classList.contains(name));
    return [...labels]
        .map(label => ({
            label,
            open: has(label[1], LABEL_HOVERED_CLASS) + has(label[1], LABEL_OPEN_CLASS),
            pick: pickedAt.get(label[1].feature) ?? 0,
            order: shownFirstAt.get(label[1].feature) ?? Infinity
        }))
        .sort((a, b) => b.open - a.open || b.pick - a.pick || a.order - b.order)
        .map(({ label }) => label);
}

/**
 * Puts a label of its overlay where a placement says; what it has already is not written again (each write moves it).
 * @param {Overlay} overlay
 * @param {HTMLElement} element
 * @param {import('./overlayPlacement').Placement} placement
 */
function applyPlacement(overlay, element, { positioning, offset, covers }) {
    element.classList.toggle(LABEL_LEFT_OUT_CLASS, !!covers);
    if (overlay.getPositioning() !== positioning) {
        overlay.setPositioning(/** @type {any} */ (positioning));
        element.classList.toggle(LABEL_BELOW_CLASS, positioning.startsWith('top'));
    }
    const [x, y] = overlay.getOffset();
    if (x === offset[0] && y === offset[1]) return;
    overlay.setOffset(offset);
    // Moved sideways to stay in the map (an anchor near its left edge, or near the rail): the arrow still points at it
    element.style.setProperty(LABEL_ARROW_SHIFT, `${-offset[0]}px`);
}

/**
 * What the labels are placed in: the map, the part of it on the screen, its controls and the scale of its view.
 * @typedef {{ mapSize: number[], railReserve: number, controls: import('./overlayPlacement').Box[], visible: import('./overlayPlacement').Box, resolution: number | undefined }} LabelRoom
 * @param {import('ol/Map').default} map
 * @returns {LabelRoom | null}  null while the map has no size
 */
function labelRoom(map) {
    const mapSize = map.getSize();
    if (!mapSize) return null;
    return {
        mapSize,
        railReserve: mapRailReserve(map),
        controls: mapControlBoxes(map),
        visible: visibleMapBox(map) ?? { left: 0, top: 0, right: mapSize[0], bottom: mapSize[1] },
        resolution: map.getView?.()?.getResolution()
    };
}

/**
 * Where a label hangs now. The usual place (labelAnchor) while it is in view; else, for a line or an area of which only a
 * part is in view, a place on that part, so whoever looks at a detail of a large shape reads its name and value without
 * a zoom out. Null when nothing of it is in view: a point outside it, a shape somewhere else.
 * @param {import('ol/Map').default} map
 * @param {import('ol/geom').Geometry | undefined} geometry
 * @param {LabelRoom} room
 * @returns {{ coordinate: number[], pixel: number[] } | null | undefined}  undefined while the map cannot tell (not laid out)
 */
function anchorInView(map, geometry, { visible, mapSize, railReserve }) {
    const coordinate = labelAnchor(geometry);
    const pixel = coordinate && map.getPixelFromCoordinate(coordinate);
    if (!coordinate || !pixel) return undefined;
    const within = (/** @type {import('./overlayPlacement').Box} */ box) =>
        pixel[0] >= box.left && pixel[0] <= box.right && pixel[1] >= box.top && pixel[1] <= box.bottom;
    const usual = { coordinate, pixel };
    if (geometry instanceof Point) return within(visible) ? usual : null;
    // The arrow of a label reaches no nearer to the sides than its end (ARROW_END_PX)
    const area = placementArea(mapSize, railReserve, visible);
    const reached = { ...area, left: area.left + ARROW_END_PX, right: area.right - ARROW_END_PX };
    if (within(reached)) return usual;
    const pixels = (/** @type {number[][]} */ line) => line.map(c => map.getPixelFromCoordinate(c));
    let part = null;
    if (geometry instanceof Polygon) part = areaInView(geometry.getCoordinates().map(pixels), reached);
    else if (geometry instanceof LineString) part = lineInView(pixels(geometry.getCoordinates()), reached);
    if (part) return { coordinate: map.getCoordinateFromPixel(part), pixel: part };
    return within(visible) ? usual : null;
}

/**
 * Where a label goes: above its anchor, or below it when there is no room above, off the controls of the map and off the
 * labels placed before it, moved sideways only as far as its arrow reaches its anchor; else left out (`covers`). An open
 * label keeps the place it has while it holds (heldAt) and is whole in view there, off the controls. The one the user is
 * at (`first`) is always shown: it grows from where it was at rest, over the other labels, moved only as far as it takes
 * to be on the screen and off the controls.
 * @param {{ element: HTMLElement, feature: OlFeature, pixel: number[], size: number[] }} label
 * @param {LabelRoom} room
 * @param {Iterable<import('./overlayPlacement').Box>} others  the labels it keeps off
 * @param {boolean} first
 * @returns {import('./overlayPlacement').Placement}
 */
function placementOf({ element, feature, pixel, size }, { resolution, ...room }, others, first) {
    const below = feature.get('ref') ? BELOW_REFERENCE_PX : LABEL_GAP_PX;
    const maxShift = first ? Infinity : Math.max(0, size[0] / 2 - ARROW_END_PX);
    // Only the boxes within what a label may take around its anchor can meet it
    const reach = [size[0] / 2 + maxShift, below + size[1] + ARROW_PX];
    const nearby = first ? [] : [...others].filter(box => box.right > pixel[0] - reach[0] && box.left < pixel[0] + reach[0]
        && box.bottom > pixel[1] - reach[1] && box.top < pixel[1] + reach[1]);
    const usual = () => placeOverlay({
        ...room, pixel, size, maxShift, controls: [...room.controls, ...nearby],
        base: { positioning: 'bottom-center', offset: [0, -LABEL_GAP_PX], oppositeOffsetY: below }
    });
    if (!element.classList.contains(LABEL_OPEN_CLASS)) return usual();
    const visible = placementArea(room.mapSize, room.railReserve, room.visible);
    const held = heldAt.get(element);
    if (held && held.resolution === resolution) {
        const box = overlayBox(pixel, size, held.placement);
        const whole = box.left >= visible.left && box.right <= visible.right && box.top >= visible.top && box.bottom <= visible.bottom;
        if (whole && !overlapsAny(box, [...room.controls, ...nearby])) return held.placement;
    }
    let placement = (first && restingAt.get(element)) || usual();
    if (first) {
        const { positioning, offset } = placement;
        const [dx, dy] = moveIntoView({ box: overlayBox(pixel, size, placement), visible, controls: room.controls });
        placement = { positioning, offset: [offset[0] + dx, offset[1] + dy] };
    }
    if (!placement.covers) heldAt.set(element, { placement, resolution });
    return placement;
}

/**
 * Places the labels of the map (placementOf), each off those placed before it (byRank), or, with `only`, those alone:
 * what opens or closes under the pointer moves no other label, and one that closes goes back where it was at rest.
 * A label hangs from the part of its annotation in view (anchorInView); one with none is left out without being measured.
 * Every size and pixel is read before any placement is written, so hundreds of labels cost one layout, not one each.
 * @param {import('ol/Map').default} map
 * @param {MapLabels} entry
 * @param {[Overlay, MapLabel][] | null} [only]
 * @returns {boolean}  false when a label could not be placed (the map or the label has no size yet)
 */
function placeNow(map, entry, only = null) {
    const room = labelRoom(map);
    if (!room) return false;
    const viewport = map.getViewport?.();
    const { boxes, placedOpen } = entry;
    if (!only) {
        boxes.clear();
        placedOpen.clear();
    }
    const forget = (/** @type {Overlay} */ overlay, /** @type {HTMLElement} */ element) => {
        restingAt.delete(element);
        boxes.delete(overlay);
    };
    let complete = true;
    const measured = [];
    /** @type {HTMLElement[]} */
    const outside = [];
    for (const [overlay, { element, feature }] of only ?? byRank(entry.labels)) {
        if (!isLabelShown(element, viewport)) {
            forget(overlay, element);
            continue;
        }
        const anchor = anchorInView(map, feature.getGeometry(), room);
        if (anchor === null) {
            outside.push(element);
            forget(overlay, element);
            continue;
        }
        const size = anchor ? [element.offsetWidth, element.offsetHeight] : [0, 0];
        if (anchor && size[0] > 0 && size[1] > 0) measured.push({ overlay, element, feature, ...anchor, size });
        else complete = false;
    }
    for (const element of outside) element.classList.add(LABEL_LEFT_OUT_CLASS);
    measured.forEach((label, i) => {
        const { overlay, element, coordinate, pixel, size } = label;
        if (String(overlay.getPosition()) !== String(coordinate)) overlay.setPosition(coordinate);
        const open = element.classList.contains(LABEL_OPEN_CLASS);
        const first = open && (only ? element.classList.contains(LABEL_HOVERED_CLASS) : i === 0);
        if (only && first) {
            // Where it is at rest is kept for when it closes
            applyPlacement(overlay, element, placementOf(label, room, [], first));
            return;
        }
        const rest = only && !open ? restingAt.get(element) : null;
        if (!rest) boxes.delete(overlay);
        const placement = rest ?? placementOf(label, room, boxes.values(), first);
        applyPlacement(overlay, element, placement);
        // The others are placed around an open label: where it was at rest may be taken when it closes
        if (open || placement.covers) restingAt.delete(element);
        else restingAt.set(element, placement);
        if (rest || placement.covers) return;
        const box = overlayBox(pixel, size, placement);
        boxes.set(overlay, { ...box, top: box.top - ARROW_PX, bottom: box.bottom + ARROW_PX });
        if (!only && open) placedOpen.add(overlay);
    });
    return complete;
}

/**
 * One pass after the next render of the map, however many times it is asked before.
 * @param {import('ol/Map').default} map
 * @param {MapLabels} entry
 */
function placeAfterRender(map, entry) {
    if (entry.renderKey) return;
    // lifetime: paired (one render; dropped by forgetLabel when the last label goes first)
    entry.renderKey = map.once('postrender', () => {
        entry.renderKey = null;
        placeNow(map, entry);
    });
}

/**
 * Places the labels of the map now; those that have no size yet (the map is not laid out) after the next render.
 * @param {import('ol/Map').default | null | undefined} map
 */
export function placeLabels(map) {
    const entry = map ? labelsOfMap.get(map) : null;
    if (map && entry && !placeNow(map, entry)) placeAfterRender(map, entry);
}

/**
 * Places the label of the annotation the pointer came to or left, and no other: opened, over the labels around it; closed,
 * back where it was at rest. One that closes after all the labels were placed around it open leaves them its room: they
 * are all placed again.
 * @param {import('ol/Map').default | null | undefined} map
 * @param {OlFeature} feature
 */
export function placeHoveredLabel(map, feature) {
    const entry = map ? labelsOfMap.get(map) : null;
    const overlay = feature.get('measureTooltip');
    const label = entry?.labels.get(overlay);
    if (!map || !entry || !label) return;
    const leavesRoom = entry.placedOpen.has(overlay) && !label.element.classList.contains(LABEL_OPEN_CLASS);
    if (!placeNow(map, entry, leavesRoom ? null : [[overlay, label]])) placeAfterRender(map, entry);
}

/**
 * Asks for the labels of the map to be placed again, once, after its next render: for what changes many labels one by one
 * (a change of unit, measurements hidden or deleted together), and for what moves a control the map does not notice.
 * @param {import('ol/Map').default | null | undefined} map
 */
export function requestLabelPlacement(map) {
    const entry = map ? labelsOfMap.get(map) : null;
    if (!map || !entry) return;
    placeAfterRender(map, entry);
    map.render?.();
}

/**
 * Drops a label whose overlay left the map; the last one takes the map's listeners with it.
 * @param {import('ol/Map').default} map
 * @param {Overlay} overlay
 */
function forgetLabel(map, overlay) {
    const entry = labelsOfMap.get(map);
    if (!entry || !entry.labels.delete(overlay)) return;
    entry.boxes.delete(overlay);
    entry.placedOpen.delete(overlay);
    if (entry.labels.size) return;
    unByKey(entry.keys);
    if (entry.renderKey) unByKey(entry.renderKey);
    entry.stopControls();
    labelsOfMap.delete(map);
}

/**
 * Keeps a label with the others of its map: placed again every time the view moves (the anchor may come near an edge or
 * leave the view) or the controls change (a panel unfolded) until its overlay leaves the map.
 * @param {import('ol/Map').default} map
 * @param {Overlay} overlay
 * @param {MapLabel} label
 */
function trackLabel(map, overlay, label) {
    let entry = labelsOfMap.get(map);
    if (!entry) {
        /** @type {MapLabels} */
        const created = { labels: new Map(), boxes: new Map(), placedOpen: new Set(), keys: [], renderKey: null, stopControls: () => {} };
        // lifetime: paired (removed by forgetLabel with the last label of the map)
        created.keys.push(
            map.on('moveend', () => placeLabels(map)),
            map.getOverlays().on('remove', event => forgetLabel(map, event.element))
        );
        // Stopped by forgetLabel with the last label of the map
        created.stopControls = observeMapControls(map, () => placeLabels(map));
        labelsOfMap.set(map, created);
        entry = created;
    }
    if (!shownFirstAt.has(label.feature)) shownFirstAt.set(label.feature, ++firstShows);
    entry.labels.set(overlay, label);
}

/**
 * The user opened or selected the annotations (a tap or a click, a measurement drawn, edited or moved, rows selected in
 * the list of measurements): their labels come first when labels would cover each other, the last of `features` first
 * of all, and the labels of the map are placed again. A feature without a label on the map still gets its rank, for when
 * it has one.
 * @param {import('ol/Map').default | null} map
 * @param {Iterable<OlFeature>} features
 */
export function pickLabels(map, features) {
    for (const feature of features) pickedAt.set(feature, ++picks);
    placeLabels(map);
}

/**
 * Opens or closes the label of a feature, without placing the labels (placeLabels), so that several change in one pass.
 * @param {OlFeature} feature
 * @param {boolean} open
 * @param {boolean} [hovered]  open because its annotation is under the pointer (placeHoveredLabel)
 * @returns {boolean}  whether it opened or closed
 */
export function setLabelOpen(feature, open, hovered = false) {
    const element = feature.get?.('measureTooltipElement');
    if (!element?.classList?.contains(LABEL_CLASS)) return false;
    element.classList.toggle(LABEL_HOVERED_CLASS, open && hovered);
    if (element.classList.contains(LABEL_OPEN_CLASS) === open) return false;
    element.classList.toggle(LABEL_OPEN_CLASS, open);
    heldAt.delete(element);
    return true;
}

/**
 * Takes the overlay and the element of the label of a feature off the map.
 * @param {import('ol/Map').default} map
 * @param {OlFeature} feature
 * @returns {boolean}  whether the feature had one
 */
function detachLabel(map, feature) {
    const overlay = feature.get('measureTooltip');
    if (overlay && map) map.removeOverlay(overlay);
    const element = feature.get('measureTooltipElement');
    if (element?.parentNode) element.parentNode.removeChild(element);
    return !!overlay;
}

/**
 * Takes the label a measurement keeps on its feature (`measureTooltip`, `measureTooltipElement`) off the map; the others
 * may take its place.
 * @param {import('ol/Map').default} map
 * @param {OlFeature} feature
 */
export function removeLabel(map, feature) {
    if (detachLabel(map, feature)) requestLabelPlacement(map);
}

/**
 * Writes the texts and the colour of the label of a feature again and hangs it from its geometry, after either changed.
 * The buttons stay. The labels are placed again after the next render, once for however many were updated.
 * @param {OlFeature} feature
 */
export function updateLabel(feature) {
    const element = feature.get('measureTooltipElement');
    if (!element) return;
    writeLabel(element, feature);
    const overlay = feature.get('measureTooltip');
    if (!overlay) return;
    const anchor = labelAnchor(feature.getGeometry());
    if (anchor) overlay.setPosition(anchor);
    requestLabelPlacement(overlay.getMap?.());
}

/**
 * Puts the label of a feature on the map, in place of the one it had (a feature has one label: what its buttons offer may
 * have changed), and keeps the element and the overlay on the feature (`measureTooltipElement`, `measureTooltip`) for
 * later updates and cleanup. The label of a hidden group is made hidden.
 * The overlay lets events through to the map, so that a wheel or a drag on a label acts on the map; only a press on a
 * button or a link stays with the label.
 * @param {import('ol/Map').default} map
 * @param {OlFeature} feature
 * @param {LabelActions | null} [actions]  the handlers of the buttons; without them the label has no buttons
 * @param {{ picked?: boolean, place?: boolean }} [options]  picked: the user just drew, edited or moved the measurement,
 *   so its label comes first (pickLabels); place: false when the caller places the labels itself, after making several
 * @returns {{ element: HTMLElement, overlay: Overlay }}
 */
export function showLabel(map, feature, actions = null, { picked = false, place = true } = {}) {
    detachLabel(map, feature);
    const point = feature.getGeometry() instanceof Point;

    const element = document.createElement('div');
    element.className = LABEL_CLASS;
    if (!point && labelShowsOnHover(feature.get('measurementType'))) element.classList.add(LABEL_HOVER_ONLY_CLASS);
    const buttons = actions ? actionsHtml(point, actions.editable !== false) : '';
    element.innerHTML = '<div class="ol-label-head"><span class="ol-label-name"></span><span class="ol-label-value"></span></div>'
        + `<div class="ol-label-description"></div>${buttons ? `<div class="ol-label-actions">${buttons}</div>` : ''}`;
    writeLabel(element, feature);
    if (!isFeatureShown(feature)) element.style.display = 'none';

    const overlay = new Overlay({
        element,
        offset: [0, -LABEL_GAP_PX],
        positioning: 'bottom-center',
        stopEvent: false,
        insertFirst: false,
    });
    if (actions) wireActions(map, element, overlay, feature, actions);
    // The map never sees a press on a button or a link: no pan, and no click on what is under the label
    // lifetime: element (the label goes with its listener)
    element.addEventListener('pointerdown', e => {
        if (e.target instanceof Element && e.target.closest('button, a')) e.stopPropagation();
    });
    if (picked) pickedAt.set(feature, ++picks);
    overlay.setPosition(labelAnchor(feature.getGeometry()));
    map.addOverlay(overlay);
    feature.set('measureTooltipElement', element);
    feature.set('measureTooltip', overlay);
    trackLabel(map, overlay, { element, feature });
    if (place) placeLabels(map);
    return { element, overlay };
}
