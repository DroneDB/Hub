// @ts-check
/**
 * How the map draws an entity of a CAD drawing from its style string (libs/map/cadStyle): the colour of its pen, the
 * colour of its brush at half opacity, and a LABEL as text at its true size, instead of a point symbol. The style
 * function of a vector tile layer (composables/useMvtLayer) asks this first for each feature and draws the usual
 * style when it answers `undefined` (a feature with no style string: an older build, or another kind of vector).
 *
 * It is asked for every feature of every tile at every draw, so the OpenLayers styles are made once per style
 * string and kept: a text is made again only when its size on the screen moves by a few per cent.
 */
import Point from 'ol/geom/Point';
import { Circle as CircleStyle, Fill, Stroke, Style, Text } from 'ol/style';
import { hexRgba } from '@/libs/palette';
import { labelAnchor } from '@/libs/map/mvtLabels';
import {
    STYLE_FIELD, MIN_TEXT_PX, FILL_OPACITY, parseOgrStyle, isWhiteOrBlack, groundMetresPerPixel,
    labelHeightPixels, sizeToPixels, anchorAlignment
} from '@/libs/map/cadStyle';

const DEFAULT_LINE_WIDTH = 1.5;
const MAX_LINE_WIDTH = 12;
const POINT_RADIUS = 3;
// The largest text that is drawn: a canvas takes no font much larger than this
const MAX_TEXT_PX = 1500;
// Pure white and pure black are drawn white over this, so they read on a dark basemap and on a light one
const HALO = 'rgba(0, 0, 0, 0.75)';
const WHITE = '#ffffff';
const HALO_EXTRA_WIDTH = 2.5;
const TEXT_HALO_WIDTH = 3;
// Text sizes are grouped in steps of 2 per cent (the logarithm of the size times this), so a text keeps its style
// while the map zooms in small steps
const TEXT_STEPS_PER_E = 50;
// The caches start again at this size: the texts of a drawing differ, so they are not all kept
const CACHE_LIMIT = 20000;
// Fills under the halos under the lines under the texts: the order of the layers of a drawing, not of its features
const Z_FILL = 0;
const Z_HALO = 1;
const Z_LINE = 2;
const Z_TEXT = 3;

/** What a feature that is not drawn gives OpenLayers. */
const HIDDEN = /** @type {Style[]} */ (Object.freeze([]));

/** @param {import('@/libs/map/cadStyle').Paint} paint */
const css = paint => (paint.alpha < 1 ? hexRgba(paint.hex, paint.alpha) : paint.hex);

/**
 * @param {import('@/libs/map/cadStyle').Paint | null} paint
 * @param {string} fallback  the colour of the layer, for a style that names none
 */
const colorOf = (paint, fallback) => (paint ? (isWhiteOrBlack(paint) ? WHITE : css(paint)) : fallback);

/** @param {any} feature a Feature or a RenderFeature of a vector tile @returns {'point' | 'line' | 'polygon'} */
function kindOf(feature) {
    const type = String(feature.getType ? feature.getType() : feature.getGeometry?.().getType());
    if (type.includes('Polygon')) return 'polygon';
    if (type.includes('LineString')) return 'line';
    return 'point';
}

/**
 * Remembers the result for a key, and starts again when there are too many.
 * @template T
 * @param {Map<string, T>} cache
 * @param {string} key
 * @param {() => T} make
 */
function remembered(cache, key, make) {
    let value = cache.get(key);
    if (value === undefined) {
        if (cache.size >= CACHE_LIMIT) cache.clear();
        value = make();
        cache.set(key, value);
    }
    return value;
}

/**
 * The styler of one CAD layer.
 * @param {{ metresPerUnit?: number | null, color: string }} options  metres of a unit of the drawing (null: not
 *   known, texts are 12 px), and the colour of the layer for a style that names no colour
 * @returns {(feature: any, resolution: number, selected?: boolean) => Style | Style[] | undefined}
 *   the style of a feature of the layer at a resolution (metres of the projection per CSS px), `undefined` when its
 *   style string tells none; a selected feature keeps the usual selection style, as a text keeps its own
 */
export function createCadStyler({ metresPerUnit = null, color }) {
    /** @type {Map<string, Style[]>} */
    const shapes = new Map();
    /** @type {Map<string, Style>} */
    const texts = new Map();

    /** @param {import('@/libs/map/cadStyle').CadStyle} style @param {string} key @param {'point' | 'line' | 'polygon'} kind @param {number} width */
    function shapeStyles(style, key, kind, width) {
        return remembered(shapes, `${key}|${kind}|${width}`, () => {
            const outline = style.pen?.color ?? style.brush?.color ?? null;
            const line = colorOf(outline, color);
            /** @type {Style[]} */
            const made = [];
            if (kind === 'polygon' && style.brush) {
                made.push(new Style({ fill: new Fill({ color: css({ hex: style.brush.color.hex, alpha: FILL_OPACITY * style.brush.color.alpha }) }), zIndex: Z_FILL }));
            }
            // A hatch is only its fill: its pen, when it has none, is not made up
            if (kind === 'polygon' && !style.pen) return made;
            const halo = isWhiteOrBlack(outline);
            if (kind === 'point') {
                made.push(new Style({
                    image: new CircleStyle({
                        radius: POINT_RADIUS,
                        fill: new Fill({ color: line }),
                        stroke: halo ? new Stroke({ color: HALO, width: 1 }) : undefined
                    }),
                    zIndex: Z_LINE
                }));
                return made;
            }
            if (halo) made.push(new Style({ stroke: new Stroke({ color: HALO, width: width + HALO_EXTRA_WIDTH }), zIndex: Z_HALO }));
            made.push(new Style({ stroke: new Stroke({ color: line, width }), zIndex: Z_LINE }));
            return made;
        });
    }

    /** @param {string} key @param {import('@/libs/map/cadStyle').Label} label @param {number} step @param {number} offsetX @param {number} offsetY */
    function textStyle(key, label, step, offsetX, offsetY) {
        return remembered(texts, `${key}|${step}|${offsetX}|${offsetY}`, () => {
            const paint = label.color;
            const halo = isWhiteOrBlack(paint);
            return new Style({
                text: new Text({
                    text: label.text,
                    font: `${Math.exp(step / TEXT_STEPS_PER_E)}px Arial, Helvetica, sans-serif`,
                    fill: new Fill({ color: colorOf(paint, color) }),
                    stroke: halo ? new Stroke({ color: HALO, width: TEXT_HALO_WIDTH }) : undefined,
                    ...anchorAlignment(label.anchor),
                    // Counter-clockwise degrees in the drawing; clockwise radians in OpenLayers
                    rotation: (-label.angle * Math.PI) / 180,
                    // The text stays on the drawing when the map turns
                    rotateWithView: true,
                    offsetX,
                    offsetY,
                    overflow: true
                }),
                zIndex: Z_TEXT
            });
        });
    }

    /**
     * @param {import('@/libs/map/cadStyle').CadStyle} style
     * @param {string} key
     * @param {any} feature
     * @param {number} resolution
     */
    function labelStyle(style, key, feature, resolution) {
        const label = /** @type {import('@/libs/map/cadStyle').Label} */ (style.label);
        // One tile draws a text that is in several (libs/map/mvtLabels)
        const anchor = labelAnchor(feature);
        if (!anchor || label.text === '') return HIDDEN;
        const scale = { metresPerUnit, groundMetresPerPixel: groundMetresPerPixel(resolution, anchor[1]) };
        const height = Math.min(labelHeightPixels(label, scale), MAX_TEXT_PX);
        if (height < MIN_TEXT_PX) return HIDDEN;
        const half = (/** @type {import('@/libs/map/cadStyle').Size | null} */ size) => Math.round((size ? sizeToPixels(size, scale) ?? 0 : 0) * 2) / 2;
        // The offset of GDAL is up and right; the one of OpenLayers is down and right
        const made = textStyle(key, label, Math.round(Math.log(height) * TEXT_STEPS_PER_E), half(label.dx), -half(label.dy));
        if (kindOf(feature) === 'point') return made;
        const placed = made.clone();
        placed.setGeometry(new Point(anchor));
        return placed;
    }

    return function cadStyle(feature, resolution, selected = false) {
        const text = feature.get(STYLE_FIELD);
        const style = parseOgrStyle(text);
        if (!style) return undefined;
        if (style.label) return labelStyle(style, text, feature, resolution);
        if (selected) return undefined;
        const kind = kindOf(feature);
        let width = DEFAULT_LINE_WIDTH;
        if (style.pen?.width && kind !== 'point') {
            const pixels = sizeToPixels(style.pen.width, {
                metresPerUnit,
                groundMetresPerPixel: groundMetresPerPixel(resolution, feature.getFlatCoordinates?.()[1] ?? 0)
            });
            if (pixels !== null) width = Math.round(Math.min(Math.max(pixels, 1), MAX_LINE_WIDTH) * 2) / 2;
        }
        return shapeStyles(style, text, kind, width);
    };
}
