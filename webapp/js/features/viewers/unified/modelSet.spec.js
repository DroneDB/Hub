/**
 * The 3D Tiles of a model in blocks as one tileset made in the browser: a root without content over the tileset of each
 * block, placed by its own root transform, and framed on the box of the blocks when they share one frame.
 */
import { describe, it, expect } from 'vitest';
import { composeBlocksTileset } from './modelSet';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
// A shift of the frame by (1000, 2000, 300), as a root transform to Earth-centred coordinates places a block
const SHIFT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1000, 2000, 300, 1];
/** An axis-aligned box: its centre and half sizes */
const box = ([x, y, z], [hx, hy, hz]) => [x, y, z, hx, 0, 0, 0, hy, 0, 0, 0, hz];
const block = (url, root, geometricError = 50) => ({ url, tileset: { geometricError, root: { geometricError, ...root } } });

describe('composeBlocksTileset', () => {
    it('makes each block an external child placed by its root transform, under a root without content that refines by adding', () => {
        const t = composeBlocksTileset([
            block('https://h/b0/tileset.json', { transform: SHIFT, boundingVolume: { box: box([-100, 0, 10], [100, 50, 10]) } }, 40),
            block('https://h/b1/tileset.json', { transform: SHIFT, boundingVolume: { box: box([60, 20, 0], [60, 30, 20]) } }, 70)
        ]);
        expect(t.root.content).toBeUndefined();
        expect(t.root.refine).toBe('ADD');
        expect(t.root.children).toEqual([
            { boundingVolume: { box: box([900, 2000, 310], [100, 50, 10]) }, geometricError: 40, content: { uri: 'https://h/b0/tileset.json' } },
            { boundingVolume: { box: box([1060, 2020, 300], [60, 30, 20]) }, geometricError: 70, content: { uri: 'https://h/b1/tileset.json' } }
        ]);
        // Blocks of one frame: the root is the box around theirs, placed by that frame
        expect(t.root.boundingVolume).toEqual({ box: box([960, 2000, 300], [160, 50, 20]) });
        // As large as the model at least, so every view goes down to the blocks
        expect(t.root.geometricError).toBeGreaterThanOrEqual(160);
        expect(t.geometricError).toBe(t.root.geometricError);
    });

    it('bounds blocks of different frames, or with a sphere, by the sphere around them', () => {
        for (const second of [
            { transform: IDENTITY, boundingVolume: { box: box([0, 0, 0], [10, 10, 10]) } },
            { transform: SHIFT, boundingVolume: { sphere: [0, 0, 0, 10] } }
        ]) {
            const t = composeBlocksTileset([block('a', { transform: SHIFT, boundingVolume: { box: box([0, 0, 0], [10, 10, 10]) } }), block('b', second)]);
            expect(Object.keys(t.root.boundingVolume)).toEqual(['sphere']);
            const [x, y, z, r] = t.root.boundingVolume.sphere;
            // It holds the centre of each block
            for (const c of t.root.children.map(ch => (ch.boundingVolume.box || ch.boundingVolume.sphere).slice(0, 3))) {
                expect(Math.hypot(c[0] - x, c[1] - y, c[2] - z)).toBeLessThanOrEqual(r);
            }
        }
    });

    it('refuses a block bounded by a region, and no blocks', () => {
        expect(() => composeBlocksTileset([block('a', { boundingVolume: { region: [0, 0, 1, 1, 0, 10] } })])).toThrow(/region/);
        expect(() => composeBlocksTileset([])).toThrow();
    });
});
