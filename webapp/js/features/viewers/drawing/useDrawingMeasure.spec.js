/**
 * The measuring tools of the drawing viewer, as a user drives them: clicks on the view, Enter, Esc, a double-click, the
 * snap toggle and Clear.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { effectScope, ref, shallowRef } from 'vue';
import { useDrawingMeasure } from './useDrawingMeasure';
import { KIND } from '@/libs/drawing/drawingMeasure';

const p = (x, y) => ({ x, y });

/** The part of dxf-viewer the tools use: a 100 x 80 unit view on a 1000 x 800 px canvas, so a pixel is 0.1 units */
function fakeViewer(dxf) {
    const handlers = new Map();
    const canvas = document.createElement('canvas');
    Object.defineProperty(canvas, 'clientWidth', { value: 1000 });
    Object.defineProperty(canvas, 'clientHeight', { value: 800 });
    return {
        canvas,
        handlers,
        HasRenderer: () => true,
        GetCanvas: () => canvas,
        GetDxf: () => dxf,
        GetOrigin: () => p(0, 0),
        GetCamera: () => ({ left: -50, right: 50, top: 40, bottom: -40, zoom: 1, position: p(0, 0) }),
        SceneToCanvasCoord: (x, y) => p(x * 10, y * 10),
        Subscribe: (name, handler) => handlers.set(name, handler),
        Unsubscribe: name => handlers.delete(name),
        emit(name, detail) { handlers.get(name)?.({ detail }); }
    };
}

const DXF = {
    entities: [
        { type: 'LINE', layer: 'WALLS', vertices: [p(10, 20), p(21.43, 20)] },
        { type: 'LWPOLYLINE', layer: 'ROOMS', vertices: [p(36, 28), p(46, 28), p(46, 36), p(36, 36)] }
    ]
};

let scope;
let viewer;
let measure;
let layers;

/** A click: press and release at a point of the scene; `moveBy` is how far, in px, the pointer went between the two */
function click(x, y, { moveBy = 0 } = {}) {
    const dom = (dx = 0) => ({ clientX: x * 10 + dx, clientY: y * 10, isPrimary: true, button: 0 });
    viewer.emit('pointerdown', { domEvent: dom(), position: p(x, y) });
    viewer.emit('pointerup', { domEvent: dom(moveBy), position: p(x, y) });
}

beforeEach(() => {
    viewer = fakeViewer(DXF);
    layers = ref([{ name: 'WALLS', visible: true }, { name: 'ROOMS', visible: true }]);
    scope = effectScope();
    measure = scope.run(() => useDrawingMeasure({
        drawing: { viewer: shallowRef(viewer), ready: ref(true), layers },
        overlay: ref(null),
        units: () => 'm'
    }));
});
afterEach(() => scope.stop());

describe('Distance', () => {
    it('measures a wall of 11.43 m from clicks near its ends (the 5 px off one snap to it)', () => {
        measure.start(KIND.DISTANCE);
        click(10.3, 20.2);
        click(21.43 + 0.5, 20);
        measure.finish();
        expect(measure.result.value).toBe('11.43 m');
        expect(measure.count.value).toBe(1);
        expect(measure.kind.value).toBeNull();
    });

    it('measures the clicks as they are when snapping is off', () => {
        measure.toggleSnap();
        measure.start(KIND.DISTANCE);
        click(10, 20);
        click(20, 20);
        measure.finish();
        expect(measure.result.value).toBe('10 m');
    });

    it('does not snap to a point of a layer that is hidden', () => {
        layers.value = [{ name: 'WALLS', visible: false }, { name: 'ROOMS', visible: true }];
        measure.start(KIND.DISTANCE);
        click(10.5, 20);
        click(20.5, 20);
        measure.finish();
        expect(measure.result.value).toBe('10 m');
    });

    it('is ended by Enter and cancelled by Esc, and the keys are the page\'s when no tool is on', () => {
        expect(measure.onKey({ key: 'Escape' })).toBe(false);
        measure.start(KIND.DISTANCE);
        click(10, 20);
        expect(measure.onKey({ key: 'ArrowLeft' })).toBe(false);
        expect(measure.onKey({ key: 'Escape' })).toBe(true);
        expect(measure.kind.value).toBeNull();
        expect(measure.count.value).toBe(0);

        measure.start(KIND.DISTANCE);
        click(10, 20);
        click(21.43, 20);
        expect(measure.onKey({ key: 'Enter' })).toBe(true);
        expect(measure.result.value).toBe('11.43 m');
    });

    it('is finished by a double-click without its repeated point, and a measurement of one point is dropped', () => {
        measure.start(KIND.DISTANCE);
        click(10, 20);
        click(21.43, 20);
        click(21.43, 20);
        viewer.canvas.dispatchEvent(new MouseEvent('dblclick'));
        expect(measure.result.value).toBe('11.43 m');

        measure.start(KIND.DISTANCE);
        click(1, 1);
        click(1, 1);
        viewer.canvas.dispatchEvent(new MouseEvent('dblclick'));
        expect(measure.count.value).toBe(1);
    });

    it('is finished by a double-click whose second click is a pixel or two off the first, without a corner there', () => {
        measure.toggleSnap();
        measure.start(KIND.DISTANCE);
        click(10, 20);
        click(20, 20);
        // A pixel is 0.1 units here: the second click is 0.2 units (2 px) from the first
        click(20.2, 20);
        viewer.canvas.dispatchEvent(new MouseEvent('dblclick'));
        expect(measure.result.value).toBe('10 m');
    });

    it('does not take the end of a drag of the view for a click, nor a click when no tool is on', () => {
        click(5, 5);
        measure.start(KIND.DISTANCE);
        click(5, 5, { moveBy: 30 });
        click(10, 20);
        click(21.43, 20);
        measure.finish();
        expect(measure.result.value).toBe('11.43 m');
    });
});

describe('Area', () => {
    it('measures a 10 x 8 rectangle: 80 and a perimeter of 36', () => {
        measure.start(KIND.AREA);
        for (const [x, y] of [[36, 28], [46, 28], [46, 36], [36, 36]]) click(x, y);
        measure.finish();
        expect(measure.result.value).toBe('Area 80 m², Perimeter 36 m');
    });

    it('needs three corners', () => {
        measure.start(KIND.AREA);
        click(36, 28);
        click(46, 28);
        measure.finish();
        expect(measure.count.value).toBe(0);
    });
});

describe('the tools', () => {
    it('a button of the tool that is on ends it, another tool ends the first and starts', () => {
        measure.start(KIND.DISTANCE);
        click(10, 20);
        click(21.43, 20);
        measure.start(KIND.AREA);
        expect(measure.count.value).toBe(1);
        expect(measure.kind.value).toBe(KIND.AREA);
        measure.start(KIND.AREA);
        expect(measure.kind.value).toBeNull();
    });

    it('Clear removes the measurements and the one under way', () => {
        measure.start(KIND.DISTANCE);
        click(10, 20);
        click(21.43, 20);
        measure.finish();
        measure.start(KIND.DISTANCE);
        click(1, 1);
        measure.clear();
        expect(measure.count.value).toBe(0);
        expect(measure.kind.value).toBeNull();
        expect(measure.result.value).toBe('');
    });

    it('does not start before the drawing is shown, and stops listening with the page', () => {
        const waiting = effectScope().run(() => useDrawingMeasure({
            drawing: { viewer: shallowRef(fakeViewer(DXF)), ready: ref(false), layers: ref([]) },
            overlay: ref(null),
            units: () => 'm'
        }));
        waiting.start(KIND.DISTANCE);
        expect(waiting.kind.value).toBeNull();

        scope.stop();
        expect(viewer.handlers.size).toBe(0);
    });
});
