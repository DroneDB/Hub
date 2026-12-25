// @ts-check
/**
 * Toolbar zones of the dataset map: flex columns
 * inside the map's stop-event overlay container, so controls stack without overlapping
 * and clicks on them never reach the map. Vue toolbars teleport into them; OpenLayers
 * controls are moved in with `moveToZone`. `fitControlZones` fits the columns of controls (the rail on the right, the
 * selection tools on the left) to the height of the map, and widens the reserves of the map to the columns they take.
 * `fitBottomPanel` puts the panel over the bottom of the map (layers, opacity) on the bottom row where it fits.
 */
import { tokenPx } from './overlayPlacement';

/**
 * @param {import('ol').Map} map
 * @returns {{ topLeft: HTMLElement, topRight: HTMLElement, topCenter: HTMLElement, bottomLeft: HTMLElement }}
 */
export function createControlZones(map) {
    const stop = map.getOverlayContainerStopEvent();
    /** @param {string} cls */
    const make = cls => {
        const el = document.createElement('div');
        el.className = 'ol-zone ' + cls;
        stop.appendChild(el);
        return el;
    };
    return {
        topLeft: make('ol-zone-top-left'),
        topRight: make('ol-zone-top-right'),
        topCenter: make('ol-zone-top-center'),
        bottomLeft: make('ol-zone-bottom-left')
    };
}

/**
 * Moves an OpenLayers control's element into a zone.
 * @param {{ element?: HTMLElement } | null | undefined} control
 * @param {HTMLElement} zone
 */
export function moveToZone(control, zone) {
    if (control && control.element && zone) zone.appendChild(control.element);
}

/** A row of a group of buttons in a column zone, in rem: a button of 2rem and the 0.25rem above it (css/ol-controls.css) */
const ROW_REM = 2.25;
/** What a group of buttons keeps above its first row (0.25rem of padding) and below its last (0.5rem), in rem */
const GROUP_EDGES_REM = 0.75;
/** The air a reserve of the map keeps between a column of controls and what keeps out of it, in rem (css/ol-controls.css) */
const RESERVE_AIR_REM = 0.5;
/** The air the bottom panel keeps from what stands beside it on the bottom row, in rem */
const PANEL_GAP_REM = 0.5;

/** The px of a rem of the page */
function remPx() {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return rem > 0 ? rem : 16;
}

/**
 * How many rows of buttons a group holds in a column zone `height` px high: as many as fit with the group's edges, and
 * at least one (a map lower than one button still shows its buttons, in a row).
 * @param {number} height  px
 * @param {number} [rem]  px of a rem
 * @returns {number}
 */
export function zoneRows(height, rem = 16) {
    return Math.max(1, Math.floor((height - GROUP_EDGES_REM * rem) / (ROW_REM * rem)));
}

/**
 * How far the controls of a zone reach into a map from its edge, in px: from the right edge of `container` for the
 * rail ('right'), from its left edge for the left column ('left'); 0 without a control on show.
 * @param {Element} zone
 * @param {Element} container  the `.map-container`
 * @param {'left' | 'right'} side
 * @returns {number}
 */
export function zoneReach(zone, container, side) {
    const edges = container.getBoundingClientRect();
    let reach = 0;
    for (const control of zone.querySelectorAll('.ol-control')) {
        const box = control.getBoundingClientRect();
        if (!(box.width > 0) || !(box.height > 0)) continue;
        reach = Math.max(reach, side === 'right' ? edges.right - box.left : box.right - edges.left);
    }
    return reach;
}

/**
 * Fits the columns of controls of a map to the height it has (css/ol-controls.css): each column zone gets the number of
 * rows of buttons it holds (--zone-rows), so its groups go on in columns beside it instead of past its end, and when
 * a column takes more of the width of the map than its reserve keeps (--map-rail-reserve for the rail,
 * --map-left-reserve for the left column: one control and its inset), the reserve on the map's `.map-container` is
 * widened to it, so the panels, labels and popups that keep out of the reserve keep out of every column; it goes back
 * to the reserve of the style when the column fits again. Fitted again when the map changes size and when the controls
 * of a column change (a group added, a button shown or hidden, the measure tools opened).
 * @param {import('ol').Map} map
 * @param {{ topLeft: HTMLElement, topRight: HTMLElement }} zones  createControlZones
 * @returns {() => void}  stops fitting
 */
export function fitControlZones(map, zones) {
    const container = map.getTargetElement()?.closest?.('.map-container');
    if (!container || typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') return () => {};
    const element = /** @type {HTMLElement} */ (container);
    const columns = [
        { zone: zones.topRight, side: /** @type {const} */ ('right'), token: '--map-rail-reserve' },
        { zone: zones.topLeft, side: /** @type {const} */ ('left'), token: '--map-left-reserve' }
    ].filter(column => column.zone).map(column => ({ ...column, reserve: tokenPx(element, column.token, 0) }));

    const fit = () => {
        const rem = remPx();
        for (const column of columns) {
            const rows = String(zoneRows(column.zone.clientHeight, rem));
            if (column.zone.style.getPropertyValue('--zone-rows') !== rows) column.zone.style.setProperty('--zone-rows', rows);
        }
        for (const { zone, side, token, reserve } of columns) {
            const reach = zoneReach(zone, element, side) + RESERVE_AIR_REM * rem;
            const wider = reach > reserve + 0.5 ? `${Math.ceil(reach)}px` : '';
            if (element.style.getPropertyValue(token) === wider) continue;
            if (wider) element.style.setProperty(token, wider);
            else element.style.removeProperty(token);
        }
    };

    // The height of a zone follows the map's; what a zone holds changes with its groups, their buttons and their classes
    const sizes = new ResizeObserver(fit);
    const contents = new MutationObserver(fit);
    for (const { zone } of columns) {
        sizes.observe(zone);
        contents.observe(zone, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
    }
    fit();
    return () => {
        sizes.disconnect();
        contents.disconnect();
        for (const { token } of columns) element.style.removeProperty(token);
    };
}

/** The width of the attribution at the bottom right of a map, 0 while the map has none. @param {Element} container */
const attributionWidth = container => container.querySelector('.ol-attribution')?.getBoundingClientRect().width ?? 0;

/**
 * Whether the bottom panel of a map (`.map-bottom-panel`, centred) fits on the bottom row: between what the settings
 * button and the scale bar take at the left (--map-scale-reserve, the longest the bar gets, so a zoom never moves the
 * panel) and the attribution at the right. Not while a colour legend (in that row on every map wide enough to have
 * room) uses the row. Only widths are read, which the place of the panel does not change.
 * @param {Element} container  the `.map-container`
 * @returns {boolean}
 */
export function bottomPanelFits(container) {
    const panel = container.querySelector('.map-bottom-panel');
    if (!panel || container.querySelector('.raster-legend')) return false;
    const edges = container.getBoundingClientRect();
    const { width } = panel.getBoundingClientRect();
    if (!(width > 0)) return false;
    const gap = PANEL_GAP_REM * remPx();
    const start = (edges.width - width) / 2;
    const end = edges.width - attributionWidth(container);
    return start >= tokenPx(container, '--map-scale-reserve', edges.width) + gap && start + width <= end - gap;
}

/**
 * Keeps `data-panel-low` on the `.map-container` of a map while its bottom panel fits on the bottom row
 * (bottomPanelFits; css/ol-controls.css puts it there), and the width of the attribution in `--map-attribution-reserve`,
 * which the colour legend keeps free: checked again when the map, the panel or the attribution change
 * size, and when a panel or a legend comes or goes. An attribute, as the classes of the container are the page's.
 * @param {import('ol').Map} map
 * @param {() => void} [onMove]  runs after the panel moved
 * @returns {() => void}  stops fitting
 */
export function fitBottomPanel(map, onMove = () => {}) {
    const container = /** @type {HTMLElement | null | undefined} */ (map.getTargetElement()?.closest?.('.map-container'));
    if (!container || typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') return () => {};

    const fit = () => {
        container.style.setProperty('--map-attribution-reserve', `${Math.ceil(attributionWidth(container))}px`);
        const low = bottomPanelFits(container);
        if (container.hasAttribute('data-panel-low') === low) return;
        container.toggleAttribute('data-panel-low', low);
        onMove();
    };
    const sizes = new ResizeObserver(fit);
    const watch = () => {
        sizes.disconnect();
        for (const element of [container, ...container.querySelectorAll('.map-bottom-panel, .ol-attribution')]) sizes.observe(element);
        fit();
    };
    // The panels and the legend are children of the container
    const children = new MutationObserver(watch);
    children.observe(container, { childList: true });
    watch();
    return () => {
        sizes.disconnect();
        children.disconnect();
        container.removeAttribute('data-panel-low');
        container.style.removeProperty('--map-attribution-reserve');
    };
}
