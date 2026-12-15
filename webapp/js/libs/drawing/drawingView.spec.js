import { describe, it, expect } from 'vitest';
import { coordinateDigits, pannedView, unitsOf, viewAfterKey, viewOfCamera, zoomedView, UNNAMED_UNITS, ZOOM_STEP, PAN_STEP } from './drawingView';

const VIEW = { x: 10, y: 5, width: 20, height: 10 };

describe('viewOfCamera', () => {
    it.each([
        ['at its own size', 1, { x: 3, y: 4, width: 8, height: 4 }],
        ['zoomed in by the controls (the frustum stays, the zoom grows)', 2, { x: 3, y: 4, width: 4, height: 2 }],
        ['with no zoom set', 0, { x: 3, y: 4, width: 8, height: 4 }]
    ])('reads a camera %s', (_, zoom, view) => {
        expect(viewOfCamera({ left: -4, right: 4, top: 2, bottom: -2, zoom, position: { x: 3, y: 4 } })).toEqual(view);
    });
});

describe('the view after a move', () => {
    it('zooms about its centre, in for a factor above 1 and out for one below', () => {
        expect(zoomedView(VIEW, 2)).toEqual({ x: 10, y: 5, width: 10, height: 5 });
        expect(zoomedView(VIEW, 0.5)).toEqual({ x: 10, y: 5, width: 40, height: 20 });
    });

    it('pans by shares of its own size, up towards the top of the drawing', () => {
        expect(pannedView(VIEW, 0.5, 0.5)).toEqual({ x: 20, y: 10, width: 20, height: 10 });
        expect(pannedView(VIEW, -1, -1)).toEqual({ x: -10, y: -5, width: 20, height: 10 });
    });

    it.each([
        ['+', zoomedView(VIEW, ZOOM_STEP)],
        ['=', zoomedView(VIEW, ZOOM_STEP)],
        ['-', zoomedView(VIEW, 1 / ZOOM_STEP)],
        ['_', zoomedView(VIEW, 1 / ZOOM_STEP)],
        ['ArrowLeft', pannedView(VIEW, -PAN_STEP, 0)],
        ['ArrowRight', pannedView(VIEW, PAN_STEP, 0)],
        ['ArrowUp', pannedView(VIEW, 0, PAN_STEP)],
        ['ArrowDown', pannedView(VIEW, 0, -PAN_STEP)],
        ['a', null],
        ['Enter', null],
        ['toString', null]
    ])('the key %s', (key, view) => {
        expect(viewAfterKey(VIEW, key)).toEqual(view);
    });

    it('zooms in and out by the same step, back to the view it started from', () => {
        const back = viewAfterKey(viewAfterKey(VIEW, '+'), '-');
        expect(back.width).toBeCloseTo(VIEW.width);
        expect(back.height).toBeCloseTo(VIEW.height);
    });
});

describe('coordinateDigits', () => {
    it.each([
        [100, 0], [1, 0], [0.5, 1], [0.1, 1], [0.05, 2], [0.001, 3], [1e-9, 6],
        [0, 2], [-1, 2], [NaN, 2], [Infinity, 2]
    ])('a pixel of %f units takes %i decimals', (unitsPerPixel, digits) => {
        expect(coordinateDigits(unitsPerPixel)).toBe(digits);
    });
});

describe('unitsOf', () => {
    it.each([
        ['metres', { properties: { vector: { units: 'm' } } }, 'm'],
        ['a padded name', { properties: { vector: { units: ' ft ' } } }, 'ft'],
        ['an empty name', { properties: { vector: { units: '' } } }, UNNAMED_UNITS],
        ['no units', { properties: { vector: {} } }, UNNAMED_UNITS],
        ['no vector properties', { properties: {} }, UNNAMED_UNITS],
        ['no entry', null, UNNAMED_UNITS]
    ])('%s', (_, entry, units) => {
        expect(unitsOf(entry)).toBe(units);
    });
});
