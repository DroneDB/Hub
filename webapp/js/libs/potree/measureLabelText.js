// @ts-check
/**
 * The texts of the labels of Potree's measures (lengths, angles, the height, the area, the radius of a circle and the
 * coordinates of a point), written as the other viewers write their numbers: in the browser's locale, with the decimals
 * of PRECISION (libs/format), so a length reads "8,57 m" in it-IT in the point cloud viewer as on the map and in the 3D
 * viewer. Potree 1.8 writes them with toFixed and its own thousands separator, which is the en-US form in every locale,
 * and it writes the radius of its circle as a bare number of the cloud's coordinates (`radius.toFixed(3)`) where its
 * other labels convert to the display unit and name it.
 *
 * This wraps the `update` of Potree's Measure once (the vendored file stays as it is) and writes every label again after
 * Potree's own update: the same values and units as Potree computes them (a length converted from the unit of the cloud
 * to the display unit, the area in the square of it, an angle in degrees), the radius of the circle through the three
 * points (the one Potree draws, scaledGeometry's circumradius) in the display unit with its symbol. What a label shows
 * and where it stands is still Potree's; only the text changes.
 */
import { circumradius } from '@/libs/map/scaledGeometry';
import { formatNumber, PRECISION } from '@/libs/format';

// Potree's own update of a Measure, on its prototype once localiseMeasureLabels has run
const POTREE_UPDATE = Symbol('potreeMeasureUpdate');

/** A measured value, trailing zeros dropped as the other viewers write their measures ("8,5 m", "12 m") */
const measured = (/** @type {number} */ value, /** @type {number} */ decimals) => formatNumber(value, decimals, { trim: true });

/** A value with the symbol of its unit, when the measure has one (a measure with no units shows the number alone) */
const withUnit = (/** @type {string} */ text, /** @type {string} */ unit) => (unit ? `${text} ${unit}` : text);

/**
 * How a length of the cloud's coordinates is shown: the factor to the display unit and its symbol. Potree's rule: to
 * metres, then to the display unit, when the measure knows both; else the number of the coordinates, with no unit.
 * @param {any} measure  a Potree Measure
 * @returns {{ factor: number, unit: string }}
 */
function displayUnit(measure) {
    if (!measure.lengthUnit || !measure.lengthUnitDisplay) return { factor: 1, unit: '' };
    return { factor: measure.lengthUnitDisplay.unitspermeter / measure.lengthUnit.unitspermeter, unit: measure.lengthUnitDisplay.code };
}

/**
 * The text of a length of the cloud's coordinates in the display unit: "8,57 m" in it-IT, "8.57 m" in en-US.
 * @param {any} measure
 * @param {number} length
 */
export function lengthText(measure, length) {
    const { factor, unit } = displayUnit(measure);
    return withUnit(measured(length * factor, PRECISION.length), unit);
}

/**
 * The text of the radius label of a measure, or null when it shows no circle.
 * @param {any} measure  a Potree Measure
 * @returns {string | null}
 */
export function circleRadiusText(measure) {
    const points = measure.points || [];
    if (!measure.showCircle || points.length !== 3) return null;
    return lengthText(measure, circumradius(points[0].position, points[1].position, points[2].position));
}

/**
 * The text of the area label of a measure, in the square of the display unit.
 * @param {any} measure
 */
export function areaText(measure) {
    const { factor, unit } = displayUnit(measure);
    return withUnit(measured(measure.getArea() * factor * factor, PRECISION.area), unit ? `${unit}²` : '');
}

/**
 * The text of an angle label, in degrees with one decimal: "45,5°".
 * @param {number} radians
 */
export function angleText(radians) {
    return `${measured(radians * (180 / Math.PI), 1)}°`;
}

/**
 * The text of the coordinate label of a measure of one point: its coordinates as the cloud has them, each with the
 * decimals of a length, as Potree writes them ("500.123,45 / 4.500.000,12 / 215,03" in it-IT).
 * @param {{ x: number, y: number, z: number }} position
 */
export function coordinatesText(position) {
    return [position.x, position.y, position.z].map(v => formatNumber(v, PRECISION.length)).join(' / ');
}

/**
 * Writes every label of the measure again, after Potree's update (see the top). A label Potree does not show keeps the
 * text it is given all the same, as Potree does.
 * @param {any} measure  a Potree Measure
 */
export function writeMeasureLabels(measure) {
    const points = measure.points || [];
    if (points.length === 0) return;
    if (points.length === 1) {
        measure.coordinateLabels?.[0]?.setText(coordinatesText(points[0].position));
        return;
    }
    const last = points.length - 1;
    points.forEach((point, i) => {
        const next = points[i === last ? 0 : i + 1];
        const previous = points[i === 0 ? last : i - 1];
        measure.edgeLabels?.[i]?.setText(lengthText(measure, point.position.distanceTo(next.position)));
        measure.angleLabels?.[i]?.setText(angleText(measure.getAngleBetweenLines(point, previous, next)));
    });
    if (measure.showHeight && measure.heightLabel) {
        const heights = points.map((/** @type {any} */ p) => p.position.z);
        measure.heightLabel.setText(lengthText(measure, Math.max(...heights) - Math.min(...heights)));
    }
    const radius = circleRadiusText(measure);
    if (radius !== null && measure.circleRadiusLabel) measure.circleRadiusLabel.setText(radius);
    if (measure.areaLabel) measure.areaLabel.setText(areaText(measure));
}

/**
 * The `update` Potree's Measure has once localiseMeasureLabels has run: Potree's own (kept on the prototype under
 * POTREE_UPDATE), then the labels written again. One function of this module for every Potree, made when the module
 * loads: a function made inside the caller would stay on Potree's prototype for the life of the page with the scope it
 * was made in, and the production bundle inlines a function called once into its caller, the point cloud viewer, so
 * the first viewer that was opened (its Potree.Viewer, its scene and its WebGL context) stayed reachable after it closed.
 * @this {any}
 * @param {...any} args
 */
export function updateWithLabels(...args) {
    const result = this[POTREE_UPDATE](...args);
    writeMeasureLabels(this);
    return result;
}

/**
 * Makes every Potree measure write its labels as above. Once per Potree: a second call does nothing.
 * @param {any} Potree  the global Potree
 */
export function localiseMeasureLabels(Potree) {
    const prototype = Potree?.Measure?.prototype;
    if (!prototype || typeof prototype.update !== 'function' || prototype.update === updateWithLabels) return;
    prototype[POTREE_UPDATE] = prototype.update;
    prototype.update = updateWithLabels;
}
