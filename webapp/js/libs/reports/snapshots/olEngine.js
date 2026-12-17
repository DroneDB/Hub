// @ts-check
/**
 * The OpenLayers side of a map snapshot: an offscreen map (a div outside the window, sized to the snapshot) with the
 * basemap, the cover view's raster layers and the items, drawn until OpenLayers says `rendercomplete`, then its canvases
 * put on one canvas of the snapshot's size. The map is gone before the function returns; what is left is the canvas.
 *
 * The orchestration (what to draw, the basemap fallback, the overlays, the encoding) is mapSnapshot, which takes this as
 * its `engine`, so that it is tested with a fake one.
 *
 * A plan can also ask for layers that the live map owns (its measurements, its photo markers): `extraLayers` makes
 * new layers over the live map's own sources and styles. The engine disposes those layers, never their sources: a
 * source is the live map's, and disposing it would clear its listeners.
 */
import OlMap from 'ol/Map';
import View from 'ol/View';
import bbox from '@turf/bbox';
import { createEmpty, extend } from 'ol/extent';
import { bboxExtent } from '@/libs/map/mapUtils';
import { createRasterTileLayer } from '@/libs/map/rasterLayers';
import { createSnapshotBasemap } from '@/composables/useMapBasemap';
import { itemLayers } from '@/libs/reports/snapshots/snapshotItems';
import { attributionText } from '@/libs/reports/snapshots/snapshotOverlays';
import { abortError, throwIfAborted } from '@/libs/reports/snapshots/renderQueue';
import { releaseCanvas } from '@/libs/reports/snapshots/canvasImage';

/** How long a map may take to draw (its tiles included) before the snapshot is given up. */
export const RENDER_TIMEOUT_MS = 30000;

/** The extent the whole world takes when a snapshot has nothing to frame (WGS84). */
const WORLD = [-180, -85, 180, 85];

/**
 * @typedef {object} SnapshotPlan
 * @property {number} width
 * @property {number} height
 * @property {number[] | null} frame  [west, south, east, north] in degrees: what the image shows
 * @property {{ center: number[], zoom?: number, resolution?: number, rotation?: number } | null} view  the position of a view, for a snapshot with no frame (a resolution, when there is one, is taken before the zoom)
 * @property {{ file: { path: string, entry: any }, opacity: number, vizParams: Record<string, any> | null }[]} rasters  the layers, bottom first
 * @property {{ name: string | null } | null} basemap  null: no basemap
 * @property {any[]} items  the drawn items
 * @property {string | null} itemId  the item of an item snapshot (the others are drawn at 40 %)
 * @property {(() => any[]) | undefined} [extraLayers]  makes the layers of the live map to draw over the items: new layers
 *   over the live map's sources and styles, which the engine disposes but whose sources it never does
 */

/**
 * @typedef {object} DrawnMap
 * @property {HTMLCanvasElement} canvas  the snapshot's canvas, with the basemap, the layers and the items
 * @property {boolean} basemapFailed  a tile of the basemap did not load
 * @property {string} attribution  the plain attribution text of the basemap ('' with none)
 * @property {() => void} dispose  gives the canvas back
 */

/**
 * The layers of a plan, bottom first: the basemap, the rasters, the items. These are made for the snapshot, so the
 * engine disposes their sources with them.
 * @param {SnapshotPlan} plan
 * @param {{ retina?: boolean }} [options]  retina: the tiles of 512 px of the rasters and of a basemap that has them (an
 *   image drawn at a pixel ratio above 1)
 */
export function buildLayers(plan, { retina = false } = {}) {
    const basemap = plan.basemap ? createSnapshotBasemap(plan.basemap.name, { retina }) : null;
    const rasters = plan.rasters.map(({ file, opacity, vizParams }) => {
        const footprint = bboxExtent(bbox(file.entry.polygon_geom));
        const layer = createRasterTileLayer(file, footprint, { retina, vizParams });
        layer.setOpacity(Number.isFinite(opacity) ? opacity : 1);
        return layer;
    });
    const items = itemLayers(plan.items, plan.itemId);
    return { basemap, rasters, items, all: [...(basemap ? [basemap] : []), ...rasters, ...items] };
}

/**
 * Where the view looks: the frame, else the position of the cover view, else the layers' footprints, else the world.
 * @param {SnapshotPlan} plan
 * @returns {{ extent: number[] } | { center: number[], zoom: number, rotation: number } | { center: number[], resolution: number, rotation: number }}
 */
export function viewTarget(plan) {
    if (plan.frame) return { extent: bboxExtent(plan.frame) };
    if (plan.view && Array.isArray(plan.view.center)) {
        const { center, zoom, resolution } = plan.view;
        const rotation = plan.view.rotation ?? 0;
        if (Number.isFinite(resolution)) return { center, resolution: /** @type {number} */ (resolution), rotation };
        if (Number.isFinite(zoom)) return { center, zoom: /** @type {number} */ (zoom), rotation };
    }
    const all = createEmpty();
    plan.rasters.forEach(({ file }) => extend(all, bboxExtent(bbox(file.entry.polygon_geom))));
    return { extent: all[0] <= all[2] ? all : bboxExtent(WORLD) };
}

/**
 * The matrix a layer canvas is drawn with (OpenLayers sizes and places its canvases with a CSS transform, or with
 * their style size when it has none).
 * @param {HTMLCanvasElement} canvas
 * @returns {number[]}
 */
export function canvasMatrix(canvas) {
    const transform = canvas.style.transform;
    const match = transform ? /^matrix\(([^(]*)\)$/.exec(transform) : null;
    if (match) return match[1].split(',').map(Number);
    return [parseFloat(canvas.style.width) / canvas.width, 0, 0, parseFloat(canvas.style.height) / canvas.height, 0, 0];
}

/**
 * Puts the canvases of a map on one canvas, in layer order, each with its layer's opacity. The canvases of a map at a
 * pixel ratio above 1 are placed in CSS pixels, so their matrix is scaled by the ratio.
 * @param {HTMLElement} viewport
 * @param {number} width  in pixels of the image
 * @param {number} height
 * @param {number} [pixelRatio]
 * @returns {HTMLCanvasElement}
 */
export function compositeCanvases(viewport, width, height, pixelRatio = 1) {
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = /** @type {CanvasRenderingContext2D} */ (out.getContext('2d'));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    viewport.querySelectorAll('.ol-layer canvas, canvas.ol-layer').forEach(node => {
        const canvas = /** @type {HTMLCanvasElement} */ (node);
        if (canvas.width <= 0) return;
        const parent = /** @type {HTMLElement} */ (canvas.parentNode);
        const opacity = (parent && parent.style && parent.style.opacity) || canvas.style.opacity;
        ctx.globalAlpha = opacity === '' || opacity === undefined ? 1 : Number(opacity);
        const [a, b, c, d, e, f] = canvasMatrix(canvas);
        ctx.setTransform(a * pixelRatio, b * pixelRatio, c * pixelRatio, d * pixelRatio, e * pixelRatio, f * pixelRatio);
        ctx.drawImage(canvas, 0, 0);
    });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    return out;
}

/**
 * Resolves on the next `rendercomplete` of the map (every tile of the view loaded and drawn), rejects when the signal
 * aborts or when the map takes more than the timeout.
 * @param {any} map
 * @param {{ signal?: AbortSignal, timeoutMs: number, limitMs: number }} options  limitMs: the time limit the error names
 * @returns {Promise<void>}
 */
function whenRenderComplete(map, { signal, timeoutMs, limitMs }) {
    return new Promise((resolve, reject) => {
        /** @type {any} */
        let timer = null;
        const finish = (/** @type {Error | null} */ error) => {
            clearTimeout(timer);
            map.un('rendercomplete', onComplete);
            if (signal) signal.removeEventListener('abort', onAbort);
            if (error) reject(error);
            else resolve();
        };
        const onComplete = () => finish(null);
        const onAbort = () => finish(abortError());
        timer = setTimeout(() => finish(new Error(`The map did not finish drawing in ${Math.round(limitMs / 1000)} s`)), timeoutMs);
        map.on('rendercomplete', onComplete);
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        map.render();
    });
}

/**
 * The tiles a borrowed layer drew are let go before the layer is disposed. A vector tile source keeps the tiles it
 * decoded for as long as a layer holds a tile made of them, and a disposed layer does not let its tiles go: without
 * this, the live map's source would keep the tiles of every picture.
 * @param {any} layer
 */
function releaseBorrowedTiles(layer) {
    const renderer = layer.hasRenderer() ? layer.getRenderer() : null;
    if (renderer && typeof renderer.getTileCache === 'function') renderer.getTileCache().clear();
}

/**
 * Draws a plan on an offscreen OpenLayers map. The image is the size of the plan times `pixelRatio` (rounded): the same
 * area, more pixels.
 * @param {SnapshotPlan} plan  its width and height are the size of the map in CSS pixels
 * @param {{ signal?: AbortSignal, timeoutMs?: number, limitMs?: number, pixelRatio?: number }} [options]  limitMs: the
 *   time limit the timeout error names, when this drawing has only what is left of a longer one (timeoutMs by default)
 * @returns {Promise<DrawnMap>}
 */
export async function drawWithOpenLayers(plan, { signal, timeoutMs = RENDER_TIMEOUT_MS, limitMs = timeoutMs, pixelRatio = 1 } = {}) {
    throwIfAborted(signal);
    const { width, height } = plan;
    const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
    const layers = buildLayers(plan, { retina: ratio > 1 });
    /** @type {any[]} */
    const borrowed = [];
    let basemapFailed = false;
    const basemapSource = layers.basemap ? layers.basemap.getSource() : null;
    // lifetime: paired (the source is disposed with the map's layers when the map is released)
    if (basemapSource) basemapSource.on('tileloaderror', () => { basemapFailed = true; });

    /** @type {HTMLDivElement | null} */
    let target = null;
    /** @type {OlMap | null} */
    let map = null;
    // Only what the engine made is disposed with its source; a layer of the live map's goes, its source stays
    const release = () => {
        if (map) map.setTarget(undefined);
        layers.all.forEach(layer => {
            const source = layer.getSource();
            layer.dispose();
            if (source && typeof source.dispose === 'function') source.dispose();
        });
        borrowed.forEach(layer => {
            releaseBorrowedTiles(layer);
            layer.dispose();
        });
        if (map) map.dispose();
        if (target) target.remove();
    };

    try {
        borrowed.push(...(plan.extraLayers ? plan.extraLayers() : []));
        target = document.createElement('div');
        target.style.cssText = `position:fixed;left:-100000px;top:0;width:${width}px;height:${height}px;pointer-events:none;`;
        document.body.appendChild(target);
        const view = new View({ projection: 'EPSG:3857', multiWorld: true });
        map = new OlMap({ target, layers: [...layers.all, ...borrowed], view, controls: [], interactions: [], pixelRatio: ratio });
        map.updateSize();
        const where = viewTarget(plan);
        if ('extent' in where) view.fit(where.extent, { size: [width, height], padding: [0, 0, 0, 0] });
        else {
            view.setCenter(where.center);
            if ('resolution' in where) view.setResolution(where.resolution);
            else view.setZoom(where.zoom);
            view.setRotation(where.rotation);
        }
        await whenRenderComplete(map, { signal, timeoutMs, limitMs });
        const canvas = compositeCanvases(map.getViewport(), Math.round(width * ratio), Math.round(height * ratio), ratio);
        return {
            canvas,
            basemapFailed,
            attribution: basemapSource ? attributionText(basemapSource) : '',
            dispose: () => releaseCanvas(canvas)
        };
    } finally {
        release();
    }
}

/** The engine of renderMapSnapshot: draws a plan, resolves to a DrawnMap. */
export const olEngine = Object.freeze({ draw: drawWithOpenLayers });
