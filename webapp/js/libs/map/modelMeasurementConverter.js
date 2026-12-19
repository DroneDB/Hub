// @ts-check
/**
 * The measurements of the 3D viewer of models and 3D Tiles sets as a measurements file keeps them, and back: points,
 * distances and areas, as the shapes of the viewer's measure tool (a kind and its points in the scene).
 *
 * The frame a point is kept in (`properties.frame`, measurementFormat's MODEL_FRAME) and the way from the scene to it
 * are the frame's (features/viewers/unified/modelFrame): WGS84 on the globe (longitude, latitude and ellipsoidal height
 * of the model's own georeference), the model's own coordinates otherwise. A feature that has no way to be placed in
 * the model that is shown (WGS84 points of a model that is not on the Earth) is counted as not placed: the storage then
 * refuses a save that would drop it.
 *
 * What a measure is worth (`distance`, `area`, `perimeter`, `unit`) is worked out from the points in the scene, which
 * is metric whichever frame they are kept in (the scene is the globe's metres, or the model's), rounded to 2 decimals,
 * as the point-cloud converter writes them: the values do not depend on the frame, and a report reads them as they are.
 *
 * What a feature carries besides what the viewer draws (its `id`, `ref`, the fields of the annotation, its creation
 * time and every property of the file that this viewer does not know) is kept in the property bag of the shape
 * (`ddbProperties`, as the point-cloud viewer does), and written back.
 */
import { write, VIEW } from '@/libs/map/measurementFormat';
import { geometryOf } from '@/libs/map/pointCloudGeometry';
import { LINEAR_UNITS } from '@/libs/map/crsProjection';
import { pathLength, surfaceArea } from '@/libs/map/scaledGeometry';
import { PROPERTY_BAG, ensureProperties } from '@/libs/map/potreeMeasurementConverter';
import { ANNOTATION_KEYS, annotationProperties, unknownProperties, idOf } from '@/libs/map/annotationIds';

/** The kinds of shape the viewer measures, and the points each needs. */
export const MODEL_MEASURE_KINDS = Object.freeze({ point: 1, distance: 2, area: 3 });

// What this converter reads and writes itself; a feature may have more, which it keeps (unknownProperties)
const KNOWN_PROPERTIES = new Set(['measurementType', 'frame', 'distance', 'area', 'perimeter', 'unit', 'createdAt', ...ANNOTATION_KEYS]);

/**
 * A shape of the viewer.
 * @typedef {object} ModelShape
 * @property {'point' | 'distance' | 'area'} kind
 * @property {{ x: number, y: number, z: number }[]} points  in the scene (an area without the point that closes it)
 * @property {Record<string, any>} holder  the object that carries the property bag of the shape
 */

/**
 * A model's frame, as the converter of its measurements uses it (features/viewers/unified/modelFrame makes it).
 * @typedef {object} ModelFrame
 * @property {string} name  the frame a save writes: MODEL_FRAME.WGS84 on the globe, MODEL_FRAME.LOCAL in a flat scene
 * @property {boolean} onEarth  whether a WGS84 point can be placed (the scene is the globe, or the root transform places the model)
 * @property {(point: { x: number, y: number, z: number }) => number[]} toStored  a point of the scene -> what a file keeps of it in `name`
 * @property {(frame: unknown, coordinates: unknown) => { x: number, y: number, z: number } | null} fromStored
 *   what a file keeps, in the frame it says -> a point of the scene, or null when the model has no way to place it
 */

/** @param {number} value  to 2 decimals */
const rounded = value => parseFloat(value.toFixed(2));

/**
 * The values of a measure, in metres and square metres: what a save writes and a report reads.
 * @param {string} kind
 * @param {{ x: number, y: number, z: number }[]} points  in the scene
 * @param {ArrayLike<number>} scale  the metres in a unit of x, y and z of the scene
 * @returns {Record<string, number | string>}
 */
export function modelMeasureValues(kind, points, scale) {
    // From the first point: a point of the globe is millions of metres from the origin, and the areas are sums of products
    const [first] = points;
    const relative = points.map(p => [p.x - first.x, p.y - first.y, p.z - first.z]);
    if (kind === 'distance') return { distance: rounded(pathLength(relative, scale)), unit: LINEAR_UNITS.METRE.code };
    if (kind === 'area') {
        return {
            area: rounded(surfaceArea(relative, scale)),
            perimeter: rounded(pathLength([...relative, relative[0]], scale)),
            unit: `${LINEAR_UNITS.METRE.code}²`
        };
    }
    return {};
}

/**
 * The property bag of a shape that is loaded: its identity and fields, its creation time, and what is not this viewer's.
 * @param {Record<string, any>} props  the properties of the feature
 * @returns {Record<string, any>}
 */
function propertyBagOf(props) {
    const bag = annotationProperties(props);
    if (typeof props.createdAt === 'string') bag.createdAt = props.createdAt;
    const extra = unknownProperties(props, KNOWN_PROPERTIES);
    if (Object.keys(extra).length) bag.extra = extra;
    return bag;
}

/**
 * @param {ModelShape} shape
 * @param {ModelFrame} frame
 * @param {ArrayLike<number>} scale
 */
function featureOf(shape, frame, scale) {
    const { extra, createdAt, ...fields } = ensureProperties(shape.holder);
    return {
        type: 'Feature',
        id: fields.id,
        geometry: geometryOf(shape.kind, shape.points.map(point => frame.toStored(point))),
        properties: {
            ...extra,
            measurementType: shape.kind,
            frame: frame.name,
            ...modelMeasureValues(shape.kind, shape.points, scale),
            ...(createdAt ? { createdAt } : {}),
            ...fields
        }
    };
}

/**
 * The document of the viewer's measurements: its features and its section of the file, which the storage merges into
 * the file next to the other views'.
 * @param {ModelShape[]} shapes
 * @param {ModelFrame} frame  the frame of the model that is shown
 * @param {{ modelFile: string, scale: ArrayLike<number> }} options  `modelFile`: the entry the measurements are of;
 *   `scale`: the metres in a unit of x, y and z of the scene
 * @returns {Record<string, any>} GeoJSON FeatureCollection
 */
export function exportModelMeasurements(shapes, frame, { modelFile, scale }) {
    return write(null, VIEW.MODEL, shapes.map(shape => featureOf(shape, frame, scale)), { modelFile });
}

/**
 * The points of a feature's geometry, as the converter writes them: a point, a line, or the ring of an area without its
 * closing point.
 * @param {any} feature
 * @returns {unknown[]}
 */
function storedPointsOf(feature) {
    const geometry = feature?.geometry;
    if (geometry?.type === 'Point') return [geometry.coordinates];
    if (geometry?.type === 'LineString' && Array.isArray(geometry.coordinates)) return geometry.coordinates;
    if (geometry?.type === 'Polygon' && Array.isArray(geometry.coordinates?.[0])) return geometry.coordinates[0].slice(0, -1);
    return [];
}

/**
 * What a loaded feature is in the viewer.
 * @typedef {object} PlacedShape
 * @property {'point' | 'distance' | 'area'} kind
 * @property {{ x: number, y: number, z: number }[]} points  in the scene
 * @property {Record<string, any>} bag  the property bag of the shape
 */

/**
 * The features of a document placed in the model that is shown.
 * @param {{ features?: any[] } | null | undefined} document  the viewer's measurements (the storage's `load`)
 * @param {ModelFrame} frame
 * @returns {{ placed: PlacedShape[], unplaced: string[] }}  `unplaced`: the ids of the features that cannot be shown there (a kind this
 *   viewer does not draw, too few points, or a frame the model has no way to place): they are left out and a save is refused
 *   so that the file keeps them
 */
export function importModelMeasurements(document, frame) {
    /** @type {PlacedShape[]} */
    const placed = [];
    /** @type {string[]} */
    const unplaced = [];
    for (const feature of Array.isArray(document?.features) ? document.features : []) {
        const props = feature?.properties ?? {};
        const kind = /** @type {'point' | 'distance' | 'area'} */ (props.measurementType);
        const stored = storedPointsOf(feature);
        const points = Object.hasOwn(MODEL_MEASURE_KINDS, kind) && stored.length >= MODEL_MEASURE_KINDS[kind]
            ? stored.map(coordinates => frame.fromStored(props.frame, coordinates))
            : [];
        if (!points.length || points.some(point => !point)) {
            unplaced.push(idOf(feature));
            continue;
        }
        placed.push({ kind, points: /** @type {any[]} */ (points), bag: propertyBagOf(props) });
    }
    return { placed, unplaced };
}

/**
 * Gives the shapes the refs a save wrote for them (by id): the file numbered the ones that had no ref, and gave a new one
 * to those whose ref another session had taken.
 * @param {ModelShape[]} shapes
 * @param {Record<string, string>} refs  the ref of each feature of the view, by id
 */
export function applyModelRefs(shapes, refs) {
    for (const { holder } of shapes) {
        const bag = holder[PROPERTY_BAG];
        if (bag && bag.id && refs[bag.id]) bag.ref = refs[bag.id];
    }
}

// The key of the property bag on the object that holds a shape's identity (the converter of the point-cloud viewer's too)
export { PROPERTY_BAG };
