/**
 * The bm3d viewer on the real model stage: the events of the canvas, as the browser sends them, reach the viewer and
 * make the model again. Only what needs a GPU stands in: the renderer, the controls and the model.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';

const h = vi.hoisted(() => ({ models: [], targetErrors: [], renderers: [] }));
vi.mock('three', async importActual => ({
    ...await importActual(),
    // The stand-ins import three.js themselves, so they are there only once it has loaded
    WebGLRenderer: function (options) {
        const renderer = new StandIns.FakeRenderer(options);
        const gl = { isContextLost: () => false };
        renderer.getContext = () => gl;
        h.renderers.push(renderer);
        return renderer;
    }
}));
vi.mock('three/examples/jsm/controls/ArcballControls.js', async () => ({ ArcballControls: (await import('@/specs/threeStandIns')).FakeControls }));
vi.mock('bm3d-viewer', async () => {
    const { Object3D, MeshBasicMaterial, Sphere, Vector3 } = await vi.importActual('three');
    return {
        Bm3dObject: class extends Object3D {
            constructor(url, onLoad) {
                super();
                this.geometry = { boundingSphere: new Sphere(new Vector3(1, 2, 3), 4) };
                this.material = new MeshBasicMaterial();
                this.dispose = vi.fn();
                this.computePrincipalAxes = () => null;
                this.open = () => onLoad(this);
                h.models.push(this);
            }
        },
        setTargetError: (gl, pixels) => h.targetErrors.push(pixels)
    };
});

const StandIns = await import('@/specs/threeStandIns');
const { default: Bm3dViewer } = await import('./Bm3dViewer.vue');

const ViewerShell = { template: '<div class="area"><slot /></div>' };
const props = { entry: { path: 'house.obj', hash: 'h' }, dataset: { Entry: () => ({ getModelArtifact: () => '/model.bm3d' }) } };

let wrapper;
let frames;
beforeEach(() => {
    localStorage.clear();
    Object.values(h).forEach(list => { list.length = 0; });
    frames = [];
    vi.stubGlobal('requestAnimationFrame', fn => frames.push(fn));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.unstubAllGlobals();
});

/** The frames that are waiting. */
const runFrames = () => frames.splice(0).forEach(run => run());
const send = async type => {
    const event = new Event(type, { cancelable: true });
    wrapper.get('canvas').element.dispatchEvent(event);
    await flushPromises();
    return event;
};
const noticeText = () => wrapper.find('[data-testid="viewer-notice"]').text();

async function openModel() {
    wrapper = mount(Bm3dViewer, { props, global: { plugins: [PrimeVue], stubs: { ViewerShell } }, attachTo: document.body });
    await vi.waitFor(() => expect(h.models).toHaveLength(1));
    h.models[0].open();
    await flushPromises();
}

describe('Bm3dViewer on the model stage', () => {
    it('makes the model again when the canvas loses its context and gets it back', async () => {
        await openModel();
        const [model] = h.models;
        const [renderer] = h.renderers;
        const scene = model.parent;
        expect(scene.isScene).toBe(true);

        // Without preventDefault the browser never gives the context back
        expect((await send('webglcontextlost')).defaultPrevented).toBe(true);
        expect(model.dispose).toHaveBeenCalledTimes(1);
        expect(model.parent).toBeNull();
        expect(noticeText()).toContain('Restoring the model');
        renderer.render.mockClear();
        runFrames();
        expect(renderer.render).not.toHaveBeenCalled();

        await send('webglcontextrestored');
        const again = h.models[1];
        expect(h.models).toHaveLength(2);
        expect(again.parent).toBe(scene);
        expect(h.targetErrors).toEqual([0.5, 1]);
        expect(h.renderers).toHaveLength(1);
        runFrames();
        expect(renderer.render).toHaveBeenCalledWith(scene, expect.anything());

        again.open();
        await flushPromises();
        expect(again.scale.x).toBe(0.25);
        expect(noticeText()).toContain('Detail reduced on this device to keep the model open');
    });

    it('goes back to the level of the user and puts the focus on the view', async () => {
        await openModel();
        await send('webglcontextlost');
        await send('webglcontextrestored');
        h.models[1].open();
        await flushPromises();
        const button = wrapper.get('.viewer-notice-action');
        button.element.focus();
        await button.trigger('click');
        expect(h.targetErrors).toEqual([0.5, 1, 0.5]);
        expect(wrapper.find('[data-testid="viewer-notice"]').exists()).toBe(false);
        expect(document.activeElement).toBe(wrapper.get('.area').element);
    });

    it('listens to the canvas no more once it has gone', async () => {
        await openModel();
        const canvas = wrapper.get('canvas').element;
        wrapper.unmount();
        wrapper = null;
        const lost = new Event('webglcontextlost', { cancelable: true });
        canvas.dispatchEvent(lost);
        canvas.dispatchEvent(new Event('webglcontextrestored'));
        expect(lost.defaultPrevented).toBe(false);
        expect(h.models).toHaveLength(1);
        expect(h.models[0].dispose).toHaveBeenCalledTimes(1);
    });
});
