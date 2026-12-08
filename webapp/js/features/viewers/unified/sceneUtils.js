// @ts-check
/**
 * Small pure helpers of the 3D viewer.
 */
import { PRIMARY, primaryRgba } from '@/libs/palette';
import { areaParts, formatNumber, lengthParts, PRECISION } from '@/libs/format';
import { getPref, PREF, PREF_DEFAULTS } from '@/libs/preferences';
import { colorToken } from '@/libs/colorScheme';
import { pathLength, surfaceArea } from '@/libs/map/scaledGeometry';

/**
 * [minLon, minLat, maxLon, maxLat] of a GeoJSON Feature or geometry (DroneDB footprints are
 * Features, so the coordinates live under .geometry).
 * @param {any} geom
 * @returns {number[]}
 */
export function geojsonBbox(geom) {
    const coordinates = geom.geometry ? geom.geometry.coordinates : geom.coordinates;
    let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    /** @param {any} c */
    const visit = c => {
        if (typeof c[0] === 'number') {
            minx = Math.min(minx, c[0]); maxx = Math.max(maxx, c[0]);
            miny = Math.min(miny, c[1]); maxy = Math.max(maxy, c[1]);
        } else {
            c.forEach(visit);
        }
    };
    if (coordinates) visit(coordinates);
    return [minx, miny, maxx, maxy];
}

/**
 * Whether a Box3 is finite (no NaN / Infinity) and not inverted.
 * @param {{ min: { x: number, y: number, z: number }, max: { x: number, y: number, z: number } }} box
 */
export function isFiniteBox(box) {
    const v = [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z];
    return v.every(Number.isFinite) && box.max.x >= box.min.x && box.max.y >= box.min.y && box.max.z >= box.min.z;
}

/**
 * Distance at which a camera sees a sphere whole, whatever the shape of the screen: the
 * vertical field of view limits a landscape view, the horizontal one a portrait view.
 * @param {number} radius Radius of the sphere
 * @param {number} fovDeg Vertical field of view in degrees
 * @param {number} aspect Width / height of the view (1 when not known yet)
 * @param {number} [margin] Room left around the sphere (1 = touching the narrower edges)
 */
export function fitDistance(radius, fovDeg, aspect, margin = 1.1) {
    const halfVertical = fovDeg * Math.PI / 360;
    const halfHorizontal = Math.atan(Math.tan(halfVertical) * (aspect > 0 ? aspect : 1));
    return margin * radius / Math.sin(Math.min(halfVertical, halfHorizontal));
}

/**
 * Whether a canvas has to be resized to the size it has on the page. The drawing buffer is the
 * page size times the pixel ratio, so that is what it is compared with (comparing it with the
 * page size alone resizes the canvas on every frame on a screen with a ratio other than 1). A
 * canvas with no size on the page (hidden) is left as it is.
 * @param {{ width: number, height: number, clientWidth: number, clientHeight: number }} canvas
 * @param {number} pixelRatio The ratio the renderer draws at (renderer.getPixelRatio())
 */
export function canvasNeedsResize(canvas, pixelRatio) {
    if (!canvas.clientWidth || !canvas.clientHeight) return false;
    return canvas.width !== Math.floor(canvas.clientWidth * pixelRatio)
        || canvas.height !== Math.floor(canvas.clientHeight * pixelRatio);
}

/** Low to high elevation colours (blue, cyan, green, yellow, red). */
export const ELEVATION_RAMP = [0x2c7bb6, 0x00a6ca, 0x00ccbc, 0x90eb9d, 0xffff8c, 0xf9d057, 0xf29e2e, 0xe76818, 0xd7191c];

/** The colour of the shapes drawn by the measurement tools of the 3D viewers: the viewers' accent token, read when one is drawn. */
export const measureColor = () => colorToken('--ddb-viewer-accent');

/**
 * The units of the measurement labels below the scales of the map (libs/format.js), largest
 * first: a value is written in the first unit it reaches (`min`, in metres or square metres),
 * with the unit's decimals, in the browser's number format. A metric length below a metre is in
 * centimetres, then millimetres; an area below a square metre is in square centimetres (square
 * millimetres below one), below a square foot in square inches. So the short lengths of a small
 * scene, such as a splat given a scale, do not read "0.0 m" or "0 m²".
 * @typedef {{ min: number, size: number, unit: string, digits: number }} SmallUnit
 */
/** @type {SmallUnit[]} */
const SMALL_METRIC_LENGTHS = [
    { min: 0.01, size: 0.01, unit: 'cm', digits: 1 },
    { min: 0, size: 0.001, unit: 'mm', digits: 1 }
];
const M_PER_FOOT = 0.3048;
const M_PER_INCH = 0.0254;
/** @type {SmallUnit[]} */
const SMALL_IMPERIAL_LENGTHS = [{ min: 0, size: M_PER_INCH, unit: 'in', digits: 1 }];
/** @type {SmallUnit[]} */
const SMALL_METRIC_AREAS = [
    { min: 1e-4, size: 1e-4, unit: 'cm²', digits: 0 },
    { min: 0, size: 1e-6, unit: 'mm²', digits: 0 }
];
/** @type {SmallUnit[]} */
const SMALL_IMPERIAL_AREAS = [{ min: 0, size: M_PER_INCH * M_PER_INCH, unit: 'in²', digits: 1 }];

/** A value in the first of these units it reaches. @param {number} v @param {SmallUnit[]} units */
function formatIn(v, units) {
    const { size, unit, digits } = units.find(u => Math.abs(v) >= u.min) ?? units[units.length - 1];
    return `${formatNumber(v / size, digits)} ${unit}`;
}

/** The units the user reads measurements in ('metric' or 'imperial'), at call time */
const preferredUnits = () => getPref(PREF.MEASURE_UNIT, PREF_DEFAULTS[PREF.MEASURE_UNIT]);

/**
 * A length in metres in the user's units, as the map writes it (metres and kilometres, or feet,
 * with the decimals of the map) from a metre or a foot; below that in SMALL_METRIC_LENGTHS or
 * SMALL_IMPERIAL_LENGTHS.
 * @param {number} meters @param {string} units
 */
function groundLength(meters, units) {
    const metric = units === 'metric';
    const smallest = metric ? 1 : M_PER_FOOT;
    if (Math.abs(meters) >= smallest) return lengthParts(meters, units).text;
    return formatIn(meters, metric ? SMALL_METRIC_LENGTHS : SMALL_IMPERIAL_LENGTHS);
}

/**
 * An area in square metres in the user's units, on the area scale of the map (m², ha, km²; ft²,
 * acres) from 1 m² or 1 ft², below that in SMALL_METRIC_AREAS or SMALL_IMPERIAL_AREAS.
 * @param {number} squareMeters @param {string} units
 */
function groundArea(squareMeters, units) {
    const metric = units === 'metric';
    const smallest = metric ? 1 : M_PER_FOOT * M_PER_FOOT;
    if (Math.abs(squareMeters) >= smallest) return areaParts(squareMeters, units).text;
    return formatIn(squareMeters, metric ? SMALL_METRIC_AREAS : SMALL_IMPERIAL_AREAS);
}

/** The scale of x, y and z, from one number for all three or one per axis. @param {number | number[]} scale @returns {number[]} */
const axisScale = scale => (typeof scale === 'number' ? [scale, scale, scale] : scale);
/** The scale of the axes as one number when they are all the same (a length is then its length times it), or null. @param {number[]} axes */
const commonScale = axes => (axes[0] === axes[1] && axes[1] === axes[2] ? axes[0] : null);

/**
 * Measurement labels. `scale` turns a length of the scene into metres: one number (the Web Mercator correction, cos
 * latitude, times the metres in a unit of the coordinates; 1 in a metric CRS), or the metres in a unit of x, y and z
 * when they differ (a point cloud with its heights in feet and its x and y in metres): a length is then worked out from
 * its two ends and an area from the points of its shape, each axis scaled first. `unit` names what the lengths are in:
 * metres, or (a scene with no known scale) anything else, which is written as it is and never turned into another
 * unit. Lengths in metres are written in `units` ('metric' or 'imperial'; the user's preference by default). All three
 * are read at call time.
 * @param {() => number | number[]} scale
 * @param {() => string} [unit]
 * @param {() => string} [units]
 */
export function measureFormatters(scale, unit = () => 'm', units = preferredUnits) {
    return {
        /** @param {{ length: number, start?: any, end?: any }} m */
        length: ({ length, start, end }) => {
            const s = axisScale(scale());
            const common = commonScale(s);
            const v = common !== null || !start || !end ? length * s[0] : pathLength([start, end], s);
            const u = unit();
            return u === 'm' ? groundLength(v, units()) : `${formatNumber(v, PRECISION.length)} ${u}`;
        },
        /** @param {{ area: number, shape?: { points?: any[] } }} m */
        area: ({ area, shape }) => {
            const s = axisScale(scale());
            const common = commonScale(s);
            const points = shape?.points;
            const v = common !== null || !points?.length ? area * s[0] * s[1] : surfaceArea(points, s);
            const u = unit();
            return u === 'm' ? groundArea(v, units()) : `${formatNumber(v, PRECISION.area)} ${u}²`;
        }
    };
}

/**
 * Stops the OpenLayers source of a vector tile layer at the last zoom level of its pyramid (the
 * maxzoom of its metadata.json): a closer view draws the tiles of that level enlarged (the overzoom
 * of OpenLayers) instead of asking for tiles the pyramid does not have, which the server answers
 * 404 and which leave the layer blank. Giro3D's VectorTileSource builds its OpenLayers source with
 * the default 22 levels and takes no option for it. Only the grid of the tiles requested changes:
 * the grid the layer is drawn on keeps every level.
 *
 * @param {any} olSource - an ol/source/VectorTile.
 * @param {number} maxZoom
 * @param {(options: object) => any} createXYZ - createXYZ of ol/tilegrid.
 */
export function capVectorTileZoom(olSource, maxZoom, createXYZ) {
    const grid = olSource.getTileGrid();
    if (!grid || !Number.isInteger(maxZoom) || maxZoom < grid.getMinZoom() || maxZoom >= grid.getMaxZoom()) return;
    olSource.tileGrid = createXYZ({
        extent: grid.getExtent(),
        minZoom: grid.getMinZoom(),
        maxZoom,
        tileSize: grid.getTileSize(grid.getMinZoom())
    });
}

/**
 * OpenLayers style function for MVT features (points, lines, polygons).
 * @param {any} olStyle  the ol/style module
 */
export function vectorStyle({ Style, Fill, Stroke, Circle }) {
    const stroke = new Stroke({ color: PRIMARY[500], width: 2 });
    const polygon = new Style({ stroke, fill: new Fill({ color: primaryRgba(0.25) }) });
    const line = new Style({ stroke });
    const point = new Style({ image: new Circle({ radius: 4, fill: new Fill({ color: PRIMARY[500] }), stroke }) });
    /** @param {any} feature */
    return feature => {
        const type = feature.getGeometry().getType();
        if (type.indexOf('Polygon') >= 0) return polygon;
        if (type.indexOf('LineString') >= 0) return line;
        return point;
    };
}
