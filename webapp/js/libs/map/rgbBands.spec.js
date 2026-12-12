import { describe, it, expect } from 'vitest';
import { defaultRgbBands, FIRST_THREE_BANDS, defaultBandsParam, withDefaultBands, withoutDefaultBands, isPlainColourImage } from './rgbBands';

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

describe('defaultBandsParam', () => {
    it('is the bands parameter of the named bands when they are not the first three', () => {
        expect(defaultBandsParam(named('Blue', 'Green', 'Red', 'NIR', 'Rededge'))).toBe('3,2,1');
    });

    it('is nothing when the tiles with no parameter draw the mapping already, or the raster has fewer than three bands', () => {
        expect(defaultBandsParam(named('Band 1', 'Band 2', 'Band 3', 'Band 4'))).toBe('');
        expect(defaultBandsParam(named('Red', 'Green', 'Blue', 'Alpha'))).toBe('');
        expect(defaultBandsParam(named('Red', 'NIR'))).toBe('');
        expect(defaultBandsParam(null)).toBe('');
    });
});

describe('withDefaultBands and withoutDefaultBands', () => {
    it('draws a style that chooses no bands with the default ones', () => {
        expect(withDefaultBands(null, '3,2,1')).toEqual({ bands: '3,2,1' });
        expect(withDefaultBands({}, '3,2,1')).toEqual({ bands: '3,2,1' });
        expect(withDefaultBands({ rescale: '0,1' }, '3,2,1')).toEqual({ rescale: '0,1', bands: '3,2,1' });
    });

    it('leaves a style that chooses its bands, and any style of a raster with no default', () => {
        for (const style of [{ bands: '4,2,1' }, { formula: 'NDVI' }, { preset: 'false-color-ir' }]) {
            expect(withDefaultBands(style, '3,2,1')).toBe(style);
        }
        expect(withDefaultBands(null, '')).toBeNull();
    });

    it('keeps no band choice for the default bands picked, and keeps any other', () => {
        expect(withoutDefaultBands({ bands: '3,2,1' }, '3,2,1')).toEqual({});
        expect(withoutDefaultBands({ bands: '4,2,1' }, '3,2,1')).toEqual({ bands: '4,2,1' });
        expect(withoutDefaultBands({ bands: '3,2,1' }, '')).toEqual({ bands: '3,2,1' });
        expect(withoutDefaultBands({ formula: 'NDVI' }, '3,2,1')).toEqual({ formula: 'NDVI' });
    });
});

describe('isPlainColourImage', () => {
    const bands = (type, ...colorInterps) => colorInterps.map(colorInterp => ({ type, colorInterp }));

    it('is a colour image of bytes: Red, Green, Blue, with or without an alpha band', () => {
        expect(isPlainColourImage(bands('Byte', 'Red', 'Green', 'Blue'))).toBe(true);
        expect(isPlainColourImage(bands('Byte', 'Red', 'Green', 'Blue', 'Alpha'))).toBe(true);
    });

    it('is not a raster of other bands, other values, more bands, or one that lists none', () => {
        expect(isPlainColourImage(bands('Byte', 'Blue', 'Green', 'Red'))).toBe(false);
        expect(isPlainColourImage(bands('UInt16', 'Red', 'Green', 'Blue'))).toBe(false);
        expect(isPlainColourImage(bands('Byte', 'Red', 'Green', 'Blue', 'Undefined'))).toBe(false);
        expect(isPlainColourImage(bands('Byte', 'Gray', 'Gray', 'Gray', 'Gray', 'Gray'))).toBe(false);
        expect(isPlainColourImage(undefined)).toBe(false);
    });
});
