import { describe, it, expect, vi } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { gapWithin, pointsFor, withPointCoverage } from './pointCloudDetail';

// Giro3D's modules include the code of its web workers, which sets the worker's onmessage
vi.hoisted(() => { globalThis.onmessage = null; });
const { default: PointCloud } = await import('@giro3d/giro3d/entities/PointCloud.js');

const VIEW_HEIGHT = 1000;
const DISTANCE = 100;
const DEPTHS = 8;
const ROOT_SPACING = 2;

/** CSS px of a scene unit at DISTANCE, as Giro3D calculates it. */
const pxPerUnit = fov => VIEW_HEIGHT / (2 * Math.tan(fov * Math.PI / 360)) / DISTANCE;

/** A node at DISTANCE (or at `distance`) with half the spacing of its parent. */
const node = (id, depth, { children, pointCount = 1, distance = DISTANCE } = {}) => ({
    id, depth, hasData: true, center: new Vector3(0, 0, -distance), volume: { id }, pointCount,
    geometricError: ROOT_SPACING / 2 ** depth, children
});

/** One block at every depth, each node with one child. */
function chain(depth = 0) {
    return node(String(depth), depth, { children: depth + 1 < DEPTHS ? [chain(depth + 1)] : undefined });
}

/**
 * Runs Giro3D's own preUpdate on an octree and gives the nodes it shows.
 * @param {any} Entity @param {any} root
 * @param {{ ratio?: number, cssPx?: number, fov?: number, maxPoints?: number, width?: number, hidden?: string[] }} options
 */
function shownNodes(Entity, root, { ratio = 1, cssPx = 2, fov = 50, maxPoints, width = VIEW_HEIGHT, hidden = [] } = {}) {
    const shown = [];
    const entity = Object.assign(Object.create(Entity.prototype), {
        _pointSize: cssPx * ratio,
        _subdivisionThreshold: 1,
        _rootNode: root,
        maxPoints: maxPoints ?? Infinity,
        showNode: n => { shown.push(n); },
        deleteNodeHierarchy: () => {},
        updateMinMaxDistance: () => {}
    });
    Object.defineProperties(entity, {
        instance: { value: { renderer: { getPixelRatio: () => ratio } } },
        visible: { value: true }, frozen: { value: false }, object3d: { value: { matrixWorld: null } }
    });
    const camera = new PerspectiveCamera(fov, 1, 0.1, 1000);
    entity.preUpdate({ view: { camera, width, height: VIEW_HEIGHT, isBox3Visible: box => !hidden.includes(box.id) } });
    return shown;
}

const deepestShown = (Entity, options) => Math.max(...shownNodes(Entity, chain(), options).map(n => n.depth));
const pointsOf = nodes => nodes.reduce((sum, n) => sum + n.pointCount, 0);

/** The distance between the points on the screen, in CSS px, when the block is drawn down to `depth`. */
const spacingOnScreen = (depth, fov = 50) => ROOT_SPACING / 2 ** depth * pxPerUnit(fov);

describe('the gap left between the points', () => {
    const nodes = [{ gap: 3, points: 10 }, { gap: 8, points: 10 }, { gap: 5, points: 10 }];

    it('is the width of a point while everything fits', () => {
        expect(gapWithin(nodes, 30, 2)).toBe(2);
        expect(gapWithin([], 0, 2)).toBe(2);
    });

    it('is else the one of the first node that does not fit, the widest gaps filled first', () => {
        expect(gapWithin(nodes, 29, 2)).toBe(3);
        expect(gapWithin(nodes, 19, 2)).toBe(5);
        expect(gapWithin(nodes, 9, 2)).toBe(8);
        expect(gapWithin(nodes, -1, 2)).toBe(8);
    });
});

describe('the limit of points of a view', () => {
    it.each([
        ['a phone', 390, 700, 10], ['full HD', 1920, 1080, 10], ['1440p', 2560, 1440, 10 * 16 / 9], ['4K', 3840, 2160, 25], ['8K', 7680, 4320, 25]
    ])('%s (%s x %s) has %s for a limit of 10', (_name, width, height, points) => {
        expect(pointsFor(10, { width, height })).toBeCloseTo(points, 9);
    });
});

describe('a point cloud in the 3D viewer, with the traversal of Giro3D', () => {
    const Covering = withPointCoverage(PointCloud);
    // The fields of view put the levels at every part of the step between two of them
    const FOVS = [30, 35, 40, 45, 50, 55, 60];

    it.each(FOVS)('is drawn until its points are no farther apart than a point is wide (fov %s), and no deeper', fov => {
        const depth = deepestShown(Covering, { fov });
        expect(spacingOnScreen(depth, fov)).toBeLessThanOrEqual(2);
        expect(spacingOnScreen(depth - 1, fov)).toBeGreaterThan(2);
    });

    it.each([1, 1.25, 1.5, 2])('is drawn to the same depth at a pixel ratio of %s', ratio => {
        FOVS.forEach(fov => expect(deepestShown(Covering, { ratio, fov })).toBe(deepestShown(Covering, { ratio: 1, fov })));
    });

    it('always shows its root', () => {
        expect(new Set([deepestShown(Covering, { cssPx: 1e6 })])).toEqual(new Set([0]));
    });

    it('takes a point of automatic size (0) as one pixel, so a cloud is not loaded whole before its size is set', () => {
        FOVS.forEach(fov => expect(deepestShown(Covering, { cssPx: 0, fov })).toBe(deepestShown(Covering, { cssPx: 1, fov })));
    });

    describe('with a limit of points', () => {
        // Four blocks side by side, each nearer than the one before, with four children each
        const blocks = () => node('root', 0, {
            pointCount: 10,
            children: [400, 300, 200, 100].map((distance, i) => node(`b${i}`, 1, {
                distance, pointCount: 100, children: [0, 1, 2, 3].map(k => node(`b${i}-${k}`, 2, { distance, pointCount: 100 }))
            }))
        });
        const everything = pointsOf(shownNodes(Covering, blocks()));

        it('draws the same when the limit is not reached', () => {
            expect(everything).toBe(2010);
            expect(pointsOf(shownNodes(Covering, blocks(), { maxPoints: everything }))).toBe(everything);
        });

        it.each([0, 10, 109, 110, 500, 1000, 1999, 2009])('draws at most %s points, and always the root', maxPoints => {
            const shown = shownNodes(Covering, blocks(), { maxPoints });
            expect(shown[0].id).toBe('root');
            expect(pointsOf(shown.slice(1))).toBeLessThanOrEqual(Math.max(0, maxPoints - 10));
        });

        it('fills the widest gaps first: the near blocks get their detail before the far ones', () => {
            const ids = shownNodes(Covering, blocks(), { maxPoints: 1310 }).map(n => n.id);
            expect(ids).toEqual(expect.arrayContaining(['b0', 'b1', 'b2', 'b3', 'b2-0', 'b3-0']));
            expect(ids).not.toContain('b1-0');
            expect(ids).not.toContain('b0-0');
        });

        it('a larger view gets more points', () => {
            const drawn = width => pointsOf(shownNodes(Covering, blocks(), { maxPoints: 900, width }));
            expect(drawn(2 * 1920 * 1080 / VIEW_HEIGHT)).toBeGreaterThan(drawn(1920));
        });

        it('does not count what is out of the view', () => {
            const ids = shownNodes(Covering, blocks(), { maxPoints: 1510, hidden: ['b3'] }).map(n => n.id);
            expect(ids).toEqual(expect.arrayContaining(['b0-0', 'b1-0', 'b2-0']));
            expect(ids).not.toContain('b3');
        });
    });

    it('replaces the test Giro3D runs, which leaves gaps and stops earlier at a higher ratio', () => {
        expect(typeof PointCloud.prototype.testNodeSSE).toBe('function');
        expect(FOVS.some(fov => spacingOnScreen(deepestShown(PointCloud, { fov }), fov) > 2)).toBe(true);
        expect(FOVS.some(fov => deepestShown(PointCloud, { ratio: 2, fov }) < deepestShown(PointCloud, { ratio: 1, fov }))).toBe(true);
    });
});
