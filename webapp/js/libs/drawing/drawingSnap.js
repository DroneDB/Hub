// @ts-check
/**
 * The points a measurement snaps to: the end points of the LINEs, the vertices of the LWPOLYLINEs and POLYLINEs and the
 * centres of the CIRCLEs and ARCs of the parsed drawing (what dxf-viewer keeps with `retainParsedDxf`), in the
 * coordinates of the drawing, grouped by layer so that the points of a layer the user hid are not offered. A block
 * (INSERT) is followed with its insertion point, scale and rotation, to a depth that stops a block that contains itself;
 * the arrays of an INSERT (rows and columns) give their first instance, and the extrusion direction of an entity (a
 * drawing seen from below) is not applied, as the points of a drawing that is measured in plan are not mirrored.
 */

/** @typedef {{ x: number, y: number }} Point */

/** A click this near a point, in CSS pixels, is on it. */
export const SNAP_RADIUS_PX = 8;

/** Blocks inside blocks, followed to this depth. */
const MAX_BLOCK_DEPTH = 4;

/** The most points kept: a drawing of many millions of vertices snaps to the first of them, not to none. */
export const MAX_SNAP_POINTS = 4_000_000;

/** The layer of an entity that names none (an INSERT's own too: the library puts it on layer 0). */
const DEFAULT_LAYER = '0';

/**
 * @typedef {object} Transform  x' = a x + c y + e, y' = b x + d y + f
 * @property {number} a @property {number} b @property {number} c @property {number} d @property {number} e @property {number} f
 */

/** @type {Transform} */
const IDENTITY = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

/**
 * The transform of the entities of a block placed by an INSERT, followed by the transform of the place it is in.
 * @param {any} insert  the parsed INSERT
 * @param {{ position?: Point } | undefined} block  the block definition (its base point)
 * @param {Transform} parent
 * @returns {Transform}
 */
function insertTransform(insert, block, parent) {
    // As the library reads an INSERT: a scale that is missing or zero is 1
    const sx = insert.xScale || 1;
    const sy = insert.yScale || 1;
    const angle = (insert.rotation || 0) * Math.PI / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const base = { x: block?.position?.x ?? 0, y: block?.position?.y ?? 0 };
    const at = { x: insert.position?.x ?? 0, y: insert.position?.y ?? 0 };
    // block point -> (point - base) scaled and turned -> placed at the insertion point
    const a = cos * sx;
    const b = sin * sx;
    const c = -sin * sy;
    const d = cos * sy;
    const child = { a, b, c, d, e: at.x - (a * base.x + c * base.y), f: at.y - (b * base.x + d * base.y) };
    // then the place the INSERT itself is in
    return {
        a: parent.a * child.a + parent.c * child.b,
        b: parent.b * child.a + parent.d * child.b,
        c: parent.a * child.c + parent.c * child.d,
        d: parent.b * child.c + parent.d * child.d,
        e: parent.a * child.e + parent.c * child.f + parent.e,
        f: parent.b * child.e + parent.d * child.f + parent.f
    };
}

/**
 * The snap points of a parsed drawing.
 * @param {{ entities?: any[], blocks?: Record<string, any> } | null | undefined} dxf  `viewer.GetDxf()`
 * @returns {Map<string, Float64Array>}  per layer: x and y of each point, one after the other
 */
export function snapSources(dxf) {
    /** @type {Map<string, number[]>} */
    const layers = new Map();
    let count = 0;

    /** @param {string} layer @param {Transform} t @param {any} point */
    function add(layer, t, point) {
        if (count >= MAX_SNAP_POINTS || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
        let list = layers.get(layer);
        if (!list) layers.set(layer, list = []);
        list.push(t.a * point.x + t.c * point.y + t.e, t.b * point.x + t.d * point.y + t.f);
        count++;
    }

    /** @param {any[] | undefined} entities @param {Transform} t @param {string | null} insertLayer @param {number} depth */
    function walk(entities, t, insertLayer, depth) {
        for (const entity of entities ?? []) {
            // The library draws every entity of a block, flattened or instanced, on the layer of the outermost INSERT, whatever
            // layer the entity has in the block definition
            const layer = insertLayer ?? entity.layer ?? DEFAULT_LAYER;
            switch (entity.type) {
                case 'LINE':
                case 'LWPOLYLINE':
                case 'POLYLINE':
                    for (const vertex of entity.vertices ?? []) add(layer, t, vertex);
                    break;
                case 'CIRCLE':
                case 'ARC':
                    add(layer, t, entity.center);
                    break;
                case 'INSERT': {
                    const block = depth < MAX_BLOCK_DEPTH ? dxf?.blocks?.[entity.name] : undefined;
                    if (block) walk(block.entities, insertTransform(entity, block, t), insertLayer ?? entity.layer ?? DEFAULT_LAYER, depth + 1);
                    break;
                }
                default:
                    break;
            }
        }
    }

    walk(dxf?.entities, IDENTITY, null, 0);
    return new Map(Array.from(layers, ([layer, list]) => [layer, Float64Array.from(list)]));
}

/**
 * The snap point nearest to `point` within `maxDistance` (drawing units), or null.
 * @param {Map<string, Float64Array>} sources
 * @param {Point} point
 * @param {number} maxDistance
 * @param {ReadonlySet<string>} [hidden]  the layers that are not shown
 * @returns {Point | null}
 */
export function nearestSnap(sources, point, maxDistance, hidden) {
    let best = null;
    let bestSquared = maxDistance * maxDistance;
    for (const [layer, xy] of sources) {
        if (hidden?.has(layer)) continue;
        for (let i = 0; i < xy.length; i += 2) {
            const dx = xy[i] - point.x;
            if (dx > maxDistance || dx < -maxDistance) continue;
            const dy = xy[i + 1] - point.y;
            const squared = dx * dx + dy * dy;
            if (squared <= bestSquared) {
                bestSquared = squared;
                best = { x: xy[i], y: xy[i + 1] };
            }
        }
    }
    return best;
}

/**
 * Where a click lands: on the nearest snap point within `SNAP_RADIUS_PX` when snapping is on, else where it is.
 * @param {Point} click  drawing coordinates
 * @param {object} options
 * @param {boolean} options.enabled  the snap toggle
 * @param {Map<string, Float64Array>} options.sources
 * @param {number} options.unitsPerPixel  drawing units in a CSS pixel of the view
 * @param {ReadonlySet<string>} [options.hidden]
 * @returns {{ x: number, y: number, snapped: boolean }}
 */
export function snapPoint(click, { enabled, sources, unitsPerPixel, hidden }) {
    const found = enabled ? nearestSnap(sources, click, SNAP_RADIUS_PX * unitsPerPixel, hidden) : null;
    return found ? { ...found, snapped: true } : { x: click.x, y: click.y, snapped: false };
}
