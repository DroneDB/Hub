/**
 * MapCore as the maps use it: what it hands to its toolbar and layer panels on the dataset tab
 * and in a view of the map viewer, where the rows and the base file come from, when it fits the
 * map, and how its panels share the corner. The children are stubs that show their props;
 * OpenLayers is real.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useDatasetSessionStore } from '@/stores/datasetSession';
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils';
import { defineComponent, effectScope, h, markRaw, nextTick, reactive, shallowRef } from 'vue';
import { fromLonLat, toLonLat } from 'ol/proj';
import PrimeVue from 'primevue/config';
import ddb from 'ddb';
import { ScaleLine } from 'ol/control';
import { readSource, ruleOf } from '@/specs/cssSource';
import { Vector as VectorLayer } from 'ol/layer';
import { Vector as VectorSource } from 'ol/source';
import MapBrowserEvent from 'ol/MapBrowserEvent';
import Feature from 'ol/Feature';
import { forgetVideoTracks } from '@/libs/map/videoTrackStore';
import { trackDocument } from '@/libs/map/videoTrack.fixtures';
import { DragPan, MouseWheelZoom } from 'ol/interaction';
import { b64encode } from '@/libs/base64';
import { PREF, setPref } from '@/libs/preferences';
import { notify } from '@/libs/notify';
import { startDrawingSession } from '@/libs/map/drawingSession';
import { sameView, validateState } from '@/libs/views/viewState';
import { useViewLayers } from '@/composables/useViewLayers';

const T = ddb.entry.type;
const POLYGON = { type: 'Polygon', coordinates: [[[10, 45], [10.01, 45], [10.01, 45.01], [10, 45.01], [10, 45]]] };
const FAR_POLYGON = { type: 'Polygon', coordinates: [[[20, 50], [20.01, 50], [20.01, 50.01], [20, 50.01], [20, 50]]] };
const band = colorInterp => ({ colorInterp });
const georaster = (path, polygon_geom = POLYGON, bands = ['Gray']) => ({
    path, type: T.GEORASTER, hash: `h-${path}`, polygon_geom, properties: { bands: bands.map(band) }
});
const file = entry => ({ path: `ddb://acme/site/${entry.path}`, entry, selected: false });


const Toolbar = defineComponent({
    name: 'MapToolbar',
    props: {
        canSaveView: Boolean, savedView: Boolean, unsaved: Boolean, saving: Boolean, copyLink: Boolean, report: Boolean, saveView: Boolean, saveViewDisabled: Boolean, analysisEntry: { type: Object, default: null }, splitToggle: Boolean,
        displayOptions: Boolean, splitMode: Boolean, canCompare: Boolean, rasterCount: { type: Number, default: 0 }, saveImage: Boolean, imageBusy: Boolean,
        pickToCompare: { type: Boolean, default: true }, timelineToggle: Boolean, timelineOn: Boolean, splitUnavailableReason: { type: String, default: '' }
    },
    emits: ['save', 'save-as-new', 'copy-link', 'report', 'save-view', 'save-image', 'analysis', 'toggle-split', 'compare-to', 'toggle-timeline'],
    setup(props, { emit }) {
        return () => h('div', { 'data-stub': 'toolbar' }, [
            h('button', { 'data-save': '', onClick: () => emit('save') }),
            h('button', { 'data-save-new': '', onClick: () => emit('save-as-new') }),
            h('button', { 'data-copy': '', onClick: () => emit('copy-link') }),
            props.report ? h('button', { 'data-report': '', onClick: () => emit('report') }) : null,
            props.saveView ? h('button', { 'data-save-view': '', onClick: () => emit('save-view') }) : null,
            props.saveImage ? h('button', { 'data-save-image': '', onClick: () => emit('save-image') }) : null,
            h('button', { 'data-split': '', onClick: () => emit(props.canCompare ? 'toggle-split' : 'compare-to') }),
            h('button', { 'data-timeline': '', onClick: () => emit('toggle-timeline') })
        ]);
    }
});
const LayerPanel = defineComponent({
    name: 'RasterLayerOpacityPanel',
    props: {
        layers: { type: Array, default: () => [] }, removable: Boolean, removablePaths: { type: Array, default: null },
        canRepick: Boolean, canAdd: Boolean, addDisabled: Boolean, addTitle: { type: String, default: '' }, changedPaths: { type: Array, default: () => [] },
        dates: { type: Object, default: null }
    },
    emits: ['remove', 'repick', 'add', 'reorder', 'toggle-visible', 'plant-health', 'update:layers', 'zoom-to', 'set-date'],
    setup() { return () => h('div', { 'data-stub': 'layers' }); }
});
const Opacity = defineComponent({
    name: 'OpacityControl',
    props: { canAdd: Boolean },
    emits: ['add', 'plant-health'],
    setup() { return () => h('div', { 'data-stub': 'opacity' }); }
});
const LinkPanel = defineComponent({
    name: 'MapLinkPanel',
    props: { dataset: { type: Object, default: null }, linkTarget: { type: Object, default: null }, note: Boolean, canSave: Boolean },
    emits: ['close', 'save', 'share'],
    setup(props, { emit }) {
        return () => h('div', { 'data-stub': 'link' }, [
            `${props.linkTarget.uid || props.linkTarget.path}|${props.note}|${props.canSave}`,
            h('button', { 'data-save': '', onClick: () => emit('save') })
        ]);
    }
});
// The popup is driven through methods
const Popup = defineComponent({ name: 'MapFilePopup', props: { map: { type: Object, default: null } }, setup(_, { expose }) { expose({ closeUnlessIn: () => false, close() {}, show() {} }); return () => h('div'); } });
const SplitOverlay = defineComponent({
    name: 'RasterSplitOverlay',
    props: { removable: Boolean, bands: { type: Array, default: () => [] } },
    emits: ['remove', 'repick', 'move', 'update:positions'],
    setup() { return () => h('div', { 'data-stub': 'split' }); }
});
// The player is driven through methods too
const panel = { play: vi.fn(), seekToPosition: vi.fn(() => true) };
const VideoPanel = defineComponent({
    name: 'MapVideoPanel',
    props: { file: { type: Object, required: true }, startAt: { type: Number, default: null } },
    emits: ['close'],
    setup(props, { expose }) {
        expose(panel);
        return () => h('div', { 'data-stub': 'video' });
    }
});
const Plain = name => defineComponent({ name, inheritAttrs: false, setup() { return () => h('div'); } });

const stubs = {
    MapToolbar: Toolbar,
    RasterLayerOpacityPanel: LayerPanel,
    MapLinkPanel: LinkPanel,
    MapFilePopup: Popup,
    MapVideoPanel: VideoPanel,
    OpacityControl: Opacity,
    RasterSplitOverlay: SplitOverlay,
    PlantHealthPanel: Plain('PlantHealthPanel'),
    RasterAnalysisControls: Plain('RasterAnalysisControls'),
    ContourOptionsDialog: Plain('ContourOptionsDialog'),
    StockpileVolumePanel: Plain('StockpileVolumePanel'),
    MapDialogs: Plain('MapDialogs'),
    DialogHost: Plain('DialogHost')
};

// OpenLayers draws nothing here (no canvas), and a fit does not animate
vi.mock('ol', async importOriginal => {
    const ol = await importOriginal();
    class QuietMap extends ol.Map {
        render() {}
    }
    return { ...ol, Map: QuietMap };
});
// The layer of a vector file is made by the test when it says so (a slow answer of the server), else as it is
const vectorLayer = vi.hoisted(() => ({ create: null }));
vi.mock('@/libs/map/fileLayers', async importOriginal => {
    const real = await importOriginal();
    return { ...real, createVectorFileLayer: (...args) => (vectorLayer.create ?? real.createVectorFileLayer)(...args) };
});
vi.mock('@/libs/map/mapUtils', async importOriginal => {
    const utils = await importOriginal();
    return {
        ...utils,
        FIT_OPTIONS: { ...utils.FIT_OPTIONS, duration: 0 },
        FILE_FIT_OPTIONS: { ...utils.FILE_FIT_OPTIONS, duration: 0 }
    };
});

// The picture is drawn by code that is loaded on the first click: here it is a recorder of what it was asked to draw
const drawn = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock('@/libs/reports/snapshots/mapImage', () => ({ renderMapImage: drawn.render, mapImageFileName: name => `${name}.png` }));
vi.mock('@/libs/download', () => ({ downloadBlob: vi.fn() }));

const { default: MapCore } = await import('./MapCore.vue');

let wrapper;
// The value info of a DEM with negative heights and no NoData value (the stretch is ddb's)
const DEM_INFO = { bandCount: 1, dataType: 'Float32', isThermal: false, unit: '', valueMin: -6.3, valueMax: 216, stretch: [{ min: -6.3, max: 216 }] };
// The band names of the raster info (libddb's): a GeoImage merged from the five photos of a capture keeps the order of its
// files, so its band 1 is Blue; the other rasters of these specs have no band named for a colour
const RASTER_BANDS = { 'bands/merged.tif': ['Blue', 'Green', 'Red', 'NIR', 'Rededge'] };
const dataset = {
    org: 'acme', ds: 'site',
    getFileContents: vi.fn(async () => { throw Object.assign(new Error('Not found'), { status: 404 }); }),
    getRasterValueInfo: vi.fn(async () => ({ ...DEM_INFO })),
    getRasterInfo: vi.fn(async path => ({ bands: (RASTER_BANDS[path] || []).map((name, i) => ({ index: i + 1, name })) }))
};

/** Lets the debounced layer rebuild and the fit run. */
const settle = async () => {
    await flushPromises();
    await new Promise(r => setTimeout(r, 40));
    await flushPromises();
};

/**
 * What a drawn map does after the view moved, which the quiet map here never does: the map
 * finishes a move (a fit, a pan), and the binding reports where it ended.
 */
const moved = async () => {
    wrapper.vm.map.dispatchEvent('moveend');
    await settle();
};

/** `real`: the components to mount for real instead of their stubs. */
async function mountMap(files, props = {}, provide = {}, real = []) {
    wrapper = mount(MapCore, {
        props: { files, dataset, standalone: true, ...props },
        global: { stubs: { ...stubs, ...Object.fromEntries(real.map(name => [name, false])) }, provide, plugins: [PrimeVue], mocks: { $router: { push: vi.fn() } } },
        attachTo: document.body
    });
    await settle();
    return wrapper;
}

/**
 * A map in a view, as the map viewer drives it: `entries` are the layers, top first, handed over
 * in draw order (bottom first), after a base file that is not one of them (not a georaster); the
 * state the map reports goes back into the view, as the viewer applies it. `extra` are the other
 * props, `provide` what the app provides, `real` the components to mount for real.
 */
async function mountView(entries, { base = entries[0], state = {}, extra = {}, provide = {}, real = [] } = {}) {
    const view = viewOf(base, entries, state);
    wrapper = mount(MapCore, {
        props: {
            files: [...(entries.includes(base) ? [] : [base]), ...[...entries].reverse()].map(file), dataset, standalone: true, view,
            'onUpdate:view': next => { reported.push(next); wrapper?.setProps({ view: next }); },
            ...extra
        },
        global: { stubs: { ...stubs, ...Object.fromEntries(real.map(name => [name, false])) }, provide, mocks: { $router: { push: vi.fn() } } },
        attachTo: document.body
    });
    await settle();
    await moved();
    return wrapper;
}

afterEach(() => { wrapper?.unmount(); wrapper = null; });

/** The container of the map has this size (jsdom has no layout: its elements have none), until `unsized` */
const sized = (width, height) => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => height });
};
const unsized = () => {
    delete HTMLElement.prototype.clientWidth;
    delete HTMLElement.prototype.clientHeight;
};
const toolbar = () => wrapper.findComponent(Toolbar);
const layerPanel = () => wrapper.findComponent(LayerPanel);
const linkPanel = () => wrapper.findComponent(LinkPanel);
const center = () => wrapper.vm.map.getView().getCenter();
const mainCenter = fromLonLat([10.005, 45.005]);
const farCenter = fromLonLat([20.005, 50.005]);
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 5;

const MAIN = georaster('dsm.tif');
const ADDED = georaster('ortho.tif', FAR_POLYGON, ['Red', 'Green', 'Blue']);
const THIRD = georaster('dtm.tif', POLYGON);
/** A base file that is not a georaster: a view of it starts with no layer */
const ZONES = { path: 'zones.geojson', type: T.VECTOR, hash: 'h-zones.geojson', polygon_geom: POLYGON, properties: {} };
/** The state of a view of these layers (top first) with `base` as its base file. */
const viewOf = (base, entries, state = {}) => ({
    v: 1,
    base: { path: base.path, hash: base.hash },
    layers: entries.map(e => ({ path: e.path, hash: e.hash, opacity: 1, visible: true, vizParams: null })),
    split: { enabled: false, positions: [] },
    view: null,
    display: { basemap: null },
    analysis: { target: null },
    ...state
});
const reported = [];
const rows = () => wrapper.vm.rasterLayerList.map(r => r.path);
const SAVED_POSITION = { center: [123, 456], zoom: 7, rotation: 0 };

afterEach(() => reported.splice(0));


// The controls read the session of the dataset (a share link leaves some of them out)
beforeEach(() => setActivePinia(createPinia()));

describe('the canvas ratio of the map', () => {
    afterEach(() => vi.unstubAllGlobals());

    it.each([[3, 2], [2, 2], [1.5, 1.5], [1, 1]])('draws at min(devicePixelRatio, 2): %s gives %s', async (dpr, applied) => {
        vi.stubGlobal('devicePixelRatio', dpr);
        await mountMap([MAIN]);
        expect(wrapper.vm.map.getPixelRatio()).toBe(applied);
    });

    it('applies the ratio again when the window moves to another screen, and stops with the map', async () => {
        let onChange;
        const stop = vi.fn();
        vi.stubGlobal('matchMedia', () => ({ addEventListener: (type, fn) => { onChange = fn; }, removeEventListener: stop }));
        vi.stubGlobal('devicePixelRatio', 1);
        await mountMap([MAIN]);
        expect(wrapper.vm.map.getPixelRatio()).toBe(1);
        vi.stubGlobal('devicePixelRatio', 2);
        onChange();
        expect(wrapper.vm.map.getPixelRatio()).toBe(2);
        wrapper.unmount();
        wrapper = null;
        expect(stop).toHaveBeenCalled();
    });
});

// On a phone turned to landscape the rail of tools ran past its end and the Measure toggle stood under the attribution
// button: the columns of controls are fitted to the height of the map (libs/map/controlZones.js), for as long as it lives
describe('the columns of controls of the map', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('are fitted to the height of the map while it lives, and no longer once it closes', async () => {
        const observers = [];
        const Recording = kind => class {
            constructor() { this.observed = []; observers.push({ kind, observer: this }); }
            observe(element) { this.observed.push(element); }
            unobserve() {}
            disconnect() { this.disconnected = true; }
        };
        vi.stubGlobal('ResizeObserver', Recording('size'));
        vi.stubGlobal('MutationObserver', Recording('contents'));
        await mountMap([MAIN]);
        const rail = wrapper.find('.ol-zone-top-right').element;
        const left = wrapper.find('.ol-zone-top-left').element;
        // The rows each zone holds (a map that is not laid out holds one)
        expect(rail.style.getPropertyValue('--zone-rows')).toBe('1');
        expect(left.style.getPropertyValue('--zone-rows')).toBe('1');
        const watching = observers.filter(({ observer }) => observer.observed.includes(rail));
        expect(watching.map(w => w.kind).sort()).toEqual(['contents', 'size']);
        expect(watching.every(({ observer }) => observer.observed.includes(left))).toBe(true);
        wrapper.unmount();
        wrapper = null;
        expect(watching.every(({ observer }) => observer.disconnected)).toBe(true);
    });
});

// The wheel-zoom interaction of OpenLayers listens to the keys on the document and lets go only when it leaves the map:
// a map that was only dropped stayed reachable from the document, with its layers and its DOM, after every close
describe('closing the map', () => {
    it('takes the map apart: no interaction, control or overlay is left on it, it is out of its element and nothing refers to it', async () => {
        await mountMap([MAIN]);
        const { map } = wrapper.vm;
        const target = map.getTargetElement();
        expect(map.getInteractions().getLength()).toBeGreaterThan(0);
        expect(target.querySelector('.ol-viewport')).not.toBeNull();

        const vm = wrapper.vm;
        const layers = map.getAllLayers();
        expect(layers.length).toBeGreaterThan(1);
        expect(layers.every(layer => layer.getMapInternal() === map)).toBe(true);
        wrapper.unmount();
        wrapper = null;

        // The refs of the features, which closures of the engine can outlive, do not hold the map or its layers
        expect(vm.map).toBeNull();
        expect(vm.measureControls).toBeNull();
        expect(vm.rasterLayer).toBeNull();
        // The layers outlive the map (the raster list holds them): they do not refer to it, and their renderers (which keep
        // the last frame of the map) are gone
        expect(layers.every(layer => layer.getMapInternal() == null)).toBe(true);
        expect(layers.every(layer => layer.disposed)).toBe(true);
        expect(map.getInteractions().getLength()).toBe(0);
        expect(map.getControls().getLength()).toBe(0);
        expect(map.getOverlays().getLength()).toBe(0);
        expect(map.getTargetElement()).toBeNull();
        expect(target.querySelector('.ol-viewport')).toBeNull();
    });

    it('leaves no key listener of OpenLayers on the document', async () => {
        const add = vi.spyOn(document, 'addEventListener');
        const remove = vi.spyOn(document, 'removeEventListener');
        await mountMap([MAIN]);
        const during = add.mock.calls.filter(([type]) => type === 'keydown' || type === 'keyup');
        expect(during.length).toBeGreaterThan(0);

        wrapper.unmount();
        wrapper = null;

        // Every keydown/keyup handler added since the spy is removed again, by the same function
        const removed = remove.mock.calls.filter(([type]) => type === 'keydown' || type === 'keyup').map(([, handler]) => handler);
        const left = during.filter(([, handler]) => !removed.includes(handler));
        expect(left).toEqual([]);
        add.mockRestore();
        remove.mockRestore();
    });
});

describe('full screen', () => {
    afterEach(() => { delete Element.prototype.requestFullscreen; });

    it('makes the page full screen, which holds the dialogs, toasts and lists of PrimeVue that are appended to the body', async () => {
        const asked = [];
        Element.prototype.requestFullscreen = function () { asked.push(this); return Promise.resolve(); };
        await mountMap([MAIN]);
        wrapper.vm.toggleFullscreen();
        expect(asked).toEqual([document.documentElement]);
    });

    it('fills the page in full screen, over the header and under the overlays of PrimeVue', () => {
        const rule = ruleOf(readSource(__dirname, 'MapCore.vue'), 'html:fullscreen #map');
        expect(rule).toMatch(/position:\s*fixed/);
        expect(rule).toMatch(/inset:\s*0/);
        const z = Number(/z-index:\s*(\d+)/.exec(rule)?.[1]);
        expect(z).toBeGreaterThan(2);
        expect(z).toBeLessThan(1000);
    });
});

describe('a right click on the map', () => {
    const rightClick = () => {
        const event = { type: 'contextmenu', pixel: [10, 10], stopPropagation: vi.fn(), preventDefault: vi.fn() };
        wrapper.vm.map.dispatchEvent(event);
        return event;
    };

    it('selects nothing in the map viewer, which has no selection, and leaves the browser its menu', async () => {
        await mountMap([MAIN], { standalone: true });
        const select = vi.spyOn(wrapper.vm, 'selectAt');
        const event = rightClick();
        expect(select).not.toHaveBeenCalled();
        expect(event.preventDefault).not.toHaveBeenCalled();
    });

    it('toggles the selection of what is under it on the dataset map', async () => {
        await mountMap([MAIN], { standalone: false });
        const select = vi.spyOn(wrapper.vm, 'selectAt');
        const event = rightClick();
        expect(select).toHaveBeenCalledWith([10, 10]);
        expect(event.preventDefault).toHaveBeenCalled();
    });

    it('finishes a drawing without selecting anything, also on the dataset map, with no browser menu', async () => {
        await mountMap([MAIN], { standalone: false });
        wrapper.vm.measuring = true;
        const select = vi.spyOn(wrapper.vm, 'selectAt');
        const event = rightClick();
        expect(select).not.toHaveBeenCalled();
        expect(event.preventDefault).toHaveBeenCalled();
    });

    it('selects nothing while a tool that is not a measurement draws (the raster profile, a stockpile outline)', async () => {
        await mountMap([MAIN], { standalone: false });
        const session = startDrawingSession({ map: wrapper.vm.map, type: 'LineString', source: new VectorSource(), once: true });
        try {
            expect(wrapper.vm.measuring).toBe(false);
            const select = vi.spyOn(wrapper.vm, 'selectAt');
            const event = rightClick();
            expect(select).not.toHaveBeenCalled();
            expect(event.preventDefault).toHaveBeenCalled();
        } finally {
            session.end();
        }
    });

    it('selects nothing with the contextmenu that follows the right click that finished such a tool, and again with the next', async () => {
        await mountMap([MAIN], { standalone: false });
        const session = startDrawingSession({ map: wrapper.vm.map, type: 'LineString', source: new VectorSource(), once: true });
        session.draw.appendCoordinates([[10, 10]]);
        session.draw.appendCoordinates([[20, 20]]);
        const viewport = wrapper.vm.map.getViewport();
        const pointer = type => viewport.dispatchEvent(new MouseEvent(type, { clientX: 5, clientY: 5, button: 2, bubbles: true, cancelable: true }));
        pointer('pointerdown');
        pointer('pointerup');
        expect(session.active).toBe(false);

        const select = vi.spyOn(wrapper.vm, 'selectAt');
        rightClick();
        expect(select).not.toHaveBeenCalled();
        rightClick();
        expect(select).toHaveBeenCalledTimes(1);
    });
});

describe('the first drag and wheel on the map', () => {
    const interaction = type => wrapper.vm.map.getInteractions().getArray().find(i => i instanceof type);
    /** A primary pointer event of the mouse, as the browser sends it */
    const pointer = type => Object.assign(new MouseEvent(type, { button: 0, buttons: 1, bubbles: true, cancelable: true }), { pointerId: 1, isPrimary: true });
    /** The event the map hands its interactions, with the pointer that is down */
    const mapEvent = (type, event) => new MapBrowserEvent(type, wrapper.vm.map, event, false, undefined, type === 'pointerdown' ? [event] : []);

    /** The map's element has a tabindex (a focus in the photo popup comes back to it), and the focus is elsewhere */
    async function mountUnfocused() {
        await mountMap([MAIN]);
        // The size the map would have on the page (no layout here): where the pointer is reads it
        wrapper.vm.map.setSize([800, 600]);
        const target = wrapper.vm.map.getTargetElement();
        expect(target.hasAttribute('tabindex')).toBe(true);
        document.body.focus();
        expect(target.contains(document.activeElement)).toBe(false);
    }

    it('pans on the first drag, before the map has the focus', async () => {
        await mountUnfocused();
        const pan = interaction(DragPan);
        pan.handleEvent(mapEvent('pointerdown', pointer('pointerdown')));
        expect(pan.handlingDownUpSequence).toBe(true);
        pan.handleEvent(mapEvent('pointerup', pointer('pointerup')));
    });

    it('zooms on a wheel, which never gives the map the focus', async () => {
        await mountUnfocused();
        const wheel = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
        interaction(MouseWheelZoom).handleEvent(mapEvent('wheel', wheel));
        // The wheel zoom takes the event (the page does not scroll): it acted on it
        expect(wheel.defaultPrevented).toBe(true);
    });
});

describe('the position of the map in a view', () => {
    it('opens on the base file, not on the first file of the draw order', async () => {
        // MAIN is the base and the top layer; the files are bottom first, so ADDED comes first
        await mountView([MAIN, ADDED], { base: MAIN });
        expect(near(center(), mainCenter)).toBe(true);
        wrapper.unmount();
        await mountView([MAIN, ADDED], { base: ADDED });
        expect(near(center(), farCenter)).toBe(true);
    });

    it('fits once, and reports the position it fitted to', async () => {
        await mountView([MAIN]);
        expect(near(center(), mainCenter)).toBe(true);
        expect(near(reported.at(-1).view.center, mainCenter)).toBe(true);
    });

    it('does not move when a layer is added or removed later', async () => {
        await mountView([MAIN]);
        wrapper.vm.map.getView().setCenter([123, 456]);
        await moved();
        await wrapper.setProps({ files: [file(MAIN), file(ADDED)], view: viewOf(MAIN, [ADDED, MAIN], { view: wrapper.props('view').view }) });
        await settle();
        expect(center()).toEqual([123, 456]);
        await wrapper.setProps({ files: [file(MAIN)], view: viewOf(MAIN, [MAIN], { view: wrapper.props('view').view }) });
        await settle();
        expect(center()).toEqual([123, 456]);
    });

    it('opens at a saved position and never fits to the files', async () => {
        await mountView([MAIN], { state: { view: SAVED_POSITION } });
        expect(center()).toEqual(SAVED_POSITION.center);
        expect(wrapper.vm.map.getView().getZoom()).toBe(SAVED_POSITION.zoom);
        await wrapper.setProps({ files: [file(MAIN), file(ADDED)], view: viewOf(MAIN, [ADDED, MAIN], { view: SAVED_POSITION }) });
        await settle();
        expect(center()).toEqual(SAVED_POSITION.center);
    });

    it('still fits to the files when the user resets the view', async () => {
        await mountView([MAIN], { state: { view: SAVED_POSITION } });
        wrapper.vm.resetToInitialView();
        await settle();
        expect(near(center(), mainCenter)).toBe(true);
    });

    it('is fitted to the files again on the dataset tab when they change (the contrast)', async () => {
        await mountMap([file(MAIN)], { standalone: false });
        wrapper.vm.map.getView().setCenter([123, 456]);
        await wrapper.setProps({ files: [file(MAIN), file(ADDED)] });
        // The fit comes once the added file is read: wait for it, not for a fixed time
        await vi.waitFor(() => expect(center()[0]).toBeGreaterThan(mainCenter[0]), { timeout: 5000 });
        // Both files are in view: the centre is between them
        expect(near(center(), mainCenter)).toBe(false);
        expect(near(center(), farCenter)).toBe(false);
        expect(center()[0]).toBeGreaterThan(mainCenter[0]);
        expect(center()[0]).toBeLessThan(farCenter[0]);
    });
});

describe('the fit to the files', () => {
    // Literal numbers: about 1.1 m wide at 45 degrees (the old fit stopped at 0.5 m per pixel, which a survey never reaches in a 100 px view)
    const TINY = { type: 'Polygon', coordinates: [[[10, 45], [10.00001, 45], [10.00001, 45.00001], [10, 45.00001], [10, 45]]] };
    const POINT = { type: 'Polygon', coordinates: [[[10, 45], [10, 45], [10, 45], [10, 45], [10, 45]]] };
    const fitSpy = () => vi.spyOn(wrapper.vm.map.getView(), 'fit');

    it('has no minimum resolution for the extent of a file, on the first fit and on Reset view', async () => {
        await mountView([georaster('dsm.tif', TINY)]);
        const fit = fitSpy();
        wrapper.vm.resetToInitialView();
        await settle();
        expect(fit).toHaveBeenCalledTimes(1);
        expect(fit.mock.calls[0][1]).not.toHaveProperty('minResolution');
        expect(fit.mock.calls[0][1]).toMatchObject({ padding: [40, 40, 40, 40], maxZoom: 22 });
    });

    it('fills the view with a small extent: it ends closer than 0.5 m per pixel (the old cap)', async () => {
        await mountView([georaster('dsm.tif', TINY)]);
        const resolution = wrapper.vm.map.getView().getResolution();
        expect(resolution).toBeLessThan(0.5);
        expect(resolution).toBeGreaterThan(0);
    });

    it('keeps a small minimum resolution for an extent with no size (one point)', async () => {
        await mountView([georaster('dsm.tif', POINT)]);
        const fit = fitSpy();
        wrapper.vm.resetToInitialView();
        await settle();
        expect(fit.mock.calls[0][1].minResolution).toBe(0.5);
        expect(wrapper.vm.map.getView().getResolution()).toBeGreaterThanOrEqual(0.5);
    });

    it('fits a point cloud of one point on the dataset map at the scale of a point, not as close as the map goes', async () => {
        const cloud = { path: 'one.laz', type: T.POINTCLOUD, hash: 'h-one', polygon_geom: POINT, properties: {} };
        await mountMap([file(cloud)], { standalone: false });
        const fit = fitSpy();
        wrapper.vm.resetToInitialView();
        await settle();
        expect(fit.mock.calls[0][1].minResolution).toBe(0.5);
        expect(wrapper.vm.map.getView().getResolution()).toBeGreaterThanOrEqual(0.5);
        expect(near(wrapper.vm.map.getView().getCenter(), fromLonLat([10, 45]))).toBe(true);
        // "Zoom to layer" fits it the same way
        fit.mockClear();
        expect(wrapper.vm.zoomToLayer('one.laz')).toBe(true);
        expect(fit.mock.calls[0][1].minResolution).toBe(0.5);
    });

    it('fits two photos a few metres apart closer than 0.5 m per pixel, and no closer than zoom 22', async () => {
        // About 3 m apart on the ground at 45 degrees (0.00004 degrees of longitude), 4.45 m in Web Mercator
        const photo = (path, lon) => ({ path, type: T.GEOIMAGE, hash: `h-${path}`, point_geom: { type: 'Point', coordinates: [lon, 45, 100] }, properties: {} });
        await mountMap([file(photo('a.jpg', 10)), file(photo('b.jpg', 10.00004))]);
        const extent = wrapper.vm.initialExtent;
        expect(extent[2] - extent[0]).toBeCloseTo(4.45, 2);
        const fit = fitSpy();
        wrapper.vm.resetToInitialView();
        await settle();
        expect(fit).toHaveBeenCalledTimes(1);
        expect(fit.mock.calls[0][1]).not.toHaveProperty('minResolution');
        expect(fit.mock.calls[0][1]).toMatchObject({ maxZoom: 22 });
        const view = wrapper.vm.map.getView();
        // The resolution of zoom 22 in Web Mercator: 156543.03392804097 / 2^22 m per pixel
        expect(view.getResolution()).toBeLessThan(0.5);
        expect(view.getResolution()).toBeGreaterThanOrEqual(0.0373227 - 1e-7);
        expect(view.getZoom()).toBeLessThanOrEqual(22);
    });
});

// The files of the dataset map change while another tab shows it hidden (a file replaced, another folder): a map with no
// size would fit at the deepest zoom; it fits the files when it is on show again, as a map loaded then does
describe('the fit while the Map tab is hidden', () => {
    it('waits until the map is on show, then fits the new files', async () => {
        await mountMap([file(MAIN)], { standalone: false });
        const target = wrapper.vm.map.getTargetElement();
        let shown = false;
        target.checkVisibility = () => shown;
        const fit = vi.spyOn(wrapper.vm.map.getView(), 'fit');
        await wrapper.setProps({ files: [file(ADDED)] });
        wrapper.vm.reloadFileLayers();
        await settle();
        expect(fit).not.toHaveBeenCalled();

        shown = true;
        wrapper.vm.map.setSize([800, 600]);
        await settle();
        expect(fit).toHaveBeenCalledTimes(1);
        expect(near(wrapper.vm.map.getView().getCenter(), farCenter)).toBe(true);
        // Once: the next change of size moves nothing
        wrapper.vm.map.setSize([700, 600]);
        expect(fit).toHaveBeenCalledTimes(1);
    });
});

describe('the scale bar', () => {
    afterEach(() => setPref(PREF.MEASURE_UNIT, 'metric'));
    const scaleLine = () => wrapper.vm.map.getControls().getArray().find(c => c instanceof ScaleLine);

    it('is a bar of at least 100 px, in metric by default', async () => {
        await mountMap([MAIN]);
        expect(scaleLine()).toBeTruthy();
        expect(scaleLine().getUnits()).toBe('metric');
        expect(scaleLine().element.classList.contains('ol-scale-bar')).toBe(true);
        expect(scaleLine().minWidth_).toBe(100);
    });

    it('starts in imperial when the preference is imperial, and follows the preference while open', async () => {
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await mountMap([MAIN]);
        expect(scaleLine().getUnits()).toBe('imperial');
        setPref(PREF.MEASURE_UNIT, 'metric');
        await settle();
        expect(scaleLine().getUnits()).toBe('metric');
        setPref(PREF.MEASURE_UNIT, 'imperial');
        await settle();
        expect(scaleLine().getUnits()).toBe('imperial');
    });

    it('goes with the map', async () => {
        await mountMap([MAIN]);
        const map = wrapper.vm.map;
        const control = scaleLine();
        wrapper.unmount();
        expect(map.getControls().getArray()).not.toContain(control);
    });
});

describe('the state of a view', () => {
    it('is reported by the map as the user changes it, in full', async () => {
        await mountView([ADDED, MAIN], { base: MAIN });
        reported.length = 0;
        wrapper.vm.handleRasterLayerReorder({ fromIndex: 0, toIndex: 1 });
        await settle();
        expect(reported[0].layers.map(l => l.path)).toEqual([MAIN.path, ADDED.path]);
        expect(reported[0].base).toEqual({ path: MAIN.path, hash: MAIN.hash });
    });

    it('reports an opacity set on the row of a lone raster', async () => {
        await mountView([MAIN]);
        reported.length = 0;
        layerPanel().vm.$emit('update:layers', [{ ...wrapper.vm.rasterLayerList[0], opacity: 0.4 }]);
        await settle();
        expect(reported.at(-1).layers[0].opacity).toBe(0.4);
    });

    it('is not reported when the map only shows it', async () => {
        await mountView([ADDED, MAIN]);
        reported.length = 0;
        await wrapper.setProps({ view: viewOf(MAIN, [ADDED, MAIN], { view: wrapper.props('view').view }) });
        await settle();
        expect(reported).toEqual([]);
    });
});

// What a saved view of a GeoImage keeps and what a view with a Missing layer shows, through the real map: the state the map reports
// is what the viewer saves (as JSON, validated), and the map opened on that state shows it again
describe('a saved view of the map', () => {
    const IMAGE = { path: 'bands/merged.tif', type: T.GEOIMAGE, hash: 'h-image', polygon_geom: POLYGON, properties: { bands: ['Blue', 'Green', 'Red', 'NIR', 'Rededge'].map(band) } };
    const NDVI = { formula: 'NDVI', colormap: 'rdylgn', rescale: '-0.062,0.353' };

    it('keeps the formula, the range and the position of a GeoImage base, and shows them again when it is opened', async () => {
        await mountView([], { base: IMAGE });
        wrapper.vm.vizParamsByPath = { [IMAGE.path]: NDVI };
        wrapper.vm.map.getView().setCenter([1670100, 5645700]);
        wrapper.vm.map.getView().setZoom(18);
        await moved();
        const stored = JSON.parse(JSON.stringify(reported.at(-1)));
        expect(stored.layers).toEqual([]);
        expect(stored.base).toEqual({ path: IMAGE.path, hash: IMAGE.hash, vizParams: NDVI });
        expect(stored.view).toMatchObject({ center: [1670100, 5645700], zoom: 18 });
        expect(validateState(stored).error).toBeNull();
        wrapper.unmount();
        reported.length = 0;

        wrapper = mount(MapCore, {
            props: { files: [file(IMAGE)], dataset, standalone: true, view: stored, savedLayers: [IMAGE.path], 'onUpdate:view': next => { reported.push(next); wrapper?.setProps({ view: next }); } },
            global: { stubs, mocks: { $router: { push: vi.fn() } } },
            attachTo: document.body
        });
        await settle();
        await moved();
        expect(wrapper.vm.vizParamsByPath[IMAGE.path]).toEqual(NDVI);
        expect(wrapper.vm.rasterLayer.getLayers().getArray()[0].getSource().vizParams).toEqual(NDVI);
        const shown = wrapper.vm.map.getView();
        expect(shown.getCenter()).toEqual([1670100, 5645700]);
        expect(shown.getZoom()).toBe(18);
        // It shows the state it was given: nothing to report
        expect(reported).toEqual([]);
    });

    // Its band 1 is Blue: the plain tiles would draw blue as red
    it('draws a view saved before the base kept a style with the bands named Red, Green and Blue, keeps no style and reports nothing', async () => {
        await mountView([], { base: IMAGE, state: { view: SAVED_POSITION }, extra: { savedLayers: [IMAGE.path] } });
        const image = {};
        wrapper.vm.rasterLayer.getLayers().getArray()[0].getSource()
            .tileLoadFunction({ tileCoord: [18, 140000, 95000], setState: () => {}, getImage: () => image });
        expect(new URL(image.src, 'http://localhost').searchParams.get('bands')).toBe('3,2,1');
        expect(wrapper.vm.vizParamsByPath).toEqual({});
        expect(reported).toEqual([]);
    });

    // The elevation model the view records is the second DEM; the first one is missing, so it is now the one the tools pick
    it('opens clean when its first elevation layer is missing, and is changed only by what the user does', async () => {
        const missing = { path: `ddb://acme/site/${THIRD.path}`, entry: null, selected: false, placeholder: { path: THIRD.path, kind: 'missing', text: `Missing: ${THIRD.path}` } };
        const layer = (e, extra = {}) => ({ path: e.path, hash: e.hash, opacity: 1, visible: true, vizParams: null, ...extra });
        const saved = viewOf(MAIN, [THIRD, MAIN], {
            view: SAVED_POSITION,
            layers: [layer(THIRD), layer(MAIN)],
            analysis: { target: MAIN.path }
        });
        wrapper = mount(MapCore, {
            props: { files: [file(MAIN), missing], dataset, standalone: true, view: saved, savedLayers: [MAIN.path, THIRD.path], 'onUpdate:view': next => { reported.push(next); wrapper?.setProps({ view: next }); } },
            global: { stubs, mocks: { $router: { push: vi.fn() } } },
            attachTo: document.body
        });
        await settle();
        await moved();
        expect(reported).toEqual([]);

        layerPanel().vm.$emit('update:layers', wrapper.vm.rasterLayerList.map(r => (r.path === MAIN.path ? { ...r, opacity: 0.4 } : r)));
        await settle();
        expect(reported.length).toBeGreaterThan(0);
        const changed = reported.at(-1);
        expect(sameView(changed, saved)).toBe(false);
        // The model of the view stays the one it records
        expect(changed.analysis).toEqual({ target: MAIN.path });
        expect(changed.layers.map(l => [l.path, l.opacity])).toEqual([[THIRD.path, 1], [MAIN.path, 0.4]]);
    });
});

// The raster panels export the visible extent; the map says it as the WGS 84 window of the export task
describe('the visible extent for the raster panels', () => {
    it('is the window the map shows, in degrees, after each move, and reaches both panels', async () => {
        await mountMap([file(MAIN)]);
        const map = wrapper.vm.map;
        map.setSize([800, 600]);
        map.getView().setCenter([1670100, 5645700]);
        map.getView().setResolution(1);
        await moved();

        // 800 x 600 pixels of 1 m around (1670100, 5645700): x 1669700..1670500, y 5645400..5646000; the longitude and
        // latitude of those corners (x / 6378137 rad; 2 atan(e^(y / 6378137)) - 90 degrees), by hand
        expect(wrapper.vm.visibleBbox).toEqual([14.99917, 45.151477, 15.006357, 45.155278]);
        expect(wrapper.findComponent({ name: 'RasterAnalysisControls' }).vm.$attrs['visible-bbox']).toEqual([14.99917, 45.151477, 15.006357, 45.155278]);
        expect(wrapper.findComponent({ name: 'PlantHealthPanel' }).vm.$attrs['visible-bbox']).toEqual([14.99917, 45.151477, 15.006357, 45.155278]);

        map.getView().setCenter([1671100, 5645700]);
        await moved();
        expect(wrapper.vm.visibleBbox[0]).toBeCloseTo(14.99917 + 1000 / 111319.49, 4);
    });

    it('is unknown while the map has no size', async () => {
        await mountMap([file(MAIN)]);
        wrapper.vm.map.setSize(undefined);
        await moved();
        expect(wrapper.vm.visibleBbox).toBeNull();
    });
});

// A DEM opens as a colour ramp over its range, not as the grey of the tiles; an orthophoto keeps its colours
describe('the default style of a raster', () => {
    it('seeds a single-band georaster with the default of its value info, and leaves the orthophoto alone', async () => {
        dataset.getRasterValueInfo.mockClear();
        await mountMap([file(MAIN), file(ADDED)], { standalone: false });
        expect(dataset.getRasterValueInfo.mock.calls.map(c => c[0])).toEqual(['dsm.tif']);
        expect(wrapper.vm.vizParamsByPath).toEqual({ 'dsm.tif': { colormap: 'viridis', rescale: '-6.3,216' } });
    });

    // A saved view records the style of its layers, none included (saved before this release, or in the Original view)
    it('leaves a layer of a saved view without a style: no value info, no style, nothing reported', async () => {
        dataset.getRasterValueInfo.mockClear();
        await mountView([MAIN], { state: { view: SAVED_POSITION }, extra: { savedLayers: [MAIN.path] } });
        expect(dataset.getRasterValueInfo).not.toHaveBeenCalled();
        expect(wrapper.vm.vizParamsByPath).toEqual({});
        expect(wrapper.vm.rasterLayer.getLayers().getArray()[0].getSource().vizParams).toBeNull();
        expect(reported).toEqual([]);
    });

    it('seeds a DEM the saved view does not record (added by the user), and leaves the saved one as it is', async () => {
        dataset.getRasterValueInfo.mockClear();
        await mountView([THIRD, MAIN], { state: { view: SAVED_POSITION }, extra: { savedLayers: [MAIN.path] } });
        expect(dataset.getRasterValueInfo.mock.calls.map(c => c[0])).toEqual([THIRD.path]);
        expect(reported.at(-1).layers).toEqual([
            { path: THIRD.path, hash: THIRD.hash, opacity: 1, visible: true, vizParams: { colormap: 'viridis', rescale: '-6.3,216' } },
            { path: MAIN.path, hash: MAIN.hash, opacity: 1, visible: true, vizParams: null }
        ]);
    });

    it('seeds the DEM of a new view (a file opened on the map), whose state then has the style', async () => {
        dataset.getRasterValueInfo.mockClear();
        await mountView([MAIN], { state: { view: SAVED_POSITION } });
        expect(dataset.getRasterValueInfo.mock.calls.map(c => c[0])).toEqual([MAIN.path]);
        expect(reported.at(-1).layers[0].vizParams).toEqual({ colormap: 'viridis', rescale: '-6.3,216' });
        // The state the map is given back keeps it: the default is not read again
        expect(wrapper.vm.vizParamsByPath).toEqual({ [MAIN.path]: { colormap: 'viridis', rescale: '-6.3,216' } });
        expect(dataset.getRasterValueInfo).toHaveBeenCalledTimes(1);
    });
});

// The colour legend of the styled rasters, derived from the style of the layers
describe('the colour legend', () => {
    const legend = () => wrapper.find('[data-testid="raster-legend"]');

    it('shows the colours and the range of a DEM that opens as a ramp, in metres', async () => {
        await mountMap([file(MAIN), file(ADDED)], { standalone: false });
        await settle();
        expect(legend().exists()).toBe(true);
        expect(wrapper.find('[data-testid="raster-legend-min"]').text()).toBe('-6.30 m');
        expect(wrapper.find('[data-testid="raster-legend-max"]').text()).toBe('216.00 m');
    });

    it('is in the map, which defines the reserves it keeps to', async () => {
        await mountMap([file(MAIN)], { standalone: false });
        await settle();
        expect(legend().element.parentElement.classList.contains('map-container')).toBe(true);
    });

    it('shows for a view that records the style of its layer, and for none that records no style', async () => {
        await mountView([MAIN], { state: { view: SAVED_POSITION, layers: [{ path: MAIN.path, hash: MAIN.hash, opacity: 1, visible: true, vizParams: { colormap: 'ironbow', rescale: '10,40' } }] } });
        await settle();
        expect(wrapper.find('[data-testid="raster-legend-min"]').exists()).toBe(true);
    });

    // A layer of a saved view whose file is gone keeps its row and the style the view records: it is not on the map
    it('has no entry and reads no value info for a missing layer of a saved view, and keeps the one of the layer that is drawn', async () => {
        dataset.getRasterValueInfo.mockClear();
        const styled = { colormap: 'viridis', rescale: '1,2' };
        const missing = { path: `ddb://acme/site/${ADDED.path}`, entry: null, selected: false, placeholder: { path: ADDED.path, kind: 'missing', text: `Missing: ${ADDED.path}` } };
        const view = viewOf(MAIN, [ADDED, MAIN], {
            view: SAVED_POSITION,
            layers: [
                { path: ADDED.path, hash: ADDED.hash, opacity: 1, visible: true, vizParams: styled },
                { path: MAIN.path, hash: MAIN.hash, opacity: 1, visible: true, vizParams: { colormap: 'ironbow', rescale: '10,40' } }
            ]
        });
        wrapper = mount(MapCore, {
            props: { files: [file(MAIN), missing], dataset, standalone: true, view, savedLayers: [MAIN.path, ADDED.path] },
            global: { stubs, mocks: { $router: { push: vi.fn() } } },
            attachTo: document.body
        });
        await settle();
        await settle();
        expect(wrapper.findAll('[data-testid="raster-legend"] figure')).toHaveLength(1);
        expect(wrapper.find('[data-testid="raster-legend"] figure').attributes('aria-label')).toContain('Ironbow');
        expect(dataset.getRasterValueInfo.mock.calls.map(c => c[0])).toEqual([MAIN.path]);
    });

    it('is not shown while the layer is hidden', async () => {
        await mountMap([file(MAIN)], { standalone: false });
        await settle();
        expect(legend().exists()).toBe(true);
        wrapper.vm.rasterLayerList = wrapper.vm.rasterLayerList.map(r => ({ ...r, visible: false }));
        await settle();
        expect(legend().exists()).toBe(false);
    });
});

describe('the rows of the layer panel', () => {
    it('on the dataset tab, a lone raster has the one opacity control and no panel', async () => {
        await mountMap([file(MAIN)], { standalone: false });
        expect(wrapper.findComponent(Opacity).exists()).toBe(true);
        expect(layerPanel().exists()).toBe(false);
    });

    it('on the dataset tab, two rasters have the panel and no row can be removed', async () => {
        await mountMap([file(MAIN), file(ADDED)], { standalone: false });
        expect(wrapper.findComponent(Opacity).exists()).toBe(false);
        const panel = layerPanel();
        expect(panel.props('removable')).toBe(false);
        expect(panel.props('canRepick')).toBe(false);
        expect(panel.props('canAdd')).toBe(false);
    });

    it('in a view, a lone raster has the panel, not the opacity control, with the badges of the changed files', async () => {
        await mountView([MAIN], { extra: { changedPaths: [MAIN.path] } });
        expect(wrapper.findComponent(Opacity).exists()).toBe(false);
        expect(layerPanel().exists()).toBe(true);
        expect(layerPanel().props('layers').map(l => l.path)).toEqual([MAIN.path]);
        expect(layerPanel().props('changedPaths')).toEqual([MAIN.path]);
    });

    it('in a view of a file that is not a georaster, there is the panel with no row, to add one', async () => {
        await mountView([], { base: ZONES, extra: { canAddLayers: true } });
        expect(wrapper.findComponent(Opacity).exists()).toBe(false);
        const panel = layerPanel();
        expect(panel.exists()).toBe(true);
        expect(panel.props('layers')).toEqual([]);
        expect(panel.props('canAdd')).toBe(true);
        panel.vm.$emit('add');
        expect(wrapper.emitted('addLayer')).toHaveLength(1);
    });

    it('in a view, a layer can be removed, picked again or added, whatever its place', async () => {
        await mountView([ADDED, MAIN], { extra: { canAddLayers: true, addLayerDisabled: true, addLayerTitle: 'A view shows at most 6 rasters' } });
        const panel = layerPanel();
        expect(panel.props('removable')).toBe(true);
        expect(panel.props('removablePaths')).toBeNull();
        expect(panel.props('canRepick')).toBe(true);
        expect(panel.props('canAdd')).toBe(true);
        expect(panel.props('addDisabled')).toBe(true);
        expect(panel.props('addTitle')).toBe('A view shows at most 6 rasters');
    });

    it('tells the viewer which layer to remove or pick again, and to add one', async () => {
        await mountView([ADDED, MAIN], { extra: { canAddLayers: true } });
        layerPanel().vm.$emit('remove', ADDED.path);
        layerPanel().vm.$emit('repick', MAIN.path);
        layerPanel().vm.$emit('add');
        expect(wrapper.emitted('removeLayer')).toEqual([[ADDED.path]]);
        expect(wrapper.emitted('repick')).toEqual([[MAIN.path]]);
        expect(wrapper.emitted('addLayer')).toHaveLength(1);
    });

    it('in a view, the row of a lone raster sets its own opacity and honours its eye', async () => {
        await mountView([MAIN]);
        const layer = wrapper.vm.rasterLayerList[0].olLayer;
        layerPanel().vm.$emit('update:layers', [{ ...wrapper.vm.rasterLayerList[0], opacity: 0.4 }]);
        await settle();
        expect(layer.getOpacity()).toBeCloseTo(0.4);
        wrapper.vm.toggleRasterLayerVisible(MAIN.path);
        await settle();
        expect(layer.getVisible()).toBe(false);
    });

    it('on the dataset tab, a lone raster ignores its row and always shows (the contrast)', async () => {
        await mountMap([file(MAIN)], { standalone: false });
        const layer = wrapper.vm.rasterLayerList[0].olLayer;
        wrapper.vm.rasterLayerList = [{ ...wrapper.vm.rasterLayerList[0], opacity: 0.4, visible: false }];
        await settle();
        expect(layer.getVisible()).toBe(true);
        expect(layer.getOpacity()).toBe(1);
    });
});

describe('the rows of the layer panel on a viewer-only map', () => {
    const embed = { embed: true };

    it('in a view, offers no add, remove or pick again', async () => {
        await mountView([ADDED, MAIN], { extra: { canAddLayers: true }, provide: embed });
        const panel = layerPanel();
        expect(panel.props('canAdd')).toBe(false);
        expect(panel.props('removable')).toBe(false);
        expect(panel.props('canRepick')).toBe(false);
    });

    it('in a view with a lone raster, offers no add either', async () => {
        await mountView([MAIN], { extra: { canAddLayers: true }, provide: embed });
        expect(layerPanel().props('canAdd')).toBe(false);
    });

    it('in a view of a file that is not a georaster, offers no add (the panel has nothing to show)', async () => {
        await mountView([], { base: ZONES, extra: { canAddLayers: true }, provide: embed });
        expect(layerPanel().props('canAdd')).toBe(false);
    });

    it('offers no add button on the dataset map with a single georaster', async () => {
        await mountMap([file(MAIN)], { standalone: false, canAddLayers: true }, embed);
        expect(wrapper.findComponent(Opacity).props('canAdd')).toBe(false);
    });

    it('without embed, the dataset map with a single georaster offers it', async () => {
        await mountMap([file(MAIN)], { standalone: false, canAddLayers: true });
        expect(wrapper.findComponent(Opacity).props('canAdd')).toBe(true);
    });

    it('offers no remove or pick again in the split overlay either', async () => {
        const state = { split: { enabled: true, positions: [0.5] } };
        await mountView([ADDED, MAIN], { state, provide: embed });
        expect(wrapper.findComponent(SplitOverlay).props('removable')).toBe(false);
        wrapper.unmount();
        await mountView([ADDED, MAIN], { state });
        expect(wrapper.findComponent(SplitOverlay).props('removable')).toBe(true);
    });

    it('has no remove in the split overlay of the dataset tab', async () => {
        await mountMap([file(MAIN), file(ADDED)], { standalone: false });
        wrapper.vm.toggleSplit();
        await settle();
        expect(wrapper.findComponent(SplitOverlay).props('removable')).toBe(false);
    });
});

// The map viewer hands over a raster whose build waits as a placeholder at the path of the file, and the raster at the
// same path once its build ended: that is another layer
describe('a raster of a view whose build ends', () => {
    const waiting = (entry, placeholder = {}) => ({
        path: `ddb://acme/site/${entry.path}`, entry: null, label: entry.path, selected: false,
        placeholder: { path: entry.path, name: entry.path, kind: 'building', text: `Queued: ${entry.path}`, footprint: POLYGON, progress: () => null, phase: () => 'queued', ...placeholder }
    });
    async function mountWaiting(first) {
        wrapper = mount(MapCore, {
            props: { files: [first], dataset, standalone: true, view: viewOf(MAIN, [MAIN]), 'onUpdate:view': next => { reported.push(next); wrapper?.setProps({ view: next }); } },
            global: { stubs, mocks: { $router: { push: vi.fn() } } },
            attachTo: document.body
        });
        await settle();
    }

    it('draws the raster in the place of its row when it is built, without a reload', async () => {
        await mountWaiting(waiting(MAIN));
        expect(wrapper.vm.rasterLayerList.map(r => [r.path, !!r.placeholder, r.olLayer])).toEqual([[MAIN.path, true, null]]);
        expect(wrapper.vm.rasterLayer.getLayers().getLength()).toBe(0);

        await wrapper.setProps({ files: [file(MAIN)] });
        await settle();

        const [row] = wrapper.vm.rasterLayerList;
        expect(row.placeholder).toBeNull();
        expect(row.olLayer).not.toBeNull();
        expect(wrapper.vm.rasterLayer.getLayers().getArray()).toEqual([row.olLayer]);
        expect(layerPanel().props('layers').map(l => l.placeholder)).toEqual([null]);
    });

    it('makes its row again with why when the build failed', async () => {
        await mountWaiting(waiting(MAIN));
        const failed = { ...waiting(MAIN), placeholder: { path: MAIN.path, kind: 'unavailable', text: `Build failed: ${MAIN.path}`, shortText: `Build failed: ${MAIN.path}` } };

        await wrapper.setProps({ files: [failed] });
        await settle();

        expect(layerPanel().props('layers').map(l => l.placeholder?.text)).toEqual([`Build failed: ${MAIN.path}`]);
        expect(wrapper.vm.rasterLayer.getLayers().getLength()).toBe(0);
    });
});

// The dataset map is handed the items of the listing, which reads the build fields of an entry again when its build ends
// (in place): the raster drawn before, whose tiles the server refused, is another layer from then on
describe('a raster of the dataset map whose build ends', () => {
    it('draws it again with its tiles, without a reload', async () => {
        const files = reactive([file({ ...MAIN, buildStatus: 'queued' })]);
        await mountMap(files, { standalone: false });
        const [before] = wrapper.vm.rasterLayer.getLayers().getArray();
        expect(before).toBeDefined();

        Object.assign(files[0].entry, { artifacts: [{ role: 'cog', path: 'cog.tif' }] });
        delete files[0].entry.buildStatus;
        await settle();

        const [after] = wrapper.vm.rasterLayer.getLayers().getArray();
        expect(wrapper.vm.rasterLayer.getLayers().getLength()).toBe(1);
        expect(after).not.toBe(before);
        expect(after.getSource()).not.toBe(before.getSource());
    });

    it('still fits the map with a fit that was pending when the build ended (the build itself does not fit)', async () => {
        const files = reactive([file({ ...MAIN, buildStatus: 'queued' })]);
        await mountMap(files, { standalone: false });
        const fit = vi.spyOn(wrapper.vm, 'fitFiles');
        wrapper.vm.zoomToFilesExtent();

        Object.assign(files[0].entry, { artifacts: [{ role: 'cog', path: 'cog.tif' }] });
        delete files[0].entry.buildStatus;
        await settle();

        expect(fit).toHaveBeenCalledTimes(1);
    });

    // A large raster has its value info read from its built COG: the read made while it was building failed, and the layer
    // made when its build ends gets the default the read gives then, without a reload
    const MULTISPECTRAL = georaster('bands/merged.tif', POLYGON, RASTER_BANDS['bands/merged.tif']);
    it.each([
        ['the colour ramp of an elevation model', MAIN, 'getRasterValueInfo',
            () => wrapper.vm.vizParamsByPath[MAIN.path], { colormap: 'viridis', rescale: '-6.3,216' }],
        ['the default bands of a multispectral raster', MULTISPECTRAL, 'getRasterInfo',
            () => wrapper.vm.rasterLayer.getLayers().getArray()[0].getSource()?.vizParams?.bands, '3,2,1']
    ])('gets %s once its build ends, when it could not be read before', async (_, entry, read, shown, expected) => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        dataset[read].mockRejectedValueOnce(new Error('Not built yet'));
        const files = reactive([file({ ...entry, buildStatus: 'queued' })]);
        await mountMap(files, { standalone: false });
        expect(shown()).toBeFalsy();

        Object.assign(files[0].entry, { artifacts: [{ role: 'cog', path: 'cog.tif' }] });
        delete files[0].entry.buildStatus;
        await settle();

        expect(shown()).toEqual(expected);
        console.warn.mockRestore();
    });

    // A build that ends anywhere in the folder must not move the map of the user nor load the other vector files again:
    // only the layer of the file whose build ended is made again, and a file the map does not draw changes nothing
    describe('the other layers and the view', () => {
        afterEach(() => { vectorLayer.create = null; });
        const BUILT = { artifacts: [{ role: 'build', path: 'build' }] };
        const OTHER = { ...ADDED, ...BUILT };
        const CLOUD = { path: 'cloud.laz', type: T.POINTCLOUD, hash: 'h-cloud', polygon_geom: POLYGON, properties: {} };
        const VECTOR = { path: 'roads.geojson', type: T.VECTOR, hash: 'h-roads', polygon_geom: POLYGON, properties: {} };
        const MODEL = { path: 'site.obj', type: T.MODEL, hash: 'h-site', properties: {} };

        const QUEUED = { buildStatus: 'queued' };
        it.each([
            ['a raster', MAIN, QUEUED, BUILT, 'tiles'],
            ['a point cloud (drawn with the tiles of its build)', CLOUD, QUEUED, BUILT, 'tiles'],
            ['a vector file (its layer is loaded, the other stays)', VECTOR, QUEUED, BUILT, 'vector'],
            ['a vector file replaced in place by one built already (another hash: its layer is loaded again)', VECTOR, BUILT, { hash: 'h-roads-2' }, 'vector'],
            ['a model (the map does not draw it)', MODEL, QUEUED, BUILT, null]
        ])('when the build of %s ends', async (_, entry, start, end, swapped) => {
            const created = [];
            vectorLayer.create = ({ file: f }) => {
                created.push(f.entry.path);
                return Promise.resolve(Object.assign(new VectorLayer({ source: new VectorSource() }), { file: f }));
            };
            const files = reactive([file({ ...entry, ...start }), file(OTHER), file({ ...ZONES, ...BUILT })]);
            await mountMap(files, { standalone: false });
            const rasters = () => wrapper.vm.rasterLayer.getLayers().getArray();
            // The user moved the bottom row to the top, and dimmed and hid it
            wrapper.vm.handleRasterLayerReorder({ fromIndex: 0, toIndex: wrapper.vm.rasterLayerList.length - 1 });
            wrapper.vm.rasterLayerList = wrapper.vm.rasterLayerList.map((r, i) => (i === 0 ? { ...r, opacity: 0.4, visible: false } : r));
            await settle();
            const rowsShown = () => wrapper.vm.rasterLayerList.map(r => [r.path, r.opacity, r.visible]);
            const layersShown = () => rasters().map(l => [l.file.entry.path, l.getOpacity(), l.getVisible()]);
            const rowsBefore = rowsShown();
            const layersBefore = layersShown();
            const rastersBefore = [...rasters()];
            const zonesLayer = wrapper.vm.vectorLayers.find(l => l.file.entry.path === ZONES.path);
            created.splice(0);
            const zoom = vi.spyOn(wrapper.vm, 'zoomToFilesExtent');
            const fit = vi.spyOn(wrapper.vm, 'fitFiles');
            const build = vi.spyOn(wrapper.vm.fileLayers, 'build');

            Object.assign(files[0].entry, end);
            delete files[0].entry.buildStatus;
            await settle();

            expect(zoom).not.toHaveBeenCalled();
            expect(fit).not.toHaveBeenCalled();
            expect(wrapper.vm.vectorLayers).toContain(zonesLayer);
            expect(created).toEqual(swapped === 'vector' ? [VECTOR.path] : []);
            expect(build).toHaveBeenCalledTimes(swapped ? 1 : 0);
            const other = rastersBefore.find(l => l.file.entry.path === OTHER.path);
            expect(rasters()).toContain(other);
            const own = layers => layers.find(l => l.file.entry.path === entry.path);
            if (swapped === 'tiles') expect(own(rasters())).not.toBe(own(rastersBefore));
            else expect(rasters()).toEqual(rastersBefore);
            // The layer made again keeps the order, the opacity and the eye of its row
            expect(rowsShown()).toEqual(rowsBefore);
            expect(layersShown()).toEqual(layersBefore);
            if (swapped === 'vector') expect(wrapper.vm.vectorLayers.filter(l => l.file.entry.path === VECTOR.path)).toHaveLength(1);
        });
    });
});

describe('the order of the layers when the files change', () => {
    it('keeps the order the user gave on the dataset tab, with the new layer on top', async () => {
        await mountMap([file(MAIN), file(ADDED)], { standalone: false });
        expect(rows()).toEqual([ADDED.path, MAIN.path]);
        wrapper.vm.handleRasterLayerReorder({ fromIndex: 0, toIndex: 1 });
        expect(rows()).toEqual([MAIN.path, ADDED.path]);
        await wrapper.setProps({ files: [file(MAIN), file(ADDED), file(THIRD)] });
        await settle();
        expect(rows()).toEqual([THIRD.path, MAIN.path, ADDED.path]);
    });

    it('follows the layers of the view, whatever the user did', async () => {
        await mountView([ADDED, MAIN]);
        expect(rows()).toEqual([ADDED.path, MAIN.path]);
        wrapper.vm.handleRasterLayerReorder({ fromIndex: 0, toIndex: 1 });
        expect(rows()).toEqual([MAIN.path, ADDED.path]);
        // The viewer applied the order the map reported and added a layer at the top
        await wrapper.setProps({
            files: [file(MAIN), file(ADDED), file(THIRD)],
            view: viewOf(MAIN, [THIRD, ADDED, MAIN])
        });
        await settle();
        expect(rows()).toEqual([THIRD.path, ADDED.path, MAIN.path]);
    });

    it('puts a layer added at the bottom at the bottom', async () => {
        await mountView([MAIN]);
        await wrapper.setProps({ files: [file(THIRD), file(MAIN)], view: viewOf(MAIN, [MAIN, THIRD]) });
        await settle();
        expect(rows()).toEqual([MAIN.path, THIRD.path]);
    });
});

describe('the toolbar', () => {
    it('offers Copy link in a view of a dataset, and not without a link or a dataset', async () => {
        await mountView([MAIN], { extra: { linkTarget: { path: MAIN.path } } });
        expect(toolbar().props('copyLink')).toBe(true);
        wrapper.unmount();
        await mountView([MAIN]);
        expect(toolbar().props('copyLink')).toBe(false);
        wrapper.unmount();
        await mountView([MAIN], { extra: { linkTarget: { path: MAIN.path }, dataset: null } });
        expect(toolbar().props('copyLink')).toBe(false);
    });

    it('does not offer Copy link to who came by a share link, and closes its panel', async () => {
        await mountView([MAIN], { extra: { linkTarget: { path: MAIN.path } } });
        await wrapper.find('[data-copy]').trigger('click');
        expect(linkPanel().exists()).toBe(true);
        useDatasetSessionStore().setRootEntry({ path: 'x', properties: { sharedLink: { hideDownloads: false, expiresAt: null } } });
        await flushPromises();
        expect(toolbar().props('copyLink')).toBe(false);
        expect(linkPanel().exists()).toBe(false);
    });

    it('does not offer Copy link on the dataset tab', async () => {
        await mountMap([file(MAIN)], { standalone: false });
        expect(toolbar().props('copyLink')).toBe(false);
    });

    it('offers only the split toggle in a view, from two rasters: a layer is added in the layer panel', async () => {
        await mountView([MAIN]);
        expect(toolbar().props('splitToggle')).toBe(true);
        expect(toolbar().props('canCompare')).toBe(false);
        expect(toolbar().props('pickToCompare')).toBe(false);
        wrapper.unmount();
        await mountView([ADDED, MAIN]);
        expect(toolbar().props('splitToggle')).toBe(true);
        expect(toolbar().props('canCompare')).toBe(true);
        expect(toolbar().props('pickToCompare')).toBe(false);
    });

    it('has no compare button in a view with one raster, and the split toggle with two (the toolbar drawn)', async () => {
        const compare = () => wrapper.element.querySelector('button[aria-label^="Compare"]');
        await mountView([MAIN], { real: ['MapToolbar'] });
        expect(compare()).toBeNull();
        wrapper.unmount();
        await mountView([ADDED, MAIN], { real: ['MapToolbar'] });
        expect(compare().getAttribute('aria-label')).toBe('Compare georasters side by side');
    });

    it('splits the map between the rasters of a view and reports the split', async () => {
        await mountView([ADDED, MAIN]);
        await toolbar().find('[data-split]').trigger('click');
        await settle();
        expect(wrapper.vm.splitMode).toBe(true);
        expect(reported.at(-1).split).toEqual({ enabled: true, positions: [0.5] });
    });

    it('shows the split of the view', async () => {
        await mountView([ADDED, MAIN], { state: { split: { enabled: true, positions: [0.3] } } });
        expect(wrapper.vm.splitMode).toBe(true);
        expect(wrapper.vm.splitPositions).toEqual([0.3]);
    });

    it('opens the file with the picker in a new tab from the dataset tab with one raster', async () => {
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        await mountMap([file(MAIN)], { standalone: false });
        expect(toolbar().props('pickToCompare')).toBe(true);
        await toolbar().find('[data-split]').trigger('click');
        expect(open).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith(`/r/acme/site/view/${encodeURIComponent(b64encode(MAIN.path))}/map?pick=1`, '_blank', 'noopener');
        open.mockRestore();
    });

    it('splits the dataset tab between its rasters from two (as before)', async () => {
        await mountMap([file(MAIN), file(ADDED)], { standalone: false });
        expect(toolbar().props('canCompare')).toBe(true);
        await toolbar().find('[data-split]').trigger('click');
        expect(wrapper.vm.splitMode).toBe(true);
    });
});

describe('the timeline of a view', () => {
    const bar = () => wrapper.findComponent({ name: 'MapTimelineBar' });
    const toggle = async () => {
        await toolbar().find('[data-timeline]').trigger('click');
        await settle();
    };

    it('is offered in a view from two visible layers, and not on the dataset tab or with one layer', async () => {
        await mountView([ADDED, MAIN]);
        expect(toolbar().props('timelineToggle')).toBe(true);
        wrapper.unmount();
        await mountView([MAIN]);
        expect(toolbar().props('timelineToggle')).toBe(false);
        wrapper.unmount();
        await mountMap([file(MAIN), file(ADDED)], { standalone: false });
        expect(toolbar().props('timelineToggle')).toBe(false);
    });

    it('turns on from the toolbar with the split off, shows one layer, and the split turns it off', async () => {
        await mountView([ADDED, MAIN], { state: { split: { enabled: true, positions: [0.5] } } });
        await toggle();
        expect(reported.at(-1).split.enabled).toBe(false);
        expect(reported.at(-1).timeline).toEqual({ current: ADDED.path });
        expect(wrapper.vm.splitMode).toBe(false);
        expect(bar().exists()).toBe(true);
        expect(bar().props('current')).toBe(ADDED.path);
        expect(toolbar().props('timelineOn')).toBe(true);
        // One raster at a time: the other layer is not drawn
        expect(wrapper.vm.rasterLayerList.map(r => r.olLayer.getVisible())).toEqual([true, false]);

        await toolbar().find('[data-split]').trigger('click');
        await settle();
        expect(wrapper.vm.splitMode).toBe(true);
        expect(bar().exists()).toBe(false);
        expect(wrapper.vm.timelineShown).toBeNull();
    });

    // Moving the slider is not a change of the view; turning it on and a date are
    it('reports a stop that changes without a change of the view, and a date that is set as one', async () => {
        await mountView([ADDED, MAIN], { state: { timeline: { current: ADDED.path } } });
        const before = wrapper.props('view');
        bar().vm.$emit('select', MAIN.path);
        await settle();
        expect(reported.at(-1).timeline).toEqual({ current: MAIN.path });
        expect(sameView(reported.at(-1), before)).toBe(true);
        // The layer it leaves stays below it until the new one has drawn its tiles
        expect(wrapper.vm.timelineShown).toMatchObject({ current: MAIN.path, previous: ADDED.path });

        layerPanel().vm.$emit('set-date', { path: ADDED.path, date: '2026-03-02' });
        await settle();
        expect(reported.at(-1).layers.find(l => l.path === ADDED.path).date).toBe('2026-03-02');
        expect(sameView(reported.at(-1), before)).toBe(false);
        expect(layerPanel().props('dates')[ADDED.path]).toEqual({ set: '2026-03-02', inPath: '' });
    });

    it('leaves the rows as they were when it turns off', async () => {
        await mountView([ADDED, MAIN], { state: { timeline: { current: ADDED.path } } });
        layerPanel().vm.$emit('update:layers', wrapper.vm.rasterLayerList.map(r => (r.path === MAIN.path ? { ...r, opacity: 0.4 } : r)));
        await settle();
        await toggle();
        expect(reported.at(-1).timeline).toBeUndefined();
        expect(wrapper.vm.rasterLayerList.map(r => [r.visible, r.opacity])).toEqual([[true, 1], [true, 0.4]]);
        expect(wrapper.vm.rasterLayerList.map(r => [r.olLayer.getVisible(), r.olLayer.getOpacity()])).toEqual([[true, 1], [true, 0.4]]);
    });
});

describe('the analysis tools', () => {
    it('are in the toolbar of a map with an elevation model, on the dataset tab and in a view', async () => {
        await mountMap([file(MAIN)]);
        expect(toolbar().props('analysisEntry')).toMatchObject({ path: MAIN.path });
        wrapper.unmount();
        await mountView([ADDED, MAIN]);
        expect(toolbar().props('analysisEntry')).toMatchObject({ path: MAIN.path });
    });

    it('close when split compare turns on', async () => {
        await mountView([THIRD, MAIN]);
        await wrapper.vm.toggleAnalysisPanel('stockpile');
        expect(wrapper.vm.stockpilePanelVisible).toBe(true);
        wrapper.vm.toggleSplit();
        await settle();
        expect(wrapper.vm.splitMode).toBe(true);
        expect(wrapper.vm.stockpilePanelVisible).toBe(false);
    });

    it('take the elevation model a view records, without a panel, and record the one the user picks', async () => {
        // The tools would pick THIRD (the raster on top): MAIN is a choice
        await mountView([THIRD, MAIN], { state: { analysis: { target: MAIN.path } } });
        expect(wrapper.vm.analysisTargetPath).toBe(MAIN.path);
        expect(wrapper.vm.stockpilePanelVisible).toBe(false);
        reported.length = 0;
        await wrapper.vm.selectAnalysisTarget(THIRD.path);
        await settle();
        expect(wrapper.vm.analysisTargetPath).toBe(THIRD.path);
        // The model the tools pick anyway is not recorded
        expect(reported.at(-1).analysis.target).toBeNull();
        await wrapper.vm.selectAnalysisTarget(MAIN.path);
        await settle();
        expect(reported.at(-1).analysis.target).toBe(MAIN.path);
    });

    it('do not decide where the measurements of a view are: its layers do', async () => {
        dataset.getFileContents.mockClear();
        await mountView([ADDED, MAIN], { state: { analysis: { target: MAIN.path } } });
        const read = dataset.getFileContents.mock.calls.map(c => c[0]);
        expect(read.some(path => path.startsWith('dsm_measurements'))).toBe(false);
        expect(read).toContain('measurements.geojson');
    });
});

describe('the link panel and the analysis panels', () => {
    const copyLink = () => toolbar().find('[data-copy]').trigger('click');
    const link = { linkTarget: { uid: 'v_k3j9x2ab' }, shareNote: true, canSave: true };

    it('opens with the link of the view and its note, and closes with the same button', async () => {
        await mountView([ADDED, MAIN], { extra: link });
        expect(linkPanel().exists()).toBe(false);
        await copyLink();
        expect(linkPanel().text()).toBe('v_k3j9x2ab|true|true');
        await copyLink();
        expect(linkPanel().exists()).toBe(false);
    });

    it('opens the Share window for what it links to, and closes', async () => {
        await mountView([ADDED, MAIN], { extra: link });
        await copyLink();
        linkPanel().vm.$emit('share');
        await nextTick();
        expect(linkPanel().exists()).toBe(false);
        const [shareWindow] = wrapper.vm.dialogs.stack.value;
        expect(shareWindow.props.page.item).toMatchObject({ kind: 'view', address: expect.stringContaining('/views/v_k3j9x2ab') });
    });

    it('links to the file of a new view', async () => {
        await mountView([MAIN], { extra: { linkTarget: { path: MAIN.path } } });
        await copyLink();
        expect(linkPanel().text()).toBe(`${MAIN.path}|false|false`);
    });

    it('asks the viewer to save from the link panel', async () => {
        await mountView([MAIN], { extra: link });
        await copyLink();
        await linkPanel().find('[data-save]').trigger('click');
        expect(wrapper.emitted('save')).toHaveLength(1);
    });

    it('closes when an analysis panel opens', async () => {
        await mountView([MAIN], { extra: link });
        await copyLink();
        expect(linkPanel().exists()).toBe(true);
        await wrapper.vm.toggleAnalysisPanel('stockpile');
        await nextTick();
        expect(wrapper.vm.stockpilePanelVisible).toBe(true);
        expect(linkPanel().exists()).toBe(false);
    });

    it('replaces an open analysis panel when it opens', async () => {
        await mountView([MAIN], { extra: link });
        await wrapper.vm.toggleAnalysisPanel('stockpile');
        expect(wrapper.vm.stockpilePanelVisible).toBe(true);
        await copyLink();
        expect(wrapper.vm.stockpilePanelVisible).toBe(false);
        expect(linkPanel().exists()).toBe(true);
    });
});

describe('the panels over the map', () => {
    // The phone layout hides the layer panel behind an open sheet with `.map-container:has(> …)`,
    // which only matches direct children of the map
    it('are direct children of the map, the analysis sheet and the layer panel', async () => {
        wrapper = mount(MapCore, {
            props: {
                files: [file(MAIN)], dataset: { ...dataset, getVisibility: async () => null }, standalone: true,
                view: viewOf(MAIN, [MAIN]), linkTarget: { path: MAIN.path }
            },
            global: { stubs: { ...stubs, MapLinkPanel: false, RasterLayerOpacityPanel: false }, mocks: { $router: { push: vi.fn() } } },
            attachTo: document.body
        });
        await settle();
        await toolbar().find('[data-copy]').trigger('click');
        const container = wrapper.find('.map-container').element;
        expect(wrapper.find('.analysis-panel').element.parentElement).toBe(container);
        expect(wrapper.find('.map-bottom-panel').element.parentElement).toBe(container);
    });
});

describe('the photo popup', () => {
    it('closed by the user (Escape, Close) clears the footprint and leaves the focus to the overlay stack', async () => {
        await mountMap([]);
        const outside = document.createElement('button');
        document.body.appendChild(outside);
        outside.focus();
        const clear = vi.spyOn(wrapper.vm.fileLayers, 'clearFootprints');
        wrapper.findComponent(Popup).vm.$emit('dismiss');
        expect(clear).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(outside);
        outside.remove();
    });

    it('has a map container that can take the focus from code, as the popup gives it back there', async () => {
        await mountMap([]);
        expect(wrapper.find('.map-container').attributes('tabindex')).toBe('-1');
    });
});

describe('the size class of the map', () => {
    afterEach(unsized);
    const classes = () => wrapper.find('.map-container').classes();

    it('is narrow and compact on a phone, whatever the window is', async () => {
        sized(390, 844);
        await mountMap([]);
        expect(classes()).toEqual(expect.arrayContaining(['is-narrow', 'is-compact']));
        expect(classes()).not.toContain('is-short');
    });

    it('is short and compact, not narrow, in the default 600 x 400 frame of an embed', async () => {
        sized(600, 400);
        await mountMap([]);
        expect(classes()).toEqual(expect.arrayContaining(['is-short', 'is-compact']));
        expect(classes()).not.toContain('is-narrow');
    });

    it('is none of them on a desktop map', async () => {
        sized(1280, 800);
        await mountMap([]);
        for (const name of ['is-narrow', 'is-short', 'is-compact']) expect(classes()).not.toContain(name);
    });
});


describe('Zoom to layer', () => {
    it('fits the map to the extent of the layer of a row, which the panel asks for with zoom-to', async () => {
        await mountView([MAIN, ADDED], { base: MAIN });
        expect(near(center(), mainCenter)).toBe(true);

        layerPanel().vm.$emit('zoom-to', 'ortho.tif');
        await moved();

        expect(near(center(), farCenter)).toBe(true);
    });

    it('does nothing for a path that is no layer of the map', async () => {
        await mountView([MAIN], { base: MAIN });
        expect(wrapper.vm.zoomToLayer('nothing.tif')).toBe(false);
        expect(near(center(), mainCenter)).toBe(true);
    });

    it('says where a layer added outside the part of the map in view is, with a "Zoom to layer" action that fits it', async () => {
        await mountView([MAIN, ADDED], { base: MAIN });
        wrapper.vm.map.setSize([800, 600]);
        const info = vi.spyOn(notify, 'info').mockImplementation(() => {});

        wrapper.vm.announceAddedLayer('ortho.tif');

        expect(info).toHaveBeenCalledTimes(1);
        const [text, options] = info.mock.calls[0];
        expect(text).toBe('ortho.tif is outside the part of the map you are looking at.');
        expect(options.summary).toBe('Layer added');
        expect(options.action.label).toBe('Zoom to layer');
        options.action.run();
        await moved();
        expect(near(center(), farCenter)).toBe(true);
        info.mockRestore();
    });

    // A raster that is building: no layer to draw yet, but a footprint to look at
    const BUILDING = {
        path: 'ddb://acme/site/new.tif', entry: null, label: 'new.tif', selected: false,
        placeholder: { path: 'new.tif', kind: 'building', text: 'Building: new.tif', footprint: FAR_POLYGON, progress: () => 40 }
    };

    it('looks at the footprint of a raster that is building, which has no layer to fit', async () => {
        await mountMap([BUILDING]);
        await moved();

        expect(near(center(), farCenter)).toBe(true);
    });

    it('fits the footprint of a building raster for its row, as it does the extent of a drawn layer', async () => {
        await mountMap([file(MAIN), BUILDING]);
        await moved();
        expect(near(center(), farCenter)).toBe(false);

        expect(wrapper.vm.zoomToLayer('new.tif')).toBe(true);
        await moved();

        expect(near(center(), farCenter)).toBe(true);
    });

    it('says nothing for a layer that is in view', async () => {
        await mountView([MAIN, THIRD], { base: MAIN });
        wrapper.vm.map.setSize([800, 600]);
        const info = vi.spyOn(notify, 'info').mockImplementation(() => {});

        wrapper.vm.announceAddedLayer('dtm.tif');

        expect(info).not.toHaveBeenCalled();
        info.mockRestore();
    });
});

describe('the text tooltip', () => {
    it('shows a file name that looks like markup as text and creates no element from it', async () => {
        await mountMap([file(MAIN)]);

        wrapper.vm.showTextTooltip('<img src=x onerror=alert(1)>.jpg', [10, 10]);

        const element = wrapper.vm.tooltipElement;
        expect(element.querySelector('img')).toBeNull();
        expect(element.textContent).toBe('<img src=x onerror=alert(1)>.jpg');
    });
});

describe('the drawing tools when the map goes away', () => {
    const space = () => {
        const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
        document.body.dispatchEvent(event);
        return event;
    };

    it('ends the measure tool in use: Space on the page is no longer taken', async () => {
        await mountMap([file(MAIN)]);
        wrapper.vm.measureControls.btnLength.click();
        expect(space().defaultPrevented).toBe(true);

        wrapper.unmount();
        wrapper = null;

        expect(space().defaultPrevented).toBe(false);
    });

    it('ends the stockpile and raster tools, whose sessions the measure control does not own', async () => {
        await mountMap([file(MAIN)]);
        wrapper.vm.startStockpileClickMode();
        expect(space().defaultPrevented).toBe(true);

        wrapper.unmount();
        wrapper = null;

        expect(space().defaultPrevented).toBe(false);
    });

    it('ends edit mode: its Esc listener is not left on the page', async () => {
        await mountMap([file(MAIN)]);
        wrapper.vm.measureControls.toggleEditMode();
        const escape = () => {
            const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
            document.body.dispatchEvent(event);
            return event;
        };
        expect(wrapper.vm.measureControls.isEditMode).toBe(true);

        wrapper.unmount();
        wrapper = null;

        expect(escape().defaultPrevented).toBe(false);
    });
});

describe('the vector layers of a folder that was left', () => {
    afterEach(() => { vectorLayer.create = null; });
    const vectorFile = path => file({ path, type: T.VECTOR, hash: `h-${path}`, polygon_geom: POLYGON, properties: {} });
    const layerNamed = name => Object.assign(new VectorLayer({ source: new VectorSource() }), { name });
    const namesOnMap = () => wrapper.vm.map.getLayers().getArray().map(l => l.name).filter(Boolean);

    it('drops a slow layer of the previous files: it is not added to the map, and the new files keep theirs', async () => {
        const slow = {};
        vectorLayer.create = ({ file: f }) => (f.entry.path === 'old.geojson'
            ? new Promise(resolve => { slow.resolve = () => resolve(layerNamed('old')); })
            : Promise.resolve(layerNamed('new')));
        await mountMap([vectorFile('old.geojson')]);

        await wrapper.setProps({ files: [vectorFile('new.geojson')] });
        await settle();
        slow.resolve();
        await settle();

        expect(namesOnMap()).toEqual(['new']);
        expect(wrapper.vm.vectorLayers.map(l => l.name)).toEqual(['new']);
    });

    it('does not add a layer that arrives after the map is unmounted', async () => {
        const slow = {};
        vectorLayer.create = () => new Promise(resolve => { slow.resolve = () => resolve(layerNamed('late')); });
        await mountMap([vectorFile('old.geojson')]);
        const map = wrapper.vm.map;

        wrapper.unmount();
        wrapper = null;
        slow.resolve();
        await settle();

        expect(map.getLayers().getArray().map(l => l.name)).not.toContain('late');
    });
});


describe('the Report button (a report from this map)', () => {
    it('is offered to a user who can write on a map of a dataset, and not to a reader nor in Viewer only', async () => {
        await mountView([MAIN]);
        expect(toolbar().props('report')).toBe(true);
        wrapper.unmount();
        await mountView([MAIN], { extra: { canWrite: false } });
        expect(toolbar().props('report')).toBe(false);
        wrapper.unmount();
        await mountView([MAIN], { provide: { embed: true } });
        expect(toolbar().props('report')).toBe(false);
    });

    it('opens the report editor over the map with the measurement file as the source and the state on show as a new view', async () => {
        const measurement = { type: 'Feature', id: 'a1', geometry: { type: 'Point', coordinates: [10.005, 45.005] }, properties: { id: 'a1', ref: '1', measurementType: 'point', name: 'Crack', createdAt: '2026-11-01T10:00:00.000Z' } };
        dataset.getFileContents.mockImplementation(async path => {
            if (path === 'dsm_measurements.geojson') return JSON.stringify({ type: 'FeatureCollection', metadata: { version: '3.0' }, features: [measurement] });
            throw Object.assign(new Error('Not found'), { status: 404 });
        });
        try {
            await mountView([MAIN]);
            await wrapper.find('[data-report]').trigger('click');
            await flushPromises();
            const [open] = wrapper.vm.dialogs.stack.value;
            expect(open.props.entry).toBeNull();
            expect(open.props.initial.sources).toEqual(['dsm_measurements.geojson']);
            expect(open.props.initial.view.state.base.path).toBe('dsm.tif');
        } finally {
            dataset.getFileContents.mockImplementation(async () => { throw Object.assign(new Error('Not found'), { status: 404 }); });
        }
    });

    it('opens it with no source when the map has no saved measurements', async () => {
        await mountView([MAIN]);
        await wrapper.find('[data-report]').trigger('click');
        await flushPromises();
        const [open] = wrapper.vm.dialogs.stack.value;
        expect(open.props.initial.sources).toEqual([]);
    });

    it('gives the saved view on show when it has no unsaved change, and its state with its name when it has', async () => {
        await mountView([MAIN], { extra: { viewInfo: { uid: 'v_aaaaaaaa', name: 'Site', dirty: false, data: viewOf(MAIN, [MAIN]) } } });
        await wrapper.find('[data-report]').trigger('click');
        await flushPromises();
        expect(wrapper.vm.dialogs.stack.value[0].props.initial.view).toEqual({ uid: 'v_aaaaaaaa' });
        wrapper.unmount();
        await mountView([MAIN], { extra: { viewInfo: { uid: 'v_aaaaaaaa', name: 'Site', dirty: true } } });
        await wrapper.find('[data-report]').trigger('click');
        await flushPromises();
        expect(wrapper.vm.dialogs.stack.value[0].props.initial.view).toMatchObject({ name: 'Site', state: { base: { path: 'dsm.tif' } } });
    });

    it('gives the georasters of the dataset map as a new view, the one drawn last on top', async () => {
        await mountMap([file(MAIN), file(ADDED)], { standalone: false, canWrite: true });
        await wrapper.find('[data-report]').trigger('click');
        await flushPromises();
        const { view } = wrapper.vm.dialogs.stack.value[0].props.initial;
        expect(view.name).toBe('');
        expect(view.state.base.path).toBe('ortho.tif');
        expect(view.state.layers.map(l => l.path)).toEqual(['ortho.tif', 'dsm.tif']);
    });
});

describe('Save as view (the dataset map)', () => {
    it('is offered to a writer on the dataset map, not on a view, and says why it cannot save with no georaster', async () => {
        await mountMap([file(MAIN)], { standalone: false, canWrite: true });
        expect(toolbar().props('saveView')).toBe(true);
        expect(toolbar().props('saveViewDisabled')).toBe(false);
        wrapper.unmount();
        await mountMap([file(ZONES)], { standalone: false, canWrite: true });
        expect(toolbar().props('saveViewDisabled')).toBe(true);
        wrapper.unmount();
        await mountView([MAIN]);
        expect(toolbar().props('saveView')).toBe(false);
    });

    it('asks for the name of the view, the name of its top georaster at first', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await mountMap([file(MAIN), file(ADDED)], { standalone: false, canWrite: true });
        await wrapper.find('[data-save-view]').trigger('click');
        await flushPromises();
        const [prompt] = wrapper.vm.dialogs.stack.value;
        expect(prompt.props).toMatchObject({ title: 'Save as view', initialValue: 'ortho' });
        wrapper.vm.dialogs.close(prompt.id, null);
        await flushPromises();
        expect(wrapper.emitted('viewSaved')).toBeUndefined();
    });
});

describe('the item a link asks for (focusItem)', () => {
    const point = id => ({ type: 'Feature', id, geometry: { type: 'Point', coordinates: [10.005, 45.005] }, properties: { id, ref: '1', measurementType: 'point', name: 'Crack', createdAt: '2026-11-01T10:00:00.000Z' } });
    const withMeasurements = features => dataset.getFileContents.mockImplementation(async path => {
        if (path === 'dsm_measurements.geojson') return JSON.stringify({ type: 'FeatureCollection', metadata: { version: '3.0' }, features });
        throw Object.assign(new Error('Not found'), { status: 404 });
    });
    afterEach(() => {
        dataset.getFileContents.mockImplementation(async () => { throw Object.assign(new Error('Not found'), { status: 404 }); });
        vi.restoreAllMocks();
    });

    it('frames and selects the annotation once the map has read its measurements', async () => {
        withMeasurements([point('a1')]);
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        await mountView([MAIN], { extra: { focusItem: 'a1' } });
        expect(wrapper.vm.measureControls.source.getFeatures().map(f => f.get('id'))).toEqual(['a1']);
        expect(wrapper.vm.measureControls._hoveredFeature.get('id')).toBe('a1');
        expect(warn).not.toHaveBeenCalled();
    });

    it('says "This item no longer exists" and opens as usual when the map has no annotation with the id', async () => {
        withMeasurements([point('a1')]);
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        await mountView([MAIN], { extra: { focusItem: 'gone' } });
        expect(warn).toHaveBeenCalledWith('This item no longer exists', { summary: 'Item not found' });
        expect(near(center(), mainCenter)).toBe(true);
    });

    it('says nothing when no item was asked for', async () => {
        withMeasurements([point('a1')]);
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        await mountView([MAIN]);
        expect(warn).not.toHaveBeenCalled();
        expect(wrapper.vm.measureControls._hoveredFeature ?? null).toBeNull();
    });
});

describe('the title over the map viewer', () => {
    const fileRoute = path => ({ name: 'MapViewer', params: { org: 'acme', ds: 'site', encodedPath: b64encode(path) }, query: {} });
    const info = extra => ({ uid: 'v_1', name: 'Ortho over DSM', dirty: false, data: null, ...extra });
    const mountViewer = async ({ embed = false, route = fileRoute(MAIN.path), ...props } = {}) => {
        wrapper = mount(MapCore, {
            props: { files: [file(MAIN)], dataset, standalone: true, view: viewOf(MAIN, [MAIN]), viewInfo: info(), canSave: true, ...props },
            global: { stubs: { ...stubs, RouterLink: RouterLinkStub }, mocks: { $route: route }, provide: { embed } },
            attachTo: document.body
        });
        await settle();
    };
    const title = () => wrapper.find('.map-container > .map-title');
    const state = () => wrapper.find('.map-view-state');
    const toolbarProps = () => wrapper.findComponent(Toolbar).props();

    it('is in the map, with the way back and the name, on the map viewer alone: not on the dataset map nor embedded', async () => {
        await mountViewer();
        expect(title().find('.viewer-name').text()).toBe('Ortho over DSM');
        expect(wrapper.find('.map-container').classes()).toContain('has-title');
        for (const options of [{ standalone: false, view: null }, { embed: true }]) {
            wrapper.unmount();
            await mountViewer(options);
            expect(title().exists()).toBe(false);
            expect(wrapper.find('.map-container').classes()).not.toContain('has-title');
        }
    });

    it.each([
        ['flights/2024/dsm.tif', { path: '/r/acme/site/files/flights/2024', state: { reveal: 'flights/2024/dsm.tif' } }],
        ['dsm.tif', { path: '/r/acme/site', state: { reveal: 'dsm.tif' } }]
    ])('goes back from %s to its folder, where it is selected', async (path, location) => {
        await mountViewer({ route: fileRoute(path) });
        expect(wrapper.findComponent(RouterLinkStub).props('to')).toEqual(location);
    });

    it('goes to the root address when the file path of the address cannot be read', async () => {
        await mountViewer({ route: { name: 'MapViewer', params: { org: 'acme', ds: 'site', encodedPath: '%%%' }, query: {} } });
        expect(wrapper.findComponent(RouterLinkStub).props('to')).toEqual({ path: '/r/acme/site' });
    });

    it('shows a name as text, never as markup', async () => {
        const name = '<img src=x onerror=alert(1)>';
        await mountViewer({ viewInfo: info({ name }) });
        expect(title().find('.viewer-name').text()).toBe(name);
        expect(title().find('img').exists()).toBe(false);
    });

    it.each([
        ['a new view', { uid: '' }, 'Not saved'],
        ['a changed view', { dirty: true }, 'Unsaved changes'],
        ['a saved view as it is', {}, '']
    ])('says what a user who can save has yet to save of %s, and has the toolbar highlight it', async (_, extra, text) => {
        await mountViewer({ viewInfo: info(extra) });
        expect(state().exists() ? state().text() : '').toBe(text);
        expect(toolbarProps()).toMatchObject({ canSaveView: true, savedView: extra.uid !== '', unsaved: !!text });
    });

    it('has the name alone for a reader, whose toolbar saves nothing', async () => {
        await mountViewer({ canSave: false, viewInfo: info({ uid: '', dirty: true }) });
        expect(title().find('.viewer-name').exists()).toBe(true);
        expect(state().exists()).toBe(false);
        expect(toolbarProps()).toMatchObject({ canSaveView: false, unsaved: false });
    });

    it('shows the state of a narrow map as a dot with its text for a screen reader and a pointer', async () => {
        sized(360, 640);
        try {
            await mountViewer({ viewInfo: info({ dirty: true }) });
        } finally {
            unsized();
        }
        expect(state().text()).toBe('');
        expect(state().attributes()).toMatchObject({ role: 'img', 'aria-label': 'Unsaved changes', title: 'Unsaved changes' });
    });

    it('passes on the saves of the toolbar, and tells it while one runs', async () => {
        await mountViewer({ saving: true });
        expect(toolbarProps().saving).toBe(true);
        await toolbar().find('[data-save]').trigger('click');
        await toolbar().find('[data-save-new]').trigger('click');
        expect(wrapper.emitted('save')).toHaveLength(1);
        expect(wrapper.emitted('saveAsNew')).toHaveLength(1);
    });
});

describe('a press on the label of a measurement', () => {
    it('does not reach the photo under it: no popup, no selection, no tooltip', async () => {
        await mountView([MAIN]);
        const closed = vi.spyOn(wrapper.vm.$refs.filePopup, 'close');
        const select = vi.spyOn(wrapper.vm, 'selectAt').mockImplementation(() => {});
        const label = document.createElement('div');
        label.className = 'ol-label';
        const event = { pixel: [0, 0], coordinate: [0, 0], originalEvent: { target: label.appendChild(document.createElement('span')) } };
        wrapper.vm.tooltipElement.style.display = 'block';

        wrapper.vm.selectSingle = true;
        wrapper.vm.onMapClick(event);
        expect(select).not.toHaveBeenCalled();
        wrapper.vm.selectSingle = false;
        wrapper.vm.onMapClick(event);
        wrapper.vm.onMapDoubleClick(event);
        expect(closed).not.toHaveBeenCalled();
        wrapper.vm.onPointerMove(event);
        expect(wrapper.vm.tooltipElement.style.display).toBe('none');

        // The contrast: the same press beside the label closes the popup of the photo before it
        wrapper.vm.onMapClick({ ...event, originalEvent: { target: document.body } });
        expect(closed).toHaveBeenCalledTimes(1);
    });
});

describe('the Save map image button', () => {
    const saveImage = () => toolbar().find('[data-save-image]');

    it('is offered on the dataset tab and in a view, and draws the rasters on the map under the name of the view', async () => {
        const { downloadBlob } = await import('@/libs/download');
        drawn.render.mockReset().mockResolvedValue({ blob: new Blob(['png']), note: null });
        await mountView([ADDED, MAIN], { extra: { viewInfo: { uid: 'v_aaaaaaaa', name: 'Survey', dirty: false, data: null } } });
        expect(toolbar().props('saveImage')).toBe(true);
        // No layout here: the map has the size it would have on the screen
        wrapper.vm.map.setSize([800, 600]);
        await saveImage().trigger('click');
        await vi.waitFor(() => expect(downloadBlob).toHaveBeenCalled());
        expect(drawn.render.mock.calls[0][0].rasters.map(r => r.file.entry.path)).toEqual([MAIN.path, ADDED.path]);
        expect(downloadBlob.mock.calls[0][1]).toBe('Survey.png');
        wrapper.unmount();
        await mountMap([file(MAIN)], { standalone: false });
        expect(toolbar().props('saveImage')).toBe(true);
    });
});

describe('the videos and their flight tracks on the map', () => {
    const video = name => ({
        path: name, type: T.GEOVIDEO, hash: `h-${name}`, properties: {},
        point_geom: { type: 'Point', coordinates: [9, 45] },
        artifacts: [{ role: 'video.track', url: `/orgs/acme/ds/site/build/${name}/video/track.geojson` }]
    });
    const tracks = {
        ...dataset,
        Entry: () => ({ readArtifactJson: async () => trackDocument([0, 1, 2]) })
    };
    const panelComponent = () => wrapper.findComponent(VideoPanel);
    const popup = () => wrapper.vm.$refs.filePopup;

    /** A map with the two videos of the dataset, their tracks read */
    async function mountVideos(props = {}) {
        forgetVideoTracks();
        panel.play.mockClear();
        panel.seekToPosition.mockClear();
        const files = ['a.mp4', 'b.mp4'].map(name => ({ ...file(video(name)), selected: true }));
        await mountMap(files, { dataset: tracks, standalone: false, ...props });
        return files;
    }

    /** These features are under the pointer, top first, each on its layer */
    function under(...hits) {
        vi.spyOn(wrapper.vm.map, 'forEachFeatureAtPixel').mockImplementation((pixel, callback, options) => {
            for (const [feature, layer] of hits) {
                if (options?.layerFilter && !options.layerFilter(layer)) continue;
                const result = callback(feature, layer);
                if (result) return result;
            }
            return undefined;
        });
    }
    const lineOf = name => {
        const lines = wrapper.vm.fileLayers.videoTracks;
        return [lines.source.getFeatures().find(f => f.file.entry.path === name), lines.layer];
    };
    const markerOf = name => {
        const { shotFeatures, shotLayer } = wrapper.vm.fileLayers;
        const shot = shotFeatures.getFeatures().find(f => f.file.entry.path === name);
        return [new Feature({ features: [shot] }), shotLayer];
    };
    const event = () => ({ pixel: [5, 5], coordinate: fromLonLat([9.0001, 45]), originalEvent: {}, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    const doubleClick = async () => {
        const pressed = event();
        wrapper.vm.onMapDoubleClick(pressed);
        await flushPromises();
        return pressed;
    };

    it('plays a video on a double click on its marker, in the map, without zooming and without asking the page', async () => {
        await mountVideos({ standalone: true });
        under(markerOf('a.mp4'), lineOf('b.mp4'));
        const pressed = await doubleClick();
        expect(panelComponent().props('file').entry.path).toBe('a.mp4');
        expect(panelComponent().props('startAt')).toBeNull();
        expect(pressed.stopPropagation).toHaveBeenCalled();
        expect(pressed.preventDefault).toHaveBeenCalled();
        expect(wrapper.emitted('openItem')).toBeUndefined();
    });

    it('opens the popup of a video on a click on its track, and the player at that place on a double click', async () => {
        await mountVideos();
        const show = vi.spyOn(popup(), 'show');
        under(lineOf('b.mp4'));
        wrapper.vm.onMapClick(event());
        expect(show.mock.calls[0][0].entry.path).toBe('b.mp4');
        await doubleClick();
        expect(panelComponent().props('file').entry.path).toBe('b.mp4');
        expect(panelComponent().props('startAt')).toBe(1);
    });

    it('seeks the video in the player on its track, which wins over another, and a marker wins over both', async () => {
        await mountVideos();
        under(markerOf('a.mp4'));
        await doubleClick();
        const show = vi.spyOn(popup(), 'show');

        under(lineOf('b.mp4'), lineOf('a.mp4'));
        wrapper.vm.onMapClick(event());
        expect(panel.seekToPosition).toHaveBeenCalledTimes(1);
        await doubleClick();
        expect(panel.seekToPosition).toHaveBeenCalledTimes(2);
        expect(panel.play).not.toHaveBeenCalled();
        expect(show).not.toHaveBeenCalled();

        // A track that does not drive the video: a double click on it plays it from its start
        panel.seekToPosition.mockReturnValueOnce(false);
        await doubleClick();
        expect(panel.play).toHaveBeenCalledWith(0);

        under(markerOf('b.mp4'), lineOf('a.mp4'));
        wrapper.vm.onMapClick(event());
        expect(show.mock.calls[0][0].entry.path).toBe('b.mp4');
        expect(panel.seekToPosition).toHaveBeenCalledTimes(3);
    });

    it('has one player: another video takes its place, and it closes with its files or when asked', async () => {
        const [, second] = await mountVideos();
        under(markerOf('a.mp4'));
        await doubleClick();
        under(markerOf('b.mp4'));
        await doubleClick();
        expect(wrapper.findAllComponents(VideoPanel)).toHaveLength(1);
        expect(panelComponent().props('file').entry.path).toBe('b.mp4');

        panelComponent().vm.$emit('close');
        await nextTick();
        expect(panelComponent().exists()).toBe(false);

        await doubleClick();
        await wrapper.setProps({ files: [MAIN].map(file) });
        await settle();
        expect(second.entry.path).toBe('b.mp4');
        expect(panelComponent().exists()).toBe(false);
    });

    it('leaves the clicks and the hover to a tool of the map that is at work (Inspect, the statistics rectangle), and takes them again after it', async () => {
        await mountVideos();
        const show = vi.spyOn(popup(), 'show');
        under(lineOf('b.mp4'));
        const target = wrapper.vm.map.getTargetElement();
        const session = startDrawingSession({ map: wrapper.vm.map, type: 'Box', source: new VectorSource(), style: [] });
        target.style.cursor = 'crosshair';
        wrapper.vm.onPointerMove(event());
        wrapper.vm.onMapClick(event());
        const pressed = await doubleClick();
        expect(show).not.toHaveBeenCalled();
        expect(panelComponent().exists()).toBe(false);
        expect(target.style.cursor).toBe('crosshair');
        // The tool hears the double click after the map
        expect(pressed.stopPropagation).not.toHaveBeenCalled();

        session.end();
        wrapper.vm.onPointerMove(event());
        wrapper.vm.onMapClick(event());
        expect(target.style.cursor).toBe('pointer');
        expect(show).toHaveBeenCalledTimes(1);
    });

    // The list asks for the flight of a video: before the map has its files, and later
    it.each([['as it opens', true], ['when it is open', false]])('plays a video that the page asks for %s and looks at its flight', async (_, early) => {
        forgetVideoTracks();
        const files = ['a.mp4', 'b.mp4'].map(name => file(video(name)));
        files[1].entry.point_geom = { type: 'Point', coordinates: [20, 45] };
        const mounting = mountMap(files, { dataset: tracks, standalone: false });
        if (!early) await mounting;
        wrapper.vm.showVideo('a.mp4');
        await mounting;
        await settle();
        expect(panelComponent().props('file').entry.path).toBe('a.mp4');
        const view = wrapper.vm.map.getView();
        expect(toLonLat(view.getCenter())[0]).toBeCloseTo(9.0001, 3);

        wrapper.vm.showVideo('gone.mp4');
        await flushPromises();
        expect(panelComponent().props('file').entry.path).toBe('a.mp4');
    });

    describe('with the real player', () => {
        beforeEach(() => {
            vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
            vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
            vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
        });
        afterEach(() => vi.restoreAllMocks());

        // The viewer holds the base file as the plain object the listing gave (useViewerEntry), and useViewLayers makes
        // the files of the map from it
        it('draws the line and moves the drone of a video of the map viewer whose track was built after it was listed', async () => {
            forgetVideoTracks();
            const built = video('a.mp4');
            const viewer = { ...tracks, listOne: vi.fn(async () => built), remoteUri: path => `ddb://acme/site/${path}` };
            const scope = effectScope();
            const layers = scope.run(() => useViewLayers({
                dataset: viewer, state: shallowRef(viewOf(built, [])), setState: vi.fn(),
                baseEntry: shallowRef({ ...video('a.mp4'), artifacts: undefined, buildStatus: 'notBuilt' }), dialogs: { open: vi.fn() }
            }));
            // Test Utils makes the props deeply reactive, the page does not
            await mountMap(markRaw(layers.files.value), { dataset: viewer }, {}, ['MapVideoPanel']);
            const lines = wrapper.vm.fileLayers.videoTracks;
            expect(lines.source.getFeatures()).toHaveLength(0);

            under(markerOf('a.mp4'));
            await doubleClick();
            await settle();
            expect(wrapper.find('.video-panel-state').exists()).toBe(false);
            expect(lines.source.getFeatures()).toHaveLength(1);
            scope.stop();
        });

        // The player asks again for a track that could not be read; the map did not move, so nothing else draws its line
        it('draws the line of the video in the player once its track is read, when the first read failed', async () => {
            forgetVideoTracks();
            const readArtifactJson = vi.fn(async () => trackDocument([0, 1, 2])).mockResolvedValue(null);
            await mountMap([{ ...file(video('a.mp4')), selected: true }], { dataset: { ...tracks, Entry: () => ({ readArtifactJson }) } }, {}, ['MapVideoPanel']);
            const lines = wrapper.vm.fileLayers.videoTracks;
            under(markerOf('a.mp4'));
            await doubleClick();
            await settle();
            expect(lines.source.getFeatures()).toHaveLength(0);

            readArtifactJson.mockResolvedValue(trackDocument([0, 1, 2]));
            await doubleClick();
            await settle();
            expect(lines.source.getFeatures()).toHaveLength(1);
        });

        it('moves the drone with the video and draws no layer of the map again for it', async () => {
            forgetVideoTracks();
            await mountMap([{ ...file(video('a.mp4')), selected: true }], { dataset: tracks }, {}, ['MapVideoPanel']);
            under(markerOf('a.mp4'));
            await doubleClick();
            await settle();
            const drone = () => wrapper.vm.map.getOverlays().getArray().find(o => o.getElement()?.dataset.testid === 'drone-marker')?.getPosition()?.[0];
            const render = vi.spyOn(wrapper.vm.map, 'render');
            const player = wrapper.find('video').element;
            for (const seconds of [1, 2]) {
                player.currentTime = seconds;
                player.dispatchEvent(new Event('seeked'));
                await flushPromises();
                expect(drone()).toBeCloseTo(fromLonLat([9 + seconds * 0.0001, 45])[0], 4);
            }
            expect(render).not.toHaveBeenCalled();
        });
    });

    it('keeps Escape for a tool of the map that is at work, also one that ends on it', async () => {
        await mountVideos();
        const press = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        const session = startDrawingSession({ map: wrapper.vm.map, type: 'LineString', source: new VectorSource(), style: [] });
        press();
        expect(wrapper.vm.toolHasEscape()).toBe(true);
        session.end();
        press();
        expect(wrapper.vm.toolHasEscape()).toBe(false);
    });
});
