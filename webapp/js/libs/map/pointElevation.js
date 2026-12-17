// @ts-check
/**
 * The elevation of a point annotation: what the topmost elevation model under it says at its place. The model is
 * found among the georasters the host offers, in the order it gives them (the raster of the analysis tools first, then
 * the visible layers top-down): the first whose footprint contains the point and whose value info says it is an
 * elevation model. The value is read as the raster states it and kept in metres, with the path of the raster; the
 * Hub does not change its vertical datum.
 *
 * A read never holds up placing or saving a point: the feature gets its elevation when the answer comes, if the
 * question is still the one the point asks (it was not deleted or moved, nor was the map left meanwhile).
 */
import { Polygon } from 'ol/geom';
import { toLonLat } from 'ol/proj';
import { coordAll } from '@turf/meta';
import { isElevationRaster, rasterValueUnit, layerValueOptions } from '@/libs/map/rasterUnit';
import { elevationUnitOf, LINEAR_UNITS } from '@/libs/map/linearUnits';

/** The properties of a point that hold its elevation, in metres, and the path of the raster that gave it */
export const ELEVATION_PROPERTIES = Object.freeze(['elevation', 'elevationRaster']);

/**
 * @typedef {{ path: string, entry: any, vizParams?: any }} ElevationSource  a georaster the host offers
 * @typedef {{ elevation: number, raster: string }} PointElevation
 */

/**
 * Whether the footprint of a raster (the WGS 84 polygon of its entry) contains a point.
 * @param {any} entry
 * @param {number[]} lonLat
 */
function footprintContains(entry, lonLat) {
    if (!entry?.polygon_geom) return false;
    try {
        return new Polygon([coordAll(entry.polygon_geom)]).intersectsCoordinate(lonLat);
    } catch {
        return false;
    }
}

/**
 * The WGS 84 place of a point feature, null for a feature that has no point.
 * @param {any} feature
 * @returns {number[] | null}
 */
function lonLatOf(feature) {
    const geometry = feature?.getGeometry?.();
    return geometry && geometry.getType() === 'Point' ? toLonLat(geometry.getCoordinates()) : null;
}

/**
 * @param {{
 *   getDataset: () => any,
 *   getSources: () => ElevationSource[],
 *   isLive?: (feature: any) => boolean
 * }} host  getDataset: the Dataset of libs/ddb (getRasterValueInfo, getRasterPointValueAt); getSources: the georasters
 *   in priority order; isLive: whether a feature is still on the map (an answer for one that is not is dropped)
 */
export function createPointElevation({ getDataset, getSources, isLive = () => true }) {
    // The value info of each raster, asked once (its type and its unit do not change while the map is open); a
    // failed ask is forgotten, so that the next point asks again
    /** @type {Map<string, Promise<any>>} */
    const infos = new Map();
    // The reads going, by place: a dialog and the control that ask for the same point share one request
    /** @type {Map<string, Promise<PointElevation | null>>} */
    const reads = new Map();
    // The turn of each point: a newer question of the same point drops the answer of an older one
    const turns = new WeakMap();
    // Counts the times the map was left: an answer that was asked before is dropped
    let epoch = 0;

    /** @param {any} dataset @param {ElevationSource} source */
    function infoOf(dataset, source) {
        let info = infos.get(source.path);
        if (!info) {
            info = Promise.resolve(dataset.getRasterValueInfo(source.path, { nodata: layerValueOptions(source.vizParams).nodata }))
                .catch(() => { infos.delete(source.path); return null; });
            infos.set(source.path, info);
        }
        return info;
    }

    /** @param {number[]} lonLat @returns {Promise<PointElevation | null>} */
    async function lookup(lonLat) {
        const dataset = getDataset();
        if (!dataset) return null;
        const [lon, lat] = lonLat;
        for (const source of getSources()) {
            if (!footprintContains(source.entry, lonLat)) continue;
            const info = await infoOf(dataset, source);
            if (!isElevationRaster(info, source.path)) continue;
            // An elevation model without a unit is in metres; one in a unit that is no length is no elevation model
            const unitName = rasterValueUnit(info, source.path);
            const unit = unitName ? elevationUnitOf(unitName) : LINEAR_UNITS.METRE;
            if (!unit) continue;
            // The topmost model that holds the point decides: no data at the point is no elevation, not the one of a model below
            const answer = await dataset.getRasterPointValueAt(source.path, lon, lat, { nodata: layerValueOptions(source.vizParams).nodata });
            const value = answer ? answer.value : null;
            if (typeof value !== 'number' || !Number.isFinite(value)) return null;
            const metres = unit.metresPerUnit === 1 ? value : Math.round(value * unit.metresPerUnit * 1e6) / 1e6;
            return { elevation: metres, raster: source.path };
        }
        return null;
    }

    /**
     * The elevation at a place, or null when no elevation model has a value there. A failed request rejects.
     * @param {number[]} lonLat  [longitude, latitude]
     * @returns {Promise<PointElevation | null>}
     */
    function read(lonLat) {
        const key = lonLat.join(',');
        let pending = reads.get(key);
        if (!pending) {
            pending = lookup(lonLat).finally(() => reads.delete(key));
            reads.set(key, pending);
        }
        return pending;
    }

    /**
     * The point has a new place (or was just placed): its old elevation goes at once, then its new one is read and
     * stored when it comes, if the point is still on the map at the place it was asked for. An answer that comes
     * later than a newer question, after the point was deleted or moved, or after the map was left, is dropped. A
     * failed read leaves the point with no elevation.
     * @param {any} feature  a point feature
     * @returns {Promise<void>} settles when the answer was handled (never rejects)
     */
    function refresh(feature) {
        ELEVATION_PROPERTIES.forEach(key => feature.unset(key));
        const asked = lonLatOf(feature);
        const turn = (turns.get(feature) || 0) + 1;
        turns.set(feature, turn);
        if (!asked) return Promise.resolve();
        const mine = epoch;
        return read(asked).then(answer => {
            const now = lonLatOf(feature);
            const current = mine === epoch && turns.get(feature) === turn && isLive(feature)
                && !!now && now[0] === asked[0] && now[1] === asked[1];
            if (!answer || !current) return;
            feature.set('elevation', answer.elevation);
            feature.set('elevationRaster', answer.raster);
        }, e => console.warn('[PointElevation] the elevation could not be read:', e));
    }

    /** The map was left: the answers that are still on their way change nothing. */
    function release() {
        epoch++;
    }

    return { read, refresh, release };
}
