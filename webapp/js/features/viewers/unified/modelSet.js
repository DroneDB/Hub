// @ts-check
/**
 * The 3D Tiles of a model in blocks (libs/modelSet.js) as one tileset, made in the browser: a root without content whose
 * children are the tilesets of the blocks, each an external tileset placed by its own root transform. Nothing is built
 * or stored for the whole model: a block that is built again, moved or removed is what the next opening shows.
 */

/** @typedef {number[]} Vec3 */

/** @param {number[]} m  a column-major 4x4 matrix @param {Vec3} p @returns {Vec3} */
const transformPoint = (m, [x, y, z]) => [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14]
];

/** @param {number[]} m @param {Vec3} v @returns {Vec3} */
const transformVector = (m, [x, y, z]) => [
    m[0] * x + m[4] * y + m[8] * z,
    m[1] * x + m[5] * y + m[9] * z,
    m[2] * x + m[6] * y + m[10] * z
];

const length = (/** @type {Vec3} */ v) => Math.hypot(v[0], v[1], v[2]);

/**
 * The bounding volume of the root of a block's tileset in the frame of the composed tileset (its root transform
 * applied), and the sphere around it.
 * @param {any} root  the root tile of the block's tileset
 * @returns {{ volume: { box?: number[], sphere?: number[] }, center: Vec3, radius: number }}
 */
function placedVolume(root) {
    const m = Array.isArray(root.transform) && root.transform.length === 16 ? root.transform : null;
    const bv = root.boundingVolume || {};
    if (Array.isArray(bv.box) && bv.box.length === 12) {
        const center = /** @type {Vec3} */ (bv.box.slice(0, 3));
        const axes = [bv.box.slice(3, 6), bv.box.slice(6, 9), bv.box.slice(9, 12)].map(a => /** @type {Vec3} */ (a));
        const c = m ? transformPoint(m, center) : center;
        const placedAxes = m ? axes.map(a => transformVector(m, a)) : axes;
        return {
            volume: { box: [...c, ...placedAxes.flat()] },
            center: c,
            radius: Math.hypot(...placedAxes.map(length))
        };
    }
    if (Array.isArray(bv.sphere) && bv.sphere.length === 4) {
        const center = /** @type {Vec3} */ (bv.sphere.slice(0, 3));
        const c = m ? transformPoint(m, center) : center;
        return { volume: { sphere: [...c, bv.sphere[3]] }, center: c, radius: bv.sphere[3] };
    }
    throw new Error('A block of the model has a tileset with a bounding volume the 3D viewer cannot combine (a region).');
}

/**
 * The box around the boxes of the roots in the frame they share (the same root transform), placed by it; null when they
 * do not share one or one is not a box aligned with that frame (as Obj2Tiles writes them).
 * @param {any[]} roots
 * @returns {{ box: number[] } | null}
 */
function sharedFrameBox(roots) {
    const m = roots[0].transform;
    const same = roots.every(r => Array.isArray(r.transform) && r.transform.length === 16 && r.transform.every((v, i) => v === m[i]));
    const aligned = roots.every(r => {
        const b = r.boundingVolume?.box;
        return Array.isArray(b) && b.length === 12 && b[4] === 0 && b[5] === 0 && b[6] === 0 && b[8] === 0 && b[9] === 0 && b[10] === 0;
    });
    if (!same || !aligned) return null;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const r of roots) {
        const b = r.boundingVolume.box;
        const half = [Math.abs(b[3]), Math.abs(b[7]), Math.abs(b[11])];
        for (let i = 0; i < 3; i++) {
            lo[i] = Math.min(lo[i], b[i] - half[i]);
            hi[i] = Math.max(hi[i], b[i] + half[i]);
        }
    }
    const c = /** @type {Vec3} */ ([0, 1, 2].map(i => (lo[i] + hi[i]) / 2));
    const axes = [[(hi[0] - lo[0]) / 2, 0, 0], [0, (hi[1] - lo[1]) / 2, 0], [0, 0, (hi[2] - lo[2]) / 2]].map(a => transformVector(m, /** @type {Vec3} */ (a)));
    return { box: [...transformPoint(m, c), ...axes.flat()] };
}

/**
 * One tileset of the blocks.
 * @param {Array<{ url: string, tileset: any }>} blocks  the absolute URL of each block's tileset.json and the tileset
 * @returns {any} the tileset JSON
 */
export function composeBlocksTileset(blocks) {
    if (!blocks.length) throw new Error('A model in blocks needs at least one block');
    const placed = blocks.map(b => ({ ...placedVolume(b.tileset.root), url: b.url, error: b.tileset.geometricError ?? b.tileset.root.geometricError ?? 0 }));
    // The sphere around the spheres of the blocks
    const center = /** @type {Vec3} */ ([0, 1, 2].map(i => placed.reduce((s, p) => s + p.center[i], 0) / placed.length));
    const radius = Math.max(...placed.map(p => length(/** @type {Vec3} */ ([0, 1, 2].map(i => p.center[i] - center[i]))) + p.radius));
    // The root has no content: an error as large as the model makes every view go down to the blocks
    const rootError = Math.max(radius, ...placed.map(p => p.error));
    return {
        asset: { version: '1.0' },
        geometricError: rootError,
        root: {
            // The box around the blocks when they share one frame (one metadata.xml places them all): the view of the
            // whole model is framed on it, as the view of one block is on its box
            boundingVolume: sharedFrameBox(blocks.map(b => b.tileset.root)) ?? { sphere: [...center, radius] },
            geometricError: rootError,
            refine: 'ADD',
            children: placed.map(p => ({ boundingVolume: p.volume, geometricError: p.error, content: { uri: p.url } }))
        }
    };
}
