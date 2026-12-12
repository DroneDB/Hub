/**
 * The name of a contour line: its level in the number format of the browser. The name is text for people; the level
 * itself is the numeric `elev` property, which nothing reads back from the name.
 * Run with: npx vitest run webapp/js/libs/map/contourStorage.spec.js
 */
import { describe, it, expect, afterEach } from 'vitest';
import { buildContourFeature } from './contourStorage';

const line = { type: 'LineString', coordinates: [[0, 0], [1, 1]] };
const nameOf = (elev, extra) => buildContourFeature(line, elev, extra).properties.name;

describe('the name of a contour line in the locale of the browser', () => {
    const inLocale = locale => Object.defineProperty(navigator, 'language', { value: locale, configurable: true });
    afterEach(() => { delete navigator.language; });

    it.each([
        ['it-IT', 'Contour 12,50 m', 'Contour 162,0 m', 'Contour 1.234,5 m'],
        ['de-DE', 'Contour 12,50 m', 'Contour 162,0 m', 'Contour 1.234,5 m'],
        ['en-US', 'Contour 12.50 m', 'Contour 162.0 m', 'Contour 1,234.5 m']
    ])('%s: two decimals below 100, one from 100, with the decimal sign and the groups of the locale', (locale, low, high, grouped) => {
        inLocale(locale);
        expect(nameOf(12.5, { unit: 'm' })).toBe(low);
        expect(nameOf(162, { unit: 'm' })).toBe(high);
        expect(nameOf(1234.5, { unit: 'm' })).toBe(grouped);
    });

    it('keeps the level as a number and a name it is given', () => {
        inLocale('it-IT');
        expect(buildContourFeature(line, 12.5, { unit: 'm' }).properties.elev).toBe(12.5);
        expect(nameOf(12.5, { name: 'Ridge' })).toBe('Ridge');
    });

    it('names a level that is not a number as it is, with no unit when there is none', () => {
        expect(nameOf('n/a')).toBe('Contour n/a');
        expect(nameOf(3)).toBe('Contour 3.00');
    });
});
