/**
 * The map under a view: the parent's state is applied to the map and what the user changes on
 * the map is reported as the whole new state, once the map shows the state's layers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { effectScope, ref, shallowRef, nextTick } from 'vue';
import { Map as OlMap, View } from 'ol';
import { Tile as TileLayer, Group } from 'ol/layer';
import ddb from 'ddb';
import { useRasterLayers } from './useRasterLayers';
import { useMapSplitCompare } from './useMapSplitCompare';
import { useMapBasemap } from './useMapBasemap';
import { useAnalysisTarget } from './useAnalysisTarget';
import { useMapViewState } from './useMapViewState';
import { usePlantHealth } from './usePlantHealth';
import { createRasterSource } from '@/libs/map/rasterLayers';
import { MAX_LAYERS, MAX_SPLIT_LAYERS, validateState } from '@/libs/views/viewState';
import { PREF, getPref, setPref, safeStorage, _resetPrefListenersForTests } from '@/libs/preferences';

const DSM = 'a/dsm.tif';
const ORTHO = 'a/ortho.tif';
const DTM = 'a/dtm.tif';
const layer = (path, extra = {}) => ({ path, hash: `h-${path}`, opacity: 1, visible: true, vizParams: null, ...extra });
const stateOf = (paths = [DSM, ORTHO], extra = {}) => ({
    v: 1,
    base: { path: paths[0], hash: `h-${paths[0]}` },
    layers: paths.map(p => layer(p)),
    split: { enabled: false, positions: [] },
    view: { center: [10, 20], zoom: 5, rotation: 0 },
    display: { basemap: null },
    analysis: { target: null },
    ...extra
});

let scope;
let emit;
let target;
let olMap;
let rasters;
let split;
let basemap;
let analysis;
let viz;
let refresh;
let binding;
let plantHealth;
let rasterGroup;

/**
 * A map like MapCore builds it: the real feature composables, the state of the viewer in `target`. With `dataset`, the styles
 * are those of the real Plant Health feature (its defaults read from the dataset), for the saved view of `savedLayers`.
 */
function start(initial = stateOf(), { draw = initial.layers.map(l => l.path), dataset = null, savedLayers = [], timelineCurrent = undefined } = {}) {
    target = shallowRef(initial);
    // The parent keeps what the map reports, as the viewer does
    emit = vi.fn((event, state) => { target.value = state; });
    viz = ref({});
    refresh = vi.fn();
    const map = shallowRef(null);
    scope = effectScope();
    scope.run(() => {
        basemap = useMapBasemap(map);
        const group = shallowRef(new Group());
        rasterGroup = group.value;
        if (dataset) {
            plantHealth = usePlantHealth({ dataset: () => dataset, rasterLayer: group, entry: () => null, savedLayers: () => savedLayers });
            viz = plantHealth.vizParamsByPath;
            refresh = vi.fn(() => plantHealth.refreshRasterLayers());
        }
        rasters = useRasterLayers({ group, vectorLayers: shallowRef([]), splitMode: () => split.splitMode.value });
        split = useMapSplitCompare({ map, rasterLayers: rasters.rasterLayerList, onChange: rasters.updateRastersOpacity });
        analysis = useAnalysisTarget({
            candidates: () => rasters.rasterLayerList.value.filter(r => r.olLayer).map(r => {
                const entry = { path: r.path, type: ddb.entry.type.GEORASTER };
                return { path: r.path, label: r.name, entry, file: { path: `ddb://x/${r.path}`, entry } };
            }),
            panels: { openKind: () => null, open: vi.fn(), close: vi.fn() }
        });
        binding = useMapViewState({
            view: () => target.value,
            emit,
            map,
            rasterLayerList: rasters.rasterLayerList,
            rasterOpacity: rasters.rasterOpacity,
            splitMode: split.splitMode,
            splitPositions: split.splitPositions,
            setSplit: split.setSplit,
            vizParamsByPath: viz,
            refreshRasterLayers: refresh,
            selectedBasemap: basemap.selectedBasemap,
            applyBasemap: basemap.applyBasemap,
            analysisTargetPath: analysis.targetPath,
            defaultAnalysisTarget: analysis.defaultTarget,
            restoreAnalysisTarget: analysis.restoreTarget,
            timelineCurrent
        });
        olMap = new OlMap({ view: new View({ center: [10, 20], zoom: 5 }), layers: [basemap.createBasemapLayer(), group.value] });
        map.value = olMap;
    });
    if (draw) drawRows(draw);
    return binding;
}

/** The files MapCore draws for the state: the rows follow the order of the state (top first). */
function drawRows(paths) {
    rasters.syncRasterLayers([...paths].reverse().map(path => {
        const file = { path: `ddb://x/${path}`, entry: { path, type: ddb.entry.type.GEORASTER } };
        const olLayer = new TileLayer();
        olLayer.file = file;
        return { file, olLayer };
    }));
}

const rowOf = path => rasters.rasterLayerList.value.find(r => r.path === path);
const setRow = (path, change) => {
    rasters.rasterLayerList.value = rasters.rasterLayerList.value.map(r => (r.path === path ? { ...r, ...change } : r));
};
const settle = async () => { await nextTick(); await nextTick(); };
const reported = () => emit.mock.calls.at(-1)[1];
const stored = () => getPref(PREF.BASEMAP, 'satellite');

beforeEach(() => {
    _resetPrefListenersForTests();
    safeStorage.removeItem(PREF.BASEMAP);
    setPref(PREF.BASEMAP, 'satellite');
});
afterEach(() => {
    scope?.stop();
    _resetPrefListenersForTests();
    safeStorage.removeItem(PREF.BASEMAP);
});

describe('reporting what the user changes', () => {
    it('reports nothing for a map that shows the state', async () => {
        start();
        await settle();
        expect(emit).not.toHaveBeenCalled();
    });

    it('reports the opacity of a row, the whole state, with the hashes and the base of the parent', async () => {
        start();
        await settle();
        setRow(ORTHO, { opacity: 0.4 });
        await settle();
        expect(emit).toHaveBeenCalledTimes(1);
        expect(emit.mock.calls[0][0]).toBe('update:view');
        const expected = stateOf();
        expected.layers[1].opacity = 0.4;
        expected.display.basemap = 'satellite';
        expect(reported()).toEqual(expected);
    });

    it('takes the hashes from the parent, not from what the map drew', async () => {
        const initial = stateOf();
        initial.layers[0].hash = 'newer-than-the-map';
        start(initial);
        await settle();
        setRow(DSM, { opacity: 0.5 });
        await settle();
        expect(reported().layers[0].hash).toBe('newer-than-the-map');
        expect(reported().base).toEqual(initial.base);
    });

    it('reports the opacity of the only row from the row', async () => {
        start(stateOf([DSM]));
        await settle();
        setRow(DSM, { opacity: 0.3 });
        await settle();
        expect(reported().layers[0].opacity).toBe(0.3);
    });

    it('reports a hidden row', async () => {
        start();
        await settle();
        rasters.toggleRasterLayerVisible(DSM);
        await settle();
        expect(reported().layers.map(l => l.visible)).toEqual([false, true]);
    });

    it('reports the plant-health parameters of a layer, and their removal', async () => {
        start();
        await settle();
        viz.value = { [ORTHO]: { formula: 'NDVI' } };
        await settle();
        expect(reported().layers[1].vizParams).toEqual({ formula: 'NDVI' });
        expect(reported().layers[0].vizParams).toBeNull();
    });

    it('reports the rows in their order when the user reorders them', async () => {
        start();
        await settle();
        rasters.handleRasterLayerReorder({ fromIndex: 0, toIndex: 1 });
        await settle();
        expect(reported().layers.map(l => l.path)).toEqual([ORTHO, DSM]);
    });

    it('reports the split and its dividers', async () => {
        start();
        await settle();
        split.setSplit(true, [0.3]);
        await settle();
        expect(reported().split).toEqual({ enabled: true, positions: [0.3] });
        split.onSplitPositionsChange([0.6]);
        await settle();
        expect(reported().split.positions).toEqual([0.6]);
        split.setSplit(false, []);
        await settle();
        expect(reported().split).toEqual({ enabled: false, positions: [] });
    });

    it('reports a pan and a zoom at the end of the move, which the parent keeps but does not count', async () => {
        start();
        await settle();
        olMap.getView().setCenter([30, 40]);
        olMap.getView().setZoom(7);
        olMap.dispatchEvent('moveend');
        expect(emit).toHaveBeenCalledTimes(1);
        expect(reported().view).toEqual({ center: [30, 40], zoom: 7, rotation: 0 });
    });

    it('stops listening to the map with the scope', async () => {
        start();
        await settle();
        scope.stop();
        olMap.getView().setCenter([30, 40]);
        olMap.dispatchEvent('moveend');
        expect(emit).not.toHaveBeenCalled();
    });

    it('reports the position of the map when the state has none', async () => {
        start(stateOf([DSM, ORTHO], { view: null }));
        await settle();
        olMap.dispatchEvent('moveend');
        expect(reported().view).toEqual({ center: [10, 20], zoom: 5, rotation: 0 });
    });

    it('reports the basemap the user picks over the one of the state, which is their preference too', async () => {
        start(stateOf([DSM, ORTHO], { display: { basemap: 'osm' } }));
        await settle();
        expect(basemap.selectedBasemap.value).toBe('osm');
        basemap.handleBasemapChanged('satellite');
        await settle();
        expect(reported().display.basemap).toBe('satellite');
        expect(stored()).toBe('satellite');
    });

    it('does not report a basemap pick over a state without one (it matches the preference the user just set)', async () => {
        start();
        await settle();
        basemap.handleBasemapChanged('osm');
        await settle();
        expect(emit).not.toHaveBeenCalled();
        expect(stored()).toBe('osm');
    });

    it('reports the elevation model when it is not the one the tools pick, and null when it is', async () => {
        start(stateOf([DTM, DSM, ORTHO]));
        await settle();
        // The default is the raster on top
        expect(analysis.defaultTarget()).toBe(DTM);
        await analysis.requestOpen('stockpile');
        await settle();
        expect(analysis.targetPath.value).toBe(DTM);
        expect(emit).not.toHaveBeenCalled();

        await analysis.requestSwitch(DSM);
        await settle();
        expect(reported().analysis).toEqual({ target: DSM });

        emit.mockClear();
        await analysis.requestSwitch(DTM);
        await settle();
        expect(reported().analysis).toEqual({ target: null });
    });

    it('does not report a tool that opens on the default elevation model', async () => {
        start();
        await settle();
        await analysis.requestOpen('rasterAnalysis');
        await settle();
        expect(analysis.targetPath.value).toBe(analysis.defaultTarget());
        expect(emit).not.toHaveBeenCalled();
    });
});

describe('dates and the timeline', () => {
    const timelineState = () => stateOf([DSM, ORTHO, DTM], {
        layers: [layer(DSM), layer(ORTHO, { date: '2026-03-02' }), layer(DTM)],
        timeline: { current: ORTHO }
    });

    it('reports the dates and the timeline of the parent with every change, as it reports the hashes', async () => {
        start(timelineState());
        await settle();
        setRow(DSM, { opacity: 0.4 });
        await settle();
        expect(reported().layers.map(l => l.date)).toEqual([undefined, '2026-03-02', undefined]);
        expect(reported().timeline).toEqual({ current: ORTHO });
        expect(reported().layers[0].opacity).toBe(0.4);
    });

    it('reports a stop that the map shows and the parent does not know, and nothing for the same stop', async () => {
        let shown = ORTHO;
        start(timelineState(), { timelineCurrent: () => shown });
        await settle();
        expect(emit).not.toHaveBeenCalled();
        shown = DTM;
        setRow(DSM, { opacity: 1 });
        rasters.rasterLayerList.value = [...rasters.rasterLayerList.value];
        await settle();
        expect(reported().timeline).toEqual({ current: DTM });
    });

    it('adds no timeline to a state that has none', async () => {
        start();
        await settle();
        setRow(DSM, { opacity: 0.4 });
        await settle();
        expect('timeline' in reported()).toBe(false);
        expect(reported().layers.some(l => 'date' in l)).toBe(false);
    });
});

describe('the state of the dataset map', () => {
    const rasterPaths = n => Array.from({ length: n }, (_, i) => `r/${i}.tif`);

    it('is split while the map is, up to the split limit of a view', async () => {
        start(stateOf(), { draw: rasterPaths(MAX_SPLIT_LAYERS) });
        split.enterSplitMode();
        await settle();
        const state = binding.datasetMapState();
        expect(state.split.enabled).toBe(true);
        expect(state.split.positions).toHaveLength(MAX_SPLIT_LAYERS - 1);
        expect(validateState(state).error).toBeNull();
    });

    it('is saved with the split off over that limit, with no timeline, and keeps as many layers as a view takes', async () => {
        start(stateOf(), { draw: rasterPaths(MAX_LAYERS + 3) });
        split.enterSplitMode();
        await settle();
        expect(split.splitMode.value).toBe(true);
        const state = binding.datasetMapState();
        expect(state.layers).toHaveLength(MAX_LAYERS);
        expect(state.split).toEqual({ enabled: false, positions: [] });
        expect('timeline' in state).toBe(false);
        expect(validateState(state).error).toBeNull();
        // The map itself still shows all its bands
        expect(split.splitMode.value).toBe(true);
    });
});

describe('when the map has not caught up with the state', () => {
    it('reports nothing while the rows are not the layers of the state', async () => {
        start(stateOf(), { draw: [DSM] });
        await settle();
        setRow(DSM, { opacity: 0.2 });
        await settle();
        olMap.dispatchEvent('moveend');
        expect(emit).not.toHaveBeenCalled();
    });

    it('reports nothing while the dividers are not for the rows', async () => {
        start(stateOf());
        await settle();
        split.splitMode.value = true;
        split.splitPositions.value = [];
        await settle();
        expect(emit).not.toHaveBeenCalled();
    });

    it('reports nothing between a new order of the state and the map drawing it, then the user\'s changes', async () => {
        start();
        await settle();
        // The parent reorders (an action outside the map); the files are rebuilt a moment later
        target.value = stateOf([ORTHO, DSM]);
        await settle();
        rasters.toggleRasterLayerVisible(DSM);
        await settle();
        expect(emit).not.toHaveBeenCalled();

        drawRows([ORTHO, DSM]);
        await settle();
        // The map applied the state to the rebuilt rows: the hidden DSM is back
        expect(rowOf(DSM).visible).toBe(true);
        expect(emit).not.toHaveBeenCalled();
        setRow(DSM, { opacity: 0.5 });
        await settle();
        expect(reported().layers.map(l => l.path)).toEqual([ORTHO, DSM]);
    });

    it('applies the state to layers added by the parent once they are drawn', async () => {
        start();
        await settle();
        const next = stateOf([DSM, ORTHO, DTM]);
        next.layers[2].opacity = 0.25;
        target.value = next;
        await settle();
        expect(emit).not.toHaveBeenCalled();
        drawRows([DSM, ORTHO, DTM]);
        await settle();
        expect(rowOf(DTM).opacity).toBe(0.25);
        expect(emit).not.toHaveBeenCalled();
    });
});

describe('applying the state of the parent', () => {
    it('sets the opacity and the visibility of every row', async () => {
        start();
        await settle();
        const next = stateOf();
        next.layers[0].opacity = 0.6;
        next.layers[1].visible = false;
        target.value = next;
        await settle();
        expect(rowOf(DSM).opacity).toBe(0.6);
        expect(rowOf(ORTHO).visible).toBe(false);
        expect(emit).not.toHaveBeenCalled();
    });

    it('sets the opacity of a lone raster in its row and as the single opacity', async () => {
        start(stateOf([DSM]));
        await settle();
        const next = stateOf([DSM]);
        next.layers[0].opacity = 0.7;
        next.layers[0].visible = false;
        target.value = next;
        await settle();
        expect(rowOf(DSM).opacity).toBe(0.7);
        expect(rowOf(DSM).visible).toBe(false);
        expect(rasters.rasterOpacity.value).toBe(0.7);
    });

    it('sets the plant-health parameters and redraws the layers only when they changed', async () => {
        start();
        await settle();
        const next = stateOf();
        next.layers[1].vizParams = { formula: 'NDVI' };
        target.value = next;
        await settle();
        expect(viz.value[ORTHO]).toEqual({ formula: 'NDVI' });
        expect(refresh).toHaveBeenCalledTimes(1);
        const again = stateOf();
        again.layers[1].vizParams = { formula: 'NDVI' };
        target.value = again;
        await settle();
        expect(refresh).toHaveBeenCalledTimes(1);
        target.value = stateOf();
        await settle();
        expect(viz.value[ORTHO]).toBeUndefined();
        expect(refresh).toHaveBeenCalledTimes(2);
    });

    it('turns the split on with its dividers, and off', async () => {
        start();
        await settle();
        target.value = stateOf([DSM, ORTHO], { split: { enabled: true, positions: [0.3] } });
        await settle();
        expect(split.splitMode.value).toBe(true);
        expect(split.splitPositions.value).toEqual([0.3]);
        expect(emit).not.toHaveBeenCalled();
        target.value = stateOf();
        await settle();
        expect(split.splitMode.value).toBe(false);
    });

    it('leaves the split alone while the rows are not the layers of the state', async () => {
        start(stateOf(), { draw: [DSM] });
        target.value = stateOf([DSM, ORTHO], { split: { enabled: true, positions: [0.3] } });
        await settle();
        expect(split.splitMode.value).toBe(false);
        drawRows([DSM, ORTHO]);
        await settle();
        expect(split.splitMode.value).toBe(true);
        expect(split.splitPositions.value).toEqual([0.3]);
    });

    it('moves the map to the position, and leaves it where it is for a state without one', async () => {
        start();
        await settle();
        target.value = stateOf([DSM, ORTHO], { view: { center: [100, 200], zoom: 8, rotation: 0.5 } });
        await settle();
        const v = olMap.getView();
        expect([v.getCenter(), v.getZoom(), v.getRotation()]).toEqual([[100, 200], 8, 0.5]);
        target.value = stateOf([DSM, ORTHO], { view: null });
        await settle();
        expect(v.getCenter()).toEqual([100, 200]);
    });

    it('leaves the map where the user is moving it when a state with the position from before the move comes', async () => {
        const stopAt = (path, view) => stateOf([DSM, ORTHO], { timeline: { current: path }, ...(view ? { view } : {}) });
        start(stopAt(DSM));
        await settle();
        const v = olMap.getView();
        const position = () => [v.getCenter(), v.getZoom(), v.getRotation()];
        // A drag, a zoom and a rotation that have not ended: no moveend yet
        v.setCenter([500, 300]);
        v.setZoom(7);
        v.setRotation(0.25);
        target.value = stopAt(ORTHO);
        await settle();
        expect(position()).toEqual([[500, 300], 7, 0.25]);
        // The move ends and is reported; going back to the state from before it puts its position on the map
        const before = target.value;
        olMap.dispatchEvent('moveend');
        expect(reported().view).toEqual({ center: [500, 300], zoom: 7, rotation: 0.25 });
        await settle();
        target.value = before;
        await settle();
        expect(position()).toEqual([[10, 20], 5, 0]);
    });

    it('draws the basemap of the state without saving it as the preference', async () => {
        start();
        await settle();
        target.value = stateOf([DSM, ORTHO], { display: { basemap: 'osm' } });
        await settle();
        expect(basemap.selectedBasemap.value).toBe('osm');
        expect(stored()).toBe('satellite');
        expect(emit).not.toHaveBeenCalled();
        // A state without a basemap is the user's preference again
        target.value = stateOf();
        await settle();
        expect(basemap.selectedBasemap.value).toBe('satellite');
    });

    it('chooses the elevation model of the state without a question, once the layers are drawn', async () => {
        start(stateOf([DSM, DTM], { analysis: { target: DTM } }), { draw: null });
        await settle();
        expect(analysis.targetPath.value).toBeNull();
        drawRows([DSM, DTM]);
        await settle();
        expect(analysis.targetPath.value).toBe(DTM);
        // It is the state's own model: nothing to report
        expect(emit).not.toHaveBeenCalled();
    });

    it('keeps the elevation model of the state when the map cannot draw it: no report, and the next report still records it', async () => {
        const GONE = 'a/gone.tif';
        start(stateOf([DSM, ORTHO], { analysis: { target: GONE } }));
        await settle();
        // The state is still the parent's: nothing to report, the view is not changed
        expect(emit).not.toHaveBeenCalled();
        expect(analysis.targetPath.value).toBeNull();

        // A change of the user is reported with the model it records, not without
        setRow(ORTHO, { opacity: 0.4 });
        await settle();
        expect(reported().analysis).toEqual({ target: GONE });

        // The user chooses another model: that is the state's model now
        emit.mockClear();
        await analysis.requestSwitch(ORTHO);
        await settle();
        expect(reported().analysis).toEqual({ target: ORTHO });
    });

    it('goes back to the default elevation model when the state has none', async () => {
        start(stateOf([DSM, DTM], { analysis: { target: DTM } }));
        await settle();
        expect(analysis.targetPath.value).toBe(DTM);
        target.value = stateOf([DSM, DTM]);
        await settle();
        expect(analysis.targetPath.value).toBe(DSM);
        expect(emit).not.toHaveBeenCalled();
    });


    it('does nothing for a map without a state', async () => {
        start();
        target.value = null;
        await settle();
        setRow(DSM, { opacity: 0.1 });
        await settle();
        expect(emit).not.toHaveBeenCalled();
    });

    it('applies the state again on request', async () => {
        const state = stateOf();
        state.layers[0].opacity = 0.5;
        start(state);
        await settle();
        // The parent does not take the report
        emit.mockImplementation(() => {});
        setRow(DSM, { opacity: 0.9 });
        await settle();
        binding.applyView();
        await settle();
        expect(rowOf(DSM).opacity).toBe(0.5);
    });
});

// A GeoImage is drawn as a raster (a row of the map) and is the base of the view, but no layer of it: the style and the
// position of the view are those of the base
describe('a base that is drawn as a raster and is no layer', () => {
    const IMAGE = 'bands/merged.tif';
    const imageState = (extra = {}) => ({
        v: 1,
        base: { path: IMAGE, hash: 'h-image' },
        layers: [],
        split: { enabled: false, positions: [] },
        view: { center: [10, 20], zoom: 5, rotation: 0 },
        display: { basemap: null },
        analysis: { target: null },
        ...extra
    });
    const NDVI = { formula: 'NDVI', colormap: 'rdylgn', rescale: '-0.062,0.353' };

    it('reports the position of the map, which the saved view keeps', async () => {
        start(imageState(), { draw: [IMAGE] });
        await settle();
        olMap.getView().setCenter([30, 40]);
        olMap.getView().setZoom(7);
        olMap.dispatchEvent('moveend');
        expect(emit).toHaveBeenCalledTimes(1);
        expect(reported().view).toEqual({ center: [30, 40], zoom: 7, rotation: 0 });
        expect(reported().layers).toEqual([]);
    });

    it('reports its style as the style of the base, with no layer for it', async () => {
        start(imageState(), { draw: [IMAGE] });
        await settle();
        viz.value = { [IMAGE]: NDVI };
        await settle();
        expect(reported().base).toEqual({ path: IMAGE, hash: 'h-image', vizParams: NDVI });
        expect(reported().layers).toEqual([]);
        // Removing the style leaves a base as the parent has it with none
        emit.mockClear();
        viz.value = {};
        await settle();
        expect(reported().base).toEqual({ path: IMAGE, hash: 'h-image' });
    });

    it('applies the style and the position of the state to the map', async () => {
        start(imageState(), { draw: [IMAGE] });
        await settle();
        target.value = imageState({
            base: { path: IMAGE, hash: 'h-image', vizParams: NDVI },
            view: { center: [100, 200], zoom: 8, rotation: 0.5 }
        });
        await settle();
        expect(viz.value[IMAGE]).toEqual(NDVI);
        expect(refresh).toHaveBeenCalledTimes(1);
        const v = olMap.getView();
        expect([v.getCenter(), v.getZoom(), v.getRotation()]).toEqual([[100, 200], 8, 0.5]);
        // The state is the parent's: nothing to report
        expect(emit).not.toHaveBeenCalled();
        // A state without a style draws the base plain again
        target.value = imageState({ view: { center: [100, 200], zoom: 8, rotation: 0.5 } });
        await settle();
        expect(viz.value[IMAGE]).toBeUndefined();
        expect(refresh).toHaveBeenCalledTimes(2);
    });

    it('applies the style of a view that opens with it, once the map has drawn the base', async () => {
        start(imageState({ base: { path: IMAGE, hash: 'h-image', vizParams: NDVI } }), { draw: null });
        await settle();
        drawRows([IMAGE]);
        await settle();
        expect(viz.value[IMAGE]).toEqual(NDVI);
        expect(emit).not.toHaveBeenCalled();
    });

    it('reports the layers added beside it without the base among them', async () => {
        start(imageState({ layers: [layer(DSM)] }), { draw: [DSM, IMAGE] });
        await settle();
        setRow(DSM, { opacity: 0.4 });
        await settle();
        expect(reported().layers.map(l => l.path)).toEqual([DSM]);
        expect(reported().base).toEqual({ path: IMAGE, hash: 'h-image' });
    });

    it('does not take the style of a layer for the style of the base', async () => {
        start(stateOf([DSM]), { draw: [DSM] });
        await settle();
        viz.value = { [DSM]: NDVI };
        await settle();
        expect(reported().layers[0].vizParams).toEqual(NDVI);
        expect(reported().base).toEqual({ path: DSM, hash: `h-${DSM}` });
    });
});

// The default bands of a merged raster (Blue is band 1) are drawn, not kept as a style: a view saved with no band choice opens
// unchanged, and only the bands the user picks change it
describe('the default bands of a GeoImage base', () => {
    const IMAGE = 'bands/IMG_0180_merged.tif';
    const POLYGON = { type: 'Polygon', coordinates: [[[10, 45], [10.01, 45], [10.01, 45.01], [10, 45.01], [10, 45]]] };
    const MERGED = ['Blue', 'Green', 'Red', 'NIR', 'Rededge'].map((name, i) => ({ index: i + 1, name }));
    const saved = {
        v: 1, base: { path: IMAGE, hash: 'h-image' }, layers: [], split: { enabled: false, positions: [] },
        view: { center: [10, 20], zoom: 5, rotation: 0 }, display: { basemap: null }, analysis: { target: null }
    };
    const tileBands = olLayer => {
        const image = {};
        olLayer.getSource().tileLoadFunction({ tileCoord: [18, 140000, 95000], setState: () => {}, getImage: () => image });
        return new URL(image.src, 'http://localhost').searchParams.get('bands');
    };

    /**
     * The map of a saved view of the merged GeoImage, its default bands read. With `panel`, the Plant Health panel of the
     * address (#path=) opens as MapCore opens it: as the layers are built, before the state of the view is applied to them.
     * @returns {Promise<any>} the layer of the image
     */
    async function openSaved(view, { panel = false } = {}) {
        const dataset = { getRasterValueInfo: vi.fn(), getRasterInfo: vi.fn(async () => ({ bands: MERGED })) };
        start(view, { draw: null, dataset, savedLayers: [IMAGE] });
        const entry = { path: IMAGE, hash: 'h-image', type: ddb.entry.type.GEOIMAGE, polygon_geom: POLYGON, properties: {} };
        const file = { path: `ddb://h/o/d/${IMAGE}`, entry };
        const olLayer = new TileLayer({ source: createRasterSource({ url: file.path, hash: 'h-image', native: 20, retina: false }) });
        olLayer.file = file;
        // As MapCore's file layers put it in the raster group
        rasterGroup.getLayers().push(olLayer);
        rasters.syncRasterLayers([{ file, olLayer }]);
        if (panel) plantHealth.openPlantHealth(IMAGE);
        await settle();
        await plantHealth.seedRasterDefaults();
        await settle();
        return olLayer;
    }

    /** The Plant Health panel opened on the image, as MapCore opens it: it emits the style it opens with, if any, then closes. */
    async function openAndClosePanel() {
        plantHealth.openPlantHealth(IMAGE);
        const initial = plantHealth.plantHealthInitialParams.value;
        if (initial) plantHealth.handleVizParamsChanged({ ...initial });
        await settle();
        plantHealth.closePlantHealth();
        await settle();
    }

    it('draws a view saved with no band choice with them and reports nothing; the bands the user picks change the view', async () => {
        const olLayer = await openSaved(saved);
        expect(tileBands(olLayer)).toBe('3,2,1');
        expect(emit).not.toHaveBeenCalled();

        plantHealth.openPlantHealth(IMAGE);
        plantHealth.handleVizParamsChanged({ bands: '4,2,1' });
        await settle();
        expect(tileBands(olLayer)).toBe('4,2,1');
        expect(reported().base).toEqual({ path: IMAGE, hash: 'h-image', vizParams: { bands: '4,2,1' } });
    });

    it('opens a view saved with the default bands chosen unchanged, with the panel opened and closed', async () => {
        const olLayer = await openSaved({ ...saved, base: { ...saved.base, vizParams: { bands: '3,2,1' } } });
        expect(tileBands(olLayer)).toBe('3,2,1');
        await openAndClosePanel();
        expect(emit).not.toHaveBeenCalled();
        expect(tileBands(olLayer)).toBe('3,2,1');
    });

    it('a pick of the default bands, or of no bands, changes no view, whichever of the two it recorded', async () => {
        await openSaved(saved);
        await openAndClosePanel();
        plantHealth.openPlantHealth(IMAGE);
        plantHealth.handleVizParamsChanged({ bands: '3,2,1' });
        await settle();
        expect(emit).not.toHaveBeenCalled();
        scope.stop();

        await openSaved({ ...saved, base: { ...saved.base, vizParams: { bands: '3,2,1' } } });
        plantHealth.openPlantHealth(IMAGE);
        // A formula set to None: the panel chooses no bands
        plantHealth.handleVizParamsChanged({});
        await settle();
        expect(emit).not.toHaveBeenCalled();
    });

    it('gives the panel opened with the view the style the view draws, and the style the map changes to while it is open', async () => {
        const NDVI = { formula: 'NDVI', colormap: 'rdylgn', rescale: '0,0.4', stretch: 'custom' };
        await openSaved({ ...saved, base: { ...saved.base, vizParams: NDVI } }, { panel: true });
        expect(plantHealth.plantHealthInitialParams.value).toEqual(NDVI);

        // The panel gives the style it opened with: it stays the panel's, nothing changes
        plantHealth.handleVizParamsChanged({ ...NDVI });
        await settle();
        expect(plantHealth.plantHealthInitialParams.value).toEqual(NDVI);
        expect(emit).not.toHaveBeenCalled();

        // Another state of the view (Back): the open panel takes the style the map draws now
        target.value = { ...saved, base: { ...saved.base, vizParams: { bands: '4,2,1' } } };
        await settle();
        expect(plantHealth.plantHealthInitialParams.value).toEqual({ bands: '4,2,1' });
    });

    it('a view saved with the default bands chosen shows a change for other bands', async () => {
        const olLayer = await openSaved({ ...saved, base: { ...saved.base, vizParams: { bands: '3,2,1' } } });
        await openAndClosePanel();
        plantHealth.openPlantHealth(IMAGE);
        plantHealth.handleVizParamsChanged({ bands: '4,2,1' });
        await settle();
        expect(tileBands(olLayer)).toBe('4,2,1');
        expect(reported().base).toEqual({ path: IMAGE, hash: 'h-image', vizParams: { bands: '4,2,1' } });
    });
});

describe('a Missing layer in a saved view', () => {
    it('does not change the view when the elevation model it records became the one the tools pick', async () => {
        // The layer above the recorded model is missing: the model is the topmost one that is drawn
        start(stateOf([DTM, DSM], { analysis: { target: DSM } }), { draw: null });
        rasters.syncRasterLayers([
            { file: { path: `ddb://x/${DSM}`, entry: { path: DSM, type: ddb.entry.type.GEORASTER } }, olLayer: Object.assign(new TileLayer(), { file: { path: `ddb://x/${DSM}` } }) },
            { file: { path: `ddb://x/${DTM}`, entry: null, placeholder: { path: DTM, kind: 'missing', text: `Missing: ${DTM}` } }, olLayer: null }
        ]);
        await settle();
        expect(analysis.targetPath.value).toBe(DSM);
        expect(analysis.defaultTarget()).toBe(DSM);
        expect(emit).not.toHaveBeenCalled();
        // A change of the user is reported with the model the view records
        setRow(DSM, { opacity: 0.4 });
        await settle();
        expect(reported().analysis).toEqual({ target: DSM });
    });
});

describe('a state that the map has applied', () => {
    it('is not reported back, and the state the parent made from a report is not applied again', async () => {
        start();
        await settle();
        setRow(DSM, { opacity: 0.4 });
        await settle();
        expect(emit).toHaveBeenCalledTimes(1);
        await settle();
        expect(emit).toHaveBeenCalledTimes(1);
        expect(rowOf(DSM).opacity).toBe(0.4);
    });
});
