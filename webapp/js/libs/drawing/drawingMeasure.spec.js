/**
 * The maths and the texts of the measuring tools of the drawing viewer.
 */
import { describe, it, expect } from 'vitest';
import {
    KIND, formatMeasured, isComplete, measureLabels, measureOf, measureSummary, polygonArea, polygonPerimeter, polylineLength,
    segmentLengths, withoutRepeats
} from './drawingMeasure';

const p = (x, y) => ({ x, y });
// A wall of 11.43 m, from (10, 20) to (21.43, 20)
const WALL = [p(10, 20), p(21.43, 20)];
// A 10 x 8 rectangle
const RECTANGLE = [p(36, 28), p(46, 28), p(46, 36), p(36, 36)];

describe('lengths', () => {
    it.each([
        ['a wall', WALL, 11.43],
        ['a polyline of three points: the sum of its two segments', [p(0, 0), p(3, 4), p(3, 10)], 11],
        ['one point', [p(1, 1)], 0],
        ['no point', [], 0]
    ])('the length of %s is %d', (_, points, length) => {
        expect(polylineLength(points)).toBeCloseTo(length, 10);
    });

    it('lists each segment, and a polygon closes with its last one', () => {
        expect(segmentLengths([p(0, 0), p(3, 4), p(3, 10)])).toEqual([5, 6]);
        expect(segmentLengths(RECTANGLE, true)).toEqual([10, 8, 10, 8]);
        // Two points have no polygon: the closing segment would be the first one again
        expect(segmentLengths(WALL, true)).toHaveLength(1);
    });
});

describe('polygons', () => {
    it('measures a 10 x 8 rectangle as 80 with a perimeter of 36, whichever way it winds', () => {
        expect(polygonArea(RECTANGLE)).toBe(80);
        expect(polygonArea([...RECTANGLE].reverse())).toBe(80);
        expect(polygonPerimeter(RECTANGLE)).toBe(36);
    });

    it('keeps the decimals of a small area far from the origin of a projected drawing', () => {
        const far = RECTANGLE.map(({ x, y }) => p(x * 0.1 + 5_000_000, y * 0.1 + 4_500_000));
        expect(polygonArea(far)).toBeCloseTo(0.8, 6);
    });

    it('has no area under three corners', () => {
        expect(polygonArea(WALL)).toBe(0);
        expect(polygonArea([])).toBe(0);
    });
});

describe('withoutRepeats', () => {
    it('drops the point that repeats the one before (a double-click clicks twice) and keeps the others', () => {
        expect(withoutRepeats([p(1, 1), p(1, 1), p(2, 2), p(1, 1)])).toEqual([p(1, 1), p(2, 2), p(1, 1)]);
        expect(withoutRepeats([])).toEqual([]);
    });
});

describe('isComplete', () => {
    it.each([
        [KIND.DISTANCE, [p(0, 0)], false],
        [KIND.DISTANCE, WALL, true],
        [KIND.AREA, WALL, false],
        [KIND.AREA, RECTANGLE, true],
        ['other', RECTANGLE, false]
    ])('%s with %j points is %s', (kind, points, complete) => {
        expect(isComplete(kind, points)).toBe(complete);
    });
});

describe('what a measurement says', () => {
    it.each([
        ['a wall: its length only', KIND.DISTANCE, WALL, 'm', { segments: [], summary: ['11.43 m'] }],
        ['a polyline: each segment and the total', KIND.DISTANCE, [p(0, 0), p(3, 4), p(3, 10.5)], 'ft', { segments: ['5 ft', '6.5 ft'], summary: ['Total 11.5 ft'] }],
        ['a rectangle: the area in square units and the perimeter', KIND.AREA, RECTANGLE, 'm', { segments: [], summary: ['Area 80 m²', 'Perimeter 36 m'] }],
        ['a drawing without a unit name', KIND.AREA, RECTANGLE, 'units', { segments: [], summary: ['Area 80 units²', 'Perimeter 36 units'] }]
    ])('%s', (_, kind, points, units, labels) => {
        expect(measureLabels(measureOf(kind, points), units)).toEqual(labels);
    });

    it('says the whole result in one line', () => {
        expect(measureSummary(measureOf(KIND.DISTANCE, [p(0, 0), p(3, 4), p(3, 10)]), 'm')).toBe('5 m, 6 m, Total 11 m');
        expect(measureSummary(measureOf(KIND.AREA, RECTANGLE), 'm')).toBe('Area 80 m², Perimeter 36 m');
    });

    it.each([
        [11.43, '11.43'], [80, '80'], [0, '0'], [1234.5678, '1,234.57'],
        // A drawing in kilometres: a value under 1 has two significant digits
        [0.0123456, '0.012'], [0.5, '0.5']
    ])('writes %d as %s, with no trailing zeros', (value, text) => {
        expect(formatMeasured(value)).toBe(text);
    });
});
