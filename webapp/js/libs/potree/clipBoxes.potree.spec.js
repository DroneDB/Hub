/**
 * The clip boxes the export sends, with the real Potree: the numbers are in the coordinates of the COPC, they select the points
 * the point shader keeps, and the clip method that is read is the one the Clipping section of the menu sets.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { loadPotree } from './potreeLibs.fixtures';
import { clipBoxParams, clipMatchOf } from './potreeTools';

// The labels of a volume and the colour ramps of a point cloud draw on a 2D context that takes everything and draws nothing
const context2d = new Proxy({}, {
    get: (target, key) => {
        if (key in target) return target[key];
        if (key === 'measureText') return () => ({ width: 40 });
        if (key === 'createLinearGradient') return () => ({ addColorStop() {} });
        if (key === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
        return () => {};
    },
    set: (target, key, value) => { target[key] = value; return true; }
});

beforeAll(() => {
    loadPotree({ copc: true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => context2d);
});

// A box of 44 x 38 x 16 turned about all three axes, at a UTM position
const rotatedBox = () => {
    const { Potree } = globalThis;
    const box = new Potree.BoxVolume({ clip: true });
    box.position.set(576710.5, 5188177.25, 162.07);
    box.scale.set(44, 38, 16);
    box.rotation.set(0.3, -0.2, 0.9);
    box.updateMatrixWorld();
    return box;
};

describe('a clip box of the real Potree', () => {
    it('is in the coordinates of the COPC: the point cloud of a COPC has no offset, so its matrix is the identity', () => {
        const { Potree } = globalThis;
        const copc = { header: { min: [0, 0, 0], max: [10, 10, 10] }, info: { cube: [0, 0, 0, 10, 10, 10], spacing: 1, rootHierarchyPage: {} }, wkt: null };
        const pointcloud = new Potree.PointCloudOctree(new Potree.PointCloudCopcGeometry(() => {}, copc));
        pointcloud.updateMatrixWorld(true);
        expect(pointcloud.matrixWorld.elements).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    });

    it('selects, by the rule of the file, the points the shader keeps: each coordinate of the unit cube of the box from -0.5 to 0.5', () => {
        const { THREE } = globalThis;
        const box = rotatedBox();
        const { center, axes } = clipBoxParams(box);
        const toBox = box.matrixWorld.clone().invert();
        const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        const insideByFile = p => axes.every(a => Math.abs(dot([p[0] - center[0], p[1] - center[1], p[2] - center[2]], a)) <= dot(a, a) / 2);
        const insideByShader = p => {
            const local = new THREE.Vector3(...p).applyMatrix4(toBox);
            return [local.x, local.y, local.z].every(c => c >= -0.5 && c <= 0.5);
        };

        // Points around the box, on a grid that crosses its faces; a point on a face may fall on either side of it in two
        // different roundings (the shader works in single precision, the file in double), so those are left out
        const near = p => {
            const local = new THREE.Vector3(...p).applyMatrix4(toBox);
            return [local.x, local.y, local.z].some(c => Math.abs(Math.abs(c) - 0.5) < 1e-5);
        };
        let inside = 0;
        let compared = 0;
        for (let i = -30; i <= 30; i++) {
            for (let j = -30; j <= 30; j++) {
                for (let k = -10; k <= 10; k++) {
                    const p = [center[0] + i * 1.7, center[1] + j * 1.3, center[2] + k * 1.1];
                    if (near(p)) continue;
                    compared++;
                    expect(insideByFile(p), `point ${p}`).toBe(insideByShader(p));
                    if (insideByFile(p)) inside++;
                }
            }
        }
        expect(compared).toBeGreaterThan(30000);
        expect(inside).toBeGreaterThan(1000);
        expect(inside).toBeLessThan(compared);
    });

    it('reads the clip method the menu sets: the viewer holds it, and Inside all is `all`', () => {
        const { Potree } = globalThis;
        const viewer = { clipMethod: Potree.ClipMethod.INSIDE_ANY, dispatchEvent: vi.fn() };
        expect(clipMatchOf(viewer)).toBe('any');
        // The Clipping section calls viewer.setClipMethod, which sets the property and tells it changed
        Potree.Viewer.prototype.setClipMethod.call(viewer, Potree.ClipMethod.INSIDE_ALL);
        expect(clipMatchOf(viewer)).toBe('all');
        Potree.Viewer.prototype.setClipMethod.call(viewer, Potree.ClipMethod.INSIDE_ANY);
        expect(clipMatchOf(viewer)).toBe('any');
    });
});
