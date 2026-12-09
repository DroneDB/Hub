// @ts-check
/**
 * The popup shown over a measured or imported map point: the optional name, the coordinates in
 * DMS and decimal degrees, the description and the edit/copy/delete buttons. Shared by the measure
 * control and the importer, so a point drawn, imported, edited or moved has the same popup.
 */
import Overlay from 'ol/Overlay';
import { toLonLat } from 'ol/proj';
import { copyText } from '@/composables/useCopyText';
import { latLonText, latLonDmsText } from '@/libs/format';
import { escapeHtml } from '@/libs/sanitize';
import { renderMarkdown } from '@/libs/markdown';
import { PRIMARY } from '@/libs/palette';
import { safeColour } from '@/libs/map/measurementColour';
import { placeOverlay, overlayBox, mapRailReserve, mapControlBoxes, visibleMapBox, observeMapControls } from '@/libs/map/overlayPlacement';
import { unByKey } from 'ol/Observable';

const DEFAULT_ACCENT = PRIMARY[500];

// The popup is above its point; placeOverlay puts it below when there is no room above
const POPUP_PLACEMENT = Object.freeze({ positioning: 'bottom-center', offset: [0, -12] });
/** The class of a popup below its point: its arrow points up */
export const POPUP_BELOW_CLASS = 'ol-point-popup-below';
/** The CSS property that moves the arrow of a popup from its middle (px), back to the point the popup was moved away from */
export const POPUP_ARROW_SHIFT = '--ol-point-popup-arrow-shift';
/**
 * The class of a popup left out while no place beside its point keeps it off the controls of the map (the zoom buttons,
 * an open panel of layers): as the names of a map that would overlap are left out, it shows again once the view or the
 * controls leave it a place. Its point stays on the map.
 */
export const POPUP_COVERS_CLASS = 'ol-point-popup-covers';
/**
 * The class of a map (on its viewport) whose point popups show only while their point is hovered or
 * tapped (css/ol-controls.css); the popup shown then has POPUP_SHOWN_CLASS
 */
export const CALLOUTS_ON_HOVER_CLASS = 'ol-point-callouts-hover';
export const POPUP_SHOWN_CLASS = 'ol-point-popup-shown';

/**
 * The popup of a point: the optional name (a header in the point's colour), the description (Markdown) and the
 * move/edit/copy/delete buttons when asked for: copy, which only copies the coordinates, for everyone, and move, edit
 * and delete only for a point the user may change (`editable`). The coordinates are not shown: the copy button names
 * them in its tooltip. Only a point with neither a name nor a description shows them, in decimal degrees ("latitude,
 * longitude", as they are copied; the same point in degrees, minutes, seconds is their tooltip), so that its
 * popup still says something.
 * @param {{ lat: number, lon: number, name?: string, accent?: string, description?: string, actions?: boolean, editable?: boolean }} point
 * @returns {string}
 */
export function pointPopupHtml({ lat, lon, name, accent, description, actions = false, editable = true }) {
    // A colour from a file goes into a style attribute: only a hexadecimal one is used
    const color = escapeHtml(safeColour(accent, DEFAULT_ACCENT));
    const headerHtml = name
        ? `<div class="ol-point-popup-header" style="border-left-color:${color}">
                <i class="fa-solid fa-location-dot" style="color:${color}" aria-hidden="true"></i>
                <span class="ol-point-popup-title">${escapeHtml(name)}</span>
           </div>`
        : '';
    const coordinates = latLonText(lat, lon);
    let textHtml = '';
    // The description is Markdown, as in the properties dialog and the reports: rendered and sanitised by the renderer of
    // the Hub for a text from outside (no raw HTML, no image loaded, web links only, in a new tab)
    if (description) textHtml = `<div class="ol-point-popup-description">${renderMarkdown(description, { allowImages: false })}</div>`;
    else if (!name) textHtml = `<span class="ol-point-popup-coords" title="${escapeHtml(latLonDmsText(lat, lon))}">${coordinates}</span>`;
    const writes = actions && editable;
    const actionsHtml = actions
        ? `<div class="ol-point-popup-actions">
                ${writes ? `<button class="image-popup-btn ol-point-popup-move" title="Move point: drag this handle to the new place" aria-label="Move point"><i style="margin: 0" class="fa-solid fa-up-down-left-right" aria-hidden="true"></i></button>
                <button class="image-popup-btn ol-point-popup-edit" title="Edit annotation" aria-label="Edit annotation"><i style="margin: 0" class="fa-solid fa-pencil" aria-hidden="true"></i></button>` : ''}
                <button class="image-popup-btn ol-point-popup-copy" title="Copy coordinates: ${coordinates}" aria-label="Copy coordinates"><i style="margin: 0" class="fa-regular fa-copy" aria-hidden="true"></i></button>
                ${writes ? '<button class="image-popup-btn ol-point-popup-delete" title="Delete point" aria-label="Delete point"><i style="margin: 0" class="fa-solid fa-trash" aria-hidden="true"></i></button>' : ''}
            </div>`
        : '';
    return `
        ${headerHtml}
        <div class="ol-point-popup-body">
            ${textHtml ? `<div class="ol-point-popup-text">${textHtml}</div>` : ''}
            ${actionsHtml}
        </div>
    `;
}

/**
 * The popups a map shows now, and the listeners that keep them in view: one `moveend` listener, one listener of the
 * map's overlays and one watch of its controls for the whole map, however many popups there are. Each popup is kept with
 * its point (`feature`), whose rank decides which of two popups that would cover each other keeps its place, and the
 * boxes the popups on show were placed in (`boxes`, with their arrows), which the next popup keeps off.
 * @typedef {{ element: HTMLElement, feature: import('ol/Feature').default | null }} MapPopup
 * @typedef {{ popups: Map<Overlay, MapPopup>, boxes: Map<Overlay, import('./overlayPlacement').Box>, pending: Set<Overlay>,
 *   keys: import('ol/events').EventsKey[], renderKey: any, stopControls: () => void }} MapPopups
 */
/** @type {WeakMap<import('ol/Map').default, MapPopups>} */
const popupsOfMap = new WeakMap();

/**
 * Which of the popups of a map comes first when two would cover each other: the popup of the point the user opened or
 * selected last (a tap or a click on the point or on its popup, a point drawn, edited or moved, a point selected in the
 * list of measurements), then the others in the order of their points (the order they were first shown in: the order
 * of the features of the file). Kept on the point, so a popup shown again (after an edit) keeps its rank.
 */
/** @type {WeakMap<import('ol/Feature').default, number>} */
const pickedAt = new WeakMap();
/** @type {WeakMap<import('ol/Feature').default, number>} */
const shownFirstAt = new WeakMap();
let picks = 0;
let firstShows = 0;

/**
 * Gives a point its place in the order of the points, the first time its popup is shown.
 * @param {import('ol/Feature').default | null} feature
 * @returns {boolean}  whether it is new: of all the popups of the map it then comes last, unless the user picked it
 */
function rememberOrder(feature) {
    if (!feature || shownFirstAt.has(feature)) return false;
    shownFirstAt.set(feature, ++firstShows);
    return true;
}

/**
 * Sorts the popups of a map by rank: picked last first, then in the order of their points.
 * @param {[Overlay, MapPopup][]} popups
 */
function byRank(popups) {
    const pick = (/** @type {MapPopup} */ p) => (p.feature ? pickedAt.get(p.feature) ?? 0 : 0);
    const order = (/** @type {MapPopup} */ p) => (p.feature ? shownFirstAt.get(p.feature) ?? Infinity : Infinity);
    return popups.sort(([, a], [, b]) => pick(b) - pick(a) || order(a) - order(b));
}

/**
 * The arrow of a popup stands out of its box by 0.5rem (css/ol-controls.css, .ol-point-popup::after): the box another
 * popup keeps off reaches that far above and below, so no arrow points into another popup
 */
const POPUP_ARROW_PX = 8;

/**
 * The boxes of the popups placed before, as controls a popup keeps off: only those within the height it may take
 * above and below its point (the others cannot meet it, so its moves are tried against a few boxes, not all).
 * @param {import('./overlayPlacement').Box[]} placed
 * @param {number} y  the point of the popup, down the map
 * @param {number} reach  how far up and down from its point the popup may reach
 */
const nearbyBoxes = (placed, y, reach) => placed.filter(box => box.bottom > y - reach && box.top < y + reach);

/**
 * Puts each popup of the map above its point, or below it when there is no room above, in the part of the map on the
 * screen, off the controls of the map and off the popups placed before it (placeOverlay with them all): moved sideways
 * or below its point, else left out (POPUP_COVERS_CLASS) while it would cover one. The popups are placed in their rank
 * (byRank), so of two that would cover each other the first keeps its place and the other one goes beside it, or is left
 * out until the view gives it a place, as a popup over a control is. Every size and pixel is read before any placement
 * is written, so hundreds of popups cost one layout, not one each. A popup that is not shown (a callout shown on hover
 * only) has no size, and so no box another popup keeps off.
 * `last`: only that popup is placed, after the others as they are: the popup of a new point, which comes after all of
 * them (rememberOrder), so placing them all again would put them where they are. The popups of a file of many points
 * are shown one by one, and each costs one placement, not one of every popup shown before it.
 * @param {import('ol/Map').default} map
 * @param {MapPopups} entry
 * @param {Overlay | null} [last]
 * @returns {Overlay[]}  the popups that could not be placed (the map or the popup has no size yet)
 */
function placePopups(map, entry, last = null) {
    const mapSize = map.getSize();
    const railReserve = mapSize ? mapRailReserve(map) : 0;
    const controls = mapSize ? mapControlBoxes(map) : [];
    const visible = mapSize ? visibleMapBox(map) : null;
    const lastPopup = last ? entry.popups.get(last) : null;
    /** @type {[Overlay, MapPopup][]} */
    const placing = lastPopup ? [[/** @type {Overlay} */ (last), lastPopup]] : byRank([...entry.popups]);
    const measured = [];
    for (const [overlay, { element }] of placing) {
        const coordinate = overlay.getPosition();
        const pixel = mapSize && coordinate ? map.getPixelFromCoordinate(coordinate) : null;
        measured.push({ overlay, element, pixel, size: pixel ? [element.offsetWidth, element.offsetHeight] : [0, 0] });
    }
    /** @type {Overlay[]} */
    const unplaced = [];
    if (lastPopup) entry.boxes.delete(/** @type {Overlay} */ (last));
    else entry.boxes.clear();
    /** @type {import('./overlayPlacement').Box[]} */
    const placed = [...entry.boxes.values()];
    for (const { overlay, element, pixel, size } of measured) {
        if (!mapSize || !pixel || !(size[0] > 0) || !(size[1] > 0)) {
            unplaced.push(overlay);
            continue;
        }
        const reach = Math.abs(POPUP_PLACEMENT.offset[1]) + size[1] + POPUP_ARROW_PX;
        const placement = placeOverlay({
            pixel, size, mapSize, railReserve, base: POPUP_PLACEMENT, visible,
            controls: [...controls, ...nearbyBoxes(placed, pixel[1], reach)]
        });
        overlay.setPositioning(/** @type {any} */ (placement.positioning));
        overlay.setOffset(placement.offset);
        element.classList.toggle(POPUP_BELOW_CLASS, placement.positioning.startsWith('top'));
        element.classList.toggle(POPUP_COVERS_CLASS, !!placement.covers);
        // Moved sideways to stay in the map (a point near its left edge, or near the rail): the arrow still points at the point
        element.style.setProperty(POPUP_ARROW_SHIFT, `${-(placement.shift ?? 0)}px`);
        if (placement.covers) continue;
        const box = overlayBox(pixel, size, placement);
        const kept = { ...box, top: box.top - POPUP_ARROW_PX, bottom: box.bottom + POPUP_ARROW_PX };
        placed.push(kept);
        entry.boxes.set(overlay, kept);
    }
    return unplaced;
}

/**
 * Drops a popup whose overlay left the map; the last one takes the map's listeners with it.
 * @param {import('ol/Map').default} map
 * @param {Overlay} overlay
 */
function forgetPopup(map, overlay) {
    const entry = popupsOfMap.get(map);
    if (!entry || !entry.popups.delete(overlay)) return;
    entry.boxes.delete(overlay);
    entry.pending.delete(overlay);
    if (entry.popups.size) return;
    unByKey(entry.keys);
    if (entry.renderKey) unByKey(entry.renderKey);
    entry.stopControls();
    popupsOfMap.delete(map);
}

/**
 * Keeps the popup in the visible map, off its controls and off the popups of the other points: below its point when
 * there is no room above it, and again every time the view moves (the point may come near an edge) or the controls
 * change (a panel unfolded) until its overlay leaves the map. The popups of the map are placed together, as one may
 * take the place of another. A popup that has no size yet (the map is not laid out) is placed on the first render.
 * @param {import('ol/Map').default} map
 * @param {Overlay} overlay
 * @param {HTMLElement} element
 * @param {import('ol/Feature').default | null} [feature]  its point
 */
function keepPopupInView(map, overlay, element, feature = null) {
    let entry = popupsOfMap.get(map);
    if (!entry) {
        /** @type {MapPopups} */
        const created = { popups: new Map(), boxes: new Map(), pending: new Set(), keys: [], renderKey: null, stopControls: () => {} };
        // lifetime: paired (removed by forgetPopup with the last popup of the map)
        created.keys.push(
            map.on('moveend', () => placePopups(map, created)),
            map.getOverlays().on('remove', event => forgetPopup(map, event.element))
        );
        // Stopped by forgetPopup with the last popup of the map
        created.stopControls = observeMapControls(map, () => placePopups(map, created));
        popupsOfMap.set(map, created);
        entry = created;
    }
    const live = entry;
    const comesLast = rememberOrder(feature) && !pickedAt.has(/** @type {import('ol/Feature').default} */ (feature));
    live.popups.set(overlay, { element, feature });
    if (!placePopups(map, live, comesLast ? overlay : null).includes(overlay)) return;
    live.pending.add(overlay);
    if (live.renderKey) return;
    // lifetime: paired (one render; dropped by forgetPopup when the last popup goes first)
    live.renderKey = map.once('postrender', () => {
        live.renderKey = null;
        live.pending.clear();
        placePopups(map, live);
    });
}

/**
 * The user opened or selected the points (a tap or a click on a point, a point drawn, edited or moved, points selected
 * in the list of measurements): their popups come first when popups would cover each other, the last of `features`
 * first of all, and the popups of the map are placed again (a popup left out for another one may show now in its
 * place). A feature without a popup on the map still gets its rank, for when it has one.
 * @param {import('ol/Map').default | null} map
 * @param {Iterable<import('ol/Feature').default>} features
 */
export function pickPointPopups(map, features) {
    for (const feature of features) pickedAt.set(feature, ++picks);
    const entry = map ? popupsOfMap.get(map) : null;
    if (map && entry) placePopups(map, entry);
}

/**
 * Takes the label or popup a measurement keeps on its feature (`measureTooltip`,
 * `measureTooltipElement`) off the map.
 * @param {import('ol/Map').default} map
 * @param {import('ol/Feature').default} feature
 */
export function removeMeasureTooltip(map, feature) {
    const overlay = feature.get('measureTooltip');
    if (overlay && map) map.removeOverlay(overlay);
    const element = feature.get('measureTooltipElement');
    if (element && element.parentNode) element.parentNode.removeChild(element);
}

/**
 * Shows or hides the popup of a point on a map whose popups show on hover only (CALLOUTS_ON_HOVER_CLASS);
 * a popup shown is put in view as it appears (above its point, or below it near the top edge). A
 * feature without a point popup (a measurement with a label) is left as it is.
 * @param {import('ol/Map').default | null} map
 * @param {import('ol/Feature').default} feature
 * @param {boolean} shown
 */
export function setPointPopupShown(map, feature, shown) {
    const element = feature.get('measureTooltipElement');
    if (!element || !element.classList || !element.classList.contains('ol-point-popup')) return;
    element.classList.toggle(POPUP_SHOWN_CLASS, shown);
    const entry = map ? popupsOfMap.get(map) : null;
    const overlay = feature.get('measureTooltip');
    if (!map || !entry || !entry.popups.has(overlay)) return;
    if (shown) placePopups(map, entry);
    // Hidden again (callouts shown on hover): no other popup keeps off it
    else entry.boxes.delete(overlay);
}

/** How long the copy button shows its check mark after a copy */
const COPIED_FEEDBACK_MS = 1500;

/** The class of a popup whose point is being dragged by its move handle */
export const POPUP_MOVING_CLASS = 'ol-point-popup-moving';

/**
 * @typedef {import('ol/Feature').default} OlFeature
 * @typedef {{ onEdit: (feature: OlFeature) => void, onDelete: (feature: OlFeature) => void, onMoved: (feature: OlFeature, from: number[]) => void, editable?: boolean }} PointPopupActions
 * onMoved: the point was dragged to another place by the move handle (`from`: its map coordinates before);
 * editable: false for a user who cannot write the dataset, whose popups have the copy button only (true by default)
 */

/**
 * The move handle of a point's popup: dragging it moves the point by the distance the pointer moves, so the popup,
 * which hangs from its point, stays under the pointer. The point is at its new place when the handle is released
 * (`onMoved`); Esc or a cancelled pointer put it back. The pointer is captured by the handle while it drags, so the
 * map does not pan and the moves keep coming when the pointer leaves the handle.
 * @param {import('ol/Map').default} map
 * @param {HTMLElement} popupEl
 * @param {Overlay} overlay  the overlay of the popup, at the point
 * @param {OlFeature} feature
 * @param {PointPopupActions['onMoved']} onMoved
 */
function wireMoveHandle(map, popupEl, overlay, feature, onMoved) {
    const handle = /** @type {HTMLElement} */ (popupEl.querySelector('.ol-point-popup-move'));
    const point = () => /** @type {import('ol/geom/Point').default} */ (feature.getGeometry());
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
        popupEl.classList.remove(POPUP_MOVING_CLASS);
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

    // lifetime: element (the handle of this popup goes with it)
    handle.addEventListener('pointerdown', e => {
        if (e.button !== 0 || drag) return;
        e.preventDefault();
        e.stopPropagation();
        drag = { pointerId: e.pointerId, from: point().getCoordinates(), start: map.getEventCoordinate(e), moved: false };
        handle.setPointerCapture(e.pointerId);
        popupEl.classList.add(POPUP_MOVING_CLASS);
        // Esc while dragging puts the point back; removed by end()
        document.addEventListener('keydown', onKey, true);
    });
    // lifetime: element (the handle of this popup goes with it)
    handle.addEventListener('pointermove', e => {
        if (!drag || e.pointerId !== drag.pointerId) return;
        const at = map.getEventCoordinate(e);
        drag.moved = true;
        place([drag.from[0] + at[0] - drag.start[0], drag.from[1] + at[1] - drag.start[1]]);
    });
    // lifetime: element (the handle of this popup goes with it)
    handle.addEventListener('pointerup', e => { if (drag && e.pointerId === drag.pointerId) end(true); });
    // lifetime: element (the handle of this popup goes with it)
    handle.addEventListener('pointercancel', e => { if (drag && e.pointerId === drag.pointerId) end(false); });
    // A press is a drag, not a click
    // lifetime: element (the handle of this popup goes with it)
    handle.addEventListener('click', e => e.preventDefault());
}

/**
 * @param {import('ol/Map').default} map
 * @param {HTMLElement} popupEl
 * @param {Overlay} overlay  the overlay of the popup
 * @param {OlFeature} feature
 * @param {string} copied  the coordinates the copy button puts on the clipboard
 * @param {PointPopupActions} actions
 */
function wireActions(map, popupEl, overlay, feature, copied, { onEdit, onDelete, onMoved, editable = true }) {
    const button = (/** @type {string} */ action) => /** @type {HTMLElement} */ (popupEl.querySelector(`.ol-point-popup-${action}`));
    if (editable) {
        wireMoveHandle(map, popupEl, overlay, feature, onMoved);
        // lifetime: element (the buttons of this popup go with it)
        button('edit').addEventListener('click', e => { e.preventDefault(); onEdit(feature); });
        // lifetime: element (the buttons of this popup go with it)
        button('delete').addEventListener('click', e => { e.preventDefault(); onDelete(feature); });
    }
    // lifetime: element (the buttons of this popup go with it)
    button('copy').addEventListener('click', e => {
        e.preventDefault();
        copyText(copied).then(() => {
            const icon = button('copy').querySelector('i');
            if (!icon) return;
            icon.className = 'fa-solid fa-check';
            // lifetime: defer (restores the icon of a button that may be gone; harmless then)
            setTimeout(() => { icon.className = 'fa-regular fa-copy'; }, COPIED_FEEDBACK_MS);
        });
    });
}

/**
 * Puts the popup of a point on the map, over its feature, in place of the popup it had (a point has
 * one popup: showing it again after its name, colour, description or place changed replaces it), and
 * keeps the element and the overlay on the feature (`measureTooltipElement`, `measureTooltip`) for
 * later cleanup. The coordinates are read from the point's geometry (map coordinates, Web Mercator).
 * A click on the popup (not on one of its buttons) selects its point: its popup comes first when popups would cover
 * each other, and the popups are placed again once the click is over (never while the pointer presses it).
 * @param {import('ol/Map').default} map
 * @param {import('ol/Feature').default} feature  the point; its name, stroke and description fill the popup
 * @param {PointPopupActions | null} [actions]  the handlers of the move, edit and delete buttons; without
 *   them the popup has no buttons
 * @param {{ picked?: boolean }} [options]  picked: the user just drew, edited or moved the point, so its popup comes first
 *   (pickPointPopups)
 * @returns {{ popupEl: HTMLElement, popupOverlay: Overlay }}
 */
export function showPointPopup(map, feature, actions = null, { picked = false } = {}) {
    removeMeasureTooltip(map, feature);
    const coords = /** @type {import('ol/geom/Point').default} */ (feature.getGeometry()).getCoordinates();
    const [lon, lat] = toLonLat(coords);

    const popupEl = document.createElement('div');
    popupEl.className = 'ol-point-popup';
    popupEl.innerHTML = pointPopupHtml({
        lat, lon, name: feature.get('name'), accent: feature.get('stroke'),
        description: feature.get('description') || '', actions: !!actions, editable: !actions || actions.editable !== false
    });
    const popupOverlay = new Overlay({
        element: popupEl,
        offset: [...POPUP_PLACEMENT.offset],
        positioning: POPUP_PLACEMENT.positioning,
        stopEvent: true,
        insertFirst: false,
    });
    if (actions) wireActions(map, popupEl, popupOverlay, feature, latLonText(lat, lon), actions);
    // A click on the popup itself (not on one of its buttons, which act) selects its point, once the click is over
    // lifetime: element (the popup goes with its listener)
    popupEl.addEventListener('click', e => {
        if (!(e.target instanceof Element) || !e.target.closest('button')) pickPointPopups(map, [feature]);
    });
    if (picked) pickedAt.set(feature, ++picks);
    popupOverlay.setPosition(coords);
    map.addOverlay(popupOverlay);
    keepPopupInView(map, popupOverlay, popupEl, feature);

    feature.set('measureTooltipElement', popupEl);
    feature.set('measureTooltip', popupOverlay);
    return { popupEl, popupOverlay };
}
