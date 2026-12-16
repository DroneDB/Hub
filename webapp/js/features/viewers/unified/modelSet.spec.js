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
    it('puts the tiles of each block, with their own root transform, under a root without content that refines by adding', () => {
        const b0 = block('https://h/b0/tileset.json', {
            transform: SHIFT, refine: 'REPLACE', boundingVolume: { box: box([-100, 0, 10], [100, 50, 10]) },
            children: [{ geometricError: 0, boundingVolume: { box: box([-100, 0, 10], [100, 50, 10]) }, content: { uri: 'LOD-0/a.b3dm' } }]
        }, 40);
        const b1 = block('https://h/b1/tileset.json', { transform: SHIFT, boundingVolume: { box: box([60, 20, 0], [60, 30, 20]) }, content: { uri: '/abs/b.b3dm' } }, 70);
        const t = composeBlocksTileset([b0, b1]);
        expect(t.root.content).toBeUndefined();
        expect(t.root.refine).toBe('ADD');
        // The blocks' own tiles, not links to their tileset.json: with links the 3D Tiles renderer drew nothing of the model
        // once the camera came close
        expect(t.root.children.map(c => c.transform)).toEqual([SHIFT, SHIFT]);
        expect(t.root.children[0].refine).toBe('REPLACE');
        expect(t.root.children[0].children[0].content.uri).toBe('https://h/b0/LOD-0/a.b3dm');
        expect(t.root.children[1].content.uri).toBe('https://h/abs/b.b3dm');
        // The block tilesets read are not changed
        expect(b0.tileset.root.children[0].content.uri).toBe('LOD-0/a.b3dm');
        // Blocks of one frame: the root is the box around theirs, placed by that frame
        expect(t.root.boundingVolume).toEqual({ box: box([960, 2000, 300], [160, 50, 20]) });
        // As large as the model at least, so every view goes down to the blocks
        expect(t.root.geometricError).toBeGreaterThanOrEqual(160);
        expect(t.geometricError).toBe(t.root.geometricError);
    });

    it('bounds blocks of different frames, or with a sphere, by the sphere around them', () => {
        for (const [second, centre] of [
            [{ transform: IDENTITY, boundingVolume: { box: box([0, 0, 0], [10, 10, 10]) } }, [0, 0, 0]],
            [{ transform: SHIFT, boundingVolume: { sphere: [0, 0, 0, 10] } }, [1000, 2000, 300]]
        ]) {
            const t = composeBlocksTileset([block('a', { transform: SHIFT, boundingVolume: { box: box([0, 0, 0], [10, 10, 10]) } }), block('b', second)]);
            expect(Object.keys(t.root.boundingVolume)).toEqual(['sphere']);
            const [x, y, z, r] = t.root.boundingVolume.sphere;
            // It holds the centre of each block, where its transform places it
            for (const c of [[1000, 2000, 300], centre]) expect(Math.hypot(c[0] - x, c[1] - y, c[2] - z)).toBeLessThanOrEqual(r);
        }
    });

    it('refuses a block bounded by a region, and no blocks', () => {
        expect(() => composeBlocksTileset([block('a', { boundingVolume: { region: [0, 0, 1, 1, 0, 10] } })])).toThrow(/region/);
        expect(() => composeBlocksTileset([])).toThrow();
    });
});
