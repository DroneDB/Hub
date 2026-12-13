import { describe, it, expect } from 'vitest';
import { Vector4 } from 'three';
import { readSource } from '@/specs/cssSource';
import { useTargetPixels } from './targetPixels';

/** The rectangles of a three.js renderer: what it multiplies by the ratio, and what reaches WebGL. */
function makeRenderer(ratio, width, height) {
    const canvas = { viewport: new Vector4(0, 0, width, height), scissor: new Vector4(0, 0, width, height) };
    const gl = { viewport: null, scissor: null };
    let target = null;
    const toGl = (name, rect) => { gl[name] = rect.toArray(); };
    const setter = name => (x, y, w, h) => {
        if (x.isVector4) canvas[name].copy(x); else canvas[name].set(x, y, w, h);
        toGl(name, canvas[name].clone().multiplyScalar(ratio));
    };
    const renderer = {
        setViewport: setter('viewport'),
        setScissor: setter('scissor'),
        getViewport: out => out.copy(canvas.viewport),
        getScissor: out => out.copy(canvas.scissor),
        getRenderTarget: () => target,
        setRenderTarget: next => {
            target = next;
            ['viewport', 'scissor'].forEach(name => toGl(name, next ? new Vector4(0, 0, next.width, next.height) : canvas[name].clone().multiplyScalar(ratio)));
        },
        // As three.js does, through the method of the object
        setSize(w, h) { this.setViewport(0, 0, w, h); },
        setDrawingBufferSize(w, h) { this.setViewport(0, 0, w, h); },
        state: { viewport: rect => toGl('viewport', rect), scissor: rect => toGl('scissor', rect) }
    };
    return { renderer, gl };
}

describe.each([1, 1.5, 2])('the rectangles of a renderer at a pixel ratio of %s', ratio => {
    const make = () => {
        const made = makeRenderer(ratio, 800, 600);
        useTargetPixels(made.renderer, Vector4);
        return made;
    };
    const onCanvas = [0, 0, 800 * ratio, 600 * ratio];

    it('are the pixels of the target while one is bound', () => {
        const { renderer, gl } = make();
        renderer.setRenderTarget({ width: 256, height: 128 });
        renderer.setViewport(0, 0, 256, 128);
        renderer.setScissor(10, 20, 30, 40);
        expect(gl).toEqual({ viewport: [0, 0, 256, 128], scissor: [10, 20, 30, 40] });
    });

    it('a pass that leaves its target\'s rectangle does not change the one of the canvas (Giro3D\'s point clouds)', () => {
        const { renderer, gl } = make();
        renderer.setRenderTarget({ width: 1600, height: 1200 });
        renderer.setViewport(0, 0, 1600, 1200);
        renderer.setRenderTarget(null);
        expect(gl.viewport).toEqual(onCanvas);
    });

    it('can be read and put back, before or after the target is left (Giro3D\'s map tiles)', () => {
        const { renderer, gl } = make();
        const viewport = renderer.getViewport(new Vector4());
        const scissor = renderer.getScissor(new Vector4());
        const outer = { width: 1600, height: 1200 };
        renderer.setRenderTarget(outer);
        renderer.setRenderTarget({ width: 256, height: 256 });
        renderer.setViewport(0, 0, 256, 256);
        renderer.setRenderTarget(outer);
        renderer.setScissor(scissor);
        renderer.setViewport(viewport);
        expect(gl.viewport).toEqual([0, 0, 1600, 1200]);
        renderer.setRenderTarget(null);
        renderer.setScissor(scissor);
        renderer.setViewport(viewport);
        expect(gl).toEqual({ viewport: onCanvas, scissor: onCanvas });
    });

    it.each(['setSize', 'setDrawingBufferSize'])('a new size of the canvas (%s) is the canvas\'s, also while a target is bound', method => {
        const { renderer, gl } = make();
        renderer.setRenderTarget({ width: 256, height: 256 });
        renderer[method](1000, 700);
        renderer.setRenderTarget(null);
        expect(gl.viewport).toEqual([0, 0, 1000 * ratio, 700 * ratio]);
        // ...and only then
        renderer.setRenderTarget({ width: 256, height: 256 });
        renderer.setViewport(0, 0, 256, 256);
        renderer.setRenderTarget(null);
        expect(gl.viewport).toEqual([0, 0, 1000 * ratio, 700 * ratio]);
    });

    it('are in CSS px on the canvas, as three.js has them', () => {
        const { renderer, gl } = make();
        renderer.setViewport(10, 20, 100, 50);
        expect(gl.viewport).toEqual([10, 20, 100, 50].map(v => v * ratio));
    });
});

describe('the installed libraries work as useTargetPixels assumes', () => {
    const source = file => readSource(__dirname, `../../../../../node_modules/${file}`);

    it('three.js multiplies the rectangle by the ratio of the canvas, whatever is bound', () => {
        const renderer = source('three/src/renderers/WebGLRenderer.js');
        expect(renderer).toContain('state.viewport( _currentViewport.copy( _viewport ).multiplyScalar( _pixelRatio ).round() );');
        expect(renderer).toContain('state.scissor( _currentScissor.copy( _scissor ).multiplyScalar( _pixelRatio ).round() );');
        expect(renderer).toContain('_this.state = state;');
        // setSize and setDrawingBufferSize, the only ones in three.js that set the rectangle of the canvas
        expect(renderer.match(/this\.setViewport\( 0, 0, width, height \);/g)).toHaveLength(2);
    });

    it('Giro3D gives the size of the target, in the passes of a point cloud and in the tiles of a map', () => {
        expect(source('@giro3d/giro3d/renderer/PointCloudRenderer.js')).toContain('output != null ? output.width : camera.width');
        expect(source('@giro3d/giro3d/renderer/composition/WebGLComposer.js')).toContain('this._renderer.setViewport(0, 0, target.width, target.height);');
    });
});
