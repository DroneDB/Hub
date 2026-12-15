// @ts-check
/**
 * useDrawingViewer - the dxf-viewer instance of the drawing viewer, from its canvas to its disposal: it makes the viewer in a
 * container, loads a drawing in a Web Worker with the bundled font, and gives what the page shows of it (the loading phase,
 * the layers, the cursor position) as refs. It owns the view (fit, zoom, pan) and the WebGL context, which it gives back
 * when the page goes: ten visits to a drawing must not use up the browser's contexts.
 *
 *   const drawing = useDrawingViewer({ container, background: () => 'dark' });
 *   drawing.create();                          // throws when there is no WebGL
 *   await drawing.load(blob);                  // the drawing as UTF-8 (libs/drawing/drawingDownload)
 *
 * What a tool on top of the viewer (measuring, export) reads, once `ready`: `viewer` is the DxfViewer (CanvasToSceneCoord,
 * SceneToCanvasCoord, GetOrigin, GetCamera, GetCanvas, Subscribe('viewChanged')), `viewer.value.GetDxf()` is the parsed
 * drawing when the composable was asked to keep it (`retainParsedDxf`), and the canvas is `viewer.value.GetCanvas()`; the
 * drawing is rendered into it by dxf-viewer on every change, and `viewer.value.Render()` draws it once more before a
 * capture of the canvas.
 */
import { nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue';
import { DxfViewer } from 'dxf-viewer';
import { watchContextLoss } from '@/libs/webglContext';
import { tokenHex } from '@/libs/colorScheme';
import { layerRows } from '@/libs/drawing/drawingLayers';
import { phaseOfViewer } from '@/libs/drawing/drawingMessages';
import { coordinateDigits, viewAfterKey, viewOfCamera } from '@/libs/drawing/drawingView';

/** The fill behind a drawing, by the choice of the preference: dark is the dark of the other viewers, light is paper white. */
function clearColorOf(background) {
    return background === 'light' ? tokenHex('--ddb-paper') || 0xffffff : tokenHex('--ddb-viewer-canvas-bg');
}

/** The font of the drawing's texts: Noto Sans Regular, a file of the Hub's own origin (webpack emits it, hashed) */
const FONT_URL = new URL('../../../../fonts/noto-sans/NotoSans-Regular.ttf', import.meta.url).href;

/** The worker is a chunk of its own: the page does not load it, and the library runs in it. */
const startWorker = () => new Worker(new URL('./drawingWorker.js', import.meta.url), { name: 'drawing-worker' });

/**
 * @param {object} options
 * @param {import('vue').Ref<HTMLElement | null>} options.container  the element the canvas is made in (it needs a size)
 * @param {() => string} options.background  the background in force ('dark' | 'light'); the drawing follows it
 * @param {boolean} [options.retainParsedDxf]  keep the parsed drawing in the viewer (`GetDxf()`): a tool that snaps to the
 *   vertices needs it, and it takes a lot of memory and a copy of the drawing from the worker, so the viewer does not ask
 *   for it by default
 * @param {(message: string) => void} [options.onContextLost]  the browser took the WebGL context away
 * @param {() => void} [options.onContextRestored]
 */
export function useDrawingViewer({ container, background, retainParsedDxf = false, onContextLost, onContextRestored }) {
    /** @type {import('vue').ShallowRef<import('dxf-viewer').DxfViewer | null>} */
    const viewer = shallowRef(null);
    const ready = ref(false);
    /** The phase of the load under way: { phase, done, total }, or null. */
    const phase = ref(/** @type {{ phase: string, done: number, total: number | null } | null} */ (null));
    const layers = ref(/** @type {import('@/libs/drawing/drawingLayers').LayerRow[]} */ ([]));
    /** The cursor over the drawing, in the units of the drawing: { x, y, digits }, or null before it moves. */
    const cursor = ref(/** @type {{ x: number, y: number, digits: number } | null} */ (null));
    /** @type {{ stop: () => void } | null} */
    let contextWatch = null;
    let blobUrl = '';
    let frame = 0;
    let moved = /** @type {{ x: number, y: number, digits: number } | null} */ (null);
    let disposed = false;

    /** Makes the viewer. Throws an Error that says why when the browser has no WebGL. */
    function create() {
        const made = new DxfViewer(/** @type {HTMLElement} */ (container.value), {
            autoResize: true,
            // White and black entities take the foreground colour of the background
            blackWhiteInversion: true,
            retainParsedDxf,
            pointerMoveEvent: true
        });
        if (!made.HasRenderer()) throw new Error('this browser or device does not support WebGL, which the drawing viewer needs');
        made.SetClearColor(clearColorOf(background()));
        made.Subscribe('pointermove', onPointerMove);
        contextWatch = watchContextLoss(made.GetCanvas(), {
            onLost: () => onContextLost?.('The browser took the graphics of this page away. Reload the page to see the drawing.'),
            onRestored: () => {
                made.Render();
                onContextRestored?.();
            }
        });
        viewer.value = made;
    }

    /**
     * The phase the loading indicator shows (the download is the page's, the others are the library's).
     * @param {string | null} name
     * @param {number} [done]
     * @param {number | null} [total]
     */
    function setPhase(name, done = 0, total = null) {
        phase.value = name ? { phase: name, done, total } : null;
    }

    /**
     * Loads the drawing in the worker and fits it to the canvas. Rejects with the library's reason when the file is not a
     * DXF it can read, or has nothing to draw.
     * @param {Blob} blob  the drawing as UTF-8
     */
    async function load(blob) {
        const made = viewer.value;
        if (!made) return;
        blobUrl = URL.createObjectURL(blob);
        setPhase('parse');
        try {
            await made.Load({
                url: blobUrl,
                fonts: [FONT_URL],
                workerFactory: startWorker,
                progressCbk: (name, done, total) => {
                    const known = phaseOfViewer(name);
                    if (known) setPhase(known, done, total);
                }
            });
        } finally {
            setPhase(null);
            URL.revokeObjectURL(blobUrl);
            blobUrl = '';
        }
        if (disposed) return;
        if (!made.GetBounds()) throw new Error('it has nothing to draw');
        layers.value = layerRows(made.GetLayers(true));
        ready.value = true;
    }

    /** Fits the whole drawing to the canvas. */
    function fit() {
        const made = viewer.value;
        const bounds = made?.GetBounds();
        if (!made || !bounds) return;
        const origin = made.GetOrigin();
        made.FitView(bounds.minX - origin.x, bounds.maxX - origin.x, bounds.minY - origin.y, bounds.maxY - origin.y);
        made.Render();
    }

    /**
     * Fits the whole drawing once the page has laid out around the canvas. The loading row that stood over the view goes when
     * the load ends and the canvas grows; the viewer learns its new size from a ResizeObserver, in the frame that lays the
     * page out, and keeps the part of the drawing in view, not the fit. A fit after the second frame is the first view of
     * the drawing, framed to the canvas as it stays.
     */
    async function fitWhenSettled() {
        const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
        await nextTick();
        await nextFrame();
        await nextFrame();
        if (!disposed) fit();
    }

    /**
     * Moves the view for a key of the keyboard (+ - and the arrows).
     * @param {string} key  `KeyboardEvent.key`
     * @returns {boolean} whether the key moved the view
     */
    function moveByKey(key) {
        const made = viewer.value;
        if (!made || !ready.value) return false;
        const view = viewAfterKey(viewOfCamera(made.GetCamera()), key);
        if (!view) return false;
        // Only x and y of the centre are read: a plain point does, and the library's Vector3 is its own copy of three.js
        made.SetView(/** @type {any} */ ({ x: view.x, y: view.y, z: 0 }), view.width);
        made.Render();
        return true;
    }

    /**
     * @param {string} name  the layer as the drawing spells it
     * @param {boolean} visible
     */
    function showLayer(name, visible) {
        viewer.value?.ShowLayer(name, visible);
        layers.value = layers.value.map(row => (row.name === name ? { ...row, visible } : row));
    }

    /** @param {{ detail: { position: { x: number, y: number } } }} event  dxf-viewer's "pointermove" */
    function onPointerMove(event) {
        const made = viewer.value;
        if (!made) return;
        const origin = made.GetOrigin();
        const view = viewOfCamera(made.GetCamera());
        const width = made.GetCanvas().clientWidth || 1;
        moved = {
            x: event.detail.position.x + origin.x,
            y: event.detail.position.y + origin.y,
            digits: coordinateDigits(view.width / width)
        };
        // One update for the frames of the pointer, not one for each event
        if (!frame) {
            frame = requestAnimationFrame(() => {
                frame = 0;
                cursor.value = moved;
            });
        }
    }

    // The preference changes while the drawing is open (the settings, another tab): the drawing follows
    watch(() => background(), value => {
        if (viewer.value) viewer.value.SetClearColor(clearColorOf(value));
    });

    /** Stops the worker, frees the drawing and gives the WebGL context back. Safe to call twice. */
    function dispose() {
        disposed = true;
        ready.value = false;
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        contextWatch?.stop();
        contextWatch = null;
        if (blobUrl) URL.revokeObjectURL(blobUrl);
        blobUrl = '';
        const made = viewer.value;
        viewer.value = null;
        if (!made) return;
        const renderer = made.GetRenderer();
        const canvas = made.GetCanvas();
        if (made.HasRenderer()) made.Unsubscribe('pointermove', onPointerMove);
        // Clears the scene and ends the worker of a load under way
        made.Destroy();
        // dispose() frees the objects of the renderer, not its context: the browser keeps about sixteen
        renderer?.forceContextLoss();
        canvas?.remove();
    }

    onScopeDispose(dispose);

    return { viewer, ready, phase, layers, cursor, create, load, fit, fitWhenSettled, moveByKey, showLayer, setPhase, dispose };
}
