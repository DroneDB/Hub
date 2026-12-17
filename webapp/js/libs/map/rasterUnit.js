// @ts-check
import { formatNumber, EMPTY_CELL, PRECISION } from '@/libs/format';
import pathutils from '@/libs/ddb/pathutils';

/**
 * The unit the values of a single-band raster are shown in (Raster Analysis: range, area
 * statistics, profile, inspected value), and the one formatter of a raster value.
 *
 * A raster's own unit is its band's unit type, as libddb's raster value info reports it. An
 * elevation model without one is in metres: libddb reads the elevations of a band without a unit
 * type as metres (volumes, stockpiles, profiles, contours). Any other raster without a unit type
 * (raw sensor values, such as the digital numbers of a thermal mosaic, or the values of a vegetation
 * index) has no unit.
 */

/** The unit of the elevations of an elevation model without a unit type */
export const ELEVATION_UNIT = 'm';

// The samples of an elevation model, as libddb tells one from an image (ddb align): floating
// point or signed integers; images are unsigned integers
const ELEVATION_DATA_TYPES = new Set(['Float32', 'Float64', 'Int16', 'Int32']);

// A word of a file name, between characters that are no letters ("site_DSM2.tif", "NDVI.data.tif")
const nameWord = (/** @type {string} */ words) => new RegExp(`(?:^|[^a-z])(?:${words})(?![a-z])`, 'i');
// What the tools that make elevation models call them: DSM, DTM, DEM, nDSM, CHM, and MDS, MDT, MNS, MNT
const ELEVATION_NAME = nameWord('n?dsm|dtm|dem|chm|mds|mdt|mns|mnt|elevation|height');
// The vegetation indices of libddb (its Plant Health formulas) and the LCI of DJI Terra, as an export names its file.
// GLI and VARI are left out: "gli" and "vari" are words of a file name in Italian
const INDEX_NAME = nameWord('[egv]?ndvi|ndre|ndwi|ndyi|[mo]?savi|evi|arvi|grvi|exg|mpri|lci');
// A normalised index is a ratio between -1 and 1
const INDEX_RANGE = Object.freeze({ min: -1, max: 1 });

/**
 * @typedef {{ bandCount?: number, dataType?: string, isThermal?: boolean, unit?: string, valueMin?: number, valueMax?: number }} RasterValueInfo
 *   what libddb's raster value info says of a raster (getRasterValueInfo)
 */

/**
 * Whether every value of the raster is one a normalised index can have. Unknown without the range of the values.
 * @param {RasterValueInfo} info
 */
function hasIndexRange({ valueMin, valueMax }) {
    return typeof valueMin === 'number' && typeof valueMax === 'number' && valueMin >= INDEX_RANGE.min && valueMax <= INDEX_RANGE.max;
}

/**
 * Whether the raster is an elevation model (DSM, DTM): one band, of floating point or signed integer samples, not
 * thermal, and not a vegetation index, which a tool writes as the same kind of file (NDVI.tif of DJI Terra and
 * Pix4Dfields: one Float32 band without a unit type).
 *
 * libddb says nothing that tells the two apart (no kind, no band description), so this is a rule of thumb:
 * - the values are all between -1 and 1: an index, unless the file is named as an elevation model (dsm.tif and dtm.tif
 *   of ODM for flat ground at sea level);
 * - any other values, or a range that is not known: an elevation model, unless the file is named as an index (an index
 *   without bounds, or with a few outliers).
 * A name that says both, or neither, leaves it to the values. What it gets wrong: an elevation model of ground within
 * a metre of zero whose name does not say what it is (no elevation, slope or volume for it), and an index with values
 * beyond 1 whose name does not say it (its values are taken for metres).
 * @param {RasterValueInfo | null | undefined} info
 * @param {string | null | undefined} path  the path of the file: its name is part of the rule
 */
export function isElevationRaster(info, path) {
    if (!info || info.isThermal) return false;
    if (Number(info.bandCount) !== 1 || !ELEVATION_DATA_TYPES.has(info.dataType ?? '')) return false;
    const name = pathutils.basename(path ?? '');
    const named = { elevation: ELEVATION_NAME.test(name), index: INDEX_NAME.test(name) };
    if (named.elevation !== named.index) return named.elevation;
    return !hasIndexRange(info);
}

/**
 * The unit of the values of the raster: its own, else metres for an elevation model, else none.
 * @param {RasterValueInfo | null | undefined} info
 * @param {string | null | undefined} path  the path of the file (isElevationRaster)
 * @returns {string}
 */
export function rasterValueUnit(info, path) {
    if (!info) return '';
    if (info.unit) return info.unit;
    return isElevationRaster(info, path) ? ELEVATION_UNIT : '';
}

// The units of the band as the files and libddb write them, in the one symbol the Hub shows
const UNIT_SYMBOLS = new Map([
    ['c', '°C'], ['°c', '°C'], ['degc', '°C'], ['celsius', '°C'], ['degrees celsius', '°C'],
    ['k', 'K'], ['kelvin', 'K'],
    ['f', '°F'], ['°f', '°F'], ['degf', '°F'], ['fahrenheit', '°F'], ['degrees fahrenheit', '°F']
]);
const TEMPERATURE_UNITS = new Set(['°C', 'K', '°F']);
const ELEVATION_UNITS = new Set(['m', 'ft']);

/**
 * The symbol a unit is written with: "Celsius" and "C" are "°C", "kelvin" is "K", "fahrenheit" is "°F"; any other
 * unit is as it is, without the spaces around it.
 * @param {string|null|undefined} unit
 * @returns {string}
 */
export function rasterUnitSymbol(unit) {
    const text = String(unit ?? '').trim();
    return UNIT_SYMBOLS.get(text.toLowerCase()) ?? text;
}

/**
 * The thermal formulas of ddb: each gives the values of a thermal raster in its unit, converted from the unit of
 * the band; the Hub sends the one of the unit the user picks and only formats the answer. The order is that of the Unit select.
 */
export const THERMAL_UNIT_OPTIONS = Object.freeze([
    { formula: 'CELSIUS', unit: '°C', label: 'Celsius (°C)' },
    { formula: 'KELVIN', unit: 'K', label: 'Kelvin (K)' },
    { formula: 'FAHRENHEIT', unit: '°F', label: 'Fahrenheit (°F)' }
]);

/**
 * The thermal formula that gives the values in a unit ("K", "kelvin", "Celsius", "°F"...); '' for a unit that is not a
 * temperature unit.
 * @param {string|null|undefined} unit
 * @returns {string}
 */
export function thermalFormulaOfUnit(unit) {
    const symbol = rasterUnitSymbol(unit);
    return THERMAL_UNIT_OPTIONS.find(o => o.unit === symbol)?.formula ?? '';
}

/**
 * The symbol of the unit a thermal formula gives ('°C', 'K', '°F'); '' for any other formula.
 * @param {string|null|undefined} formula
 * @returns {string}
 */
export function thermalUnitOfFormula(formula) {
    return THERMAL_UNIT_OPTIONS.find(o => o.formula === formula)?.unit ?? '';
}

/**
 * The options the value calls of a layer (value info, point, area, profile, contours) read its raster with: the NoData value
 * of its style and, when it is styled with a thermal formula, that formula, so that ddb answers in the unit the
 * layer shows. A formula that is not a thermal one (a vegetation index of Plant Health on the same file) is no option
 * of a value.
 * @param {{ nodata?: number|string|null, formula?: string }|null|undefined} vizParams the style of the layer
 * @returns {{ nodata?: number|string, formula?: string }}
 */
export function layerValueOptions(vizParams) {
    /** @type {{ nodata?: number|string, formula?: string }} */
    const options = {
        nodata: vizParams && vizParams.nodata !== undefined && vizParams.nodata !== null && vizParams.nodata !== ''
            ? vizParams.nodata : undefined
    };
    if (vizParams && vizParams.formula && thermalUnitOfFormula(vizParams.formula)) options.formula = vizParams.formula;
    return options;
}

/**
 * The unit the values of a thermal raster are in, as the file says it (the band's unit): '°C', 'K' or '°F'. '' for a
 * raster that is not thermal and for one whose values are raw counts of a sensor (no calibration, not direct values: they
 * are no temperatures). A calibrated raster without a unit is in degrees Celsius.
 * @param {{ isThermal?: boolean, isDirectValue?: boolean, calibration?: unknown, unit?: string }|null|undefined} info
 * @returns {string}
 */
export function thermalBandUnit(info) {
    if (!info || !info.isThermal) return '';
    if (info.isDirectValue === false && !info.calibration) return '';
    const symbol = rasterUnitSymbol(info.unit);
    if (THERMAL_UNIT_OPTIONS.some(o => o.unit === symbol)) return symbol;
    return info.calibration ? '°C' : '';
}

/** The number rounded as Intl rounds it (293.15 is 293.2 at one decimal; toFixed says 293.1), in a form Number() reads */
const roundedText = (/** @type {number} */ value, /** @type {number} */ places) =>
    new Intl.NumberFormat('en-US', { useGrouping: false, minimumFractionDigits: places, maximumFractionDigits: places }).format(value);

/**
 * A value of a raster in its unit: the one format of the tooltip, the panel, the area statistics, the legend and the
 * chart. The value is the number as shown (rounded to its decimals), the unit its symbol, the text the two with a space,
 * "29.1 °C". It does not convert: the server answers in the unit that was asked. A temperature has one decimal,
 * an elevation in m or ft two (PRECISION), any other value up to three, without trailing zeros.
 * @param {unknown} value
 * @param {string|null|undefined} [unit]
 * @param {{ digits?: number, placeholder?: string }} [options]  digits: the decimals instead of those of the unit's kind
 * @returns {{ value: number|null, unit: string, text: string }}  without a number, value is null and text the placeholder (or
 *   the text given, with the unit)
 */
export function rasterValueParts(value, unit, { digits, placeholder = EMPTY_CELL } = {}) {
    const symbol = rasterUnitSymbol(unit);
    if (typeof value === 'string' && value !== '') {
        // Values of several bands, already written: the unit follows them
        return { value: null, unit: symbol, text: symbol ? `${value} ${symbol}` : value };
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) return { value: null, unit: '', text: placeholder };
    /** @type {import('@/libs/format').Quantity|number} */
    let decimals = 'value';
    let trim = true;
    if (typeof digits === 'number') {
        decimals = digits;
        trim = false;
    } else if (TEMPERATURE_UNITS.has(symbol)) {
        decimals = 'temperature';
        trim = false;
    } else if (ELEVATION_UNITS.has(symbol)) {
        decimals = 'elevation';
        trim = false;
    }
    const number = formatNumber(value, decimals, { trim });
    const places = typeof decimals === 'number' ? decimals : PRECISION[decimals];
    return {
        value: Number(roundedText(value, places)) || 0,
        unit: symbol,
        text: symbol ? `${number} ${symbol}` : number
    };
}

/**
 * The text of a raster value in its unit.
 * @param {unknown} value @param {string|null|undefined} [unit] @param {{ digits?: number, placeholder?: string }} [options]
 */
export const formatRasterValue = (value, unit, options) => rasterValueParts(value, unit, options).text;
