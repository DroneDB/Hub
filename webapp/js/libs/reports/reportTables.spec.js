/**
 * Where a point of a report is, as text: the numbers of its coordinates are the ones of the browser's language (its
 * decimal sign, "; " between them where the decimal sign is a comma), as the properties of a file write them, with no
 * group separators, so that a projected coordinate reads as one number.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { locationText, NOT_GEOREFERENCED } from './reportTables';
import { NO_VALUE } from './reportItems';
import { utm14n } from './reportModel.fixtures';

const point = (lon, lat) => ({ georeferenced: true, geometry: { type: 'Point', coordinates: [lon, lat] } });
/** A context whose report layer is projected: the point lands at the given easting and northing */
const projectedTo = (easting, northing) => ({ projection: utm14n(easting, northing) });
const inLocale = locale => vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale);

describe('the coordinates of a point in a report', () => {
    afterEach(() => vi.restoreAllMocks());

    it('are latitude first with six decimals, as they were, in English', () => {
        inLocale('en-US');
        expect(locationText(point(-98.08984, 30.171778), projectedTo(437115.26, 3338287.5))).toEqual({
            coordinates: '30.171778, -98.089840',
            projected: '437115.26, 3338287.50'
        });
    });

    it.each([['it-IT'], ['de-DE']])('in %s have the decimal comma, "; " between them and no group separator', locale => {
        inLocale(locale);
        expect(locationText(point(-98.08984, 30.171778), projectedTo(437115.26, 3338287.5))).toEqual({
            coordinates: '30,171778; -98,089840',
            projected: '437115,26; 3338287,50'
        });
    });

    it('never write NaN: a coordinate that is not a number is no value', () => {
        inLocale('it-IT');
        expect(locationText(point(NaN, 30.171778), projectedTo(NaN, 3338287.5))).toEqual({
            coordinates: `30,171778; ${NO_VALUE}`,
            projected: `${NO_VALUE}; 3338287,50`
        });
    });

    it('say the point has no place for an item that is not georeferenced, and leave the projected ones out without a projection', () => {
        expect(locationText({ georeferenced: false, geometry: null }, {})).toEqual({ coordinates: NOT_GEOREFERENCED, projected: NOT_GEOREFERENCED });
        inLocale('de-DE');
        expect(locationText(point(9.2, 45.1), {}).projected).toBe(NO_VALUE);
    });
});
