// @ts-check
/**
 * What the writers of the measurement files (KML, DXF) read the same way from a measurement: its name, its value with
 * its unit, its group, its simple geometries, and a number as plain decimal. Pure, with no import, so that a writer
 * does not load the other.
 */

/** @typedef {{ id?: string, name?: string, color?: string }} MeasurementGroup */

/**
 * The value of a measurement as the file says it: the number and the unit the properties hold, and the text a person
 * reads (the display value the file was saved with, else the number with its unit).
 * @typedef {{ text: string, number: number|null, unit: string }} MeasurementValue
 */

/**
 * A number in plain decimal (never an exponent), with the decimals it needs up to `decimals`.
 * @param {number} value
 * @param {number} decimals
 * @returns {string}
 */
export function plainNumber(value, decimals) {
    if (!Number.isFinite(value)) return '0';
    // toFixed writes an exponent from 1e21: a number that large is a whole number, which BigInt writes in full
    const text = Math.abs(value) >= 1e21 ? BigInt(value).toString() : value.toFixed(decimals);
    const trimmed = text.includes('.') ? text.replace(/\.?0+$/, '') : text;
    return trimmed === '' || trimmed === '-' || trimmed === '-0' ? '0' : trimmed;
}

/** @param {unknown} v @returns {v is number} */
export const isNumber = v => typeof v === 'number' && Number.isFinite(v);

/**
 * The name a measurement shows: its name, else its reference. Empty when it has neither.
 * @param {Record<string, any>} props
 * @returns {string}
 */
export function measurementName(props) {
    for (const candidate of [props.name, props.ref]) {
        if (candidate === undefined || candidate === null) continue;
        const text = String(candidate).trim();
        if (text) return text;
    }
    return '';
}

/**
 * The value of a measurement: the area or the length with its unit, the net volume of a stockpile (m³), the level of
 * a contour in the unit of its raster. Null for a measurement with none (a point).
 * @param {Record<string, any>} props
 * @returns {MeasurementValue|null}
 */
export function measurementValue(props) {
    const type = props.measurementType;
    /** @type {number|null} */
    let number = null;
    let unit = '';
    if (type === 'stockpile') {
        if (isNumber(props.netVolume)) { number = props.netVolume; unit = 'm³'; }
    } else if (type === 'contour') {
        if (isNumber(props.elev)) { number = props.elev; unit = typeof props.unit === 'string' ? props.unit : ''; }
    } else if (isNumber(props.areaValue)) {
        number = props.areaValue;
        unit = typeof props.unit === 'string' ? props.unit : '';
    } else if (isNumber(props.lengthValue)) {
        number = props.lengthValue;
        unit = typeof props.unit === 'string' ? props.unit : '';
    }
    const display = typeof props.displayValue === 'string' ? props.displayValue.trim() : '';
    const text = display || (number === null ? '' : `${plainNumber(number, 4)}${unit ? ` ${unit}` : ''}`);
    return text || number !== null ? { text, number, unit } : null;
}

/**
 * The groups by id.
 * @param {MeasurementGroup[]|null|undefined} groups
 * @returns {Map<string, MeasurementGroup>}
 */
export function groupsById(groups) {
    const map = new Map();
    for (const g of groups ?? []) {
        if (g && g.id !== undefined && g.id !== null) map.set(String(g.id), g);
    }
    return map;
}

/**
 * The simple geometries of a geometry: a multi geometry or a collection gives its parts.
 * @param {any} geometry
 * @returns {{ type: 'Point'|'LineString'|'Polygon', coordinates: any }[]}
 */
export function simpleGeometries(geometry) {
    if (!geometry || typeof geometry !== 'object') return [];
    switch (geometry.type) {
        case 'Point':
        case 'LineString':
        case 'Polygon':
            return Array.isArray(geometry.coordinates) ? [geometry] : [];
        case 'MultiPoint':
            return (geometry.coordinates ?? []).map((/** @type {any} */ c) => ({ type: 'Point', coordinates: c }));
        case 'MultiLineString':
            return (geometry.coordinates ?? []).map((/** @type {any} */ c) => ({ type: 'LineString', coordinates: c }));
        case 'MultiPolygon':
            return (geometry.coordinates ?? []).map((/** @type {any} */ c) => ({ type: 'Polygon', coordinates: c }));
        case 'GeometryCollection':
            return (geometry.geometries ?? []).flatMap((/** @type {any} */ g) => simpleGeometries(g));
        default:
            return [];
    }
}
