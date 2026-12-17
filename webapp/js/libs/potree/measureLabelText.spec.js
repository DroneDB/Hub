/**
 * The labels of Potree's measures are written as the other viewers write their measures: in the browser's locale, with the
 * decimals of PRECISION, in the display unit with its symbol (Potree writes them with toFixed and an en-US thousands
 * separator in every locale, and the radius of its circle as a bare number of the cloud's coordinates). The values and
 * the units are Potree's. The real Potree draws the measures.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { loadPotree } from './potreeLibs.fixtures';
import { localiseMeasureLabels, circleRadiusText, updateWithLabels } from './measureLabelText';

// The sprites of the labels draw their text on a canvas: a context that takes everything and draws nothing (happy-dom
// has no 2D context)
const context2d = new Proxy({}, {
    get: (target, key) => (key in target ? target[key] : key === 'measureText' ? () => ({ width: 10 }) : () => {}),
    set: (target, key, value) => { target[key] = value; return true; }
});

let Potree;
let getContext;
beforeAll(() => {
    Potree = loadPotree();
    localiseMeasureLabels(Potree);
    getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) { return type === '2d' ? context2d : getContext.call(this, type, ...args); };
});
afterAll(() => { HTMLCanvasElement.prototype.getContext = getContext; });

const inLocale = locale => Object.defineProperty(navigator, 'language', { value: locale, configurable: true });
afterEach(() => { delete navigator.language; });

const FEET = { code: 'ft', unitspermeter: 1 / 0.3048 };
const METRES = { code: 'm', unitspermeter: 1 };

/** A measure through the points, in the units given, updated as Potree updates it. */
function measureOf(points, { lengthUnit = METRES, lengthUnitDisplay = METRES, ...shows } = {}) {
    const measure = new Potree.Measure();
    Object.assign(measure, { showDistances: true, showAngles: false, showArea: false, showHeight: false, showCircle: false, closed: false }, shows);
    for (const [x, y, z] of points) measure.addMarker(new THREE.Vector3(x, y, z));
    Object.assign(measure, { lengthUnit, lengthUnitDisplay });
    measure.update();
    return measure;
}

// A right triangle on the ground, 1234.5 m by 8.567 m: a length with grouping, a short one, its area and its angles
const TRIANGLE = [[0, 0, 0], [1234.5, 0, 0], [1234.5, 8.567, 0]];

describe('the labels of a measure in the locale of the browser', () => {
    it.each([
        ['it-IT', ['1.234,5 m', '8,57 m', '1.234,53 m'], '5.287,98 m²', ['0,4°', '90°'], '45,19 m'],
        ['de-DE', ['1.234,5 m', '8,57 m', '1.234,53 m'], '5.287,98 m²', ['0,4°', '90°'], '45,19 m'],
        ['en-US', ['1,234.5 m', '8.57 m', '1,234.53 m'], '5,287.98 m²', ['0.4°', '90°'], '45.19 m']
    ])('%s: the decimal sign and the group separator of the locale, the decimals of the other viewers', (locale, lengths, area, angles, height) => {
        inLocale(locale);
        const triangle = measureOf(TRIANGLE, { showArea: true, showAngles: true, closed: true });
        expect(triangle.edgeLabels.map(l => l.text)).toEqual(lengths);
        expect(triangle.areaLabel.text).toBe(area);
        expect(triangle.angleLabels.slice(0, 2).map(l => l.text)).toEqual(angles);

        const rise = measureOf([[0, 0, 0], [3, 4, 45.19]], { showHeight: true, showDistances: false });
        expect(rise.heightLabel.text).toBe(height);
    });

    it('keeps the value and the unit Potree gives: a cloud in feet shown in metres, and the same cloud in feet', () => {
        inLocale('it-IT');
        // 10 ft long, 10 ft high
        const metres = measureOf([[0, 0, 0], [10, 0, 10]], { lengthUnit: FEET, lengthUnitDisplay: METRES, showHeight: true });
        expect(metres.edgeLabels[0].text).toBe('4,31 m');
        expect(metres.heightLabel.text).toBe('3,05 m');
        const feet = measureOf([[0, 0, 0], [10, 0, 10]], { lengthUnit: FEET, lengthUnitDisplay: FEET, showHeight: true });
        expect(feet.edgeLabels[0].text).toBe('14,14 ft');
        expect(feet.heightLabel.text).toBe('10 ft');
    });

    it('writes the coordinates of a point with the decimals of a length, as many as Potree, in the locale', () => {
        inLocale('it-IT');
        const point = measureOf([[500123.456, 4500000.1, 215.03]], { showCoordinates: true });
        expect(point.coordinateLabels[0].text).toBe('500.123,46 / 4.500.000,10 / 215,03');
        inLocale('en-US');
        point.update();
        expect(point.coordinateLabels[0].text).toBe('500,123.46 / 4,500,000.10 / 215.03');
    });

    it('wraps the update of Potree\'s Measure once', () => {
        const update = Potree.Measure.prototype.update;
        localiseMeasureLabels(Potree);
        expect(Potree.Measure.prototype.update).toBe(update);
    });

    it('puts on Potree\'s Measure the function of the module, not one made in the scope of the call', () => {
        // A function made in the call would keep, on Potree's prototype for the life of the page, the scope it was
        // made in: the bundle inlines the call into the point cloud viewer, so the first viewer stayed reachable
        expect(Potree.Measure.prototype.update).toBe(updateWithLabels);
        const other = { Measure: class { update() { return 'potree'; } } };
        localiseMeasureLabels(other);
        expect(other.Measure.prototype.update).toBe(updateWithLabels);
        expect(new other.Measure().update()).toBe('potree');
    });
});

describe('the radius label of a circle', () => {
    const circle = (points, lengthUnit, lengthUnitDisplay) => measureOf(points, { lengthUnit, lengthUnitDisplay, showCircle: true, showDistances: false });

    it('is the radius of the circle Potree draws, in the display unit, named', () => {
        inLocale('en-US');
        // A circle of 10 ft through three points of a cloud in feet, shown in metres
        expect(circle([[10, 0, 0], [0, 10, 0], [-10, 0, 0]], FEET, METRES).circleRadiusLabel.text).toBe('3.05 m');
        // The same circle in feet
        expect(circle([[10, 0, 0], [0, 10, 0], [-10, 0, 0]], FEET, FEET).circleRadiusLabel.text).toBe('10 ft');
        inLocale('de-DE');
        expect(circle([[10, 0, 0], [0, 10, 0], [-10, 0, 0]], FEET, METRES).circleRadiusLabel.text).toBe('3,05 m');
    });

    it('is the circle through the three points, not the distance of the first two', () => {
        inLocale('en-US');
        expect(circle([[5, 0, 0], [0, 5, 0], [-5, 0, 0]], METRES, METRES).circleRadiusLabel.text).toBe('5 m');
    });

    it('is no text for a measure that shows no circle', () => {
        expect(circleRadiusText({ showCircle: false, points: [] })).toBeNull();
        expect(circleRadiusText({ showCircle: true, points: [{}, {}] })).toBeNull();
    });
});
