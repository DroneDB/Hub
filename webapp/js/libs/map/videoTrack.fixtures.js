/**
 * Track documents for the specs of the video track, as the build of a video writes them (`video/track.geojson`).
 */

/**
 * A flight along a parallel: one sample each `t`, the longitude growing by `step` degrees per second.
 * @param {number[]} times
 * @param {{ properties?: Record<string, any>, altitude?: number | null, step?: number }} [options]  `properties` are
 *   added to those of the document (the channels); `altitude` null leaves the positions with two values
 */
export function trackDocument(times, { properties = {}, altitude = 300, step = 0.0001 } = {}) {
    return {
        type: 'Feature',
        geometry: {
            type: 'LineString',
            coordinates: times.map(t => [9 + t * step, 45, ...(altitude === null ? [] : [altitude])])
        },
        properties: { source: 'djmd', timeMapped: true, altitudeKind: 'absolute', t: times, ...properties }
    };
}

/** A document with the start position only */
export const POINT_DOCUMENT = Object.freeze({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [9, 45, 120] },
    properties: { source: 'location', altitudeKind: 'unknown', timeMapped: true }
});
