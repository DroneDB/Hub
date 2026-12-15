import { describe, it, expect } from 'vitest';
import { elevationUnitOf, LINEAR_UNITS } from './linearUnits';

describe('elevationUnitOf', () => {
    // The names as libddb compares them: lower case, letters and digits only
    it.each([
        ['m', LINEAR_UNITS.METRE],
        ['Meters', LINEAR_UNITS.METRE],
        ['ft', LINEAR_UNITS.FOOT],
        ['International Foot', LINEAR_UNITS.FOOT],
        ['US survey foot', LINEAR_UNITS.US_FOOT],
        ['ftUS', LINEAR_UNITS.US_FOOT],
        ['°C', null],
        ['NDVI', null],
        ['', null],
        [null, null],
        [undefined, null]
    ])('reads %j as %o', (unit, want) => {
        expect(elevationUnitOf(unit)).toBe(want);
    });
});
