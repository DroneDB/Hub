import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { reactive, nextTick } from 'vue';
import * as THREE_BUILD from 'three';
import { createModelStage, legacyLook, homeViewOf, DEFAULT_HOME_VIEW } from './modelStage';
import { fitDistance } from '@/features/viewers/unified/sceneUtils';

/** A WebGL context is not available: the renderer is a recording stand-in on the real three.js classes. */
class FakeRenderer {
    constructor({ canvas }) {
        this.domElement = canvas;
        this.ratio = 1;
        this.setSize = vi.fn((w, h) => { canvas.width = Math.floor(w * this.ratio); canvas.height = Math.floor(h * this.ratio); });
        this.render = vi.fn();
        this.dispose = vi.fn();
        this.forceContextLoss = vi.fn();
        this.setClearColor = vi.fn();
        this.setPixelRatio = vi.fn(r => { this.ratio = r; });
    }
    getPixelRatio() { return this.ratio; }
}
const THREE = { ...THREE_BUILD, WebGLRenderer: FakeRenderer };

class FakeControls extends THREE_BUILD.EventDispatcher {
    constructor(camera, dom, scene) {
        super();
        Object.assign(this, { camera, dom, scene });
        this.target = new THREE_BUILD.Vector3();
        this._gizmos = new THREE_BUILD.Group();
        this.update = vi.fn();
        this.dispose = vi.fn();
        this.setGizmosVisible = vi.fn();
        this.saveState = vi.fn();
        this.reset = vi.fn();
    }
}

let canvas;
let settings;
let frames;
let stage;

function makeStage(callbacks = {}) {
    stage = createModelStage({ THREE, ArcballControls: FakeControls, canvas, settings, ...callbacks });
    return stage;
}
/** Sets the size the canvas has on the page (happy-dom has no layout). */
function sizeCanvas(width, height) {
    Object.defineProperty(canvas, 'clientWidth', { value: width, configurable: true });
    Object.defineProperty(canvas, 'clientHeight', { value: height, configurable: true });
}
const runFrame = () => { const run = frames.shift(); run(); };

beforeEach(() => {
    canvas = document.createElement('canvas');
    sizeCanvas(800, 400);
    settings = reactive({ ambientIntensity: 0.4, directionalIntensity: 0.7, shininess: 25 });
    frames = [];
    vi.stubGlobal('requestAnimationFrame', fn => frames.push(fn));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
});
afterEach(() => {
    stage?.dispose();
    stage = null;
    vi.unstubAllGlobals();
});

describe('lighting', () => {
    it('starts with the settings on the lights and the shaded material', () => {
        makeStage();
        const lights = stage.scene.children.filter(c => c.isLight);
        expect(lights.find(l => l.isAmbientLight).intensity).toBe(0.4 * Math.PI);
        expect(lights.filter(l => l.isDirectionalLight).map(l => l.intensity)).toEqual([0.7 * Math.PI, 0.7 * Math.PI]);
        expect(stage.material.shininess).toBe(25);
    });

    it('follows a change of the settings', async () => {
        makeStage();
        settings.ambientIntensity = 2;
        settings.directionalIntensity = 1.5;
        settings.shininess = 80;
        await nextTick();
        const lights = stage.scene.children.filter(c => c.isLight);
        expect(lights.find(l => l.isAmbientLight).intensity).toBe(2 * Math.PI);
        expect(lights.filter(l => l.isDirectionalLight).map(l => l.intensity)).toEqual([1.5 * Math.PI, 1.5 * Math.PI]);
        expect(stage.material.shininess).toBe(80);
    });

    it('stops following the settings once disposed', async () => {
        makeStage();
        stage.dispose();
        settings.ambientIntensity = 3;
        await nextTick();
        expect(stage.scene.children.find(c => c.isAmbientLight).intensity).toBe(0.4 * Math.PI);
        stage = null;
    });
});

// The build the Nexus viewer works with (three.js r124): lights as they are, no colour management
const LEGACY_THREE = { ...THREE, REVISION: '124', LinearSRGBColorSpace: undefined };
const LEGACY_COLOR_SPACE = undefined;

const lightsOf = s => s.scene.children.filter(c => c.isLight);
const intensitiesOf = s => ({
    ambient: lightsOf(s).find(l => l.isAmbientLight).intensity,
    hemisphere: lightsOf(s).find(l => l.isHemisphereLight).intensity,
    directional: lightsOf(s).filter(l => l.isDirectionalLight).map(l => l.intensity)
});
const channels = c => [c.r, c.g, c.b];

describe('the look of the Nexus viewer on a modern three.js', () => {
    it('legacyLook: PI for the physical lights of r165 and later, 1 before, colour management from r152', () => {
        expect(legacyLook(THREE)).toEqual({ lightScale: Math.PI, colourManaged: true });
        expect(legacyLook({ REVISION: '164', LinearSRGBColorSpace: 'srgb-linear' })).toEqual({ lightScale: 1, colourManaged: true });
        expect(legacyLook({ REVISION: '151' })).toEqual({ lightScale: 1, colourManaged: false });
        expect(legacyLook(LEGACY_THREE)).toEqual({ lightScale: 1, colourManaged: false });
    });

    it('scales every light by PI so that a setting gives the shading of r124 (the fill of the hemisphere too)', () => {
        makeStage();
        expect(intensitiesOf(stage)).toEqual({
            ambient: 0.4 * Math.PI, hemisphere: 0.4 * Math.PI, directional: [0.7 * Math.PI, 0.7 * Math.PI]
        });
    });

    it('renders without sRGB encoding, as the bm3d textures and vertex colours are not decoded from it', () => {
        makeStage();
        expect(stage.renderer.outputColorSpace).toBe(THREE_BUILD.LinearSRGBColorSpace);
    });

    it('reads the colours of the stage as the raw values of their hex codes, with no conversion to linear', () => {
        makeStage();
        expect(channels(stage.scene.background)).toEqual([0x1a / 255, 0x1a / 255, 0x2e / 255]);
        expect(channels(stage.scene.fog.color)).toEqual(channels(stage.scene.background));
        expect(channels(stage.scene.children.find(l => l.isHemisphereLight).groundColor)).toEqual([0x44 / 255, 0x44 / 255, 0x44 / 255]);
        expect(channels(stage.material.color)).toEqual([0xaa / 255, 0xaa / 255, 0xaa / 255]);
        expect(channels(stage.material.specular)).toEqual([0x44 / 255, 0x44 / 255, 0x44 / 255]);
        stage.setMaterialColor(0xffffff);
        expect(channels(stage.material.color)).toEqual([1, 1, 1]);
        stage.setMaterialColor(0x808080);
        expect(channels(stage.material.color)).toEqual([0x80 / 255, 0x80 / 255, 0x80 / 255]);
    });
});

describe('the legacy three.js (r124)', () => {
    it('is left as it was: the settings are the intensities, the output colour space is not touched', () => {
        stage = createModelStage({ THREE: LEGACY_THREE, ArcballControls: FakeControls, canvas, settings });
        expect(intensitiesOf(stage)).toEqual({ ambient: 0.4, hemisphere: 0.4, directional: [0.7, 0.7] });
        expect(stage.renderer.outputColorSpace).toBe(LEGACY_COLOR_SPACE);
    });
});

describe('the shaded material', () => {
    it('draws both sides of the triangles: meshes wound clockwise or of mixed winding, and surfaces seen from below', () => {
        makeStage();
        expect(stage.material.side).toBe(THREE_BUILD.DoubleSide);
    });
});

describe('frameModel', () => {
    it('scales the model to the unit sphere and moves the centre of its sphere to the origin', () => {
        makeStage();
        const object = new THREE_BUILD.Object3D();
        stage.frameModel(object, { center: { x: 10, y: -4, z: 2 }, radius: 4 });
        expect(object.scale.toArray()).toEqual([0.25, 0.25, 0.25]);
        expect(object.position.toArray()).toEqual([-2.5, 1, -0.5]);
    });
});

describe('resetView (Home)', () => {
    it('puts the camera back where the model is framed, after a rotation, a pan, a zoom and a change of the field of view', () => {
        makeStage();
        stage.start();
        const framed = stage.camera.position.clone();
        expect(framed.x).toBeCloseTo(0, 6);
        expect(framed.y).toBeCloseTo(0, 6);

        stage.camera.position.set(2, -1, 0.5);
        stage.camera.quaternion.set(0.3, 0.2, 0.1, 0.9).normalize();
        stage.camera.up.set(1, 0, 0);
        stage.camera.zoom = 3;
        stage.camera.fov = 60;
        stage.controls.target.set(0.4, 0.2, 0);
        stage.controls._gizmos.position.set(0.5, 0.1, 0);
        stage.resetView();

        expect(stage.camera.position.x).toBeCloseTo(0, 6);
        expect(stage.camera.position.y).toBeCloseTo(0, 6);
        expect(stage.camera.position.z).toBeCloseTo(fitDistance(1, 35, 2, 1.25), 6);
        expect(stage.camera.quaternion.toArray()).toEqual([0, 0, 0, 1]);
        expect(stage.camera.up.toArray()).toEqual([0, 1, 0]);
        expect(stage.camera.zoom).toBe(1);
        expect(stage.camera.fov).toBe(35);
        expect(stage.controls.target.toArray()).toEqual([0, 0, 0]);
        expect(stage.controls._gizmos.position.toArray()).toEqual([0, 0, 0]);
        // The controls drop their own state through the framing they were just given
        expect(stage.controls.saveState).toHaveBeenCalledTimes(1);
        expect(stage.controls.reset).toHaveBeenCalledTimes(1);
        expect(stage.controls.saveState.mock.invocationCallOrder[0]).toBeLessThan(stage.controls.reset.mock.invocationCallOrder[0]);
    });

    it('stops the inertia the controls still run, and keeps the fit to the canvas that follows', () => {
        makeStage();
        stage.start();
        stage.controls._animationId = 7;
        stage.resetView();
        expect(cancelAnimationFrame).toHaveBeenCalledWith(7);
        expect(stage.controls._animationId).toBe(-1);

        // A resize after Home scales the framed distance, not a stale one
        sizeCanvas(400, 800);
        runFrame();
        expect(stage.camera.position.z).toBeCloseTo(fitDistance(1, 35, 0.5, 1.25), 6);
    });
});

describe('the view of Home and the shape of the model', () => {
    const shape = (normal, thickness = 0) => {
        // two axes in the plane, then its normal
        const a = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
        const n = new THREE_BUILD.Vector3(...normal).normalize();
        const u = new THREE_BUILD.Vector3(...a).projectOnPlane(n).normalize();
        const v = new THREE_BUILD.Vector3().crossVectors(n, u);
        return { center: [0, 0, 0], axes: [u.toArray(), v.toArray(), n.toArray()], extents: [2, 1, thickness] };
    };
    const expectVector = (got, want) => got.forEach((x, i) => expect(x).toBeCloseTo(want[i], 6));

    it('keeps the view from +z for a model with a thickness, or with no shape known', () => {
        expect(homeViewOf(null)).toBe(DEFAULT_HOME_VIEW);
        expect(homeViewOf(shape([0, 1, 0], 0.5))).toBe(DEFAULT_HOME_VIEW);
    });

    it('looks along the normal of a flat model from the side of its largest component: from above a Y-up quad, with -z up', () => {
        const view = homeViewOf(shape([0, -1, 0]));
        expectVector(view.direction, [0, 1, 0]);
        expectVector(view.up, [0, 0, -1]);
    });

    it('looks at a plane that holds the z axis from its side, with +y up, and at a tilted terrain along its normal', () => {
        const side = homeViewOf(shape([-1, 0, 0]));
        expectVector(side.direction, [1, 0, 0]);
        expectVector(side.up, [0, 1, 0]);
        const normal = new THREE_BUILD.Vector3(0.008, -0.167, 0.986).normalize().toArray();
        const terrain = homeViewOf(shape(normal, 0.01));
        expectVector(terrain.direction, normal);
        expect(terrain.up[0] * normal[0] + terrain.up[1] * normal[1] + terrain.up[2] * normal[2]).toBeCloseTo(0, 6);
        expect(Math.hypot(...terrain.up)).toBeCloseTo(1, 6);
    });

    it('frameShape puts the camera on the normal of a flat model, looking at it, and Home goes back there', () => {
        makeStage();
        stage.start();
        stage.frameShape(shape([0, 1, 0]));
        const distance = fitDistance(1, 35, 2, 1.25);
        expectVector(stage.camera.position.toArray(), [0, distance, 0]);
        expectVector(stage.camera.getWorldDirection(new THREE_BUILD.Vector3()).toArray(), [0, -1, 0]);
        expectVector(stage.camera.up.toArray(), [0, 0, -1]);
        stage.camera.position.set(1, 2, 3);
        stage.resetView();
        expectVector(stage.camera.position.toArray(), [0, distance, 0]);
    });

    it('frameShape leaves the camera where the user moved it, and Home then takes the view of the shape', () => {
        makeStage();
        stage.start();
        stage.controls.dispatchEvent({ type: 'start' });
        stage.camera.position.set(1, 2, 3);
        stage.frameShape(shape([1, 0, 0]));
        expect(stage.camera.position.toArray()).toEqual([1, 2, 3]);
        stage.resetView();
        expectVector(stage.camera.position.toArray(), [fitDistance(1, 35, 2, 1.25), 0, 0]);
    });
});

describe('render loop', () => {
    it('sizes the canvas and fits the camera to the shape of the view, then renders and updates the controls', () => {
        makeStage();
        stage.start();   // draws the first frame at once
        expect(stage.renderer.setSize).toHaveBeenCalledWith(800, 400, false);
        expect(stage.camera.aspect).toBe(2);
        expect(stage.camera.position.length()).toBeCloseTo(fitDistance(1, stage.camera.fov, 2, 1.25), 6);
        expect(stage.renderer.render).toHaveBeenCalledWith(stage.scene, stage.camera);
        expect(stage.controls.update).toHaveBeenCalledTimes(1);
    });

    it('sizes the canvas again only when its size changed, keeping the view the user has around the pivot', () => {
        makeStage();
        stage.start();
        stage.renderer.setSize.mockClear();
        runFrame();
        expect(stage.renderer.setSize).not.toHaveBeenCalled();

        // The user panned and zoomed: the pivot is off the origin, the camera stands 3 from it. The
        // camera keeps its zoom relative to the fitted distance and its pivot
        stage.controls._gizmos.position.set(0.5, 0, 0);
        stage.camera.position.set(0.5, 0, 3);
        sizeCanvas(400, 800);
        runFrame();
        expect(stage.renderer.setSize).toHaveBeenCalledWith(400, 800, false);
        const wide = fitDistance(1, stage.camera.fov, 2, 1.25);
        const tall = fitDistance(1, stage.camera.fov, 0.5, 1.25);
        expect(stage.camera.position.x).toBeCloseTo(0.5, 6);
        expect(stage.camera.position.z).toBeCloseTo(3 * tall / wide, 6);
    });

    it('does not size the canvas again on every frame when the pixel ratio is not 1', () => {
        vi.stubGlobal('devicePixelRatio', 2);
        makeStage();
        stage.start();
        expect(stage.renderer.setSize).toHaveBeenCalledTimes(1);
        expect(canvas.width).toBe(1600);
        runFrame();
        runFrame();
        expect(stage.renderer.setSize).toHaveBeenCalledTimes(1);
    });

    it.each([[3, 2], [2, 2], [1.5, 1.5], [1, 1]])('draws at min(devicePixelRatio, 2): %s gives %s', (dpr, applied) => {
        vi.stubGlobal('devicePixelRatio', dpr);
        makeStage();
        expect(stage.renderer.setPixelRatio).toHaveBeenCalledWith(applied);
        stage.start();
        expect(canvas.width).toBe(800 * applied);
        expect(canvas.height).toBe(400 * applied);
    });

    it('follows a screen with another ratio: the canvas is sized again on the next frame, and not after dispose', () => {
        let onChange;
        const stop = vi.fn();
        vi.stubGlobal('matchMedia', () => ({ addEventListener: (type, fn) => { onChange = fn; }, removeEventListener: stop }));
        vi.stubGlobal('devicePixelRatio', 1);
        makeStage();
        stage.start();
        expect(canvas.width).toBe(800);
        vi.stubGlobal('devicePixelRatio', 2);
        onChange();
        expect(stage.renderer.setPixelRatio).toHaveBeenLastCalledWith(2);
        runFrame();
        expect(canvas.width).toBe(1600);
        stage.dispose();
        expect(stop).toHaveBeenCalled();
    });

    it('asks for one frame at a time, and starting twice does not double the loop', () => {
        makeStage();
        stage.start();
        stage.start();
        expect(frames).toHaveLength(1);
        expect(stage.renderer.render).toHaveBeenCalledTimes(1);
        runFrame();
        expect(frames).toHaveLength(1);
    });

    it('dispose cancels the loop and releases the controls, the material and the renderer', () => {
        makeStage();
        stage.start();
        stage.dispose();
        expect(cancelAnimationFrame).toHaveBeenCalled();
        expect(stage.controls.dispose).toHaveBeenCalled();
        expect(stage.renderer.dispose).toHaveBeenCalled();
        expect(stage.renderer.forceContextLoss).toHaveBeenCalledTimes(1);
        stage = null;
    });
});

describe('context loss', () => {
    const lose = () => {
        const event = new Event('webglcontextlost', { cancelable: true });
        canvas.dispatchEvent(event);
        return event;
    };
    const restore = () => canvas.dispatchEvent(new Event('webglcontextrestored'));

    it('asks the browser for the context back and tells the viewer when it is lost and when it is back', () => {
        const onContextLost = vi.fn();
        const onContextRestored = vi.fn();
        makeStage({ onContextLost, onContextRestored });
        const event = lose();
        expect(event.defaultPrevented).toBe(true);
        expect(onContextLost).toHaveBeenCalledTimes(1);
        expect(onContextRestored).not.toHaveBeenCalled();
        restore();
        expect(onContextRestored).toHaveBeenCalledTimes(1);
    });

    it('draws nothing while the context is gone, keeps the loop and the camera, and draws again when it is back', () => {
        makeStage();
        stage.start();
        stage.camera.position.set(1, 2, 3);
        stage.renderer.render.mockClear();
        stage.renderer.setSize.mockClear();

        lose();
        sizeCanvas(400, 800);
        runFrame();
        runFrame();
        expect(stage.renderer.render).not.toHaveBeenCalled();
        expect(stage.renderer.setSize).not.toHaveBeenCalled();
        // The loop goes on asking for frames, so it needs no restart
        expect(frames).toHaveLength(1);
        expect(stage.camera.position.toArray()).toEqual([1, 2, 3]);

        restore();
        runFrame();
        expect(stage.renderer.render).toHaveBeenCalledTimes(1);
        // The size it missed is followed now
        expect(stage.renderer.setSize).toHaveBeenCalledWith(400, 800, false);
    });

    it('draws nothing in the frames between the loss and its event, which come after the context is gone', () => {
        makeStage();
        stage.start();
        stage.renderer.render.mockClear();
        let gone = true;
        stage.renderer.getContext = () => ({ isContextLost: () => gone });
        runFrame();
        expect(stage.renderer.render).not.toHaveBeenCalled();
        expect(frames).toHaveLength(1);
        gone = false;
        runFrame();
        expect(stage.renderer.render).toHaveBeenCalledTimes(1);
    });

    it('follows more than one loss', () => {
        const onContextLost = vi.fn();
        const onContextRestored = vi.fn();
        makeStage({ onContextLost, onContextRestored });
        for (let i = 0; i < 3; i++) {
            lose();
            restore();
        }
        expect(onContextLost).toHaveBeenCalledTimes(3);
        expect(onContextRestored).toHaveBeenCalledTimes(3);
    });

    it('needs no callbacks', () => {
        makeStage();
        expect(lose().defaultPrevented).toBe(true);
        expect(() => restore()).not.toThrow();
    });

    it('stops listening to the context when it is disposed, and a loss after that does nothing', () => {
        const onContextLost = vi.fn();
        const onContextRestored = vi.fn();
        makeStage({ onContextLost, onContextRestored });
        stage.dispose();
        stage = null;
        expect(() => { lose(); restore(); }).not.toThrow();
        expect(onContextLost).not.toHaveBeenCalled();
        expect(onContextRestored).not.toHaveBeenCalled();
    });
});
