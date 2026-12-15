/**
 * What the measurements of the drawing viewer paint: the lines where the drawing's points are in the view, the texts of the
 * measurement, and the marker of a snap point.
 */
import { describe, it, expect } from 'vitest';
import { paintMeasurements } from './drawingPaint';
import { KIND } from './drawingMeasure';

/** A 2D context that records the calls of the methods and has a text as wide as its characters */
function recordingContext() {
    const calls = [];
    const ctx = new Proxy({}, {
        get: (_, name) => {
            if (name === 'measureText') return text => ({ width: text.length * 7 });
            return (...args) => { calls.push([name, ...args]); };
        },
        set: () => true
    });
    const of = name => calls.filter(([call]) => call === name).map(([, ...args]) => args);
    return { ctx, of };
}

// The view shows the drawing at 10 px to a unit, the origin at the top left
const project = ({ x, y }) => ({ x: x * 10, y: y * 10 });
const base = { project, units: 'm', colour: '#ffcc33' };

describe('paintMeasurements', () => {
    it('draws a wall from one end to the other where the view has them, with its length', () => {
        const { ctx, of } = recordingContext();
        paintMeasurements(ctx, { ...base, shapes: [{ kind: KIND.DISTANCE, points: [{ x: 10, y: 20 }, { x: 21.43, y: 20 }] }] });
        expect(of('moveTo')[0]).toEqual([100, 200]);
        expect(of('lineTo')[0]).toEqual([214.3, 200]);
        expect(of('fillText').map(([text]) => text)).toEqual(['11.43 m']);
    });

    it('writes the area and the perimeter of a polygon, and the lengths beside the segments of a long line', () => {
        const rectangle = recordingContext();
        paintMeasurements(rectangle.ctx, { ...base, shapes: [{ kind: KIND.AREA, points: [{ x: 36, y: 28 }, { x: 46, y: 28 }, { x: 46, y: 36 }, { x: 36, y: 36 }] }] });
        expect(rectangle.of('fillText').map(([text]) => text)).toEqual(['Area 80 m²', 'Perimeter 36 m']);
        expect(rectangle.of('closePath')).toHaveLength(1);

        const polyline = recordingContext();
        paintMeasurements(polyline.ctx, { ...base, shapes: [{ kind: KIND.DISTANCE, points: [{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 3, y: 10 }] }] });
        expect(polyline.of('fillText').map(([text]) => text)).toEqual(['5 m', '6 m', 'Total 11 m']);
    });

    it('paints the measurement under way after the made ones, and the snap marker at the snap point only when there is one', () => {
        const marked = recordingContext();
        paintMeasurements(marked.ctx, { ...base, shapes: [], draft: { kind: KIND.DISTANCE, points: [{ x: 1, y: 1 }] }, marker: { x: 2, y: 3 } });
        expect(marked.of('strokeRect')[0].slice(0, 2)).toEqual([14, 24]);
        // One point has no length to say
        expect(marked.of('fillText')).toEqual([]);

        const plain = recordingContext();
        paintMeasurements(plain.ctx, { ...base, shapes: [] });
        expect(plain.of('strokeRect')).toEqual([]);
    });
});
