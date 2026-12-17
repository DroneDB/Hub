import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE_BUILD from 'three';
import { createSplatStage, assertWebGL2, supportsWebGL2, progressFraction, MAX_PIXEL_RATIO } from './splatStage';

/** No WebGL context here: the renderer, Spark and the controls are recording stand-ins. */
class FakeRenderer {
    constructor({ canvas }) {
        this.domElement = canvas;
        this.ratio = 1;
        this.setSize = vi.fn((w, h) => { canvas.width = Math.floor(w * this.ratio); canvas.height = Math.floor(h * this.ratio); });
        this.setPixelRatio = vi.fn(r => { this.ratio = r; });
        this.setAnimationLoop = vi.fn(fn => { this.loop = fn; });
        this.render = vi.fn();
        this.dispose = vi.fn();
        this.forceContextLoss = vi.fn();
    }
    getPixelRatio() { return this.ratio; }
}
const THREE = { ...THREE_BUILD, WebGLRenderer: FakeRenderer };

class FakeSparkRenderer extends THREE_BUILD.Object3D {
    constructor(options) {
        super();
        this.options = options;
        this.dispose = vi.fn();
    }
}

/** A mesh whose load ends when the spec says so. */
class FakeSplatMesh extends THREE_BUILD.Object3D {
    constructor(options) {
        super();
        this.options = options;
        this.dispose = vi.fn();
        // Spark's mesh has its context from its constructor on (`FakeSplatMesh.nextContext`: what the spec gives it)
        this.context = FakeSplatMesh.nextContext;
        // What Spark's mesh has: the degree of colour detail and the call that tells it to draw again
        this.maxSh = 3;
        this.lodScale = 1;
        this.updateGenerator = vi.fn();
        this.initialized = new Promise((resolve, reject) => { this.finish = () => resolve(this); this.fail = reject; });
        FakeSplatMesh.last = this;
    }
}

/** Spark's paged splats: what they were made with. */
class FakePagedSplats {
    constructor(options) {
        this.options = options;
        // The read of the header of the file: it is there, unless the spec holds it and ends it (`FakePagedSplats.held`)
        this.header = FakePagedSplats.held
            ? new Promise((resolve, reject) => { this.headerRead = () => resolve({ meta: {} }); this.headerFailed = reject; })
            : Promise.resolve({ meta: {} });
        FakePagedSplats.last = this;
    }
    getRadMeta() { return this.header; }
}
const SplatFileType = { RAD: 'rad' };

class FakeControls {
    constructor(camera, dom) {
        Object.assign(this, { camera, dom });
        // What OrbitControls reads in its constructor and never again
        this.upAtConstruction = camera.up.clone();
        this.update = vi.fn();
        this.dispose = vi.fn();
    }
}

let canvas;
let stage;

function makeStage(extra = {}) {
    stage = createSplatStage({
        THREE, OrbitControls: FakeControls,
        Spark: { SparkRenderer: FakeSparkRenderer, SplatMesh: FakeSplatMesh, PagedSplats: FakePagedSplats, SplatFileType },
        canvas, streaming: false, ...extra
    });
    return stage;
}
/** Sets the size the canvas has on the page (happy-dom has no layout). */
function sizeCanvas(width, height) {
    Object.defineProperty(canvas, 'clientWidth', { value: width, configurable: true });
    Object.defineProperty(canvas, 'clientHeight', { value: height, configurable: true });
}
const runFrame = (time = 0) => stage.renderer.loop(time);

beforeEach(() => {
    canvas = document.createElement('canvas');
    sizeCanvas(800, 400);
});
afterEach(() => {
    stage?.dispose();
    stage = null;
    vi.unstubAllGlobals();
});

describe('scene up', () => {
    it('is on the camera before the controls are built, because they read it once', () => {
        makeStage({ up: { x: 0, y: 0.6, z: 0.8 } });
        expect(stage.camera.up.toArray()).toEqual([0, 0.6, 0.8]);
        expect(stage.controls.upAtConstruction.toArray()).toEqual([0, 0.6, 0.8]);
    });

    it('is the world up when none is given', () => {
        makeStage();
        expect(stage.controls.upAtConstruction.toArray()).toEqual([0, 1, 0]);
    });
});

describe('renderer', () => {
    it('applies the ratio again when the screen changes, with the cap of the quality in force', () => {
        let onChange;
        const stop = vi.fn();
        vi.stubGlobal('matchMedia', () => ({ addEventListener: (type, fn) => { onChange = fn; }, removeEventListener: stop }));
        vi.stubGlobal('devicePixelRatio', 1);
        makeStage();
        stage.applyQuality({ maxSh: 1, lodScale: 0.75, lodSplatScale: 0.5, pixelRatio: 1.5 });
        vi.stubGlobal('devicePixelRatio', 2);
        onChange();
        expect(stage.renderer.setPixelRatio).toHaveBeenLastCalledWith(1.5);
        stage.dispose();
        expect(stop).toHaveBeenCalled();
    });

    it('draws at the pixel ratio of the screen up to the cap', () => {
        vi.stubGlobal('devicePixelRatio', 1.5);
        expect(makeStage().renderer.setPixelRatio).toHaveBeenCalledWith(1.5);
        stage.dispose();
        vi.stubGlobal('devicePixelRatio', 3);
        expect(makeStage().renderer.setPixelRatio).toHaveBeenCalledWith(MAX_PIXEL_RATIO);
        expect(MAX_PIXEL_RATIO).toBe(2);
    });

    it('gives Spark the renderer, and the foveation options only for a paged file', () => {
        expect(makeStage().spark.options).toEqual({ renderer: stage.renderer, lodRaycast: expect.any(Number) });
        stage.dispose();
        expect(makeStage({ streaming: true }).spark.options).toMatchObject({ renderer: stage.renderer, pagedExtSplats: true });
        expect(stage.scene.children).toContain(stage.spark);
    });
});

describe('render loop', () => {
    it('does not size the canvas again while its buffer matches the page size at a pixel ratio of 2', () => {
        vi.stubGlobal('devicePixelRatio', 2);
        makeStage();
        stage.start();
        stage.renderer.setSize.mockClear();
        expect(canvas.width).toBe(1600);
        runFrame();
        runFrame();
        expect(stage.renderer.setSize).not.toHaveBeenCalled();
    });

    it('sizes the canvas and the camera when the page size changed', () => {
        vi.stubGlobal('devicePixelRatio', 2);
        makeStage();
        stage.start();
        sizeCanvas(400, 800);
        runFrame();
        expect(stage.renderer.setSize).toHaveBeenLastCalledWith(400, 800, false);
        expect(stage.camera.aspect).toBe(0.5);
    });

    it('calls the viewer before it draws, every frame', () => {
        const order = [];
        makeStage({ onFrame: time => order.push(['frame', time]) });
        stage.renderer.render.mockImplementation(() => order.push(['render']));
        stage.start();
        runFrame(16);
        expect(order).toEqual([['frame', 16], ['render']]);
        expect(stage.renderer.render).toHaveBeenCalledWith(stage.scene, stage.camera);
    });
});

describe('picking', () => {
    /** A mesh at the origin whose splats a ray meets at the given distances along it. */
    async function loadPickable(distances) {
        const loading = stage.loadMesh({ url: 'a.rad', paged: true });
        const mesh = FakeSplatMesh.last;
        // What Spark's raycast does: every splat the ray meets, in no order
        mesh.raycast = vi.fn((raycaster, intersects) => {
            for (const distance of distances) {
                intersects.push({ distance, point: raycaster.ray.direction.clone().multiplyScalar(distance).add(raycaster.ray.origin), object: mesh });
            }
        });
        mesh.finish();
        await loading;
        return mesh;
    }

    it('is on for the splats, and Spark keeps its set of splats for picking only while the viewer asks', async () => {
        for (const streaming of [true, false]) {
            makeStage({ streaming });
            // Nothing is being measured: no worker pass for a set that nothing reads
            expect(stage.spark.options.lodRaycast).toBe(0);
            await loadPickable([]);
            expect(FakeSplatMesh.last.options.raycastable).toBe(true);

            stage.setPicking('measure', true);
            expect(stage.spark.lodRaycast).toBeGreaterThan(0);
            FakeSplatMesh.last.raycastIndices = { numSplats: 3, indices: new Uint32Array(3) };
            stage.setPicking('measure', false);
            expect(stage.spark.lodRaycast).toBe(0);
            // The set Spark stopped updating is dropped: picking falls back to the splats being drawn
            expect(FakeSplatMesh.last.raycastIndices).toBeUndefined();
            stage.dispose();
        }
    });

    it('keeps the set while any reason wants it: a measurement that ends leaves the navigation\'s', async () => {
        makeStage({ streaming: true });
        await loadPickable([]);
        stage.setPicking('navigate', true);
        stage.setPicking('measure', true);
        FakeSplatMesh.last.raycastIndices = { numSplats: 3, indices: new Uint32Array(3) };
        stage.setPicking('measure', false);
        expect(stage.spark.lodRaycast).toBeGreaterThan(0);
        expect(FakeSplatMesh.last.raycastIndices).toBeDefined();
        // Turned off twice by the same reason: still one reason
        stage.setPicking('measure', false);
        expect(stage.spark.lodRaycast).toBeGreaterThan(0);
        stage.setPicking('navigate', false);
        expect(stage.spark.lodRaycast).toBe(0);
        expect(FakeSplatMesh.last.raycastIndices).toBeUndefined();
    });

    it('keeps a coarser set for the navigation alone, the full one while something is measured', async () => {
        makeStage({ streaming: true });
        await loadPickable([]);
        stage.setPicking('navigate', true);
        const navigate = stage.spark.lodRaycast;
        stage.setPicking('measure', true);
        const measure = stage.spark.lodRaycast;
        expect(navigate).toBeGreaterThan(0);
        expect(navigate).toBeLessThan(measure);
        stage.setPicking('measure', false);
        expect(stage.spark.lodRaycast).toBe(navigate);
    });

    it('asks for fewer splats on a touch screen', () => {
        vi.stubGlobal('navigator', { ...navigator, maxTouchPoints: 5 });
        makeStage();
        stage.setPicking('measure', true);
        const touch = stage.spark.lodRaycast;
        stage.dispose();
        vi.stubGlobal('navigator', { ...navigator, maxTouchPoints: 0 });
        makeStage();
        stage.setPicking('measure', true);
        expect(touch).toBeLessThan(stage.spark.lodRaycast);
    });

    it('returns the nearest splat the ray from the camera meets, as a point in the world and its distance', async () => {
        makeStage();
        stage.camera.position.set(1, 2, 10);
        stage.camera.lookAt(1, 2, 0);
        stage.camera.updateMatrixWorld(true);
        const mesh = await loadPickable([7, 3, 5]);

        // The middle of the screen looks straight along -z
        const hit = stage.pickSplat({ x: 0, y: 0 });

        expect(mesh.raycast).toHaveBeenCalledTimes(1);
        expect(hit.distance).toBeCloseTo(3, 6);
        expect(hit.point.toArray().map(v => Math.round(v * 1e6) / 1e6)).toEqual([1, 2, 7]);
    });

    it('casts through the point of the screen it is given', async () => {
        makeStage();
        stage.camera.position.set(0, 0, 0);
        stage.camera.lookAt(0, 0, -1);
        stage.camera.updateMatrixWorld(true);
        const mesh = await loadPickable([1]);

        stage.pickSplat({ x: 1, y: 0 });

        // The right edge of a 60 degree field of view (aspect 2): the ray leans to +x
        const ray = mesh.raycast.mock.calls[0][0].ray;
        expect(ray.direction.x).toBeGreaterThan(0.5);
        expect(ray.direction.y).toBeCloseTo(0, 6);
    });

    describe('at a point of the page (the navigation)', () => {
        // The canvas is 800 x 400 at (100, 50) of the page; the camera looks along -z from the origin
        function placeCanvas() {
            canvas.getBoundingClientRect = () => ({ left: 100, top: 50, width: 800, height: 400 });
            stage.camera.position.set(0, 0, 0);
            stage.camera.lookAt(0, 0, -1);
            stage.camera.updateMatrixWorld(true);
        }
        // The page point of a ray Spark was given
        const pageOf = ray => {
            const p = ray.origin.clone().add(ray.direction).project(stage.camera);
            return { x: 100 + ((p.x + 1) / 2) * 800, y: 50 + ((1 - p.y) / 2) * 400 };
        };

        it('casts through that point of the canvas and returns the nearest splat point', async () => {
            makeStage();
            placeCanvas();
            const mesh = await loadPickable([6, 4]);
            const hit = stage.pickAt(500, 250);
            expect(mesh.raycast).toHaveBeenCalledTimes(1);
            const at = pageOf(mesh.raycast.mock.calls[0][0].ray);
            expect(at.x).toBeCloseTo(500, 6);
            expect(at.y).toBeCloseTo(250, 6);
            expect(hit.toArray().map(v => Math.round(v * 1e6) / 1e6)).toEqual([0, 0, -4]);
        });

        it('looks on a ring of 6 rays 10 px around a ray that passes between splats, the nearest hit winning', async () => {
            makeStage();
            placeCanvas();
            await loadPickable([]);
            const mesh = FakeSplatMesh.last;
            const tried = [];
            // Splats only right of the pointer: of the ring, the rays at 0° and ±60° meet them
            mesh.raycast = vi.fn((raycaster, intersects) => {
                const at = pageOf(raycaster.ray);
                tried.push(at);
                if (at.x - 500 > 4) intersects.push({ distance: 10 - (at.y - 250) / 100, point: new THREE.Vector3(at.x, at.y, 0), object: mesh });
            });
            const hit = stage.pickAt(500, 250);
            expect(tried).toHaveLength(1 + 6);
            expect(tried.map(t => Math.round(Math.hypot(t.x - 500, t.y - 250)))).toEqual([0, ...Array(6).fill(10)]);
            // The nearest of the three: the lower right one (60° down the screen)
            expect(hit.x).toBeCloseTo(505, 4);
            expect(hit.y).toBeCloseTo(250 + 10 * Math.sin(Math.PI / 3), 4);
        });

        it('finds nothing where no ray meets a splat, on a canvas with no size, before a mesh or after the stage is gone', async () => {
            makeStage();
            placeCanvas();
            expect(stage.pickAt(500, 250)).toBeNull();
            const mesh = await loadPickable([]);
            expect(stage.pickAt(500, 250)).toBeNull();
            expect(mesh.raycast).toHaveBeenCalledTimes(7);
            canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0 });
            expect(stage.pickAt(500, 250)).toBeNull();
            stage.dispose();
            expect(stage.pickAt(500, 250)).toBeNull();
        });
    });

    it('finds nothing where the ray meets no splat, before a mesh is loaded, or after the stage is gone', async () => {
        makeStage();
        expect(stage.pickSplat({ x: 0, y: 0 })).toBeNull();
        await loadPickable([]);
        expect(stage.pickSplat({ x: 0, y: 0 })).toBeNull();
        stage.dispose();
        expect(stage.pickSplat({ x: 0, y: 0 })).toBeNull();
    });
});

describe('quality', () => {
    const LOW = { maxSh: 0, lodScale: 0.5, lodSplatScale: 0.25, pixelRatio: 1 };
    const HIGH = { maxSh: 3, lodScale: 1, lodSplatScale: 1, pixelRatio: 2 };

    async function loaded() {
        const loading = stage.loadMesh({ url: 'a.rad', paged: true });
        const mesh = FakeSplatMesh.last;
        mesh.finish();
        await loading;
        return mesh;
    }

    it('sets what Spark reads again every frame on a scene that is open, and tells the mesh its pipeline changed', async () => {
        makeStage({ streaming: true });
        const mesh = await loaded();
        stage.applyQuality(LOW);
        expect(stage.spark.lodSplatScale).toBe(0.25);
        expect(mesh.lodScale).toBe(0.5);
        expect(mesh.maxSh).toBe(0);
        expect(mesh.updateGenerator).toHaveBeenCalledTimes(1);

        stage.applyQuality(HIGH);
        expect(stage.spark.lodSplatScale).toBe(1);
        expect(mesh.lodScale).toBe(1);
        expect(mesh.maxSh).toBe(3);
        expect(mesh.updateGenerator).toHaveBeenCalledTimes(2);
    });

    it('does not rebuild the draw program when the degree of colour detail did not change', async () => {
        makeStage();
        const mesh = await loaded();
        stage.applyQuality(HIGH);
        stage.applyQuality({ ...HIGH, lodScale: 0.8 });
        expect(mesh.updateGenerator).not.toHaveBeenCalled();
        expect(mesh.lodScale).toBe(0.8);
    });

    it('is in force on the mesh made after it, before the mesh loads', async () => {
        makeStage();
        stage.applyQuality(LOW);
        const loading = stage.loadMesh({ url: 'a.spz' });
        const mesh = FakeSplatMesh.last;
        expect(mesh.maxSh).toBe(0);
        expect(mesh.lodScale).toBe(0.5);
        mesh.finish();
        await loading;
    });

    it('caps the pixel ratio the canvas is drawn at, never above what the screen has or the stage allows', () => {
        vi.stubGlobal('devicePixelRatio', 3);
        makeStage();
        expect(stage.renderer.ratio).toBe(MAX_PIXEL_RATIO);
        stage.applyQuality(LOW);
        expect(stage.renderer.ratio).toBe(1);
        stage.applyQuality({ ...LOW, pixelRatio: 1.5 });
        expect(stage.renderer.ratio).toBe(1.5);
        stage.applyQuality({ ...LOW, pixelRatio: 5 });
        expect(stage.renderer.ratio).toBe(MAX_PIXEL_RATIO);
        stage.dispose();
        vi.stubGlobal('devicePixelRatio', 1);
        makeStage();
        stage.applyQuality(HIGH);
        expect(stage.renderer.ratio).toBe(1);
    });

    it('sizes the canvas to the new ratio on the next frame', () => {
        vi.stubGlobal('devicePixelRatio', 2);
        makeStage();
        stage.start();
        expect(canvas.width).toBe(1600);
        stage.applyQuality(LOW);
        runFrame();
        expect(stage.renderer.setSize).toHaveBeenLastCalledWith(800, 400, false);
        expect(canvas.width).toBe(800);
    });

    it('does nothing once the stage is gone', () => {
        makeStage();
        stage.dispose();
        stage.applyQuality(LOW);
        stage.setPicking('measure', true);
        expect(stage.spark.lodSplatScale).toBeUndefined();
        expect(stage.spark.lodRaycast).toBeUndefined();
    });
});

describe('the texture Spark shares between its meshes', () => {
    // Spark keeps one empty texture of level-of-detail indices for every mesh and renderer, for the life of the page, and
    // each renderer that draws with it adds a dispose listener to it that holds its WebGL context and canvas
    const emptyTexture = () => ({ dispose: vi.fn() });

    async function loadMeshWith(texture) {
        FakeSplatMesh.nextContext = { lodIndices: { value: texture } };
        const loading = stage.loadMesh({ url: 'a.ply' });
        FakeSplatMesh.last.finish();
        await loading;
        FakeSplatMesh.nextContext = undefined;
    }

    it('is disposed with the stage, so that the renderers it was drawn with let go of their context', async () => {
        makeStage();
        const texture = emptyTexture();
        await loadMeshWith(texture);
        expect(texture.dispose).not.toHaveBeenCalled();

        stage.dispose();

        expect(texture.dispose).toHaveBeenCalledTimes(1);
        stage.dispose();
        expect(texture.dispose).toHaveBeenCalledTimes(1);
    });

    it('is disposed with the others that Spark keeps in static fields', () => {
        class Source { }
        Source.empty = emptyTexture();
        Source.empty.isTexture = true;
        makeStage({ Spark: { SparkRenderer: FakeSparkRenderer, SplatMesh: FakeSplatMesh, Source } });

        stage.dispose();

        expect(Source.empty.dispose).toHaveBeenCalledTimes(1);
    });

    it('is no reason to fail when a mesh has no such texture', async () => {
        makeStage();
        const loading = stage.loadMesh({ url: 'a.ply' });
        FakeSplatMesh.last.finish();
        await loading;
        expect(() => stage.dispose()).not.toThrow();
    });
});

describe('overlay and labels', () => {
    class FakeLabels {
        constructor(options) {
            this.options = options;
            this.setSize = vi.fn();
            this.render = vi.fn();
            FakeLabels.last = this;
        }
    }
    beforeEach(() => { FakeLabels.last = undefined; });

    it('keeps what is drawn over the splats in a group of the scene that goes with the stage', () => {
        makeStage();
        expect(stage.scene.children).toContain(stage.overlay);
        stage.dispose();
        expect(stage.scene.children).toEqual([]);
    });

    it('draws the HTML labels into the layer after the scene, and sizes them with the canvas', () => {
        vi.stubGlobal('devicePixelRatio', 1);
        const order = [];
        const labelLayer = document.createElement('div');
        makeStage({ CSS2DRenderer: FakeLabels, labelLayer });
        stage.renderer.render.mockImplementation(() => order.push('scene'));
        const labels = FakeLabels.last;
        labels.render.mockImplementation(() => order.push('labels'));
        expect(labels.options).toEqual({ element: labelLayer });
        stage.start();
        runFrame();
        expect(order).toEqual(['scene', 'labels']);
        expect(labels.render).toHaveBeenCalledWith(stage.scene, stage.camera);

        sizeCanvas(300, 200);
        runFrame();
        expect(labels.setSize).toHaveBeenLastCalledWith(300, 200);
    });

    it('has no labels to draw when the viewer gave no layer', () => {
        makeStage({ CSS2DRenderer: FakeLabels });
        expect(FakeLabels.last).toBeUndefined();
    });
});

describe('context loss', () => {
    it('asks the browser for the context back, draws nothing meanwhile and goes on when it is back', () => {
        const onContextLost = vi.fn();
        const onContextRestored = vi.fn();
        makeStage({ onContextLost, onContextRestored });
        stage.start();
        const lost = new Event('webglcontextlost', { cancelable: true });
        canvas.dispatchEvent(lost);
        expect(lost.defaultPrevented).toBe(true);
        expect(onContextLost).toHaveBeenCalledTimes(1);
        runFrame();
        expect(stage.renderer.render).not.toHaveBeenCalled();

        canvas.dispatchEvent(new Event('webglcontextrestored'));
        expect(onContextRestored).toHaveBeenCalledTimes(1);
        runFrame();
        expect(stage.renderer.render).toHaveBeenCalledTimes(1);
    });
});

describe('dispose', () => {
    it('releases Spark, the mesh, the controls and the renderer, and stops the loop', async () => {
        makeStage();
        const loading = stage.loadMesh({ url: 'a.spz' });
        const mesh = FakeSplatMesh.last;
        mesh.finish();
        expect(await loading).toBe(mesh);
        stage.start();

        stage.dispose();

        expect(stage.spark.dispose).toHaveBeenCalledTimes(1);
        expect(mesh.dispose).toHaveBeenCalledTimes(1);
        expect(stage.controls.dispose).toHaveBeenCalledTimes(1);
        expect(stage.renderer.dispose).toHaveBeenCalledTimes(1);
        expect(stage.renderer.forceContextLoss).toHaveBeenCalledTimes(1);
        expect(stage.renderer.setAnimationLoop).toHaveBeenLastCalledWith(null);
        expect(stage.scene.children).toEqual([]);
        expect(stage.disposed).toBe(true);
    });

    it('is safe to call twice, and stops listening to the context', () => {
        const onContextLost = vi.fn();
        makeStage({ onContextLost });
        stage.dispose();
        stage.dispose();
        expect(stage.spark.dispose).toHaveBeenCalledTimes(1);
        canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
        expect(onContextLost).not.toHaveBeenCalled();
    });

    it('does not start the loop of a stage that is gone', () => {
        makeStage();
        stage.dispose();
        stage.start();
        expect(stage.renderer.setAnimationLoop).not.toHaveBeenCalledWith(expect.any(Function));
    });
});

describe('reading a paged file', () => {
    afterEach(() => { vi.unstubAllGlobals(); FakePagedSplats.held = false; });

    it('streams a paged .rad through the Hub range transport, past the HTTP cache', async () => {
        const fetch = vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4]), {
            status: 206, headers: { 'Content-Range': 'bytes 0-3/10' }
        }));
        vi.stubGlobal('fetch', fetch);
        makeStage();
        stage.loadMesh({ url: '/build/h@v/splat/scene.rad', paged: true });

        const { paged, url } = FakeSplatMesh.last.options;
        expect(paged).toBeInstanceOf(FakePagedSplats);
        expect(paged.options.fileType).toBe(SplatFileType.RAD);
        // The mesh still has the url (Spark starts the same way), the reads are the transport's
        expect(url).toBe('/build/h@v/splat/scene.rad');
        const bytes = await paged.options.fetchSource.fetchRange(new AbortController().signal, 0, 4);
        expect([...bytes]).toEqual([1, 2, 3, 4]);
        expect(fetch).toHaveBeenCalledWith('/build/h@v/splat/scene.rad',
            expect.objectContaining({ cache: 'no-store', headers: { Range: 'bytes=0-3' } }));
    });

    it('fails when the header of a paged file cannot be read, though Spark says the mesh is initialized', async () => {
        FakePagedSplats.held = true;
        makeStage();
        const loading = stage.loadMesh({ url: '/build/h@v/splat/scene.rad', paged: true });
        FakeSplatMesh.last.finish();
        FakePagedSplats.last.headerFailed(new Error('answered 404'));
        await expect(loading).rejects.toThrow('answered 404');
    });

    it('is loaded once the header of a paged file is read, and not before', async () => {
        FakePagedSplats.held = true;
        makeStage();
        const settled = vi.fn();
        const loading = stage.loadMesh({ url: '/build/h@v/splat/scene.rad', paged: true }).then(settled);
        FakeSplatMesh.last.finish();
        await Promise.resolve();
        await Promise.resolve();
        expect(settled).not.toHaveBeenCalled();

        FakePagedSplats.last.headerRead();
        await loading;
        expect(settled).toHaveBeenCalledWith(FakeSplatMesh.last);
    });

    it('ends with nothing when the stage is disposed while the header is read, even if that read fails then', async () => {
        FakePagedSplats.held = true;
        makeStage();
        const loading = stage.loadMesh({ url: '/build/h@v/splat/scene.rad', paged: true });
        FakeSplatMesh.last.finish();
        stage.dispose();
        FakePagedSplats.last.headerFailed(new DOMException('Aborted', 'AbortError'));
        expect(await loading).toBeNull();
    });

    it('leaves a whole file to Spark', () => {
        makeStage();
        stage.loadMesh({ url: 'a.spz', lod: true });
        expect(FakeSplatMesh.last.options.paged).toBeUndefined();
    });
});

describe('a load that the page outlives', () => {
    it('ends with nothing when the stage is disposed before the mesh has loaded, and releases the mesh', async () => {
        const onProgress = vi.fn();
        makeStage();
        const loading = stage.loadMesh({ url: 'a.rad', paged: true }, onProgress);
        const mesh = FakeSplatMesh.last;
        mesh.options.onProgress({ lengthComputable: true, loaded: 1, total: 4 });
        expect(onProgress).toHaveBeenLastCalledWith(0.25);

        stage.dispose();
        mesh.options.onProgress({ lengthComputable: true, loaded: 2, total: 4 });
        mesh.finish();

        expect(await loading).toBeNull();
        expect(onProgress).toHaveBeenCalledTimes(1);
        expect(mesh.dispose).toHaveBeenCalledTimes(1);
        expect(stage.scene.children).toEqual([]);
        expect(stage.renderer.setAnimationLoop).not.toHaveBeenCalledWith(expect.any(Function));
    });

    it('swallows the failure of a load that was abandoned, but not of one that was not', async () => {
        makeStage();
        const abandoned = stage.loadMesh({ url: 'a.spz' });
        const mesh = FakeSplatMesh.last;
        stage.dispose();
        mesh.fail(new Error('aborted'));
        expect(await abandoned).toBeNull();

        makeStage();
        const failing = stage.loadMesh({ url: 'b.spz' });
        FakeSplatMesh.last.fail(new Error('Failed to fetch'));
        await expect(failing).rejects.toThrow('Failed to fetch');
    });

    it('does not create a mesh once the stage is gone', async () => {
        makeStage();
        FakeSplatMesh.last = null;
        stage.dispose();
        expect(await stage.loadMesh({ url: 'a.spz' })).toBeNull();
        expect(FakeSplatMesh.last).toBeNull();
    });
});

describe('WebGL 2 check', () => {
    const canvasWith = gl => () => ({ getContext: vi.fn(type => (type === 'webgl2' ? gl : null)) });

    it('passes when a WebGL 2 context can be created, and frees the probe context', () => {
        const loseContext = vi.fn();
        const gl = { getExtension: vi.fn(() => ({ loseContext })) };
        expect(supportsWebGL2(canvasWith(gl))).toBe(true);
        expect(() => assertWebGL2(canvasWith(gl))).not.toThrow();
        expect(loseContext).toHaveBeenCalled();
    });

    it('says what is missing and what to do when there is none', () => {
        expect(supportsWebGL2(canvasWith(null))).toBe(false);
        expect(() => assertWebGL2(canvasWith(null))).toThrow(/WebGL 2.*hardware acceleration/);
        expect(supportsWebGL2(() => { throw new Error('no canvas'); })).toBe(false);
    });
});

describe('memory budget of the paged splats', () => {
    const LOW = { maxSh: 0, lodScale: 0.5, lodSplatScale: 0.25, pixelRatio: 1, pagedScale: 0.5 };
    const HIGH = { maxSh: 3, lodScale: 1, lodSplatScale: 1, pixelRatio: 2, pagedScale: 1 };
    const DESKTOP_4GB = { memoryGb: 4, mobile: false, shDegree: 3 };

    it('gives Spark the pool of the device instead of its own 16.7 million splats', () => {
        makeStage({ streaming: true, memory: DESKTOP_4GB });
        expect(stage.spark.options.maxPagedSplats).toBe(4456448);
        expect(stage.memoryBudget).toMatchObject({ pages: 68, maxPagedSplats: 4456448, bytes: 855638016 });
    });

    it('reads the memory of the device from the browser when it is not given: 4 GB, assumed, when the browser does not report it', () => {
        vi.stubGlobal('screen', { width: 1280 });
        vi.stubGlobal('navigator', { maxTouchPoints: 0 });
        makeStage({ streaming: true, memory: { shDegree: 3 } });
        expect(stage.spark.options.maxPagedSplats).toBe(4456448);
        expect(stage.memoryReported).toBe(false);
        stage.dispose();

        vi.stubGlobal('navigator', { maxTouchPoints: 0, deviceMemory: 8 });
        makeStage({ streaming: true, memory: { shDegree: 3 } });
        expect(stage.spark.options.maxPagedSplats).toBe(8912896);
        expect(stage.memoryReported).toBe(true);
        stage.dispose();

        // a phone that does not report its memory: half the share of 4 GB
        vi.stubGlobal('screen', { width: 390 });
        vi.stubGlobal('navigator', { maxTouchPoints: 5 });
        makeStage({ streaming: true, memory: { shDegree: 3 } });
        expect(stage.spark.options.maxPagedSplats).toBe(2228224);
    });

    it('sizes the pool from the splats of a scene that is small', () => {
        makeStage({ streaming: true, memory: { ...DESKTOP_4GB, shDegree: 0, splatCount: 1100000 } });
        expect(stage.spark.options.maxPagedSplats).toBe(34 * 65536);
    });

    it('narrows the pool in the low preset while Spark has not made it, and leaves it alone afterwards', () => {
        makeStage({ streaming: true, memory: DESKTOP_4GB });
        stage.applyQuality(LOW);
        expect(stage.spark.maxPagedSplats).toBe(34 * 65536);
        expect(stage.memoryBudget.pages).toBe(34);
        stage.applyQuality(HIGH);
        expect(stage.spark.maxPagedSplats).toBe(68 * 65536);

        // Spark made the pool: its size is fixed, so the budget shown stays the one allocated
        stage.spark.pager = { maxPages: 68 };
        stage.applyQuality(LOW);
        expect(stage.spark.maxPagedSplats).toBe(68 * 65536);
        expect(stage.memoryBudget.pages).toBe(68);
    });

    it('does not ask Spark for a pool when the file is not paged', () => {
        makeStage({ streaming: false, memory: DESKTOP_4GB });
        expect(stage.spark.options).not.toHaveProperty('maxPagedSplats');
        stage.applyQuality(LOW);
        expect(stage.spark.maxPagedSplats).toBeUndefined();
    });
});

describe('progressFraction', () => {
    it('is the fraction loaded, or null when the total is not known', () => {
        expect(progressFraction({ lengthComputable: true, loaded: 25, total: 100 })).toBe(0.25);
        expect(progressFraction({ lengthComputable: true, loaded: 120, total: 100 })).toBe(1);
        expect(progressFraction({ lengthComputable: false, loaded: 25, total: 0 })).toBeNull();
        expect(progressFraction({ lengthComputable: true, loaded: 25, total: 0 })).toBeNull();
    });
});
