// @ts-check
/**
 * useMapImage - "Save map image": the PNG of the map the user is looking at (what the picture carries, and how it is
 * drawn, is libs/reports/snapshots/mapImage).
 *
 * The map is read once, when the user asks: its size and view, the rasters on show with their style and opacity, the
 * basemap, the labels of the measurements that are on the map now, and the layers over the rasters (new layers over the
 * live map's own sources and styles, made when the picture is drawn). The live map is never touched: it does not move,
 * and its layers, sources and tiles stay as they are.
 *
 * The drawing code is loaded on the first click, never with the page. One picture at a time: a click while one is made
 * does nothing. A picture that is not finished when the map closes is stopped, and its answer changes nothing.
 *
 *   const image = useMapImage({ map, rows, shown, basemap, measureControls, timelineStop, scaleUnits, viewName, dataset });
 *   image.saveMapImage();     // image.busy: a picture is being made
 */
import { onScopeDispose, ref } from 'vue';
import BaseVectorLayer from 'ol/layer/BaseVector';
import { useLatestOnly } from '@/composables/useLatestOnly';
import { timelineShowsRow } from '@/composables/useMapTimeline';
import { readDatasetName } from '@/libs/api/registryUtils';
import { downloadBlob } from '@/libs/download';
import { notify } from '@/libs/notify';
import { localDateStamp } from '@/libs/reports/pdf/pdfFileName';
import { isLabelShown, LABEL_BELOW_CLASS, LABEL_LEFT_OUT_CLASS } from '@/libs/map/measureLabel';

/**
 * The raster layers on show, bottom first, as the engine draws them. What the screen draws is what a layer says (its
 * opacity, whether it is visible: the row's eye, the dimming of a selected file, and the style its tiles are drawn with,
 * which is the user's with the default bands of the raster when it chooses none), except the timeline, which shows the
 * current layer of the view: the layer it leaves while the next loads is not part of the picture. A layer that has no
 * source yet (held until the default bands of its raster are read) draws nothing on the screen, and is left out too.
 * @param {any[]} rows  the rows of the layer list, top first
 * @param {{ current: string, layers: Set<string> } | null} shown  the layers of the timeline while it is on
 * @returns {{ file: { path: string, entry: any }, opacity: number, vizParams: Record<string, any> | null }[]}
 */
export function rastersOnShow(rows, shown) {
    return rows
        .filter(row => row.olLayer && !row.placeholder && row.olLayer.file?.entry && row.olLayer.getSource() && row.olLayer.getVisible())
        .filter(row => timelineShowsRow(shown, row.path))
        .map(row => ({
            file: { path: row.olLayer.file.path, entry: row.olLayer.file.entry },
            opacity: row.olLayer.getOpacity(),
            vizParams: row.olLayer.getSource().vizParams ?? null
        }))
        .reverse();
}

/**
 * Makes new layers over the vector layers that are on the live map and visible (the file layers of the map, the photo
 * markers, the measurements and what a tool draws): the same source object and the same style, so the picture draws what
 * the screen draws. The engine disposes the layers it is given and never their sources, which stay the live map's.
 * @param {any} map
 * @returns {any[]}  in the order of the map
 */
export function overlayLayersOf(map) {
    const states = map.getLayerGroup().getLayerStatesArray();
    return states
        .filter(( /** @type {any} */ state) => state.visible && state.layer instanceof BaseVectorLayer && state.layer.getSource())
        .map(( /** @type {any} */ { layer, opacity, zIndex, minZoom, maxZoom, minResolution, maxResolution, extent }) => new layer.constructor({
            source: layer.getSource(),
            style: layer.getStyle(),
            declutter: layer.getDeclutter(),
            opacity, zIndex, minZoom, maxZoom, minResolution, maxResolution, extent
        }));
}

/** The text of the first element of a selector, trimmed ('' for none). @param {Element} element @param {string} selector */
const textIn = (element, selector) => element.querySelector(selector)?.textContent?.trim() ?? '';

/**
 * The text a measurement shows on the map, from its label: its name and its value (the reference of an annotation is the
 * badge the style of the measurements draws). '' for a label that does not show now: one that shows while hovered and is
 * not, one left out because it would cover a control or another label, and any while the measurements are hidden.
 * @param {HTMLElement} element  the element of the label
 * @param {Element | null | undefined} viewport  the viewport of the map
 */
function labelText(element, viewport) {
    if (!isLabelShown(element, viewport) || element.classList.contains(LABEL_LEFT_OUT_CLASS)) return '';
    return [textIn(element, '.ol-label-name'), textIn(element, '.ol-label-value')].filter(Boolean).join(': ');
}

/**
 * The labels of the measurements that are on the map now, where they are on the screen: the point of the map at the middle
 * of the edge of the label that faces its anchor, so that the picture has them at the same place at any number of pixels.
 * @param {any} map
 * @param {any} measureControls
 * @returns {{ coordinate: number[], text: string, edge: 'top' | 'bottom' }[]}  edge: which edge is at `coordinate`
 */
export function measurementLabels(map, measureControls) {
    if (!measureControls) return [];
    const viewport = map.getViewport();
    /** @type {{ coordinate: number[], text: string, edge: 'top' | 'bottom' }[]} */
    const labels = [];
    for (const feature of measureControls.getLayer().getSource().getFeatures()) {
        const overlay = feature.get('measureTooltip');
        const element = feature.get('measureTooltipElement');
        const coordinate = overlay?.getPosition();
        // A measurement of a group that is hidden has neither its shape nor its label on the map
        if (!feature.get('measurementType') || !element || !coordinate || !measureControls.isFeatureVisible(feature)) continue;
        const text = labelText(element, viewport);
        if (!text) continue;
        const [x, y] = map.getPixelFromCoordinate(coordinate);
        const [dx, dy] = overlay.getOffset();
        labels.push({
            coordinate: map.getCoordinateFromPixel([x + dx, y + dy]),
            text,
            edge: element.classList.contains(LABEL_BELOW_CLASS) ? 'top' : 'bottom'
        });
    }
    return labels;
}

/** What a stop of the timeline is called on the picture: its date, and the name of its layer. @param {{ name: string, date: string | null }} stop */
export const timelineLabelOf = stop => [stop.date, stop.name].filter(Boolean).join(' · ');

/**
 * @param {object} ctx
 * @param {() => any} ctx.map  the live OpenLayers map (null until it is built)
 * @param {() => any[]} ctx.rows  the rows of the layer list, top first
 * @param {() => ({ current: string, layers: Set<string> } | null)} ctx.shown  the layers the timeline shows while it is on
 * @param {() => string} ctx.basemap  the name of the basemap on the screen
 * @param {() => any} ctx.measureControls  the measure control (null until the map is built)
 * @param {() => ({ name: string, date: string | null } | null)} ctx.timelineStop  the stop on show while the timeline is on
 * @param {() => string} ctx.scaleUnits  'metric' or 'imperial'
 * @param {() => string} ctx.viewName  the name of the view on show ('' on the dataset map)
 * @param {() => any} ctx.dataset  the ddb Dataset
 */
export function useMapImage({ map, rows, shown, basemap, measureControls, timelineStop, scaleUnits, viewName, dataset }) {
    const busy = ref(false);
    // A picture that ends after the map was closed (or after a newer one started) changes nothing
    const latest = useLatestOnly();
    /** @type {AbortController | null} */
    let running = null;
    onScopeDispose(() => {
        latest();
        running?.abort();
    });

    /** Everything the picture shows, read from the live map at this moment. @param {any} olMap */
    function readInputs(olMap) {
        const [width, height] = olMap.getSize();
        const view = olMap.getView();
        const stop = timelineStop();
        return {
            size: { width, height },
            view: { center: view.getCenter(), resolution: view.getResolution(), rotation: view.getRotation() },
            rasters: rastersOnShow(rows(), shown()),
            basemap: { name: basemap() },
            extraLayers: () => overlayLayersOf(olMap),
            labels: measurementLabels(olMap, measureControls()),
            scaleUnits: scaleUnits(),
            dateText: localDateStamp(new Date()),
            timelineLabel: stop ? timelineLabelOf(stop) : null
        };
    }

    async function saveMapImage() {
        const olMap = map();
        if (busy.value || !olMap || !olMap.getSize()) return;
        // The time limit of the picture counts from the click, the loading of the code and of the name included
        const startedAt = Date.now();
        busy.value = true;
        const current = latest();
        const controller = new AbortController();
        running = controller;
        try {
            const inputs = readInputs(olMap);
            // The drawing code and the name of the dataset are read together; the map is not changed while they come
            const [{ renderMapImage, mapImageFileName }, name] = await Promise.all([
                import('@/libs/reports/snapshots/mapImage'),
                viewName() || readDatasetName(dataset())
            ]);
            const { blob, note } = await renderMapImage({ ...inputs, signal: controller.signal, startedAt });
            if (!current()) return;
            downloadBlob(blob, mapImageFileName(name));
            if (note) notify.warn(note, { summary: 'Map image' });
        } catch (e) {
            if (!current()) return;
            console.error('Cannot save the map image:', e);
            notify.error(`The map image could not be saved: ${/** @type {any} */ (e)?.message || 'unknown error'}`, { summary: 'Map image' });
        } finally {
            if (running === controller) running = null;
            if (current()) busy.value = false;
        }
    }

    return { busy, saveMapImage };
}
