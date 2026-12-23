/**
 * Stand-ins for the parts of three.js that need a WebGL context or a layout, for the specs of the model
 * stage and of the viewer on it.
 */
import { vi } from 'vitest';
import { EventDispatcher, Group, Vector3 } from 'three';

/** A WebGL context is not available: the renderer is a recording stand-in on the real three.js classes. */
export class FakeRenderer {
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

/** The arcball controls, which record what they are asked. */
export class FakeControls extends EventDispatcher {
    constructor(camera, dom, scene) {
        super();
        Object.assign(this, { camera, dom, scene });
        this.target = new Vector3();
        this._gizmos = new Group();
        this.update = vi.fn();
        this.dispose = vi.fn();
        this.setGizmosVisible = vi.fn();
        this.setMouseAction = vi.fn();
        this.saveState = vi.fn();
        this.reset = vi.fn();
    }
}
