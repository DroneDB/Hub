import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { rangeFetch } from '@/libs/http/rangeRequests';
import { PREF, setPref } from '@/libs/preferences';

const h = vi.hoisted(() => {
    const state = { models: [], calls: [], gl: { name: 'gl' }, stage: null, createStage: null, setTargetError: null, setMaxCacheSize: null, viewerModule: null };
    state.setTargetError = vi.fn((gl, pixels) => state.calls.push({ call: 'setTargetError', gl, pixels }));
    state.setMaxCacheSize = vi.fn();
    // The package as the Hub sees it: the model class and the functions that set the detail on a context
    state.viewerModule = () => ({
        Bm3dObject: class {
            constructor(url, onLoad, onUpdate, renderer, material, options) {
                Object.assign(this, { url, onLoad, onUpdate, renderer, material, options });
                this.geometry = { boundingSphere: { center: { x: 1, y: 2, z: 3 }, radius: 4 } };
                this.dispose = vi.fn();
                this.computePrincipalAxes = vi.fn(() => null);
                state.models.push(this);
                state.calls.push({ call: 'Bm3dObject' });
            }
        },
        setTargetError: state.setTargetError,
        setMaxCacheSize: state.setMaxCacheSize
    });
    return state;
});
vi.mock('bm3d-viewer', () => h.viewerModule());
vi.mock('./modelStage', () => ({
    createModelStage: vi.fn(options => {
        h.stage = {
            options,
            renderer: { name: 'renderer', getContext: () => h.gl },
            material: { vertexColors: false },
            setMaterialColor: vi.fn(),
            scene: { add: vi.fn() },
            frameModel: vi.fn(),
            frameShape: vi.fn(),
            resetView: vi.fn(),
            start: vi.fn(),
            dispose: vi.fn()
        };
        return h.stage;
    })
}));
vi.mock('three/examples/jsm/controls/ArcballControls.js', () => ({ ArcballControls: class ArcballControls {} }));

const { default: Bm3dViewer } = await import('./Bm3dViewer.vue');

const ARTIFACT = { role: 'model.bm3d', url: 'http://registry.invalid/orgs/o/ds/d/build/h/bm3d/model.bm3d' };
const entry = { path: 'house.obj', hash: 'h', artifacts: [ARTIFACT] };
const dataset = { Entry: vi.fn(e => ({ getModelArtifact: () => `/orgs/o/ds/d/build/${e.hash}/bm3d/model.bm3d` })) };
const ViewerShell = { props: { navToolbar: Boolean, gestures: Array }, emits: ['home'], template: '<div><slot /></div>' };

let wrapper;
async function open(props = { entry, dataset }) {
    wrapper = mount(Bm3dViewer, { props, global: { stubs: { ViewerShell } } });
    // three.js and the viewer are imported when the page opens: wait for the model, or for the error
    await vi.waitFor(() => expect(h.models.length > 0 || wrapper.vm.$.setupState.error !== '').toBe(true));
    await flushPromises();
    return h.models[0];
}
beforeEach(() => {
    h.models.length = 0;
    h.calls.length = 0;
    h.setTargetError.mockClear();
    h.setMaxCacheSize.mockClear();
    h.stage = null;
    localStorage.clear();
});
afterEach(() => wrapper?.unmount());

describe('Bm3dViewer', () => {
    it('opens the model of the entry with the decoder served by the Hub, on the renderer of the stage', async () => {
        const model = await open();
        expect(model.url).toBe('/orgs/o/ds/d/build/h/bm3d/model.bm3d');
        expect(model.options.decoderPath).toBe('/wasm/bm3d/');
        // Its ranges go past the HTTP cache, as every range the Hub reads
        expect(model.options.fetch).toBe(rangeFetch);
        // A node that arrives fades in over 300 ms
        expect(model.options.fade).toBe(300);
        expect(model.renderer).toBe(h.stage.renderer);
        expect(h.stage.scene.add).toHaveBeenCalledWith(model);
        expect(h.stage.start).toHaveBeenCalled();
        expect(h.stage.options.canvas).toBeInstanceOf(HTMLCanvasElement);
        // No material of the Hub: the viewer makes its own, double-sided, and sets the alpha test of
        // the cutouts on the model's material once a texture that cuts texels out has arrived
        expect(model.material).toBeUndefined();
    });

    it('frames the model on its sphere once the index is read', async () => {
        const model = await open();
        model.material = { map: null, vertexColors: false, isMeshLambertMaterial: true };
        model.onLoad(model);
        expect(h.stage.frameModel).toHaveBeenCalledWith(model, model.geometry.boundingSphere);
    });

    it('frames the model on its shape once node 0 has arrived, and once', async () => {
        const model = await open();
        let shape = null;
        model.computePrincipalAxes = vi.fn(() => shape);
        model.onUpdate(model);   // node 0 has not arrived
        expect(h.stage.frameShape).not.toHaveBeenCalled();
        shape = { center: [0, 0, 0], axes: [[1, 0, 0], [0, 0, 1], [0, 1, 0]], extents: [1, 1, 0] };
        model.onUpdate(model);
        model.onUpdate(model);
        expect(h.stage.frameShape).toHaveBeenCalledTimes(1);
        expect(h.stage.frameShape).toHaveBeenCalledWith(shape);
    });

    it('asks for the navigation toolbar with the gestures of the arcball, and Home puts the camera back to the framing of the stage', async () => {
        await open();
        const shell = wrapper.findComponent(ViewerShell);
        expect(shell.props('navToolbar')).toBe(true);
        expect(shell.props('gestures').map(g => g.action)).toEqual(expect.arrayContaining(['Rotate', 'Pan', 'Zoom']));
        expect(h.stage.resetView).not.toHaveBeenCalled();
        // The button and the keys Home, H and 0 are ViewerShell's: they all arrive as its home event
        shell.vm.$emit('home');
        shell.vm.$emit('home');
        expect(h.stage.resetView).toHaveBeenCalledTimes(2);
    });

    it('Home before the stage exists does nothing', async () => {
        wrapper = mount(Bm3dViewer, { props: { entry, dataset: { Entry: () => ({ getModelArtifact: () => { throw new Error('x'); } }) } }, global: { stubs: { ViewerShell } } });
        wrapper.findComponent(ViewerShell).vm.$emit('home');
        await flushPromises();
        expect(h.stage).toBeNull();
    });

    it('shades a model with normals and no texture with the material of the stage, with its vertex colours', async () => {
        const model = await open();
        model.material = { map: null, vertexColors: true, isMeshLambertMaterial: true };
        model.onLoad(model);
        expect(model.material).toBe(h.stage.material);
        expect(h.stage.material.vertexColors).toBe(true);
        expect(h.stage.setMaterialColor).toHaveBeenCalledWith(0xffffff);
    });

    it('keeps the material the viewer made for a textured model', async () => {
        const model = await open();
        const own = { map: {}, vertexColors: false, isMeshLambertMaterial: true };
        model.material = own;
        model.onLoad(model);
        expect(model.material).toBe(own);
    });

    it('keeps the material the viewer made for a model without normals: no light shades it', async () => {
        const model = await open();
        const basic = { map: null, vertexColors: true, isMeshBasicMaterial: true };
        model.material = basic;
        model.onLoad(model);
        expect(model.material).toBe(basic);
    });

    it('says a model that cannot be opened, and only logs a node that cannot be read', async () => {
        const model = await open();
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        model.options.onError(new Error('node 7 is corrupt'), 7);
        expect(log).toHaveBeenCalled();
        expect(wrapper.vm.$.setupState.error).toBe('');
        model.options.onError(new Error('http error 404'));
        expect(wrapper.vm.$.setupState.error).toContain('http error 404');
        log.mockRestore();
    });

    it('frees the model and the stage when it goes away', async () => {
        const model = await open();
        const stage = h.stage;
        wrapper.unmount();
        expect(model.dispose).toHaveBeenCalled();
        expect(stage.dispose).toHaveBeenCalled();
    });

    it('shows the error of an entry that lists no model', async () => {
        const missing = { Entry: () => ({ getModelArtifact: () => { throw new Error('The 3D model is not available.'); } }) };
        await open({ entry, dataset: missing });
        expect(h.models).toHaveLength(0);
        expect(wrapper.vm.$.setupState.error).toContain('The 3D model is not available');
    });
});

describe('Bm3dViewer detail of the model', () => {
    const targetErrors = () => h.calls.filter(c => c.call === 'setTargetError');

    it('sets the error of the default detail on the context of the stage, once, before the model is created', async () => {
        await open();
        expect(h.calls).toEqual([{ call: 'setTargetError', gl: h.gl, pixels: 0.5 }, { call: 'Bm3dObject' }]);
        expect(h.setTargetError).toHaveBeenCalledTimes(1);
    });

    it.each([['balanced', 1], ['saver', 2], ['high', 0.5]])('opens a model at the stored detail %s with %s pixels', async (detail, pixels) => {
        setPref(PREF.MODEL_DETAIL, detail);
        await open();
        expect(h.calls).toEqual([{ call: 'setTargetError', gl: h.gl, pixels }, { call: 'Bm3dObject' }]);
    });

    it('reads a stored value that is not a detail as the default', async () => {
        setPref(PREF.MODEL_DETAIL, 'ultra');
        await open();
        expect(targetErrors().map(c => c.pixels)).toEqual([0.5]);
    });

    it('sets the new error when the detail changes while the model is open, with no new model', async () => {
        const model = await open();
        setPref(PREF.MODEL_DETAIL, 'saver');
        await flushPromises();
        expect(h.calls).toEqual([{ call: 'setTargetError', gl: h.gl, pixels: 0.5 }, { call: 'Bm3dObject' }, { call: 'setTargetError', gl: h.gl, pixels: 2 }]);
        expect(h.models).toEqual([model]);
        expect(model.dispose).not.toHaveBeenCalled();
        setPref(PREF.MODEL_DETAIL, 'high');
        await flushPromises();
        expect(targetErrors().map(c => c.pixels)).toEqual([0.5, 2, 0.5]);
        expect(h.models).toHaveLength(1);
    });

    it('sets the error of a stored value that is not a detail, as the default, when it changes to one', async () => {
        await open();
        setPref(PREF.MODEL_DETAIL, 'ultra');
        await flushPromises();
        expect(targetErrors().map(c => c.pixels)).toEqual([0.5]);
    });

    it('never sets the cache size of the viewer', async () => {
        await open();
        setPref(PREF.MODEL_DETAIL, 'balanced');
        await flushPromises();
        expect(h.setMaxCacheSize).not.toHaveBeenCalled();
    });

    it('stops following the detail once it has gone', async () => {
        await open();
        wrapper.unmount();
        h.setTargetError.mockClear();
        setPref(PREF.MODEL_DETAIL, 'saver');
        await flushPromises();
        expect(h.setTargetError).not.toHaveBeenCalled();
    });

    describe('while the viewer is loading', () => {
        // The package is imported when the page opens: the gate holds that import, so the test can
        // change the preference or leave the page before the stage exists
        async function openLoading() {
            vi.resetModules();
            let release;
            const gate = new Promise(resolve => { release = resolve; });
            vi.doMock('bm3d-viewer', async () => {
                await gate;
                return h.viewerModule();
            });
            // The page and the preference it follows come from the same fresh modules
            const { default: Viewer } = await import('./Bm3dViewer.vue');
            const { setPref: setFreshPref } = await import('@/libs/preferences');
            wrapper = mount(Viewer, { props: { entry, dataset }, global: { stubs: { ViewerShell } } });
            await flushPromises();
            expect(h.stage).toBeNull();
            return { release, setDetail: detail => setFreshPref(PREF.MODEL_DETAIL, detail) };
        }
        afterEach(() => { vi.doUnmock('bm3d-viewer'); vi.resetModules(); });

        it('creates the model at the latest detail, and a change before the stage exists sets nothing on its own', async () => {
            const { release, setDetail } = await openLoading();
            setDetail('balanced');
            await flushPromises();
            setDetail('saver');
            await flushPromises();
            expect(h.setTargetError).not.toHaveBeenCalled();
            release();
            await vi.waitFor(() => expect(h.models).toHaveLength(1));
            expect(h.calls).toEqual([{ call: 'setTargetError', gl: h.gl, pixels: 2 }, { call: 'Bm3dObject' }]);
        });

        it('sets nothing and creates nothing when the page is left before the viewer has loaded', async () => {
            const { release, setDetail } = await openLoading();
            wrapper.unmount();
            setDetail('saver');
            release();
            await flushPromises();
            expect(h.stage).toBeNull();
            expect(h.models).toHaveLength(0);
            expect(h.setTargetError).not.toHaveBeenCalled();
        });
    });
});

describe('the bm3d-viewer package the Hub is built with', () => {
    it('gives the principal axes of a model and draws the cutouts of its textures', async () => {
        const viewer = await vi.importActual('bm3d-viewer');
        // The framing of a flat model asks for the principal axes once node 0 has arrived (null before)
        expect(typeof viewer.Bm3dObject.prototype.computePrincipalAxes).toBe('function');
        // The material the viewer makes cuts out the texels whose alpha is below half
        expect(viewer.CUTOUT_ALPHA_TEST).toBe(0.5);
        expect(Object.getOwnPropertyDescriptor(viewer.Bm3dObject.prototype, 'hasCutout')?.get).toBeTypeOf('function');
    });

    it('sets the target error of a context, which the detail preference drives', async () => {
        const viewer = await vi.importActual('bm3d-viewer');
        expect(viewer.setTargetError).toBeTypeOf('function');
        expect(viewer.getTargetError).toBeTypeOf('function');
    });
});
