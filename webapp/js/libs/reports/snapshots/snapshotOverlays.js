// @ts-check
/**
 * What a snapshot has drawn over the map, on the exported image itself (not as map controls, which an export of the
 * canvases does not hold): the attribution text of the basemap in the bottom right corner, which the provider's terms
 * ask for on every image of its tiles, and the legend of the category colours in the top left corner.
 *
 * The image of a map the user saves has more: a scale bar, a north arrow, a caption and the labels of the measurements.
 */

import { getPointResolution } from 'ol/proj';
import { htmlToText } from '@/libs/sanitize';
import { formatNumber } from '@/libs/format';
import { EPSG } from '@/libs/constants';

const FONT_FAMILY = 'Roboto, Arial, sans-serif';
const TEXT = '#111827';
const PLATE = 'rgba(255, 255, 255, 0.85)';
const HALO = 'rgba(255, 255, 255, 0.95)';

/** The size of the text of an image of this width, in pixels: it reads the same at 640 and at 1600 px. @param {number} width */
export const overlayFontSize = width => Math.max(11, Math.round(width / 110));

/**
 * The plain text of the attribution of a tile source (the attributions are HTML: "&copy; OpenStreetMap"), the entries
 * joined by a space. The markup is read by htmlToText as an inert document, never inserted into the page.
 * @param {any} source  an OpenLayers tile source
 * @returns {string}
 */
export function attributionText(source) {
    return attributionEntries(source)
        .map(html => htmlToText(html))
        .map(text => text.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join(' ');
}

/** The attributions of a tile source as the source holds them (a list, or a function of the frame). @param {any} source @returns {unknown[]} */
function attributionEntries(source) {
    try {
        const attributions = source && typeof source.getAttributions === 'function' ? source.getAttributions() : null;
        const list = typeof attributions === 'function' ? attributions(/** @type {any} */ ({})) : attributions;
        return list ? [].concat(list) : [];
    } catch {
        return [];
    }
}

/**
 * Draws the attribution text on a plate in the bottom right corner.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text
 * @param {number} width
 * @param {number} height
 */
export function drawAttribution(ctx, text, width, height) {
    if (!text) return;
    const size = overlayFontSize(width);
    const pad = Math.round(size * 0.4);
    ctx.save();
    ctx.font = `${size}px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const textWidth = ctx.measureText(text).width;
    const boxWidth = textWidth + pad * 2;
    const boxHeight = size + pad * 2;
    ctx.fillStyle = PLATE;
    ctx.fillRect(width - boxWidth, height - boxHeight, boxWidth, boxHeight);
    ctx.fillStyle = TEXT;
    ctx.fillText(text, width - boxWidth + pad, height - boxHeight / 2);
    ctx.restore();
}

/**
 * Draws the legend (a swatch and a name for each entry) on a plate in the top left corner.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ name: string, colour: string }[]} entries
 * @param {number} width
 */
export function drawLegend(ctx, entries, width) {
    if (!entries || !entries.length) return;
    const size = overlayFontSize(width);
    const pad = Math.round(size * 0.6);
    const swatch = size;
    const gap = Math.round(size * 0.5);
    const rowHeight = Math.round(size * 1.5);
    ctx.save();
    ctx.font = `${size}px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const widest = Math.max(...entries.map(e => ctx.measureText(e.name).width));
    const boxWidth = pad * 2 + swatch + gap + widest;
    const boxHeight = pad * 2 + rowHeight * entries.length - (rowHeight - size);
    ctx.fillStyle = PLATE;
    ctx.fillRect(pad, pad, boxWidth, boxHeight);
    entries.forEach((entry, i) => {
        const y = pad * 2 + i * rowHeight;
        ctx.fillStyle = entry.colour;
        ctx.fillRect(pad * 2, y, swatch, size);
        ctx.fillStyle = TEXT;
        ctx.fillText(entry.name, pad * 2 + swatch + gap, y + size / 2);
    });
    ctx.restore();
}

/**
 * The largest 1, 2 or 5 times a power of ten that is at most `limit`.
 * @param {number} limit  above 0
 * @returns {number}
 */
export function niceLength(limit) {
    const power = Math.pow(10, Math.floor(Math.log10(limit)));
    return [5, 2, 1].map(m => m * power).find(v => v <= limit) ?? power;
}

const METRES_PER_FOOT = 0.3048;
const FEET_PER_MILE = 5280;

/**
 * The scale bar of an image: a length in pixels that is a round distance on the ground at the centre of the image. The
 * ground distance of a pixel is the map resolution at the latitude of the centre (the Mercator pixels of high
 * latitudes are shorter on the ground), so the bar is true where the centre is, not at the equator.
 * @param {{ resolution: number, center: number[], units: string, maxPixels: number }} options
 *   resolution: map units (EPSG:3857 metres) of one pixel of the image; center: of the image, EPSG:3857; units: 'imperial', else metric
 * @returns {{ pixels: number, value: number, unit: 'm' | 'km' | 'ft' | 'mi' }}
 */
export function scaleBar({ resolution, center, units, maxPixels }) {
    const metresPerPixel = getPointResolution(EPSG.WEB_MERCATOR, resolution, center);
    const maxMetres = metresPerPixel * maxPixels;
    /** @type {[number, 'm' | 'km' | 'ft' | 'mi', number]} the largest value, its unit, the metres of one of the unit */
    const [max, unit, metres] = units === 'imperial'
        ? (maxMetres / METRES_PER_FOOT >= FEET_PER_MILE
            ? [maxMetres / METRES_PER_FOOT / FEET_PER_MILE, 'mi', METRES_PER_FOOT * FEET_PER_MILE]
            : [maxMetres / METRES_PER_FOOT, 'ft', METRES_PER_FOOT])
        : (maxMetres >= 1000 ? [maxMetres / 1000, 'km', 1000] : [maxMetres, 'm', 1]);
    const value = niceLength(max);
    return { pixels: (value * metres) / metresPerPixel, value, unit };
}

/**
 * Draws a scale bar on a plate in the bottom left corner.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ pixels: number, value: number, unit: string }} bar
 * @param {number} width
 * @param {number} height
 */
export function drawScaleBar(ctx, bar, width, height) {
    const size = overlayFontSize(width);
    const pad = Math.round(size * 0.6);
    const label = `${formatNumber(bar.value, 0, { significant: 3 })} ${bar.unit}`;
    ctx.save();
    ctx.font = `${size}px ${FONT_FAMILY}`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const boxWidth = Math.max(bar.pixels, ctx.measureText(label).width) + pad * 2;
    const boxHeight = size * 2 + pad * 2;
    const left = pad;
    const top = height - pad - boxHeight;
    ctx.fillStyle = PLATE;
    ctx.fillRect(left, top, boxWidth, boxHeight);
    ctx.fillStyle = TEXT;
    ctx.fillText(label, left + pad, top + pad + size * 0.85);
    // The bar with a tick at each end
    const line = Math.max(2, Math.round(size / 8));
    const y = top + pad + size * 1.7;
    ctx.fillRect(left + pad, y, bar.pixels, line);
    ctx.fillRect(left + pad, y - size * 0.35, line, size * 0.35 + line);
    ctx.fillRect(left + pad + bar.pixels - line, y - size * 0.35, line, size * 0.35 + line);
    ctx.restore();
}

/**
 * Where north is on the image, as a unit vector in the pixels of the image (y down). A map rotated clockwise by r
 * radians has north pointing r radians clockwise from up.
 * @param {number} rotation  the rotation of the view, radians
 * @returns {{ x: number, y: number }}
 */
export function northDirection(rotation) {
    const r = Number.isFinite(rotation) ? rotation : 0;
    return { x: Math.sin(r), y: -Math.cos(r) };
}

/**
 * Draws a north arrow on a plate in the top right corner.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} rotation  the rotation of the view, radians
 * @param {number} width
 */
export function drawNorthArrow(ctx, rotation, width) {
    const size = overlayFontSize(width);
    const pad = Math.round(size * 0.6);
    const radius = size * 1.6;
    const cx = width - pad - radius;
    const cy = pad + radius;
    const north = northDirection(rotation);
    // The arrow head: the tip, and the two corners behind it
    const point = (/** @type {number} */ along, /** @type {number} */ across) => [
        cx + north.x * along - north.y * across,
        cy + north.y * along + north.x * across
    ];
    const tip = point(radius * 0.8, 0);
    const left = point(-radius * 0.5, -radius * 0.4);
    const right = point(-radius * 0.5, radius * 0.4);
    const notch = point(-radius * 0.2, 0);
    ctx.save();
    ctx.fillStyle = PLATE;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = TEXT;
    ctx.beginPath();
    ctx.moveTo(tip[0], tip[1]);
    ctx.lineTo(right[0], right[1]);
    ctx.lineTo(notch[0], notch[1]);
    ctx.lineTo(left[0], left[1]);
    ctx.closePath();
    ctx.fill();
    ctx.font = `bold ${size}px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const letter = point(radius * 0.8 + size * 0.1, 0);
    ctx.fillText('N', letter[0], letter[1]);
    ctx.restore();
}

/**
 * Draws lines of text on a plate in the top left corner (the date of the image, the layer of a timeline).
 * @param {CanvasRenderingContext2D} ctx
 * @param {string[]} lines  those that are empty are left out
 * @param {number} width
 */
export function drawCaption(ctx, lines, width) {
    const shown = lines.filter(Boolean);
    if (!shown.length) return;
    const size = overlayFontSize(width);
    const pad = Math.round(size * 0.6);
    const rowHeight = Math.round(size * 1.4);
    ctx.save();
    ctx.font = `${size}px ${FONT_FAMILY}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const widest = Math.max(...shown.map(line => ctx.measureText(line).width));
    ctx.fillStyle = PLATE;
    ctx.fillRect(pad, pad, widest + pad * 2, pad * 2 + rowHeight * shown.length - (rowHeight - size));
    ctx.fillStyle = TEXT;
    shown.forEach((line, i) => ctx.fillText(line, pad * 2, pad * 2 + i * rowHeight + size / 2));
    ctx.restore();
}

/**
 * The pixel of an image where a map coordinate (EPSG:3857) is, for a view centred in the image: what the map does to
 * place a feature on the screen.
 * @param {number[]} coordinate
 * @param {{ center: number[], resolution: number, rotation: number, width: number, height: number }} frame
 *   resolution: map units of one pixel of the image
 * @returns {number[]}
 */
export function coordinateToImagePixel(coordinate, { center, resolution, rotation, width, height }) {
    const dx = coordinate[0] - center[0];
    const dy = coordinate[1] - center[1];
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    return [width / 2 + (cos * dx + sin * dy) / resolution, height / 2 - (-sin * dx + cos * dy) / resolution];
}

/**
 * Draws the labels of the measurements (their name or number, their value), in a halo so that they read on any
 * background: centred on their position, with the edge of the text a label names there, or a little above it when it
 * names none. A label whose position falls outside the image is not drawn.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ coordinate: number[], text: string, edge?: 'top' | 'bottom' }[]} labels  coordinates in EPSG:3857
 * @param {{ center: number[], resolution: number, rotation: number, width: number, height: number }} frame
 */
export function drawMeasurementLabels(ctx, labels, frame) {
    if (!labels.length) return;
    const size = overlayFontSize(frame.width);
    ctx.save();
    ctx.font = `bold ${size}px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, Math.round(size / 3));
    labels.forEach(({ coordinate, text, edge }) => {
        if (!text) return;
        const [x, y] = coordinateToImagePixel(coordinate, frame);
        if (!(x >= 0 && x <= frame.width && y >= 0 && y <= frame.height)) return;
        const at = edge ? y : y - size * 0.4;
        ctx.textBaseline = edge ?? 'bottom';
        ctx.strokeStyle = HALO;
        ctx.strokeText(text, x, at);
        ctx.fillStyle = TEXT;
        ctx.fillText(text, x, at);
    });
    ctx.restore();
}
