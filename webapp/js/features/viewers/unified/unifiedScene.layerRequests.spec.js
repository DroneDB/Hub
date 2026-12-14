/**
 * The map of the 3D viewer keeps loading while nothing moves: Giro3D renders on demand, and a layer of the map
 * leaves a tile to do again, without asking for an update, when one of its image requests was dropped by the shared
 * request queue (the tile was out of view when the request's turn came). Every request the queue ends asks for an
 * update of the map, so the tile is requested again and painted without any input.
 *
 * The request queue is Giro3D's real one; the instance is a fake whose frames follow Giro3D's main loop: a frame
 * runs after the current task (an animation frame), at most one is pending, and it updates the map only when the
 * change came from the map, one of its layers or the camera (an entity filters the sources of a change).
 */
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { RequestQueue } from '@giro3d/giro3d/core/RequestQueue.js';
import { UnifiedScene } from './unifiedScene';
import { readSource } from '@/specs/cssSource';

vi.mock('@/libs/colorScheme', () => ({ tokenHex: () => 0x101010 }));

// Lets the queued requests, their promise chains and the frames they ask for run
const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 0));
};

function deferred() {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return { promise, resolve };
}

/**
 * A tile of the map with three images, `a` and `b` answered when the test says so, `c` at once. The queue runs two
 * requests at a time: `c` waits for its turn.
 */
function makeTile() {
    const pending = { a: deferred(), b: deferred() };
    const tile = {
        visible: true,
        imageIds: ['a', 'b', 'c'],
        loads: [],
        load(id) {
            this.loads.push(id);
            return pending[id] ? pending[id].promise : Promise.resolve(id);
        },
        answer: id => pending[id].resolve(id)
    };
    return tile;
}

function makeScene() {
    const queue = new RequestQueue({ maxConcurrentRequests: 2 });
    const tile = makeTile();
    const camera = new THREE.PerspectiveCamera();
    const frames = { count: 0, scheduled: false, sources: new Set() };
    let scene;

    // A layer of a map as Giro3D's Layer paints a tile: at an update of the map it requests the images the tile
    // lacks through the queue (a request runs only when the tile is in view at its turn); when the last request
    // ends it paints the tile and asks for an update if it has every image, and otherwise only marks the tile to
    // do again at the next update
    class ColorLayer {
        constructor({ name }) {
            this.name = name;
            this.isLayer = true;
            this.visible = true;
            this.images = new Set();
            this.state = 'pending';
            this.instance = scene.instance;
        }

        update(target) {
            if (!target.visible || this.state !== 'pending') return;
            this.state = 'processing';
            const requests = target.imageIds.filter(id => !this.images.has(id)).map(id => queue.enqueue({
                id, request: () => target.load(id), shouldExecute: () => target.visible
            }).then(() => this.images.add(id)).catch(() => { /* dropped */ }));
            Promise.allSettled(requests).then(() => {
                if (!target.imageIds.every(id => this.images.has(id))) {
                    this.state = 'pending';
                    return;
                }
                this.state = 'complete';
                this.instance.notifyChange(this);
            });
        }
    }
    class MapEntity {
        constructor() {
            this.layers = [];
            this.visible = true;
        }

        addLayer(layer) {
            this.layers.push(layer);
        }
    }
    class Instance {
        constructor() {
            this.view = { camera, setControls() {} };
            this.scene = new THREE.Scene();
            this.renderer = { setPixelRatio() {} };
            this.add = vi.fn();
            this.dispose = vi.fn();
            this.notifyChange = vi.fn(source => {
                frames.sources.add(source);
                if (frames.scheduled) return;
                frames.scheduled = true;
                setTimeout(() => this.step(), 0);
            });
        }

        step() {
            const sources = [...frames.sources];
            frames.sources.clear();
            frames.scheduled = false;
            frames.count++;
            const map = scene.map;
            if (!map || !sources.some(s => s === map || (s && s.isCamera) || map.layers.includes(s))) return;
            map.layers.forEach(layer => layer.update(tile));
        }
    }
    const Extent = { withRelativeMargin: () => ({ dimensions: () => ({ x: 1000, y: 1000 }) }) };
    const libs = {
        THREE, Instance, Globe: MapEntity, Map: MapEntity, ColorLayer, TiledImageSource: class {}, OSM: class {},
        CoordinateSystem: { epsg3857: { id: 'EPSG:3857' }, epsg4978: { id: 'EPSG:4978' } }, requestQueue: queue
    };
    scene = new UnifiedScene(libs, null, { settings: {}, view: { layers: [] }, notify: { info() {} } });
    scene.attachControls = vi.fn();
    scene.addLights = vi.fn();
    const setups = {
        globe: () => {
            scene.setupGlobe();
            scene.addGlobeBasemap();
        },
        basemap: () => {
            scene.setupInstance(libs.CoordinateSystem.epsg3857);
            scene.addBasemap(Extent);
        }
    };
    return { scene, tile, camera, frames, queue, setup: kind => setups[kind]() };
}

/**
 * The frames of the defect: the first one requests `a` and `b` (`c` waits), the camera framing the data moves the
 * tile out of view and back, `c`'s turn comes while it is out of view (dropped), and `a` comes after the last frame.
 */
async function loadWithDroppedRequest({ scene, tile, camera }) {
    scene.instance.notifyChange(camera);
    await settle();
    expect(tile.loads).toEqual(['a', 'b']);
    tile.visible = false;
    scene.instance.notifyChange(camera);
    await settle();
    tile.answer('b');
    await settle();
    tile.visible = true;
    scene.instance.notifyChange(camera);
    await settle();
    const layer = scene.map.layers[0];
    // The last frame of the camera found the tile still loading
    expect(layer.state).toBe('processing');
    tile.answer('a');
    await settle();
    return layer;
}

describe('the map keeps loading after the last frame of the camera', () => {
    it.each(['globe', 'basemap'])('the %s: a tile whose request was dropped is requested again and painted without any input', async kind => {
        const ctx = makeScene();
        ctx.setup(kind);
        const layer = await loadWithDroppedRequest(ctx);
        expect(ctx.tile.loads).toEqual(['a', 'b', 'c']);
        expect(layer.state).toBe('complete');
        // The update was asked with the map as its source (an update without a source updates no entity)
        expect(ctx.scene.instance.notifyChange).toHaveBeenCalledWith(ctx.scene.map);
    });

    it('stops asking once no request is left: the scene goes idle', async () => {
        const ctx = makeScene();
        ctx.setup('globe');
        await loadWithDroppedRequest(ctx);
        const framesWhenPainted = ctx.frames.count;
        await settle();
        expect(ctx.frames.count).toBe(framesWhenPainted);
        expect(ctx.frames.scheduled).toBe(false);
    });

    it('asks nothing more of a disposed scene, and leaves the shared queue without its listeners', async () => {
        const ctx = makeScene();
        ctx.setup('globe');
        const instance = ctx.scene.instance;
        instance.notifyChange(ctx.camera);
        await settle();
        ctx.scene.dispose();
        instance.notifyChange.mockClear();
        // Out of view: `c` is dropped and the layer paints nothing, so an update could only come from the queue
        ctx.tile.visible = false;
        ctx.tile.answer('a');
        ctx.tile.answer('b');
        await settle();
        expect(instance.notifyChange).not.toHaveBeenCalled();
        expect(ctx.queue._listeners?.['task-executed'] ?? []).toHaveLength(0);
        expect(ctx.queue._listeners?.['task-cancelled'] ?? []).toHaveLength(0);
    });
});

describe('the installed Giro3D works as followLayerRequests assumes', () => {
    const giro3d = file => readSource(__dirname, `../../../../../node_modules/@giro3d/giro3d/${file}`);

    it('the layers request their images through the shared queue, which tells when a request ends or is dropped', () => {
        expect(giro3d('core/layer/Layer.js')).toContain('this._queue = DefaultQueue;');
        expect(giro3d('core/RequestQueue.js')).toContain("type: 'task-executed'");
        expect(giro3d('core/RequestQueue.js')).toContain("type: 'task-cancelled'");
    });

    it('a layer that misses an image marks the tile to do again without asking for an update', () => {
        expect(giro3d('core/layer/Layer.js')).toContain('if (!allImagesReady) {\n      this.setTargetState(target, TargetState.Pending);\n      return;\n    }');
    });
});
