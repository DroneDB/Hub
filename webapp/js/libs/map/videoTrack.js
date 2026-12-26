// @ts-check
/**
 * The flight track of a video: the GeoJSON its build writes (`video.track`) read into one object, and the pure functions
 * the map line and the video panel ask it. No DOM, no requests.
 *
 * Times are seconds on the presentation timeline of the video (what `HTMLMediaElement.currentTime` counts). The track
 * has one entry per recorded position: a value that a sample does not have is null and is never made up here.
 *
 *   const track = parseVideoTrack(geojson);        // null when the document is not a track
 *   const values = valuesAt(track, video.currentTime); // null in a gap and well outside the track
 */
import { haversineMeters } from '@/libs/map/flightPath';
import { altitudeKindLabel } from '@/libs/videoProperties';

/** A step between two samples longer than this (s) is a gap: the line breaks, and nothing is known inside it. */
export const GAP_S = 3;
/** How long (s) before the first sample and after the last one the position of that sample is still shown. */
export const EDGE_HOLD_S = 3;
/** Speed and course come from positions at least this far apart in time (s): closer ones show the noise of the fixes. */
const MOTION_S = 1;
/** Below this speed (m/s) the drone hovers, and the course over ground says nothing of where it looks. */
const COURSE_MIN_SPEED_MS = 1;
// Two times written with two decimals that are MOTION_S apart differ by a little less as doubles
const TIME_EPSILON = 1e-6;
const RAD = Math.PI / 180;

/**
 * @typedef {object} VideoTrack
 * @property {number[][]} positions  [lon, lat] of each sample
 * @property {(number[] | null)} t   seconds of each sample, increasing; null for a track of one position
 * @property {(number[] | null)} z   the altitude of each sample; null unless every sample has one
 * @property {string | null} altitudeKind  what `z` is measured from
 * @property {boolean} timeMapped    whether `t` can be compared with the time of the video
 * @property {[number, number][]} segments  [first, last] sample of each part of the track with no gap
 * @property {((number | null)[] | null)} relAlt  above take-off
 * @property {((number | null)[] | null)} gimbalYaw
 * @property {((number | null)[] | null)} gimbalPitch
 * @property {((number | null)[] | null)} droneYaw
 */

/** @param {unknown} v @returns {v is number} */
const isNumber = v => typeof v === 'number' && Number.isFinite(v);

/** @param {unknown} p */
const isPosition = p => Array.isArray(p) && isNumber(p[0]) && isNumber(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;

/**
 * The parts of the track between its gaps.
 * @param {number[] | null} t
 * @returns {[number, number][]}
 */
function segmentsOf(t) {
    if (!t) return [[0, 0]];
    /** @type {[number, number][]} */
    const segments = [];
    let start = 0;
    for (let i = 1; i <= t.length; i++) {
        if (i === t.length || t[i] - t[i - 1] > GAP_S) {
            segments.push([start, i - 1]);
            start = i;
        }
    }
    return segments;
}

/**
 * The track of a `video.track` document: a LineString with one time per position, or a Point with none.
 * @param {any} document  the parsed GeoJSON
 * @returns {VideoTrack | null} null when it is not such a document
 */
export function parseVideoTrack(document) {
    const geometry = document?.type === 'Feature' ? document.geometry : null;
    const isPoint = geometry?.type === 'Point';
    if (!isPoint && geometry?.type !== 'LineString') return null;
    const coordinates = isPoint ? [geometry.coordinates] : geometry.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length < (isPoint ? 1 : 2) || !coordinates.every(isPosition)) return null;

    const properties = document.properties ?? {};
    let t = null;
    if (!isPoint) {
        t = properties.t;
        if (!Array.isArray(t) || t.length !== coordinates.length) return null;
        if (!t.every((v, i) => isNumber(v) && (i === 0 || v > t[i - 1]))) return null;
    }
    // An array of another length cannot be matched to the positions: it is left out
    const channel = name => {
        const values = properties[name];
        return Array.isArray(values) && values.length === coordinates.length ? values.map(v => (isNumber(v) ? v : null)) : null;
    };
    return {
        positions: coordinates.map(c => [c[0], c[1]]),
        t,
        z: coordinates.every(c => isNumber(c[2])) ? coordinates.map(c => c[2]) : null,
        altitudeKind: typeof properties.altitudeKind === 'string' ? properties.altitudeKind : null,
        timeMapped: properties.timeMapped !== false,
        segments: segmentsOf(t),
        relAlt: channel('relAlt'),
        gimbalYaw: channel('gimbalYaw'),
        gimbalPitch: channel('gimbalPitch'),
        droneYaw: channel('droneYaw')
    };
}

/** The index of the last value of `t` that is not after `time`; -1 when all are. @param {number[]} t @param {number} time */
function lastNotAfter(t, time) {
    let low = 0;
    let high = t.length - 1;
    let found = -1;
    while (low <= high) {
        const mid = (low + high) >> 1;
        if (t[mid] <= time) {
            found = mid;
            low = mid + 1;
        } else high = mid - 1;
    }
    return found;
}

/**
 * Where the time is on the track: the sample before it and how far (0..1) to the next one.
 * @param {VideoTrack} track
 * @param {number} time
 * @returns {{ i: number, f: number } | null} null inside a gap, and further than EDGE_HOLD_S from the ends
 */
export function locateTime(track, time) {
    const t = track.t;
    if (!t) return { i: 0, f: 0 };
    const i = lastNotAfter(t, time);
    if (i < 0) return t[0] - time <= EDGE_HOLD_S ? { i: 0, f: 0 } : null;
    if (i === t.length - 1) return time - t[i] <= EDGE_HOLD_S ? { i, f: 0 } : null;
    if (time === t[i]) return { i, f: 0 };
    const step = t[i + 1] - t[i];
    return step > GAP_S ? null : { i, f: (time - t[i]) / step };
}

/** @param {number} a @param {number} b @param {number} f */
const lerp = (a, b, f) => a + (b - a) * f;

/**
 * Between two angles in degrees, along the shorter arc; the result is in (-180, 180].
 * @param {number} a @param {number} b @param {number} f
 */
export function lerpAngle(a, b, f) {
    const delta = ((b - a) % 360 + 540) % 360 - 180;
    const angle = ((a + delta * f) % 360 + 360) % 360;
    return angle > 180 ? angle - 360 : angle;
}

/**
 * The value of a channel at a place of the track: between two samples that have it, interpolated; where one of the two
 * has none, the nearer one's (null when that is the one without).
 * @param {(number | null)[] | null} values
 * @param {{ i: number, f: number }} at
 * @param {(a: number, b: number, f: number) => number} [between]
 * @returns {number | null}
 */
function valueAt(values, { i, f }, between = lerp) {
    if (!values) return null;
    const a = values[i];
    if (f === 0) return a;
    const b = values[i + 1];
    if (a !== null && b !== null) return between(a, b, f);
    return f < 0.5 ? a : b;
}

/** @param {VideoTrack} track @param {{ i: number, f: number }} at @returns {number[]} [lon, lat] */
function positionAt(track, { i, f }) {
    const a = track.positions[i];
    if (f === 0) return a;
    const b = track.positions[i + 1];
    // The longitude is an angle: a flight across the antimeridian goes the short way
    return [lerpAngle(a[0], b[0], f), lerp(a[1], b[1], f)];
}

/** The course from `a` to `b` in degrees from north, clockwise, in (-180, 180]. @param {number[]} a @param {number[]} b */
function courseBetween(a, b) {
    const dLon = (b[0] - a[0]) * RAD;
    const lat1 = a[1] * RAD;
    const lat2 = b[1] * RAD;
    const y = Math.sin(dLon) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
    return Math.atan2(y, x) / RAD;
}

/**
 * Speed and course around a time, from two positions of the same part of the track at least MOTION_S apart.
 * @param {VideoTrack} track
 * @param {number} i  the sample the time is at
 * @param {number} time
 * @returns {{ speed: number, course: number } | null} null when the part is shorter than that
 */
function motionAt(track, i, time) {
    const t = track.t;
    const segment = track.segments.find(([first, last]) => i >= first && i <= last);
    if (!t || !segment) return null;
    const [first, last] = segment;
    const apart = (a, b) => t[b] - t[a] >= MOTION_S - TIME_EPSILON;
    // Half the span on each side of the time, then as far forward as it takes, else back from the end
    let a = Math.max(first, lastNotAfter(t, time - MOTION_S / 2));
    let b = a;
    while (b < last && (!apart(a, b) || t[b] < time + MOTION_S / 2)) b++;
    while (a > first && !apart(a, b)) a--;
    if (!apart(a, b)) return null;
    const from = track.positions[a];
    const to = track.positions[b];
    return { speed: haversineMeters(from, to) / (t[b] - t[a]), course: courseBetween(from, to) };
}

/**
 * @typedef {object} TrackValues
 * @property {number[]} position  [lon, lat]
 * @property {number | null} heading  degrees from north: the camera, else the drone, else the course over ground
 * @property {{ value: number, label: string } | null} altitude  metres, with what they are measured from
 * @property {number | null} speed  m/s
 * @property {number | null} gimbalPitch  degrees
 */

/**
 * What the track says at a time of the video.
 * @param {VideoTrack} track
 * @param {number} time
 * @returns {TrackValues | null} null when the track says nothing for that time (a gap, well before or after it)
 */
export function valuesAt(track, time) {
    const at = locateTime(track, time);
    if (!at) return null;
    const motion = track.t ? motionAt(track, at.i, time) : null;
    const relative = valueAt(track.relAlt, at);
    const z = valueAt(track.z, at);
    let altitude = null;
    if (relative !== null) altitude = { value: relative, label: altitudeKindLabel('aboveTakeoff') };
    else if (z !== null) altitude = { value: z, label: altitudeKindLabel(track.altitudeKind) };
    return {
        position: positionAt(track, at),
        heading: valueAt(track.gimbalYaw, at, lerpAngle) ?? valueAt(track.droneYaw, at, lerpAngle)
            ?? (motion && motion.speed > COURSE_MIN_SPEED_MS ? motion.course : null),
        altitude,
        speed: motion ? motion.speed : null,
        gimbalPitch: valueAt(track.gimbalPitch, at)
    };
}

/**
 * The sample of the track nearest to a position of the map.
 * @param {VideoTrack} track
 * @param {number[]} lonLat
 * @returns {number} its index
 */
export function nearestSample(track, lonLat) {
    // Over the length of a flight a degree of longitude is this much shorter than one of latitude
    const shrink = Math.cos(lonLat[1] * RAD);
    let best = 0;
    let bestDistance = Infinity;
    track.positions.forEach(([lon, lat], i) => {
        const dx = (((lon - lonLat[0]) % 360 + 540) % 360 - 180) * shrink;
        const dy = lat - lonLat[1];
        const distance = dx * dx + dy * dy;
        if (distance < bestDistance) {
            best = i;
            bestDistance = distance;
        }
    });
    return best;
}

/**
 * The time of the video at the sample nearest to a position of the map.
 * @param {VideoTrack} track
 * @param {number[]} lonLat
 * @returns {number | null} null when the track cannot be matched to the video (no times, or times of another timeline)
 */
export function timeNear(track, lonLat) {
    return track.t && track.timeMapped ? track.t[nearestSample(track, lonLat)] : null;
}
