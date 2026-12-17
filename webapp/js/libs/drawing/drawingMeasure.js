// @ts-check
/**
 * What the measuring tools of the drawing viewer work out: the length of a polyline, segment by segment, and the area and
 * perimeter of a polygon, in the units of the drawing (the viewer does not know a scale: a drawing in millimetres measures
 * in millimetres), and the text the viewer writes for each. The points are in the coordinates of the drawing, so the
 * numbers do not depend on the view.
 */
import { formatNumber } from '@/libs/format';

/** @typedef {{ x: number, y: number }} Point */

/** The tools, named as the measure toolbar names them. */
export const KIND = Object.freeze({ DISTANCE: 'distance', AREA: 'area' });

/** How many different points a measurement of each kind needs to mean anything. */
export const MIN_POINTS = Object.freeze({ [KIND.DISTANCE]: 2, [KIND.AREA]: 3 });

/** @param {Point} a @param {Point} b */
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

/**
 * The length of each segment of a polyline; for a polygon (`closed`) the closing segment is the last.
 * @param {Point[]} points
 * @param {boolean} [closed]
 * @returns {number[]}
 */
export function segmentLengths(points, closed = false) {
    const lengths = [];
    for (let i = 1; i < points.length; i++) lengths.push(distance(points[i - 1], points[i]));
    if (closed && points.length > 2) lengths.push(distance(points[points.length - 1], points[0]));
    return lengths;
}

/** @param {number[]} values */
const sum = values => values.reduce((total, value) => total + value, 0);

/** @param {Point[]} points @returns {number} */
export const polylineLength = points => sum(segmentLengths(points));

/** @param {Point[]} points @returns {number} */
export const polygonPerimeter = points => sum(segmentLengths(points, true));

/**
 * The area of a polygon, by the shoelace formula, whichever way it winds. The corners are taken from the first one: a
 * drawing in projected coordinates has numbers of millions, whose products would lose the decimals of a small area.
 * @param {Point[]} points
 * @returns {number}
 */
export function polygonArea(points) {
    if (points.length < 3) return 0;
    const { x: x0, y: y0 } = points[0];
    let twice = 0;
    for (let i = 1; i < points.length - 1; i++) {
        twice += (points[i].x - x0) * (points[i + 1].y - y0) - (points[i + 1].x - x0) * (points[i].y - y0);
    }
    return Math.abs(twice) / 2;
}

/**
 * The points without the ones that repeat the point before: a double-click adds the same point twice, and a shape with a
 * zero-length segment has nothing to say about it.
 * @param {Point[]} points
 * @returns {Point[]}
 */
export function withoutRepeats(points) {
    return points.filter((point, i) => i === 0 || point.x !== points[i - 1].x || point.y !== points[i - 1].y);
}

/**
 * The points of a measurement that a double-click ends, without the point of its second click: both clicks add one, and
 * the second may land a pixel or two from the first, which an exact repeat check would not see and which would add a tiny
 * segment (or a corner) at the end.
 * @param {Point[]} points
 * @param {number} tolerance  how near the last point has to be to the one before to be the second click, in the units of the drawing
 * @returns {Point[]}
 */
export function withoutSecondClick(points, tolerance) {
    const n = points.length;
    return n > 1 && distance(points[n - 2], points[n - 1]) <= tolerance ? points.slice(0, -1) : points;
}

/**
 * @typedef {object} Measure
 * @property {string} kind  KIND.DISTANCE or KIND.AREA
 * @property {number[]} segments  the length of each segment (the closing one included for an area)
 * @property {number} total  the length of the polyline, or the perimeter of the polygon
 * @property {number} [area]  the area of the polygon
 */

/**
 * What a shape measures.
 * @param {string} kind
 * @param {Point[]} points
 * @returns {Measure}
 */
export function measureOf(kind, points) {
    if (kind === KIND.AREA) {
        const segments = segmentLengths(points, true);
        return { kind, segments, total: sum(segments), area: polygonArea(points) };
    }
    const segments = segmentLengths(points);
    return { kind, segments, total: sum(segments) };
}

/** Whether a shape of the kind has the points it needs, once the repeats are gone. @param {string} kind @param {Point[]} points */
export const isComplete = (kind, points) => points.length >= (MIN_POINTS[kind] ?? Infinity);

/**
 * A measured number as the viewer writes it: its locale's decimal sign, two decimals where the value is of the order of a
 * unit or more and as many more as a value under one needs to show two significant digits (a drawing in kilometres),
 * with no trailing zeros ("11.43", "80").
 * @param {number} value
 * @returns {string}
 */
export function formatMeasured(value) {
    const magnitude = Math.abs(value);
    const digits = magnitude >= 1 || magnitude === 0 || !Number.isFinite(magnitude) ? 2 : Math.min(8, Math.ceil(-Math.log10(magnitude)) + 1);
    return formatNumber(value, digits, { trim: true });
}

/**
 * The texts of a measurement. `segments` are the lengths drawn beside the segments of a polyline of more than one (one
 * segment has only its total), `summary` the lines at its end: the length of a distance, the area and the perimeter of a
 * polygon, with the units of the drawing (and their square for the area).
 * @param {Measure} measure
 * @param {string} units  "m", "ft", "units"...
 * @returns {{ segments: string[], summary: string[] }}
 */
export function measureLabels(measure, units) {
    const length = (/** @type {number} */ value) => `${formatMeasured(value)} ${units}`;
    if (measure.kind === KIND.AREA) {
        return { segments: [], summary: [`Area ${formatMeasured(measure.area ?? 0)} ${units}²`, `Perimeter ${length(measure.total)}`] };
    }
    if (measure.segments.length <= 1) return { segments: [], summary: [length(measure.total)] };
    return { segments: measure.segments.map(length), summary: [`Total ${length(measure.total)}`] };
}

/**
 * The whole result of a measurement as one line (the status a screen reader gets): the segments, then the summary.
 * @param {Measure} measure
 * @param {string} units
 * @returns {string}
 */
export function measureSummary(measure, units) {
    const { segments, summary } = measureLabels(measure, units);
    return [...segments, ...summary].join(', ');
}
