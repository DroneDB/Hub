import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { MeasureTool, trimDrawnPoints, OFF_DATA_TEXT } from './measureTool';
import { UnifiedScene } from './unifiedScene';

const p = (x, y = 0, z = 0) => ({ x, y, z });

describe('3D viewer measure tool', () => {
    it('writes the labels of its shapes again when asked (a change of units)', () => {
        const instance = { notifyChange: vi.fn() };
        const tool = new MeasureTool({ instance, lengthScale: 1 }, () => {});
        const shapes = [{ rebuildLabels: vi.fn() }, { rebuildLabels: vi.fn() }];
        tool.shapes.push(...shapes);
        tool.relabel();
        shapes.forEach(s => expect(s.rebuildLabels).toHaveBeenCalledTimes(1));
        expect(instance.notifyChange).toHaveBeenCalled();
    });

    it('does nothing without a scene', () => {
        const tool = new MeasureTool({ instance: null, lengthScale: 1 }, () => {});
        expect(() => tool.relabel()).not.toThrow();
    });
});

describe('trimDrawnPoints', () => {
    it('takes out the last point, the one that followed the pointer', () => {
        expect(trimDrawnPoints([p(0), p(3), p(3.2)], false)).toEqual([p(0), p(3)]);
    });

    it('takes out a last segment of length 0 too (two clicks on one spot)', () => {
        expect(trimDrawnPoints([p(0), p(3), p(3), p(3)], false)).toEqual([p(0), p(3)]);
    });

    it('of a ring, takes out the point before the closing one', () => {
        expect(trimDrawnPoints([p(0), p(4), p(4, 3), p(2, 2), p(0)], true)).toEqual([p(0), p(4), p(4, 3)]);
    });

    it('keeps at least the first point', () => {
        expect(trimDrawnPoints([p(1), p(1)], false)).toEqual([p(1)]);
        expect(trimDrawnPoints([], false)).toEqual([]);
    });
});

// A stand-in for Giro3D's DrawTool that ends a shape as the real one does: it hands every mouse event to
// the end condition of the options, a click adds a point to the points it keeps with a last one that follows the pointer
let domElement;
let shape;
let instance;
let scene;
let tool;
let counts;
let created;

class FakeDrawTool {
    create(options, minPoints, maxPoints) {
        const clicked = [];
        const points = [p(0)];
        shape = { points, setPoints: vi.fn(function (list) { shape.points = list; }), makeClosed: vi.fn(), rebuildLabels: vi.fn() };
        created.push(options);
        return new Promise((resolve, reject) => {
            const handle = e => {
                if (options.endCondition(e)) {
                    domElement.removeEventListener(e.type, handle);
                    if (clicked.length >= minPoints) {
                        shape.points = [...clicked.map(x => p(x)), p(clicked.at(-1) + 0.2)];
                        if (options.closeRing) shape.points.push(shape.points[0]);
                        resolve(shape);
                    } else {
                        resolve(null);
                    }
                } else if (e.type === 'click' && e.detail === 1) {
                    clicked.push(clicked.length * 3);
                    options.onPointCreated?.(shape, clicked.length - 1, p(clicked.length));
                    if (clicked.length === maxPoints) resolve(shape);
                }
            };
            ['mousedown', 'mousemove', 'mouseup', 'dblclick', 'click'].forEach(type => domElement.addEventListener(type, handle, { signal: options.signal }));
            options.signal.addEventListener('abort', () => reject(new Error('aborted')));
        });
    }
    createPoint(options) { return this.create(options, 1, 1); }
    createLineString(options) { return this.create(options, 2, Infinity); }
    createPolygon(options) { return this.create({ ...options, closeRing: true }, 3, Infinity); }
    dispose() {}
}

// A stand-in for Giro3D's Shape: what a saved shape is built from
const restored = [];
class FakeShape {
    constructor(options) {
        this.options = options;
        this.userData = {};
        this.points = [];
        this.setPoints = vi.fn(list => { this.points = list; });
        this.makeClosed = vi.fn(() => { this.points = [...this.points, this.points[0]]; });
        this.rebuildLabels = vi.fn();
        restored.push(this);
    }
}

const fire = (type, init = {}) => domElement.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, detail: 1, ...init }));
const click = () => { fire('mousedown'); fire('mouseup'); fire('click'); };
const rightClick = (x = 10, y = 10, upX = x, upY = y) => {
    fire('mousedown', { button: 2, clientX: x, clientY: y });
    fire('mouseup', { button: 2, clientX: upX, clientY: upY });
};
const key = (k, on = document.body) => on.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
    domElement = document.createElement('div');
    document.body.appendChild(domElement);
    created = [];
    counts = [];
    instance = { domElement, notifyChange: vi.fn(), remove: vi.fn(), add: vi.fn() };
    scene = {
        instance, lengthScale: 1, view: { activeTool: null }, setNavigationEnabled: vi.fn(),
        libs: { DrawTool: FakeDrawTool, Shape: FakeShape, THREE },
        // The globe behind a model, and the scene's own rule of what a measure may take a point of
        map: { name: 'globe' }, dataOnMap: false, notify: { info: vi.fn() },
        isMeasurable(result) { return UnifiedScene.prototype.isMeasurable.call(this, result); }
    };
    restored.length = 0;
    tool = new MeasureTool(scene, n => counts.push(n));
});
afterEach(() => { tool.dispose(); domElement.remove(); });

describe('drawing a distance', () => {
    it('is ended by a right click: the points that were clicked, without the one that followed the pointer', async () => {
        const drawing = tool.measure('distance');
        expect(scene.view.activeTool).toBe('distance');
        click(); click(); click();
        rightClick();
        await drawing;
        expect(shape.setPoints).toHaveBeenCalledTimes(1);
        expect(shape.points).toEqual([p(0), p(3), p(6)]);
        expect(counts).toEqual([1]);
        expect(tool.shapes).toEqual([shape]);
        expect(scene.view.activeTool).toBeNull();
        expect(shape.rebuildLabels).toHaveBeenCalled();
    });

    it('is not ended by a right-drag of 20 px, which pans the view, and is by a release 4 px from the press', async () => {
        const drawing = tool.measure('distance');
        click(); click();
        rightClick(100, 100, 120, 100);
        expect(tool.activeKind).toBe('distance');
        expect(tool.shapes).toEqual([]);
        rightClick(100, 100, 103, 102);
        await drawing;
        expect(tool.shapes).toEqual([shape]);
    });

    it('is ended by a double click, with one length: no segment of length 0', async () => {
        const drawing = tool.measure('distance');
        click(); click();
        fire('dblclick');
        await drawing;
        expect(shape.points).toEqual([p(0), p(3)]);
        expect(counts).toEqual([1]);
    });

    it('is ended by Enter, once it has two points; with fewer, Enter goes on', async () => {
        const drawing = tool.measure('distance');
        click();
        key('Enter');
        expect(tool.activeKind).toBe('distance');
        click();
        key('Enter');
        await drawing;
        expect(shape.points).toEqual([p(0), p(3)]);
        expect(tool.activeKind).toBeNull();
    });

    it('is dropped by Escape: nothing is kept, and the tool is free again', async () => {
        const drawing = tool.measure('distance');
        click(); click();
        key('Escape');
        await drawing;
        expect(tool.shapes).toEqual([]);
        expect(counts).toEqual([]);
        expect(scene.view.activeTool).toBeNull();
        // Escape with nothing drawn does nothing
        expect(() => key('Escape')).not.toThrow();
    });

    it('is dropped by Cancel, and by a right click that comes too early', async () => {
        const first = tool.measure('distance');
        click(); click();
        tool.cancel();
        await first;
        expect(tool.shapes).toEqual([]);

        const second = tool.measure('distance');
        click();
        rightClick();
        await second;
        expect(tool.shapes).toEqual([]);
    });

    it('leaves Enter and Escape to a field', async () => {
        const drawing = tool.measure('distance');
        click(); click();
        const input = document.body.appendChild(document.createElement('input'));
        key('Escape', input);
        key('Enter', input);
        expect(tool.activeKind).toBe('distance');
        input.remove();
        tool.cancel();
        await drawing;
    });

    it('keeps the navigation on while it is drawn, so a right-drag pans', async () => {
        const drawing = tool.measure('distance');
        expect(scene.setNavigationEnabled).not.toHaveBeenCalled();
        tool.cancel();
        await drawing;
        expect(scene.setNavigationEnabled).not.toHaveBeenCalled();
    });

    it('labels its segments with the shared formatter', async () => {
        tool.measure('distance');
        // The shared measureFormatters, not a text of its own
        expect(created[0].segmentLabelFormatter).toBe(tool.format.length);
        tool.cancel();
    });
});

describe('the other shapes', () => {
    it('an area is closed again after its temporary point is out: its corners, and nothing else', async () => {
        const drawing = tool.measure('area');
        click(); click(); click();
        rightClick();
        await drawing;
        expect(shape.points).toEqual([p(0), p(3), p(6)]);
        expect(shape.makeClosed).toHaveBeenCalledTimes(1);
        expect(counts).toEqual([1]);
    });

    it('the first corner of an area follows the pointer: before the first click no shape is picked, after it the corners are', async () => {
        const ground = { point: p(1) };
        const corner = { isShapePickResult: true, pickedVertexIndex: 0, point: p(0) };
        instance.pickObjectsAt = vi.fn(() => [corner, ground]);
        const drawing = tool.measure('area');
        const { pick } = created[0];
        expect(pick({})).toEqual([ground]);
        expect(instance.pickObjectsAt).toHaveBeenCalledWith({}, { sortByDistance: true });
        click();
        // A click near the first corner closes the ring
        expect(pick({})).toEqual([corner, ground]);
        tool.cancel();
        await drawing;
        // The next area starts without its first corner again
        const next = tool.measure('area');
        expect(created[1].pick({})).toEqual([ground]);
        tool.cancel();
        await next;
    });

    it('an area with two corners is dropped by the right click, and removed from the scene', async () => {
        const drawing = tool.measure('area');
        click(); click();
        rightClick();
        await drawing;
        expect(tool.shapes).toEqual([]);
    });

    it('a point ends with its click, as before, and is not trimmed', async () => {
        const drawing = tool.measure('point');
        click();
        await drawing;
        expect(shape.setPoints).not.toHaveBeenCalled();
        expect(tool.shapes).toEqual([shape]);
    });

    it('Enter does nothing for a point', async () => {
        const drawing = tool.measure('point');
        key('Enter');
        expect(tool.activeKind).toBe('point');
        click();
        await drawing;
    });

    it('a kind it does not know draws nothing', async () => {
        await tool.measure('volume');
        expect(scene.view.activeTool).toBeNull();
    });
});

describe('Clear, and a new shape', () => {
    it('Clear takes the shapes and the one being drawn, and is not undone by the one that was cancelled', async () => {
        const first = tool.measure('distance');
        click(); click();
        rightClick();
        await first;
        const second = tool.measure('distance');
        click();
        tool.clear();
        await second;
        expect(tool.shapes).toEqual([]);
        expect(counts).toEqual([1, 0]);
        expect(instance.remove).toHaveBeenCalledTimes(1);
        expect(scene.view.activeTool).toBeNull();
    });

    it('a new shape replaces the one being drawn, which does not take the tool from it', async () => {
        const first = tool.measure('distance');
        click();
        const second = tool.measure('area');
        await first;
        expect(scene.view.activeTool).toBe('area');
        expect(tool.activeKind).toBe('area');
        tool.cancel();
        await second;
        expect(scene.view.activeTool).toBeNull();
    });

    it('stops listening for keys when it is over', async () => {
        const drawing = tool.measure('distance');
        tool.cancel();
        await drawing;
        click();
        await settle();
        expect(tool.activeKind).toBeNull();
    });
});

describe('label size and line width follow the canvas', () => {
    const height = px => Object.defineProperty(domElement, 'clientHeight', { configurable: true, value: px });

    it('on a canvas 2104 CSS px high every kind gets fontSize 18 and lineWidth 3', async () => {
        height(2104);
        const drawing = tool.measure('distance');
        expect(created[0]).toMatchObject({ fontSize: 18, lineWidth: 3 });
        tool.cancel();
        await drawing;
        tool.measure('area');
        expect(created[1]).toMatchObject({ fontSize: 18, lineWidth: 3 });
        tool.measure('point');
        expect(created[2]).toMatchObject({ fontSize: 18, lineWidth: 3 });
    });

    it('on a canvas 1080 px high the label is 12 px (it was 12 px before), the line 3', () => {
        height(1080);
        tool.measure('distance');
        expect(created[0]).toMatchObject({ fontSize: 12, lineWidth: 3 });
    });

    it('a shape drawn earlier takes the size of the view when the next one starts', async () => {
        height(1080);
        const first = tool.measure('distance');
        click(); click();
        rightClick();
        await first;
        height(1440);
        tool.measure('distance');
        expect(tool.shapes[0]).toMatchObject({ fontSize: 16, lineWidth: 3 });
    });
});


describe('the shapes that are saved and loaded', () => {
    const draw = async kind => {
        const drawing = tool.measure(kind);
        click(); click(); click();
        rightClick();
        await drawing;
    };

    it('exports the kind and the points of the shapes it drew, with the object that carries their identity', async () => {
        await draw('distance');
        expect(tool.exportShapes()).toEqual([{ kind: 'distance', points: [p(0), p(3), p(6)], holder: shape.userData }]);
        expect(shape.userData.kind).toBe('distance');
    });

    it('exports an area without the point that closes its ring', async () => {
        await draw('area');
        // What makeClosed of Giro3D does (the stand-in only counts the call)
        shape.points = [...shape.points, shape.points[0]];
        expect(shape.points).toHaveLength(4);
        expect(tool.exportShapes()[0].kind).toBe('area');
        expect(tool.exportShapes()[0].points).toEqual([p(0), p(3), p(6)]);
    });

    it('exports the shapes in the order they were drawn, a point included, and leaves out what is no measurement', async () => {
        await draw('distance');
        tool.shapes.push({ rebuildLabels: vi.fn() });
        const drawing = tool.measure('point');
        click();
        await drawing;
        expect(tool.exportShapes().map(s => s.kind)).toEqual(['distance', 'point']);
    });

    it.each([['point', 1], ['distance', 2], ['area', 3]])('draws a saved %s with the options of a drawn one and counts it', (kind, n) => {
        const points = [p(1), p(2, 5), p(3, 0, 4)].slice(0, n);
        const bag = { id: 'x' };
        const result = tool.restore(kind, points, { ddbProperties: bag });

        expect(result).toBe(restored[0]);
        expect(instance.add).toHaveBeenCalledWith(result);
        expect(result.setPoints).toHaveBeenCalledTimes(1);
        expect(result.points.map(v => ({ x: v.x, y: v.y, z: v.z }))).toEqual(kind === 'area' ? [...points, points[0]] : points);
        expect(result.points[0]).toBeInstanceOf(THREE.Vector3);
        expect(result.makeClosed).toHaveBeenCalledTimes(kind === 'area' ? 1 : 0);
        expect(result.rebuildLabels).toHaveBeenCalled();
        expect(result.userData).toEqual({ kind, ddbProperties: bag });
        expect(tool.shapes).toEqual([result]);
        expect(counts).toEqual([1]);
        expect(instance.notifyChange).toHaveBeenCalled();
        // What it shows is what the shape the DrawTool draws shows
        const drawn = tool.shapeOptions(kind);
        expect(result.options).toEqual(drawn);
        if (kind === 'distance') expect(drawn).toMatchObject({ showVertices: true, showSegmentLabels: true });
        if (kind === 'area') expect(drawn).toMatchObject({ showSurface: true, showSurfaceLabel: true });
    });

    it('draws a drawn shape and a restored one with the same options', async () => {
        await draw('distance');
        const drawn = created[0];
        const restoredShape = tool.restore('distance', [p(0), p(1)]);
        for (const key of ['color', 'fontSize', 'lineWidth', 'showVertices', 'showSegmentLabels', 'segmentLabelFormatter']) {
            expect(restoredShape.options[key]).toBe(drawn[key]);
        }
    });

    it('exports what it restored, so that a save of an untouched view writes what was loaded', () => {
        tool.restore('area', [p(0), p(4), p(4, 3)], { ddbProperties: { id: 'a' } });
        tool.restore('distance', [p(0), p(2)], { ddbProperties: { id: 'd' } });
        expect(tool.exportShapes().map(s => [s.kind, s.points.length, s.holder.ddbProperties.id])).toEqual([['area', 3, 'a'], ['distance', 2, 'd']]);
    });

    it('labels a restored shape again when the units change, and clears it with the others', () => {
        const saved = tool.restore('distance', [p(0), p(2)]);
        tool.relabel();
        expect(saved.rebuildLabels).toHaveBeenCalledTimes(2);
        tool.clear();
        expect(instance.remove).toHaveBeenCalledWith(saved);
        expect(tool.shapes).toEqual([]);
        expect(counts.at(-1)).toBe(0);
        expect(tool.exportShapes()).toEqual([]);
    });

    it('restores nothing without a scene, for an unknown kind or with too few points', () => {
        expect(tool.restore('distance', [p(0)])).toBeNull();
        expect(tool.restore('area', [p(0), p(1)])).toBeNull();
        expect(tool.restore('circle', [p(0), p(1), p(2)])).toBeNull();
        const gone = new MeasureTool({ instance: null, lengthScale: 1, libs: scene.libs }, () => {});
        expect(gone.restore('point', [p(0)])).toBeNull();
        expect(restored).toHaveLength(0);
    });
});

// The water around a model, the sky: a click there picked the globe behind the model (70.2 m for some 95 px) or nothing
describe('a point off the data', () => {
    const onModel = { entity: { name: 'model' }, point: p(1) };
    const onGlobe = () => ({ entity: scene.map, point: p(9) });

    it('is not taken from the globe or the map behind a model: the pointer and a click take the model only', async () => {
        instance.pickObjectsAt = vi.fn(() => [onModel, onGlobe()]);
        const drawing = tool.measure('distance');
        const { pick } = created[0];
        expect(pick({ type: 'mousemove' })).toEqual([onModel]);
        instance.pickObjectsAt = vi.fn(() => [onGlobe()]);
        expect(pick({ type: 'mousemove' })).toEqual([]);
        expect(scene.notify.info).not.toHaveBeenCalled();
        // A click there takes no point, and says why, once for the click
        expect(pick({ type: 'click' })).toEqual([]);
        expect(scene.notify.info).toHaveBeenCalledTimes(1);
        expect(scene.notify.info).toHaveBeenCalledWith(OFF_DATA_TEXT, { summary: 'Measure' });
        tool.cancel();
        await drawing;
    });

    it('is taken from the map when the data is drawn on it (an orthophoto, a vector layer)', async () => {
        scene.dataOnMap = true;
        instance.pickObjectsAt = vi.fn(() => [onGlobe()]);
        const drawing = tool.measure('point');
        expect(created[0].pick({ type: 'click' })).toEqual([onGlobe()]);
        expect(scene.notify.info).not.toHaveBeenCalled();
        tool.cancel();
        await drawing;
    });

    it('the scene takes the map as data once the data is drawn on it, and the globe behind a model never', () => {
        const real = new UnifiedScene({}, null, { settings: {}, view: { layers: [] }, notify: { info() {} } });
        real.map = { addLayer: vi.fn() };
        expect(real.isMeasurable({ entity: real.map })).toBe(false);
        expect(real.isMeasurable({ entity: { name: 'tileset' } })).toBe(true);
        expect(real.isMeasurable({ entity: real.map, isShapePickResult: true })).toBe(true);
        const layer = { name: 'ortho.tif' };
        real.addMapData(layer);
        expect(real.map.addLayer).toHaveBeenCalledWith(layer);
        expect(real.isMeasurable({ entity: real.map })).toBe(true);
    });

    it('says why a click on nothing at all takes no point', async () => {
        instance.pickObjectsAt = vi.fn(() => []);
        const drawing = tool.measure('point');
        expect(created[0].pick({ type: 'click' })).toEqual([]);
        expect(scene.notify.info).toHaveBeenCalledWith(OFF_DATA_TEXT, { summary: 'Measure' });
        tool.cancel();
        await drawing;
    });
});
