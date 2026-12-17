/**
 * The snap points of a parsed drawing, and where a click lands.
 */
import { describe, it, expect } from 'vitest';
import { MAX_SNAP_POINTS, SNAP_RADIUS_PX, nearestSnap, snapPoint, snapSources } from './drawingSnap';

const p = (x, y) => ({ x, y });
const points = (sources, layer) => Array.from({ length: sources.get(layer).length / 2 }, (_, i) => [sources.get(layer)[2 * i], sources.get(layer)[2 * i + 1]]);

describe('snapSources', () => {
    it('takes the end points of lines, the vertices of polylines and the centres of circles and arcs, by layer', () => {
        const sources = snapSources({
            entities: [
                { type: 'LINE', layer: 'WALLS', vertices: [p(10, 20), p(21.43, 20)] },
                { type: 'LWPOLYLINE', layer: 'ROOMS', vertices: [p(36, 28), p(46, 28), p(46, 36), p(36, 36)] },
                { type: 'POLYLINE', layer: 'ROOMS', vertices: [p(0, 0), p(1, 1)] },
                { type: 'CIRCLE', layer: 'HOLES', center: p(5, 5), radius: 2 },
                { type: 'ARC', layer: 'HOLES', center: p(7, 7), radius: 1 },
                { type: 'LINE', vertices: [p(1, 2), p(3, 4)] },
                // What has no snap point
                { type: 'TEXT', layer: 'WALLS', startPoint: p(99, 99) },
                { type: 'SOLID', layer: 'WALLS', points: [p(98, 98)] }
            ]
        });
        expect([...sources.keys()].sort()).toEqual(['0', 'HOLES', 'ROOMS', 'WALLS']);
        expect(points(sources, 'WALLS')).toEqual([[10, 20], [21.43, 20]]);
        expect(points(sources, 'ROOMS')).toHaveLength(6);
        expect(points(sources, 'HOLES')).toEqual([[5, 5], [7, 7]]);
        // An entity that names no layer is on layer 0
        expect(points(sources, '0')).toEqual([[1, 2], [3, 4]]);
    });

    it('places the points of a block at its insertion point, with its scale and rotation, on the layer of the INSERT', () => {
        const dxf = {
            blocks: {
                DOOR: { position: p(1, 1), entities: [{ type: 'LINE', layer: '0', vertices: [p(1, 1), p(3, 1)] }, { type: 'CIRCLE', layer: 'OTHER', center: p(1, 2) }] },
                ROW: { position: p(0, 0), entities: [{ type: 'INSERT', name: 'DOOR', position: p(10, 0) }] }
            },
            entities: [
                { type: 'INSERT', layer: 'DOORS', name: 'DOOR', position: p(100, 200) },
                // Scaled by 2 and turned a quarter: (x, y) from the base point (1, 1) becomes (-2 dy, 2 dx) from the insertion point
                { type: 'INSERT', layer: 'DOORS2', name: 'DOOR', position: p(0, 0), xScale: 2, yScale: 2, rotation: 90 },
                // A block in a block, a block that is not there and a block that holds itself
                { type: 'INSERT', layer: 'ROWS', name: 'ROW', position: p(1000, 0) },
                { type: 'INSERT', layer: 'GONE', name: 'MISSING', position: p(0, 0) }
            ]
        };
        dxf.blocks.SELF = { entities: [{ type: 'INSERT', name: 'SELF', position: p(1, 0) }, { type: 'CIRCLE', center: p(0, 0) }] };
        dxf.entities.push({ type: 'INSERT', layer: 'LOOP', name: 'SELF', position: p(0, 0) });

        const sources = snapSources(dxf);
        expect(points(sources, 'DOORS')).toEqual([[100, 200], [102, 200], [100, 201]]);
        const turned = points(sources, 'DOORS2').map(([x, y]) => [Math.round(x), Math.round(y)]);
        expect(turned).toEqual([[0, 0], [0, 4], [-2, 0]]);
        expect(points(sources, 'ROWS')).toEqual([[1010, 0], [1012, 0], [1010, 1]]);
        expect(sources.has('GONE')).toBe(false);
        // The block that holds itself ends at a depth, with the circle of each level
        expect(points(sources, 'LOOP').length).toBeGreaterThan(0);
        expect(points(sources, 'LOOP').length).toBeLessThan(20);
    });

    it('skips a vertex without numbers and reads a drawing without entities', () => {
        const sources = snapSources({ entities: [{ type: 'LINE', layer: 'A', vertices: [p(1, 1), { x: NaN, y: 2 }, undefined] }] });
        expect(points(sources, 'A')).toEqual([[1, 1]]);
        expect(snapSources({}).size).toBe(0);
        expect(snapSources(null).size).toBe(0);
        expect(MAX_SNAP_POINTS).toBeGreaterThan(0);
    });
});

describe('nearestSnap', () => {
    const sources = snapSources({
        entities: [
            { type: 'LINE', layer: 'WALLS', vertices: [p(0, 0), p(10, 0)] },
            { type: 'LINE', layer: 'HIDDEN', vertices: [p(4.9, 0), p(4.9, 5)] }
        ]
    });

    it('is the nearest point within the distance, and null beyond it', () => {
        expect(nearestSnap(sources, p(0.4, 0.3), 1)).toEqual(p(0, 0));
        expect(nearestSnap(sources, p(9, 0.2), 1.5)).toEqual(p(10, 0));
        expect(nearestSnap(sources, p(5, 5), 1)).toEqual(p(4.9, 5));
        expect(nearestSnap(sources, p(5, 2), 1)).toBeNull();
    });

    it('does not offer the points of a hidden layer', () => {
        expect(nearestSnap(sources, p(5, 5), 1, new Set(['HIDDEN']))).toBeNull();
    });
});

describe('snapPoint', () => {
    const sources = snapSources({ entities: [{ type: 'LINE', layer: 'WALLS', vertices: [p(10, 20), p(21.43, 20)] }] });
    // 0.1 drawing unit in a pixel: 5 px is 0.5 units, 9 px is 0.9
    const unitsPerPixel = 0.1;

    it('puts a click 5 px from a line end on the line end, and says so', () => {
        expect(snapPoint(p(21.43 + 5 * unitsPerPixel, 20), { enabled: true, sources, unitsPerPixel })).toEqual({ x: 21.43, y: 20, snapped: true });
    });

    it('leaves a click where it is with snapping off, and one farther than the radius', () => {
        const click = p(21.43 + 5 * unitsPerPixel, 20);
        expect(snapPoint(click, { enabled: false, sources, unitsPerPixel })).toEqual({ ...click, snapped: false });
        const far = p(21.43 + (SNAP_RADIUS_PX + 1) * unitsPerPixel, 20);
        expect(snapPoint(far, { enabled: true, sources, unitsPerPixel })).toEqual({ ...far, snapped: false });
    });

    it('takes the radius in pixels, so zooming in narrows it in the drawing', () => {
        const click = p(21.43 + 0.5, 20);
        expect(snapPoint(click, { enabled: true, sources, unitsPerPixel: 0.1 }).snapped).toBe(true);
        expect(snapPoint(click, { enabled: true, sources, unitsPerPixel: 0.01 }).snapped).toBe(false);
    });
});
