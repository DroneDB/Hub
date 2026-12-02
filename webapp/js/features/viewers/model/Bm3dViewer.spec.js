import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { rangeFetch } from '@/libs/http/rangeRequests';
import { PREF, getPref, setPref } from '@/libs/preferences';

const h = vi.hoisted(() => {
    const state = { models: [], stages: [], calls: [], gl: { name: 'gl' }, stage: null, createStage: null, setTargetError: null, setMaxCacheSize: null, viewerModule: null };
    state.setTargetError = vi.fn((gl, pixels) => state.calls.push({ call: 'setTargetError', gl, pixels }));
    state.setMaxCacheSize = vi.fn();
    // The package as the Hub sees it: the model class and the functions that set the detail on a context
    state.viewerModule = () => ({
        Bm3dObject: class {
            constructor(url, onLoad, onUpdate, renderer, material, options) {
                Object.assign(this, { url, onUpdate, renderer, material, options, opened: false, closed: false });
                this.geometry = { boundingSphere: { center: { x: 1, y: 2, z: 3 }, radius: 4 } };
                this.dispose = vi.fn(() => { this.closed = true; });
                // As the package does: a model that was disposed before its index was read fails when it arrives
                this.onLoad = object => {
                    if (this.closed && !this.opened) throw new TypeError("Cannot read properties of null (reading 'sphere')");
                    this.opened = true;
                    onLoad(object);
                };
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
            scene: { add: vi.fn(), remove: vi.fn() },
            frameModel: vi.fn(),
            frameShape: vi.fn(),
            resetView: vi.fn(),
            start: vi.fn(),
            dispose: vi.fn()
        };
        h.stages.push(h.stage);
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
    wrapper = mount(Bm3dViewer, { props, global: { plugins: [PrimeVue], stubs: { ViewerShell } } });
    // three.js and the viewer are imported when the page opens: wait for the model, or for the error
    await vi.waitFor(() => expect(h.models.length > 0 || wrapper.vm.$.setupState.error !== '').toBe(true));
    await flushPromises();
    return h.models[0];
}
beforeEach(() => {
    h.models.length = 0;
    h.stages.length = 0;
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
        wrapper = mount(Bm3dViewer, { props: { entry, dataset: { Entry: () => ({ getModelArtifact: () => { throw new Error('x'); } }) } }, global: { plugins: [PrimeVue], stubs: { ViewerShell } } });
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
        model.material = { map: null };
        model.onLoad(model);
        const stage = h.stage;
        wrapper.unmount();
        expect(model.dispose).toHaveBeenCalledTimes(1);
        expect(stage.dispose).toHaveBeenCalled();
    });

    it('goes away while the model is opening: the model is freed when its index arrives, and is not framed', async () => {
        const model = await open();
        const stage = h.stage;
        wrapper.unmount();
        expect(stage.scene.remove).toHaveBeenCalledWith(model);
        expect(stage.dispose).toHaveBeenCalled();
        expect(model.dispose).not.toHaveBeenCalled();
        expect(() => model.onLoad(model)).not.toThrow();
        expect(model.dispose).toHaveBeenCalledTimes(1);
        expect(stage.frameModel).not.toHaveBeenCalled();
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
            wrapper = mount(Viewer, { props: { entry, dataset }, global: { plugins: [PrimeVue], stubs: { ViewerShell } } });
            await flushPromises();
            expect(h.stage).toBeNull();
            return { release, setDetail: detail => setFreshPref(PREF.MODEL_DETAIL, detail) };
        }
        // The package as the rest of the file has it: the gate above held it back for these tests only
        afterEach(() => { vi.doMock('bm3d-viewer', () => h.viewerModule()); vi.resetModules(); });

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

describe('Bm3dViewer when the browser takes the graphics context away', () => {
    const targetErrors = () => h.calls.filter(c => c.call === 'setTargetError').map(c => c.pixels);
    const noticeOf = w => w.find('[data-testid="viewer-notice"]');
    // The events of the canvas reach the viewer as the callbacks it gave the stage (modelStage.spec has the events)
    const lose = (stage = h.stage) => stage.options.onContextLost();
    const restore = async (stage = h.stage) => { stage.options.onContextRestored(); await flushPromises(); };
    /** The model, once its index is read (what the viewer waits for before it counts a model as open). */
    const finishOpening = async model => {
        model.material = { map: null, vertexColors: false, isMeshBasicMaterial: true };
        model.onLoad(model);
        await flushPromises();
    };
    /** The viewer with its model open. */
    async function openLoaded(props) {
        const model = await open(props);
        await finishOpening(model);
        return model;
    }
    /** A loss and the context back, and the model made again is open. */
    async function loseAndRestore() {
        lose();
        await restore();
        const model = h.models.at(-1);
        await finishOpening(model);
        return model;
    }

    it('says the model is being restored while the context is gone, lets the old model go at once, and asks for nothing yet', async () => {
        const model = await open();
        await finishOpening(model);
        lose();
        await flushPromises();
        expect(noticeOf(wrapper).text()).toContain('The browser took the graphics context away. Restoring the model...');
        // The context may never come back: the Reload is there from the loss
        expect(noticeOf(wrapper).findAll('button').map(b => b.text())).toEqual(['Reload']);
        // Its calls on the lost context are ignored; after the restore each would be an error
        expect(h.stage.scene.remove).toHaveBeenCalledWith(model);
        expect(model.dispose).toHaveBeenCalledTimes(1);
        expect(h.models).toHaveLength(1);
        expect(targetErrors()).toEqual([0.5]);
    });

    it('makes the model again when the context is back: the old one is disposed and the new one is on the same renderer, one level lower, before it exists', async () => {
        const model = await open();
        await finishOpening(model);
        h.calls.length = 0;
        lose();
        await restore();

        expect(model.dispose).toHaveBeenCalledTimes(1);
        expect(h.models).toHaveLength(2);
        const again = h.models[1];
        expect(again).not.toBe(model);
        expect(again.renderer).toBe(model.renderer);
        expect(again.url).toBe(model.url);
        expect(again.options.decoderPath).toBe('/wasm/bm3d/');
        expect(again.options.fetch).toBe(rangeFetch);
        expect(h.stage.scene.add).toHaveBeenLastCalledWith(again);
        // High (0.5) to Balanced (1), set on the context before the new model is made
        expect(h.calls).toEqual([{ call: 'setTargetError', gl: h.gl, pixels: 1 }, { call: 'Bm3dObject' }]);
    });

    it('keeps the stage: no new renderer, canvas, camera or lighting, and Home and the framing are not asked for', async () => {
        const model = await open();
        await finishOpening(model);
        await loseAndRestore();
        expect(h.stages).toHaveLength(1);
        expect(h.stage.dispose).not.toHaveBeenCalled();
        expect(h.stage.start).toHaveBeenCalledTimes(1);
        expect(h.stage.resetView).not.toHaveBeenCalled();
        expect(h.stage.frameShape).not.toHaveBeenCalled();
    });

    it('puts the new model where the old one was, on the sphere of its own index', async () => {
        const model = await open();
        await finishOpening(model);
        h.stage.frameModel.mockClear();
        const again = await loseAndRestore();
        expect(h.stage.frameModel).toHaveBeenCalledWith(again, again.geometry.boundingSphere);
    });

    it('tells the user the detail is reduced, with the action to go back to theirs, and does not change the preference', async () => {
        await openLoaded();
        await loseAndRestore();
        const notice = noticeOf(wrapper);
        expect(notice.text()).toContain('Detail reduced on this device to keep the model open');
        expect(notice.find('.p-message-warn').exists()).toBe(true);
        expect(notice.find('button').text()).toBe('Back to High');
        expect(getPref(PREF.MODEL_DETAIL, 'high')).toBe('high');
        expect(localStorage.getItem(PREF.MODEL_DETAIL)).toBeNull();
    });

    it('goes back to the level of the user from the action: the open model asks for finer nodes, with no new model', async () => {
        await openLoaded();
        const again = await loseAndRestore();
        h.calls.length = 0;
        await noticeOf(wrapper).find('button').trigger('click');
        expect(h.calls).toEqual([{ call: 'setTargetError', gl: h.gl, pixels: 0.5 }]);
        expect(h.models).toHaveLength(2);
        expect(again.dispose).not.toHaveBeenCalled();
        expect(noticeOf(wrapper).exists()).toBe(false);
    });

    it('goes down a level at each loss and, lost at the lowest, says so with a Reload and makes no more models', async () => {
        await openLoaded();
        await loseAndRestore();
        const last = await loseAndRestore();
        expect(targetErrors()).toEqual([0.5, 1, 2]);
        expect(h.models).toHaveLength(3);
        h.calls.length = 0;

        lose();
        await flushPromises();
        const notice = noticeOf(wrapper);
        expect(notice.find('.p-message-error').exists()).toBe(true);
        expect(notice.text()).toContain('Reload the page');
        expect(notice.find('button').text()).toBe('Reload');
        // No more attempts: the dead model is let go at once, and nothing is made
        expect(last.dispose).toHaveBeenCalledTimes(1);
        await restore();
        expect(h.models).toHaveLength(3);
        expect(h.calls).toEqual([]);
        lose();
        await restore();
        expect(h.models).toHaveLength(3);
        expect(h.calls).toEqual([]);
        expect(getPref(PREF.MODEL_DETAIL, 'high')).toBe('high');
    });

    it('does not loop on a user who chose the lowest detail', async () => {
        setPref(PREF.MODEL_DETAIL, 'saver');
        const model = await open();
        await finishOpening(model);
        lose();
        await flushPromises();
        expect(noticeOf(wrapper).find('.p-message-error').exists()).toBe(true);
        expect(model.dispose).toHaveBeenCalledTimes(1);
        await restore();
        expect(h.models).toHaveLength(1);
        expect(model.dispose).toHaveBeenCalledTimes(1);
        expect(targetErrors()).toEqual([2]);
    });

    it('drops the reduction when the user chooses a detail, which is in force as usual', async () => {
        await openLoaded();
        await loseAndRestore();
        expect(targetErrors()).toEqual([0.5, 1]);
        setPref(PREF.MODEL_DETAIL, 'saver');
        await flushPromises();
        expect(targetErrors()).toEqual([0.5, 1, 2]);
        expect(noticeOf(wrapper).exists()).toBe(false);
        expect(h.models).toHaveLength(2);
        // The next loss goes down from the new choice: the lowest, so it is final
        lose();
        await flushPromises();
        expect(noticeOf(wrapper).find('.p-message-error').exists()).toBe(true);
    });

    it('reduces for this viewer only: a viewer opened afterwards starts at the level of the user', async () => {
        await openLoaded();
        await loseAndRestore();
        wrapper.unmount();
        h.calls.length = 0;
        h.models.length = 0;
        await open();
        expect(h.calls).toEqual([{ call: 'setTargetError', gl: h.gl, pixels: 0.5 }, { call: 'Bm3dObject' }]);
        expect(noticeOf(wrapper).exists()).toBe(false);
    });

    it('keeps two viewers apart: a loss of one does not reduce the other', async () => {
        await open();
        const first = wrapper;
        const firstStage = h.stage;
        const second = mount(Bm3dViewer, { props: { entry, dataset }, global: { plugins: [PrimeVue], stubs: { ViewerShell } } });
        await vi.waitFor(() => expect(h.stages).toHaveLength(2));
        await flushPromises();
        const secondStage = h.stages[1];
        const [firstModel, secondModel] = h.models;
        await finishOpening(firstModel);
        await finishOpening(secondModel);

        lose(firstStage);
        await restore(firstStage);
        expect(h.models).toHaveLength(3);
        expect(firstModel.dispose).toHaveBeenCalledTimes(1);
        expect(secondModel.dispose).not.toHaveBeenCalled();
        expect(noticeOf(first).text()).toContain('Restoring the model');
        expect(noticeOf(second).exists()).toBe(false);

        await finishOpening(h.models[2]);
        // The other one loses the context in its turn: it goes from the level of the user, not from the reduction of the first
        h.calls.length = 0;
        lose(secondStage);
        await restore(secondStage);
        expect(h.calls).toEqual([{ call: 'setTargetError', gl: h.gl, pixels: 1 }, { call: 'Bm3dObject' }]);
        second.unmount();
    });

    it('lets the notice of the reduction be closed: the detail stays reduced', async () => {
        await openLoaded();
        await loseAndRestore();
        h.calls.length = 0;
        await noticeOf(wrapper).get('button[aria-label="Close"]').trigger('click');
        expect(noticeOf(wrapper).exists()).toBe(false);
        expect(h.calls).toEqual([]);
        expect(h.models).toHaveLength(2);
    });

    it('opens the model again at the detail the user chose while the context was gone, when that is coarser', async () => {
        await openLoaded();
        lose();
        setPref(PREF.MODEL_DETAIL, 'saver');
        await flushPromises();
        expect(noticeOf(wrapper).find('.p-message-error').exists()).toBe(false);
        await restore();
        expect(h.models).toHaveLength(2);
        expect(targetErrors().at(-1)).toBe(2);
        await finishOpening(h.models[1]);
        expect(noticeOf(wrapper).exists()).toBe(false);
    });

    it('does not open the model again at the level it just lost when the user chose a finer one while the context was gone', async () => {
        setPref(PREF.MODEL_DETAIL, 'balanced');
        await openLoaded();
        lose();
        setPref(PREF.MODEL_DETAIL, 'high');
        await flushPromises();
        h.calls.length = 0;
        await restore();
        expect(h.calls).toEqual([{ call: 'setTargetError', gl: h.gl, pixels: 2 }, { call: 'Bm3dObject' }]);
        await finishOpening(h.models[1]);
        expect(noticeOf(wrapper).get('.viewer-notice-action').text()).toBe('Back to High');
    });

    describe('while the model is opening', () => {
        it('lets it go without closing it yet, and makes it again one level lower when the context is back', async () => {
            const model = await open();
            lose();
            await flushPromises();
            expect(noticeOf(wrapper).text()).toContain('Restoring the model');
            expect(h.stage.scene.remove).toHaveBeenCalledWith(model);
            expect(model.dispose).not.toHaveBeenCalled();
            h.calls.length = 0;
            await restore();
            expect(h.calls).toEqual([{ call: 'setTargetError', gl: h.gl, pixels: 1 }, { call: 'Bm3dObject' }]);
            const again = h.models[1];
            expect(noticeOf(wrapper).text()).toContain('Restoring the model');

            // The index of the first one arrives: it is freed, and the page waits for its own
            await finishOpening(model);
            expect(model.dispose).toHaveBeenCalledTimes(1);
            expect(h.stage.frameModel).not.toHaveBeenCalled();
            expect(noticeOf(wrapper).text()).toContain('Restoring the model');

            await finishOpening(again);
            expect(h.stage.frameModel).toHaveBeenCalledWith(again, again.geometry.boundingSphere);
            expect(again.dispose).not.toHaveBeenCalled();
            expect(noticeOf(wrapper).text()).toContain('Detail reduced');
        });

        it('lets the model that was made again go in its turn when the context is lost again', async () => {
            await openLoaded();
            lose();
            await restore();
            const again = h.models[1];
            lose();
            await restore();
            expect(h.models).toHaveLength(3);
            expect(again.dispose).not.toHaveBeenCalled();
            expect(targetErrors()).toEqual([0.5, 1, 2]);
            await finishOpening(again);
            expect(again.dispose).toHaveBeenCalledTimes(1);
            await finishOpening(h.models[2]);
            expect(noticeOf(wrapper).text()).toContain('Detail reduced');
        });

        it('opens no model under the error of a loss at the lowest detail', async () => {
            setPref(PREF.MODEL_DETAIL, 'saver');
            const model = await open();
            lose();
            await flushPromises();
            expect(noticeOf(wrapper).find('.p-message-error').exists()).toBe(true);
            expect(h.stage.scene.remove).toHaveBeenCalledWith(model);
            expect(model.dispose).not.toHaveBeenCalled();
            await finishOpening(model);
            expect(model.dispose).toHaveBeenCalledTimes(1);
            expect(h.stage.frameModel).not.toHaveBeenCalled();
            await restore();
            expect(h.models).toHaveLength(1);
            expect(noticeOf(wrapper).text()).toContain('could not be restored');
        });
    });

    describe('when the model cannot be opened', () => {
        const error = () => wrapper.vm.$.setupState.error;
        const failed = () => {
            const notice = noticeOf(wrapper);
            expect(notice.find('.p-message-error').exists()).toBe(true);
            expect(notice.text()).toContain('The model could not be opened. Reload the page to try again.');
            expect(notice.findAll('button').map(b => b.text())).toEqual(['Reload']);
        };

        it('ends with a Reload when the model that is made again cannot be read, and ignores the context from then on', async () => {
            await openLoaded();
            lose();
            await restore();
            const again = h.models[1];
            again.options.onError(new Error('http error 503'));
            await flushPromises();
            expect(error()).toContain('http error 503');
            failed();
            expect(h.stage.scene.remove).toHaveBeenCalledWith(again);
            expect(again.dispose).toHaveBeenCalledTimes(1);

            h.calls.length = 0;
            lose();
            await restore();
            failed();
            expect(h.models).toHaveLength(2);
            expect(h.calls).toEqual([]);
        });

        it('ends also when the first open fails: a loss and a restore make no model and reduce nothing', async () => {
            const model = await open();
            model.options.onError(new Error('http error 404'));
            await flushPromises();
            failed();
            h.calls.length = 0;
            lose();
            await restore();
            failed();
            expect(h.models).toHaveLength(1);
            expect(h.calls).toEqual([]);
        });

        it('goes on when a node cannot be read', async () => {
            const log = vi.spyOn(console, 'error').mockImplementation(() => {});
            const model = await openLoaded();
            model.options.onError(new Error('node 7 is corrupt'), 7);
            await flushPromises();
            expect(noticeOf(wrapper).exists()).toBe(false);
            expect(model.dispose).not.toHaveBeenCalled();
            log.mockRestore();
        });

        it('takes no notice of the error of a model it has let go', async () => {
            const model = await open();
            lose();
            await restore();
            model.options.onError(new Error('http error 503'));
            await flushPromises();
            expect(error()).toBe('');
            expect(model.dispose).toHaveBeenCalledTimes(1);
            await finishOpening(h.models[1]);
            expect(noticeOf(wrapper).text()).toContain('Detail reduced');
        });
    });

    it('ignores the opening of a model that was made again', async () => {
        const model = await open();
        await finishOpening(model);
        await loseAndRestore();
        h.stage.frameModel.mockClear();
        model.onLoad(model);
        expect(h.stage.frameModel).not.toHaveBeenCalled();
    });

    it('does nothing when the context comes back to a page that has gone, or is lost then', async () => {
        const model = await open();
        await finishOpening(model);
        const stage = h.stage;
        wrapper.unmount();
        h.calls.length = 0;
        expect(() => { lose(stage); stage.options.onContextRestored(); }).not.toThrow();
        await flushPromises();
        expect(h.models).toEqual([model]);
        expect(model.dispose).toHaveBeenCalledTimes(1);
        expect(h.calls).toEqual([]);
    });

    it('does nothing for a context that was lost and restored with no model (the page that could not open it)', async () => {
        const missing = { Entry: () => ({ getModelArtifact: () => { throw new Error('The 3D model is not available.'); } }) };
        await open({ entry, dataset: missing });
        expect(h.stage).toBeNull();
        expect(h.models).toHaveLength(0);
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
