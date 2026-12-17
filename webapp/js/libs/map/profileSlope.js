// @ts-check
import { elevationUnitOf, LINEAR_UNITS } from '@/libs/map/linearUnits';
import { profileSamples } from '@/libs/map/profileSeries';

/**
 * The slope of the profile of an elevation model. A sample of a DSM is a few centimetres off, so a height step from
 * sample to sample is mostly noise: the numbers are read over a window of 5 % of the line (1 m to 10 m), which cuts a
 * noise of 5 cm to a few percent of the true grade. Nothing is read across a sample without data.
 *
 * @typedef {import('@/libs/map/profileSeries').RasterProfile} RasterProfile
 * @typedef {{
 *   windowLength: number,
 *   validCount: number,
 *   hasGaps: boolean,
 *   startElevation: number | null,
 *   endElevation: number | null,
 *   averageGrade: number | null,
 *   maxSlope: number | null,
 *   ascent: number,
 *   descent: number,
 *   length3d: number,
 *   slopes: (number | null)[]
 * }} ProfileSlope
 *   Lengths and elevations in metres; grades and slopes as a rise over a run (0.05 is 5 %), positive uphill in the
 *   direction of the line; `slopes` has one entry per sample, null where there is no slope; `descent` is positive
 */

// The window is this share of the line, within these bounds in metres
const WINDOW_SHARE = 0.05;
const MIN_WINDOW = 1;
const MAX_WINDOW = 10;

/**
 * Metres in one unit of the values of a profile: metres, feet or US survey feet, and metres for no unit. Null for a unit
 * that is no length ("°C", "NDVI", "W/m²"): such values have no slope, whatever the raster is flagged as.
 * @param {string | null | undefined} unit
 */
function metresPerUnit(unit) {
    if (!String(unit ?? '').trim()) return LINEAR_UNITS.METRE.metresPerUnit;
    return elevationUnitOf(unit)?.metresPerUnit ?? null;
}

/** The angle of a grade, in degrees. @param {number} grade a rise over a run */
export const gradeDegrees = grade => (Math.atan(grade) * 180) / Math.PI;

/**
 * The runs of samples that have a value, as the first and last index of each.
 * @param {(number | null)[]} z
 * @returns {{ first: number, last: number }[]}
 */
function validRuns(z) {
    const runs = [];
    let first = -1;
    z.forEach((v, i) => {
        if (v !== null && first < 0) first = i;
        if (v === null && first >= 0) {
            runs.push({ first, last: i - 1 });
            first = -1;
        }
    });
    if (first >= 0) runs.push({ first, last: z.length - 1 });
    return runs;
}

/**
 * The rise over the run of the 2k intervals that have sample `i` in the middle; near an end of the run the window
 * moves into the run and keeps its length.
 * @param {number} i
 * @param {{ first: number, last: number }} run
 * @param {number} k
 * @param {number[]} d
 * @param {(number | null)[]} z
 */
function slopeAt(i, run, k, d, z) {
    let lo = i - k;
    let hi = i + k;
    if (lo < run.first) { lo = run.first; hi = run.first + 2 * k; }
    if (hi > run.last) { hi = run.last; lo = run.last - 2 * k; }
    const rise = /** @type {number} */ (z[hi]) - /** @type {number} */ (z[lo]);
    const length = d[hi] - d[lo];
    return length > 0 ? rise / length : null;
}

/**
 * The slope numbers of a profile, or null when its values are not lengths.
 * @param {RasterProfile | null | undefined} profile
 * @param {string | null | undefined} [unit]  the unit of the values when the profile names none
 * @returns {ProfileSlope | null}
 */
export function profileSlope(profile, unit) {
    const factor = metresPerUnit((profile && profile.unit) || unit);
    if (factor === null) return null;
    const samples = profileSamples(profile);
    const d = samples.map(s => s.distance);
    const z = samples.map(s => (s.value === null || s.value === undefined ? null : s.value * factor));
    const n = samples.length;
    const lengthOfLine = profile && Number.isFinite(profile.totalLength) && /** @type {number} */ (profile.totalLength) > 0
        ? /** @type {number} */ (profile.totalLength)
        : n > 1 ? d[n - 1] - d[0] : 0;
    const spacing = n > 1 ? (d[n - 1] - d[0]) / (n - 1) : 0;
    const target = Math.min(MAX_WINDOW, Math.max(MIN_WINDOW, lengthOfLine * WINDOW_SHARE));
    const k = spacing > 0 ? Math.max(1, Math.round(target / (2 * spacing))) : 1;

    const runs = validRuns(z);
    const validIdx = z.flatMap((v, i) => (v === null ? [] : [i]));
    const firstIdx = validIdx[0];
    const lastIdx = validIdx[validIdx.length - 1];
    const span = validIdx.length > 1 ? d[lastIdx] - d[firstIdx] : 0;

    let ascent = 0;
    let descent = 0;
    let length3d = 0;
    const slopes = /** @type {(number | null)[]} */ (new Array(n).fill(null));
    for (const run of runs) {
        // The reduced series: the first sample, every 2k-th one, and the last
        const reduced = [];
        for (let i = run.first; i < run.last; i += 2 * k) reduced.push(i);
        if (run.last > run.first) reduced.push(run.last);
        for (let j = 1; j < reduced.length; j++) {
            const dz = /** @type {number} */ (z[reduced[j]]) - /** @type {number} */ (z[reduced[j - 1]]);
            const dd = d[reduced[j]] - d[reduced[j - 1]];
            if (dz > 0) ascent += dz; else descent -= dz;
            length3d += Math.hypot(dd, dz);
        }
        // A run of fewer than 2k intervals has no slope
        if (run.last - run.first >= 2 * k) {
            for (let i = run.first; i <= run.last; i++) slopes[i] = slopeAt(i, run, k, d, z);
        }
    }

    const found = slopes.filter(s => s !== null).map(s => Math.abs(/** @type {number} */ (s)));
    return {
        windowLength: 2 * k * spacing,
        validCount: validIdx.length,
        hasGaps: validIdx.length < n,
        startElevation: validIdx.length ? /** @type {number} */ (z[firstIdx]) : null,
        endElevation: validIdx.length ? /** @type {number} */ (z[lastIdx]) : null,
        // From the first to the last valid sample, also across a gap
        averageGrade: span > 0 ? (/** @type {number} */ (z[lastIdx]) - /** @type {number} */ (z[firstIdx])) / span : null,
        maxSlope: found.length ? found.reduce((a, b) => Math.max(a, b)) : null,
        ascent,
        descent,
        length3d,
        slopes
    };
}
