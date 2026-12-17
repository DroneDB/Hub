// @ts-check
/**
 * The units the coordinates of a drawing are in: what the drawing viewer writes beside a coordinate, a length and an area, on
 * the screen and in its exports.
 *
 * - A drawing without geolocation is in the units its header names (`vector.units`, from $INSUNITS).
 * - A georeferenced one is in the units of its coordinate system (`vector.crs.metresPerUnit`), whatever the header says: GDAL
 *   writes "inches" in every DXF, and a drawing made in metres often says millimetres. An entry whose index has no such
 *   factor (an older one) has no known unit, so it measures in "units", never in the one of the header.
 * - In longitude and latitude a coordinate is in degrees, which are no length: nothing is measured.
 */
import { EPSG } from '@/libs/constants';
import { linearUnitOfFactor } from '@/libs/map/linearUnits';

/**
 * @typedef {object} DrawingUnits
 * @property {string} name  what follows a number: "m", "mm", "ft", "degrees"; "units" when they are not known
 * @property {boolean} known  the units have a name of their own
 * @property {boolean} degrees  the coordinates are longitude and latitude: no length and no area comes from them
 */

/** The units of a drawing that names none. */
export const UNNAMED_UNITS = 'units';

/** What libddb gives as the factor of a geographic coordinate system: the metres of a degree of latitude. */
const METRES_PER_DEGREE = 111320;

/** Why a drawing in longitude and latitude has no measuring tools. */
export const NO_LENGTH_TEXT = 'This drawing is in longitude and latitude: degrees are not a length, so distances and areas cannot be measured here. Measure it on the map.';

const DEGREES = Object.freeze({ name: 'degrees', known: true, degrees: true });

/** @param {unknown} name @returns {DrawingUnits} */
const lengthUnits = name => {
    const text = typeof name === 'string' ? name.trim() : '';
    return { name: text || UNNAMED_UNITS, known: text !== '', degrees: false };
};

/**
 * @param {{ properties?: { georeferenced?: boolean, vector?: { units?: string, crs?: { label?: string, metresPerUnit?: number } } } } | null | undefined} entry
 * @returns {DrawingUnits}
 */
export function unitsOf(entry) {
    const vector = entry?.properties?.vector;
    if (!entry?.properties?.georeferenced) return lengthUnits(vector?.units);
    const factor = vector?.crs?.metresPerUnit;
    if (factor === METRES_PER_DEGREE || vector?.crs?.label === EPSG.WGS84) return DEGREES;
    return lengthUnits(typeof factor === 'number' ? linearUnitOfFactor(factor)?.symbol : undefined);
}
