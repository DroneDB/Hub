// @ts-check
/**
 * "Save map image": the picture of the map the user is looking at, as a PNG at twice the pixels of the screen. It is the
 * report snapshot's machinery (an offscreen OpenLayers map drawn from the same sources and styles as the live one, the
 * basemap drawn again without itself when its provider does not allow export) with the live map's view, and with what a
 * picture of a map carries over it: the scale bar, the north arrow, the date, the labels of the measurements and the
 * attribution of the basemap.
 *
 * This module is loaded when the user asks for an image, never with the page.
 */
import { olEngine, RENDER_TIMEOUT_MS } from '@/libs/reports/snapshots/olEngine';
import { drawWithBasemapFallback } from '@/libs/reports/snapshots/mapSnapshot';
import { drawAttribution, drawCaption, drawMeasurementLabels, drawNorthArrow, drawScaleBar, scaleBar } from '@/libs/reports/snapshots/snapshotOverlays';
import { localDateStamp } from '@/libs/reports/pdf/pdfFileName';
import { safeFileNamePart } from '@/libs/fileName';

/** The pixels of the image for each pixel of the screen, and the longest side the image may have. */
const PIXEL_RATIO = 2;
const MAX_SIDE = 4096;

/** How long the scale bar may be, as a part of the width of the image. */
const SCALE_BAR_SHARE = 0.18;

/**
 * The size of the image of a map of this size (CSS pixels): twice the pixels, with a longest side of at most 4096 (a
 * larger canvas is refused by the browsers), the same area on both.
 * @param {number} width
 * @param {number} height
 * @returns {{ width: number, height: number, pixelRatio: number }}  the size of the image in pixels, and the ratio of its pixels to the screen's
 */
export function mapImageSize(width, height) {
    if (!(width > 0) || !(height > 0)) throw new Error('The map has no size');
    const pixelRatio = Math.min(PIXEL_RATIO, MAX_SIDE / Math.max(width, height));
    return { width: Math.round(width * pixelRatio), height: Math.round(height * pixelRatio), pixelRatio };
}

/**
 * `<name>_<yyyy-mm-dd>.png`: the name with what a file name cannot hold replaced, and the local date of the browser.
 * @param {string} name  what the map shows (the dataset's name)
 * @param {Date} [date]
 */
export function mapImageFileName(name, date = new Date()) {
    return `${safeFileNamePart(name) || 'map'}_${localDateStamp(date)}.png`;
}

/**
 * Draws the map the user sees to a PNG.
 *
 * Everything that is about the live map is an input, read from it by the caller; the same view (centre, resolution and
 * rotation) at the size of the screen is drawn, so the image shows what the screen shows.
 * @param {object} input
 * @param {{ width: number, height: number }} input.size  the size of the map on the screen (CSS pixels)
 * @param {{ center: number[], resolution: number, rotation?: number }} input.view  the live view (EPSG:3857, as the view holds them)
 * @param {{ file: { path: string, entry: any }, opacity: number, vizParams: Record<string, any> | null }[]} [input.rasters]
 *   the raster layers that are visible, bottom first
 * @param {{ name: string | null } | null} [input.basemap]  the basemap on the screen (null: none)
 * @param {() => any[]} [input.extraLayers]  makes new OpenLayers layers over the live map's own sources and styles (the
 *   measurements, the photo markers) to draw over the rasters; the sources are not disposed
 * @param {{ coordinate: number[], text: string }[]} [input.labels]  the labels the map shows now, at their EPSG:3857 position
 * @param {string} [input.scaleUnits]  'metric' or 'imperial'
 * @param {string} [input.dateText]  the date the image is made, as written on it
 * @param {string | null} [input.timelineLabel]  "date, layer name" of the current layer of a timeline
 * @param {AbortSignal} [input.signal]
 * @param {number} [input.startedAt]  when the user asked (Date.now() time, now by default): the image is given up
 *   RENDER_TIMEOUT_MS after it, the drawing again without the basemap included
 * @param {{ draw: Function }} [input.engine]  what draws a plan (tests give a fake one)
 * @returns {Promise<{ blob: Blob, note: string | null }>}  note: BASEMAP_NOT_SHOWN when the basemap is left out
 */
export async function renderMapImage({ size, view, rasters = [], basemap = null, extraLayers, labels = [], scaleUnits = 'metric', dateText = '', timelineLabel = null, signal, startedAt = Date.now(), engine = olEngine }) {
    const image = mapImageSize(size.width, size.height);
    const rotation = view.rotation ?? 0;
    // What the pixels of the image are in map units, to place what is drawn over the map
    const frame = { center: view.center, resolution: view.resolution / image.pixelRatio, rotation, width: image.width, height: image.height };
    const planFor = (/** @type {boolean} */ withBasemap) => ({
        width: size.width, height: size.height,
        frame: null,
        view: { center: view.center, resolution: view.resolution, rotation },
        rasters,
        basemap: withBasemap ? basemap : null,
        items: [],
        itemId: null,
        extraLayers
    });
    const paint = (/** @type {CanvasRenderingContext2D} */ ctx, /** @type {any} */ drawn, /** @type {import('./olEngine').SnapshotPlan} */ plan) => {
        drawMeasurementLabels(ctx, labels, frame);
        drawCaption(ctx, [dateText, timelineLabel || ''], image.width);
        drawScaleBar(ctx, scaleBar({ resolution: frame.resolution, center: frame.center, units: scaleUnits, maxPixels: image.width * SCALE_BAR_SHARE }), image.width, image.height);
        drawNorthArrow(ctx, rotation, image.width);
        if (plan.basemap) drawAttribution(ctx, drawn.attribution, image.width, image.height);
    };
    const { image: blob, note } = await drawWithBasemapFallback(planFor, {
        engine, signal, paint,
        drawOptions: { pixelRatio: image.pixelRatio, limitMs: RENDER_TIMEOUT_MS },
        deadline: startedAt + RENDER_TIMEOUT_MS,
        encoding: { type: 'image/png' }
    });
    return { blob, note };
}
