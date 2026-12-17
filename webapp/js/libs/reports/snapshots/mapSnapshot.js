// @ts-check
/**
 * The image of a map snapshot block of the report model: the cover view's visible layers (in their order, with their
 * opacity and parameters) on the basemap, the items with their callouts, the attribution of the basemap and, when the
 * block has one, the legend.
 *
 * A basemap whose provider does not allow its tiles to be exported (a tile that does not load with CORS, or a canvas the
 * browser calls tainted) does not fail the snapshot: it is drawn again without the basemap and says so in its note.
 */
import { resolveCoverLayers } from '@/libs/reports/snapshots/coverLayers';
import { olEngine } from '@/libs/reports/snapshots/olEngine';
import { drawAttribution, drawLegend } from '@/libs/reports/snapshots/snapshotOverlays';
import { canvasToBlob, isTaintedCanvasError } from '@/libs/reports/snapshots/canvasImage';
import { throwIfAborted } from '@/libs/reports/snapshots/renderQueue';

/** What the note says when the basemap is left out. */
export const BASEMAP_NOT_SHOWN = 'Basemap not shown: provider does not allow export';

/** The size of a snapshot (1600 x 1000 is the size the render time is measured at). */
export const SNAPSHOT_SIZE = Object.freeze({ width: 1600, height: 1000 });

/** The basemap could not be exported: draw again without it. */
class BasemapNotExportable extends Error {}

/**
 * @param {any} block
 * @param {{ width: number, height: number }} size
 * @param {any[]} rasters
 * @param {boolean} withBasemap
 * @returns {import('./olEngine').SnapshotPlan}
 */
function planOf(block, { width, height }, rasters, withBasemap) {
    return {
        width, height,
        frame: Array.isArray(block.frame) ? block.frame : null,
        view: block.view ?? null,
        rasters,
        basemap: withBasemap ? { name: block.basemap ?? null } : null,
        // A non-georeferenced item has no geometry and is never drawn
        items: (block.items || []).filter((/** @type {any} */ i) => i && i.geometry),
        itemId: block.kind === 'item' ? block.itemId ?? null : null
    };
}

/**
 * One drawing of the plan, to an image.
 * @param {import('./olEngine').SnapshotPlan} plan
 * @param {DrawOptions} options
 * @returns {Promise<Blob>}
 */
async function drawOnce(plan, { engine, signal, drawOptions, deadline, paint, encoding }) {
    // With a deadline, each drawing has what is left of it
    const timeout = deadline === undefined ? {} : { timeoutMs: Math.max(0, deadline - Date.now()) };
    const drawn = await engine.draw(plan, { signal, ...drawOptions, ...timeout });
    try {
        if (plan.basemap && drawn.basemapFailed) throw new BasemapNotExportable('A tile of the basemap did not load');
        const ctx = drawn.canvas.getContext('2d');
        if (ctx) paint(ctx, drawn, plan);
        try {
            return await canvasToBlob(drawn.canvas, encoding);
        } catch (e) {
            // A tile that was fetched without CORS taints the canvas: the browser refuses to read it back
            if (plan.basemap && isTaintedCanvasError(e)) throw new BasemapNotExportable('The canvas is tainted');
            throw e;
        }
    } finally {
        drawn.dispose();
    }
}

/**
 * @typedef {object} DrawOptions
 * @property {{ draw: Function }} engine  what draws a plan (OpenLayers; a test gives a fake one)
 * @property {AbortSignal} [signal]
 * @property {Record<string, any>} [drawOptions]  more options of the engine (the pixel ratio of an image)
 * @property {number} [deadline]  when the drawing must be done (Date.now() time), for both drawings together: the one
 *   without the basemap has the time the first left (else each drawing has the engine's own timeout)
 * @property {(ctx: CanvasRenderingContext2D, drawn: any, plan: import('./olEngine').SnapshotPlan) => void} paint  what is drawn over the map
 * @property {{ type?: string, quality?: number }} [encoding]  the image format (the snapshot's default when not given)
 */

/**
 * Draws a plan with its basemap and, when the provider does not allow the basemap to be exported, again without it.
 * Every renderer of an image of a map (the report's snapshot, the image the user saves) goes through this.
 * @param {(withBasemap: boolean) => import('./olEngine').SnapshotPlan} planFor  the plan, with or without the basemap
 * @param {DrawOptions} options
 * @returns {Promise<{ image: Blob, note: string | null }>}
 */
export async function drawWithBasemapFallback(planFor, options) {
    throwIfAborted(options.signal);
    try {
        return { image: await drawOnce(planFor(true), options), note: null };
    } catch (e) {
        if (!(e instanceof BasemapNotExportable)) throw e;
    }
    throwIfAborted(options.signal);
    return { image: await drawOnce(planFor(false), options), note: BASEMAP_NOT_SHOWN };
}

/**
 * Renders a map snapshot block.
 * @param {any} block  a `mapSnapshot` block of the report model
 * @param {{ dataset: any, width?: number, height?: number, signal?: AbortSignal, engine?: { draw: Function } }} options
 *   `engine`: what draws a plan (OpenLayers; a test gives a fake one)
 * @returns {Promise<{ image: Blob, width: number, height: number, note: string | null }>}
 */
export async function renderMapSnapshot(block, { dataset, width = SNAPSHOT_SIZE.width, height = SNAPSHOT_SIZE.height, signal, engine = olEngine } = /** @type {any} */ ({})) {
    throwIfAborted(signal);
    const size = { width, height };
    // A deleted cover view has no layers (the model gives none): the items are on the basemap only
    const rasters = await resolveCoverLayers(dataset, block.coverDeleted ? [] : block.layers || []);
    const paint = (/** @type {CanvasRenderingContext2D} */ ctx, /** @type {any} */ drawn, /** @type {import('./olEngine').SnapshotPlan} */ plan) => {
        if (plan.basemap) drawAttribution(ctx, drawn.attribution, plan.width, plan.height);
        drawLegend(ctx, block.legend || [], plan.width);
    };
    const { image, note } = await drawWithBasemapFallback(withBasemap => planOf(block, size, rasters, withBasemap), { engine, signal, paint });
    return { image, ...size, note };
}
