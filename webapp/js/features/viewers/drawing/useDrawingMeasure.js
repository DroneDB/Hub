// @ts-check
/**
 * useDrawingMeasure - the measuring tools of the drawing viewer: Distance (a polyline, segment by segment) and Area (a
 * polygon, with its perimeter), in the units of the drawing, with snapping to the points of the drawing. The measurements are
 * painted on a 2D canvas over the view (libs/drawing/drawingPaint, also what an export paints), and live as long as the page:
 * they are never saved.
 *
 *   const measure = useDrawingMeasure({ drawing, overlay, units: () => 'm' });
 *   measure.start('distance');   // the clicks of the view add points; Enter, a double-click or finish() ends it; Esc or cancel() drops it
 *
 * The points are in the coordinates of the drawing (the scene of the viewer plus its origin), so the view can move under them:
 * the overlay is painted again on every change of the view.
 */
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue';
import { colorToken } from '@/libs/colorScheme';
import { isComplete, measureOf, measureSummary, withoutRepeats, withoutSecondClick } from '@/libs/drawing/drawingMeasure';
import { paintMeasurements } from '@/libs/drawing/drawingPaint';
import { snapPoint, snapSources } from '@/libs/drawing/drawingSnap';
import { viewOfCamera } from '@/libs/drawing/drawingView';

/** The yellow of the measurements of the other viewers (the token of the Hub's colours) */
const MEASURE_FALLBACK = '#ffcc33';
/** A press and a release this far apart, in CSS pixels, are a drag of the view, not a click */
const CLICK_TOLERANCE_PX = 4;

/**
 * @param {object} options
 * @param {ReturnType<typeof import('./useDrawingViewer').useDrawingViewer>} options.drawing
 * @param {import('vue').Ref<HTMLCanvasElement | null>} options.overlay  the 2D canvas over the view
 * @param {() => string} options.units  the name of the units of the drawing
 */
export function useDrawingMeasure({ drawing, overlay, units }) {
    /** The tool in use: KIND.DISTANCE, KIND.AREA, or null */
    const kind = ref(/** @type {string | null} */ (null));
    /** The measurements made: { kind, points } */
    const shapes = shallowRef(/** @type {import('@/libs/drawing/drawingPaint').Shape[]} */ ([]));
    /** The points of the one being made */
    const draft = shallowRef(/** @type {import('@/libs/drawing/drawingPaint').Point[]} */ ([]));
    const snapEnabled = ref(true);
    /** What the last measurement says, for a screen reader */
    const result = ref('');
    const count = computed(() => shapes.value.length);

    /** The point under the pointer: where a click would land, drawing coordinates, and whether that is a snap point */
    let hover = /** @type {{ x: number, y: number, snapped: boolean } | null} */ (null);
    let pointer = /** @type {{ x: number, y: number } | null} */ (null);
    let pressed = /** @type {{ x: number, y: number } | null} */ (null);
    let frame = 0;
    let colour = '';
    /** @type {Map<string, Float64Array> | null} */
    let sources = null;

    const hiddenLayers = () => new Set(drawing.layers.value.filter(layer => !layer.visible).map(layer => layer.name));

    /** Where the drawing has points to snap to: read once, from the parsed drawing the viewer keeps. */
    function snapSourcesOfDrawing() {
        sources ??= snapSources(drawing.viewer.value?.GetDxf());
        return sources;
    }

    /** @param {{ x: number, y: number }} scene  a point of the scene @returns {{ x: number, y: number }} */
    function toDrawing(scene) {
        const origin = /** @type {import('dxf-viewer').DxfViewer} */ (drawing.viewer.value).GetOrigin();
        return { x: scene.x + origin.x, y: scene.y + origin.y };
    }

    /** How much of the drawing a CSS pixel of the view covers, in its units. */
    function unitsPerPixel() {
        const made = /** @type {import('dxf-viewer').DxfViewer} */ (drawing.viewer.value);
        return viewOfCamera(made.GetCamera()).width / (made.GetCanvas().clientWidth || 1);
    }

    /** Where a point of the scene lands: on a point of the drawing within a few pixels when snapping is on. @param {{ x: number, y: number }} scene */
    function landing(scene) {
        return snapPoint(toDrawing(scene), {
            enabled: snapEnabled.value,
            sources: snapEnabled.value ? snapSourcesOfDrawing() : new Map(),
            unitsPerPixel: unitsPerPixel(),
            hidden: hiddenLayers()
        });
    }

    /** @returns {(point: { x: number, y: number }) => { x: number, y: number }} drawing coordinates to CSS pixels of the canvas */
    function projector() {
        const made = /** @type {import('dxf-viewer').DxfViewer} */ (drawing.viewer.value);
        const origin = made.GetOrigin();
        return point => made.SceneToCanvasCoord(point.x - origin.x, point.y - origin.y);
    }

    /** The measurement under way, with the pointer's point as its last. */
    function draftShape() {
        if (!kind.value) return null;
        const points = hover && draft.value.length ? [...draft.value, hover] : draft.value;
        return { kind: kind.value, points };
    }

    /** Paints on a canvas whose coordinates are CSS pixels. @param {CanvasRenderingContext2D} ctx @param {boolean} live  the pointer's marker and rubber band too */
    function paintOn(ctx, live) {
        if (!drawing.viewer.value) return;
        colour ||= colorToken('--ddb-measure-color', MEASURE_FALLBACK);
        const draftNow = live ? draftShape() : (kind.value && draft.value.length ? { kind: kind.value, points: draft.value } : null);
        paintMeasurements(ctx, {
            shapes: shapes.value,
            draft: draftNow,
            marker: live && hover?.snapped ? hover : null,
            project: projector(),
            units: units(),
            colour
        });
    }

    /** Paints the overlay: sized to the view and to the device, cleared, painted again. */
    function paint() {
        const canvas = overlay.value;
        const made = drawing.viewer.value;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !made || !ctx) return;
        const target = made.GetCanvas();
        const ratio = window.devicePixelRatio || 1;
        const width = Math.round(target.clientWidth * ratio);
        const height = Math.round(target.clientHeight * ratio);
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.clearRect(0, 0, target.clientWidth, target.clientHeight);
        if (shapes.value.length || draft.value.length || hover) paintOn(ctx, true);
    }

    /** What the pointer is over changes with the frames of the pointer, not with each event. */
    function schedulePaint() {
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            hover = kind.value && pointer && drawing.viewer.value ? landing(pointer) : null;
            paint();
        });
    }

    /**
     * Paints the measurements on the canvas of an export.
     * @param {CanvasRenderingContext2D} ctx
     * @param {number} scaleX  device pixels of the canvas in a CSS pixel of the view
     * @param {number} scaleY
     */
    function paintOnto(ctx, scaleX, scaleY) {
        ctx.save();
        ctx.scale(scaleX, scaleY);
        paintOn(ctx, false);
        ctx.restore();
    }

    /** Ends the measurement under way: it is kept when it has the points it needs, else dropped. */
    function finish() {
        const active = kind.value;
        const points = withoutRepeats(draft.value);
        if (active && isComplete(active, points)) {
            shapes.value = [...shapes.value, { kind: active, points }];
            result.value = measureSummary(measureOf(active, points), units());
        }
        end();
    }

    /** Drops the measurement under way. */
    function cancel() {
        end();
    }

    function end() {
        kind.value = null;
        draft.value = [];
        hover = null;
        schedulePaint();
    }

    /** Removes every measurement and the one under way; a drawing loaded after it has its own points to snap to. */
    function clear() {
        sources = null;
        shapes.value = [];
        result.value = '';
        end();
    }

    /**
     * Starts a measurement, or ends the one of the same kind that is under way (the button is a toggle).
     * @param {string} next  KIND.DISTANCE or KIND.AREA
     */
    function start(next) {
        const same = kind.value === next;
        if (kind.value) finish();
        if (same || !drawing.ready.value) return;
        kind.value = next;
        // The parsed drawing is read when the first measurement starts, not when the drawing opens
        if (snapEnabled.value) snapSourcesOfDrawing();
        schedulePaint();
    }

    /** @param {{ x: number, y: number }} scene  the clicked point of the scene */
    function addPoint(scene) {
        const { x, y } = landing(scene);
        draft.value = [...draft.value, { x, y }];
        schedulePaint();
    }

    function toggleSnap() {
        snapEnabled.value = !snapEnabled.value;
        hover = null;
        schedulePaint();
    }

    /**
     * Enter finishes and Esc cancels the measurement under way.
     * @param {KeyboardEvent} e
     * @returns {boolean} whether the key was the measurement's
     */
    function onKey(e) {
        if (!kind.value) return false;
        if (e.key === 'Escape') cancel();
        else if (e.key === 'Enter') finish();
        else return false;
        return true;
    }

    // The clicks and the pointer of the view. A press and a release that stay together are a click; the view's own drag pans.
    /** @param {{ detail: { domEvent: PointerEvent } }} e */
    function onPointerDown(e) {
        const dom = e.detail.domEvent;
        pressed = kind.value && dom.isPrimary && dom.button === 0 ? { x: dom.clientX, y: dom.clientY } : null;
    }

    /** @param {{ detail: { domEvent: PointerEvent, position: { x: number, y: number } } }} e */
    function onPointerUp(e) {
        const start = pressed;
        pressed = null;
        if (!start || !kind.value) return;
        const dom = e.detail.domEvent;
        if (Math.hypot(dom.clientX - start.x, dom.clientY - start.y) > CLICK_TOLERANCE_PX) return;
        addPoint(e.detail.position);
    }

    /** @param {{ detail: { position: { x: number, y: number } } }} e */
    function onPointerMove(e) {
        if (!kind.value) return;
        pointer = e.detail.position;
        schedulePaint();
    }

    /** The viewer changed: the measurements are painted where the drawing now is, at once, so they do not trail it. */
    function onViewChanged() {
        paint();
    }

    // The two clicks of a double-click have added a point each: the second, if it is within a click of the first, is not a corner
    function onDoubleClick() {
        if (!kind.value) return;
        draft.value = withoutSecondClick(draft.value, CLICK_TOLERANCE_PX * unitsPerPixel());
        finish();
    }

    watch(drawing.viewer, (made, _, onCleanup) => {
        if (!made) return;
        const canvas = made.GetCanvas();
        made.Subscribe('viewChanged', onViewChanged);
        made.Subscribe('resized', onViewChanged);
        made.Subscribe('pointerdown', onPointerDown);
        made.Subscribe('pointerup', onPointerUp);
        made.Subscribe('pointermove', onPointerMove);
        canvas.addEventListener('dblclick', onDoubleClick);
        onCleanup(() => {
            canvas.removeEventListener('dblclick', onDoubleClick);
            if (!made.HasRenderer()) return;
            made.Unsubscribe('viewChanged', onViewChanged);
            made.Unsubscribe('resized', onViewChanged);
            made.Unsubscribe('pointerdown', onPointerDown);
            made.Unsubscribe('pointerup', onPointerUp);
            made.Unsubscribe('pointermove', onPointerMove);
        });
    }, { immediate: true });

    onScopeDispose(() => {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
    });

    return { kind, count, snapEnabled, result, start, finish, cancel, clear, toggleSnap, onKey, paintOnto, paint };
}
