import { describe, it, expect } from 'vitest';
import { defaultRgbBands, FIRST_THREE_BANDS } from './rgbBands';

const named = (...names) => names.map((name, i) => ({ index: i + 1, name }));

describe('defaultRgbBands', () => {
    it('shows the bands that are called Red, Green and Blue: a merged raster has them in the order of its files', () => {
        expect(defaultRgbBands(named('Blue', 'Green', 'Red', 'NIR', 'Rededge'))).toEqual({ r: 3, g: 2, b: 1 });
    });

    it('takes the first band of each name, and any case', () => {
        expect(defaultRgbBands(named('NIR', 'red', 'GREEN', ' Blue ', 'Red'))).toEqual({ r: 2, g: 3, b: 4 });
    });

    it('does not take the red edge for red', () => {
        expect(defaultRgbBands(named('Rededge', 'Red edge', 'Red-edge', 'NIR'))).toEqual(FIRST_THREE_BANDS);
        expect(defaultRgbBands(named('Rededge', 'Green', 'Blue', 'Red'))).toEqual({ r: 4, g: 2, b: 3 });
    });

    it('shows the first three bands when no band has the name of a channel', () => {
        expect(defaultRgbBands(named('Band 1', 'Band 2', 'Band 3', 'Band 4'))).toEqual({ r: 1, g: 2, b: 3 });
        expect(defaultRgbBands([{ index: 1 }, { index: 2, name: '' }, { index: 3 }, { index: 4 }])).toEqual({ r: 1, g: 2, b: 3 });
        expect(defaultRgbBands(null)).toEqual({ r: 1, g: 2, b: 3 });
        expect(defaultRgbBands([])).toEqual({ r: 1, g: 2, b: 3 });
    });

    it('keeps the number of the channel for the one that has no band of its name', () => {
        expect(defaultRgbBands(named('Band 1', 'Band 2', 'Red', 'NIR'))).toEqual({ r: 3, g: 2, b: 3 });
    });

    it('returns a copy, so a caller can change it', () => {
        const a = defaultRgbBands([]);
        a.r = 9;
        expect(FIRST_THREE_BANDS.r).toBe(1);
        expect(defaultRgbBands([]).r).toBe(1);
    });
});
