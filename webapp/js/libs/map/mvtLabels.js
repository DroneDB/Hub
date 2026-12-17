// @ts-check
/**
 * Where the name of a feature of a vector tile layer (MVT) is drawn: once per feature. A tile holds the piece of a
 * feature that falls in it and in a buffer around it, so a line or a polygon that crosses tiles comes in several
 * pieces, and a label on each piece repeated the name (a line over two tiles had four: one per piece, two of them at
 * the same vertex, from the buffers). Each piece knows the extent of its tile, recorded when the tile loads, and only
 * one tile draws the label, the one whose own extent (without the buffer) holds the anchor:
 *
 * - a point: the point;
 * - a line: the middle of the piece that starts at its first vertex, which is in one tile only (a piece in another
 *   tile starts where the tile cut the line, or in its buffer);
 * - a polygon: the inner point of its piece, in the tile that holds it (a polygon over many tiles keeps one label per
 *   tile it fills, as on any tiled map).
 *
 * A piece whose tile is not known is labelled at its own anchor, as before.
 */
import { interpolatePoint } from 'ol/geom/flat/interpolate';

/** The extent of the tile each feature piece came in. @type {WeakMap<object, number[]>} */
const tileExtents = new WeakMap();

/**
 * Records the tile of every feature of a vector tile that loaded (the `tileloadend` of its source).
 * @param {{ extent?: number[] | null, getFeatures?: () => object[] }} tile
 */
export function recordTileFeatures(tile) {
    const extent = tile?.extent;
    const features = typeof tile?.getFeatures === 'function' ? tile.getFeatures() : null;
    if (!extent || !features) return;
    for (const feature of features) tileExtents.set(feature, extent);
}

/**
 * Whether the tile extent holds the point: the left and bottom edges in, the right and top out, so that the tiles of
 * a grid share no point.
 * @param {number[]} extent
 * @param {number} x
 * @param {number} y
 */
const holds = (extent, x, y) => x >= extent[0] && x < extent[2] && y >= extent[1] && y < extent[3];

/**
 * The point (map coordinates) where the label of this feature piece is drawn, or null when another piece of the
 * feature draws it.
 * @param {any} feature  a RenderFeature of a vector tile
 * @param {number[] | undefined} [extent]  the extent of its tile (recorded by recordTileFeatures)
 * @returns {number[] | null}
 */
export function labelAnchor(feature, extent = tileExtents.get(feature)) {
    const owned = (/** @type {number[]} */ p) => (!extent || holds(extent, p[0], p[1]) ? [p[0], p[1]] : null);
    const flat = feature.getFlatCoordinates();
    const stride = feature.getStride();
    switch (feature.getType()) {
        case 'Point':
        case 'MultiPoint':
            return flat.length >= 2 ? owned(flat) : null;
        case 'LineString':
        case 'MultiLineString': {
            if (flat.length < 2 || !owned(flat)) return null;
            const ends = feature.getEnds();
            const end = Array.isArray(ends) && ends.length ? ends[0] : flat.length;
            return interpolatePoint(flat, 0, end, stride, 0.5).slice(0, 2);
        }
        case 'Polygon':
            return flat.length >= 2 ? owned(feature.getFlatInteriorPoint()) : null;
        case 'MultiPolygon': {
            const points = feature.getFlatInteriorPoints();
            for (let i = 0; i + 1 < points.length; i += 3) {
                const anchor = owned([points[i], points[i + 1]]);
                if (anchor) return anchor;
            }
            return null;
        }
        default:
            return null;
    }
}
