// @ts-check

/**
 * The units of length of the Hub: of the x and y of a CRS, and of the values of an elevation model. Kept apart from the
 * projection code, which loads proj4, so that the code that only converts a height can import them.
 */

/**
 * A unit of length: `symbol` is what a label shows, `code` names it in a saved file.
 * @typedef {{ code: string, symbol: string, name: string, metresPerUnit: number }} LinearUnit
 */

/** @type {Readonly<Record<'METRE' | 'FOOT' | 'US_FOOT', Readonly<LinearUnit>>>} */
export const LINEAR_UNITS = Object.freeze({
    METRE: Object.freeze({ code: 'm', symbol: 'm', name: 'metre', metresPerUnit: 1 }),
    FOOT: Object.freeze({ code: 'ft', symbol: 'ft', name: 'foot', metresPerUnit: 0.3048 }),
    // 1200/3937 m exactly: the foot of the US state plane systems
    US_FOOT: Object.freeze({ code: 'ftUS', symbol: 'ft', name: 'US survey foot', metresPerUnit: 1200 / 3937 })
});

// Two factors closer than this are the same unit (a WKT writes 1200/3937 rounded to 15 digits). The foot and the US survey
// foot are 6e-7 apart
export const UNIT_TOLERANCE = 1e-9;

/**
 * The known unit of a factor to metres (metres, feet, US survey feet), or null for another one.
 * @param {number} factor  the metres in a unit
 * @returns {Readonly<LinearUnit>|null}
 */
export function linearUnitOfFactor(factor) {
    return Object.values(LINEAR_UNITS).find(u => Math.abs(u.metresPerUnit - factor) < UNIT_TOLERANCE) ?? null;
}

// The names of a unit of length that libddb reads in the unit type of a band, as libddb compares them: lower case,
// letters and digits only ("US survey foot" is "ussurveyfoot"). libddb takes any other unit as metres
const ELEVATION_UNIT_NAMES = new Map([
    ...['m', 'metre', 'metres', 'meter', 'meters'].map(n => /** @type {const} */ ([n, LINEAR_UNITS.METRE])),
    ...['ft', 'foot', 'feet', 'internationalfoot', 'intlfoot'].map(n => /** @type {const} */ ([n, LINEAR_UNITS.FOOT])),
    ...['usft', 'ftus', 'ussurveyfoot', 'ussurveyfeet', 'surveyfoot', 'footsurveyus', 'footussurvey']
        .map(n => /** @type {const} */ ([n, LINEAR_UNITS.US_FOOT]))
]);

/**
 * The unit of length that a unit of the values of a raster (or of the level of a contour) names: metres, feet or US
 * survey feet, with the names libddb knows. Null for a unit that is no length ("°C", "K", "NDVI"), and for no unit:
 * the caller decides what a value without a unit is (an elevation model without a unit type is in metres).
 * @param {string|null|undefined} unit
 * @returns {Readonly<LinearUnit>|null}
 */
export function elevationUnitOf(unit) {
    const key = String(unit ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return ELEVATION_UNIT_NAMES.get(key) ?? null;
}
