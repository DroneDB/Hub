/**
 * The map's analysis tools as the map wires them: the tools show as soon as a drawn raster
 * accepts them, a tool opens for the raster chosen at its first use (the one on top), the
 * measurements stay where the files on show put them whichever raster a tool works on, a view has
 * the tools like any map, and split compare closes them.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { effectScope, reactive, nextTick } from 'vue';
import { Tile as TileLayer, Group as LayerGroup } from 'ol/layer';
import Feature from 'ol/Feature';
import OlMap from 'ol/Map';
import View from 'ol/View';
import { Polygon } from 'ol/geom';
import ddb from 'ddb';
import MeasureControls from '@/libs/map/controls/measureControl';
import { FileLayers } from '@/libs/map/fileLayers';
import { defaultState, newLayer, MAX_SPLIT_LAYERS } from '@/libs/views/viewState';
import { useMapFeatures } from './useMapFeatures';

const T = ddb.entry.type;
const band = colorInterp => ({ colorInterp });
const entryOf = (path, bands, type = T.GEORASTER) => ({ path, type, properties: { bands: bands.map(band) } });
const ORTHO = entryOf('odm_orthophoto/ortho.tif', ['Red', 'Green', 'Blue', 'Alpha']);
const DSM = entryOf('odm_dem/dsm.tif', ['Gray']);
const DTM = entryOf('odm_dem/dtm.tif', ['Gray']);
// A thermal photo drawn as a raster
const THERMAL = {
    ...entryOf('flight/thermal.tif', ['Gray'], T.GEOIMAGE),
    polygon_geom: { type: 'Polygon', coordinates: [] },
    properties: { sensorCategory: 'thermal', bands: [band('Gray')] }
};

let scope;
let features;
let props;
let dataset;

/** Starts a map on these entries, bottom first as the files are listed, with its layers built. */
function start(entries, extra = {}, fileEvents = {}) {
    dataset = {
        getFileContents: vi.fn(async () => { throw Object.assign(new Error('Not found'), { status: 404 }); }),
        writeObj: vi.fn(),
        deleteObj: vi.fn()
    };
    props = reactive({
        files: entries.map(entry => ({ path: `ddb://x/y/${entry.path}`, entry, selected: false })),
        dataset, canWrite: true, canDelete: true, view: null, ...extra
    });
    scope = effectScope();
    features = scope.run(() => useMapFeatures(props, fileEvents));
    features.measureControls.value = new MeasureControls({});
    rebuild();
}

/** What MapCore does when the files change: one layer for each file, the last on top. */
function rebuild() {
    features.syncRasterLayers(props.files.map(file => {
        const olLayer = new TileLayer();
        olLayer.file = file;
        return { file, olLayer };
    }));
}

const AREA = { type: 'Polygon', coordinates: [[[10, 45], [10.01, 45], [10.01, 45.01], [10, 45.01], [10, 45]]] };
const onGround = entry => ({ ...entry, hash: entry.path, polygon_geom: AREA });
const thermalPhoto = () => ({ ...onGround(THERMAL), point_geom: { type: 'Point', coordinates: [10.005, 45.005, 100] } });

/**
 * What MapCore does with the real file layers: only the files drawn as rasters become rows. A
 * photo is a camera marker on the dataset tab and a raster on the single-file map.
 */
function rebuildFromFileLayers(standalone) {
    const fileLayers = new FileLayers();
    fileLayers.build(props.files, { standalone, shotStyle: 'shot' });
    features.rasterLayer.value = fileLayers.rasters;
    features.syncRasterLayers(fileLayers.rasterSlots);
}

const stockpileButton = () => features.toggleAnalysisPanel('stockpile');
const paths = () => features.analysisCandidates.value.map(c => c.path);

afterEach(() => scope?.stop());

describe('the analysis tools of the map', () => {
    it('show for a DEM with no target chosen yet', () => {
        start([DSM]);
        expect(features.analysisTargetPath.value).toBeNull();
        expect(features.analysisEntry.value).toMatchObject({ path: DSM.path });
    });

    it('show for a DEM with an orthophoto, and do not for an orthophoto alone', () => {
        start([DSM, ORTHO]);
        expect(paths()).toEqual([DSM.path]);
        expect(features.analysisEntry.value).not.toBeNull();
        scope.stop();
        start([ORTHO]);
        expect(features.analysisEntry.value).toBeNull();
    });

    it('list the DEMs top first with the labels of their layers', () => {
        start([DSM, DTM, ORTHO]);
        expect(features.analysisCandidates.value).toEqual([
            { path: DTM.path, label: 'dtm.tif' }, { path: DSM.path, label: 'dsm.tif' }
        ]);
    });

    it('do not count a thermal photo drawn as a camera marker on the dataset tab', () => {
        start([onGround(DSM), thermalPhoto()]);
        rebuildFromFileLayers(false);
        expect(features.rasterLayerList.value.map(r => r.path)).toEqual([DSM.path]);
        expect(paths()).toEqual([DSM.path]);
    });

    it('count that thermal photo on the single-file map, where it is drawn as a raster', () => {
        start([onGround(DSM), thermalPhoto()]);
        rebuildFromFileLayers(true);
        expect(paths()).toEqual([THERMAL.path, DSM.path]);
    });

    it('are offered in a view like on any map', () => {
        start([DSM, DTM], { view: { layers: [] } });
        expect(paths()).toEqual([DTM.path, DSM.path]);
        expect(features.analysisEntry.value).not.toBeNull();
    });

    it('do not count a layer that is only a placeholder', () => {
        start([DSM]);
        const placeholder = { path: 'x.tif', entry: null, placeholder: { path: 'odm_dem/x.tif', kind: 'missing', text: 'Missing' } };
        features.syncRasterLayers([...props.files.map(file => ({ file, olLayer: Object.assign(new TileLayer(), { file }) })), { file: placeholder, olLayer: null }]);
        expect(paths()).toEqual([DSM.path]);
    });
});

describe('the elevation model of a view', () => {
    it('is the one a tool would pick when none was chosen: the raster on top', () => {
        start([DSM, DTM], { view: {} });
        expect(features.defaultAnalysisTarget()).toBe(DTM.path);
    });

    it('is put back without a question or a panel', () => {
        start([DSM, DTM], { view: {} });
        expect(features.restoreAnalysisTarget(DTM.path)).toBe(true);
        expect(features.analysisTargetPath.value).toBe(DTM.path);
        expect(features.rasterFilePath.value).toBeFalsy();
        expect(features.stockpilePanelVisible.value).toBe(false);
        expect(features.dialogs.stack.value).toHaveLength(0);
    });
});

describe('opening a tool', () => {
    it('chooses the raster on top, and opens for it', async () => {
        start([DSM, DTM]);
        await stockpileButton();
        expect(features.analysisTargetPath.value).toBe(DTM.path);
        expect(features.stockpilePanelVisible.value).toBe(true);
        expect(features.rasterFilePath.value).toBe(DTM.path);
    });

    it('skips an orthophoto on top, which is no elevation model, and leaves the measurements where the files put them', async () => {
        start([DSM, ORTHO]);
        const owner = features.measurementOwnerEntry().path;
        await stockpileButton();
        expect(features.analysisTargetPath.value).toBe(DSM.path);
        expect(features.measurementOwnerEntry().path).toBe(owner);
        expect(owner).toBe('odm_dem/measurements.geojson');
    });

    it('closes its panel when the button is used again', async () => {
        start([DSM]);
        await stockpileButton();
        await stockpileButton();
        expect(features.stockpilePanelVisible.value).toBe(false);
    });

    it('keeps the target when the layers are rebuilt', async () => {
        start([DSM, DTM]);
        await stockpileButton();
        rebuild();
        await features.reconcileAnalysisTarget();
        expect(features.analysisTargetPath.value).toBe(DTM.path);
        expect(features.stockpilePanelVisible.value).toBe(true);
    });
});

describe('switching the elevation model', () => {
    it('opens the panel for the new raster, and loads and moves no measurements', async () => {
        start([DSM, DTM]);
        await features.loadSavedMeasurements();
        await stockpileButton();
        // The map holds the measurements of its owner: a load would make another storage, and another path
        const storage = features.measurementStorage.value;
        expect(storage).not.toBeNull();
        const owner = features.measurementOwnerEntry().path;
        expect(await features.selectAnalysisTarget(DSM.path)).toBe(true);
        expect(features.analysisTargetPath.value).toBe(DSM.path);
        expect(features.rasterFilePath.value).toBe(DSM.path);
        expect(features.stockpilePanelVisible.value).toBe(true);
        await features.loadSavedMeasurements();
        expect(features.measurementStorage.value).toBe(storage);
        expect(features.measurementOwnerEntry().path).toBe(owner);
        expect(features.measurementsFilePath.value).toBe('odm_dem/measurements.geojson');
    });
});

describe('switching with unsaved measurements', () => {
    const unsaved = { type: 'FeatureCollection', features: [{
        type: 'Feature', geometry: { type: 'LineString', coordinates: [[10, 45], [10.001, 45]] },
        properties: { name: 'm1', measurementType: 'length', createdAt: '2026-10-30T10:00:00.000Z' }
    }] };

    async function withUnsavedMeasurement(entries = [DSM, DTM]) {
        start(entries);
        await features.loadSavedMeasurements();
        await stockpileButton();
        features.measureControls.value.importFromGeoJSON(unsaved);
        expect(features.measureControls.value.isDirty()).toBe(true);
    }

    it('asks nothing and keeps them, for another elevation model or a thermal photo', async () => {
        await withUnsavedMeasurement([DSM, DTM, THERMAL]);
        for (const path of [DSM.path, THERMAL.path]) {
            expect(await features.selectAnalysisTarget(path)).toBe(true);
            expect(features.analysisTargetPath.value).toBe(path);
            expect(features.dialogs.stack.value).toHaveLength(0);
            expect(features.measureControls.value.isDirty()).toBe(true);
        }
    });

    it('asks nothing when a target left the map', async () => {
        await withUnsavedMeasurement();
        props.files = props.files.filter(f => f.entry.path !== DTM.path);
        rebuild();
        await features.reconcileAnalysisTarget();
        expect(features.dialogs.stack.value).toHaveLength(0);
        expect(features.analysisTargetPath.value).toBe(DSM.path);
        expect(features.measureControls.value.isDirty()).toBe(true);
    });
});

describe('a target that leaves the map', () => {
    it('is replaced by the other DEM, and the panel opens for it', async () => {
        start([DSM, DTM]);
        await stockpileButton();
        expect(features.analysisTargetPath.value).toBe(DTM.path);
        props.files = props.files.filter(f => f.entry.path !== DTM.path);
        rebuild();
        await features.reconcileAnalysisTarget();
        expect(features.analysisTargetPath.value).toBe(DSM.path);
        expect(features.rasterFilePath.value).toBe(DSM.path);
        expect(features.stockpilePanelVisible.value).toBe(true);
    });

    it('is cleared with the last DEM, and the tools close and hide', async () => {
        start([ORTHO, DSM]);
        await stockpileButton();
        props.files = props.files.filter(f => f.entry.path === ORTHO.path);
        rebuild();
        await features.reconcileAnalysisTarget();
        expect(features.analysisTargetPath.value).toBeNull();
        expect(features.stockpilePanelVisible.value).toBe(false);
        expect(features.analysisEntry.value).toBeNull();
    });
});

describe('split compare', () => {
    it('closes an open tool when it turns on', async () => {
        start([DSM, DTM]);
        await stockpileButton();
        features.toggleSplit();
        await nextTick();
        expect(features.splitMode.value).toBe(true);
        expect(features.stockpilePanelVisible.value).toBe(false);
    });

    it('is turned off by a tool asked for while it is on, and the tool opens', async () => {
        start([DSM, DTM]);
        features.toggleSplit();
        await nextTick();
        await stockpileButton();
        expect(features.splitMode.value).toBe(false);
        expect(features.stockpilePanelVisible.value).toBe(true);

        features.toggleSplit();
        await nextTick();
        await features.toggleAnalysisPanel('rasterAnalysis');
        expect(features.splitMode.value).toBe(false);
        expect(features.rasterPanelVisible.value).toBe(true);
    });
});

// A view of georasters that are dated by their names: the stops are in the order of the files
const datedRaster = i => entryOf(`2026-0${i + 1}-01/dsm.tif`, ['Gray']);
const viewOf = (entries, extra = {}) => ({
    ...defaultState({ path: entries[0].path, hash: '' }, { baseIsGeoraster: true }),
    layers: entries.map(e => newLayer(e.path)),
    ...extra
});

describe('the timeline of a view', () => {
    const rastersOf = n => Array.from({ length: n }, (_, i) => datedRaster(i));

    it.each([
        ['Stockpile Volume of the toolbar', () => features.toggleAnalysisPanel('stockpile'), () => features.stockpilePanelVisible.value],
        ['Plant Health of a layer', path => features.togglePlantHealthOf(path), () => features.plantHealthVisible.value]
    ])('is turned off by a tool asked for (%s), which opens, and the view is told once', async (_, ask, toolOpen) => {
        const entries = rastersOf(3);
        const reported = [];
        start(entries, { view: viewOf(entries, { timeline: { current: entries[0].path } }) }, { onViewChange: state => reported.push(state) });
        expect(features.timelineOn.value).toBe(true);
        await ask(entries[0].path);
        expect(reported).toHaveLength(1);
        expect(reported[0].timeline).toBeUndefined();
        expect(toolOpen()).toBe(true);
    });

    it('is off while split compare is on, and a split turned on by the user leaves no timeline on the map', async () => {
        const entries = rastersOf(3);
        start(entries, { view: viewOf(entries, { timeline: { current: entries[0].path } }) });
        features.toggleSplit();
        await nextTick();
        expect(features.splitMode.value).toBe(true);
        expect(features.timelineOn.value).toBe(false);
        expect(features.timelineShown.value).toBeNull();
    });

    it('draws one layer of the view at a time, and the layers are as their rows say once it is off', async () => {
        const entries = rastersOf(3);
        start(entries, { view: viewOf(entries, { timeline: { current: entries[1].path } }) });
        features.rasterLayer.value = new LayerGroup({ layers: features.rasterLayerList.value.map(r => r.olLayer) });
        features.updateRastersOpacity();
        const visible = () => features.rasterLayerList.value.map(r => r.olLayer.getVisible());
        expect(features.timelineShown.value.current).toBe(entries[1].path);
        expect(visible().filter(Boolean)).toHaveLength(1);
        props.view = viewOf(entries);
        await nextTick();
        features.updateRastersOpacity();
        expect(visible()).toEqual([true, true, true]);
    });

    it('has no timeline on the dataset map', () => {
        start(rastersOf(3));
        expect(features.timelineOn.value).toBe(false);
        expect(features.timelineAvailable.value).toBe(false);
    });
});

describe('split compare over the limit of a view', () => {
    const rastersOf = n => Array.from({ length: n }, (_, i) => entryOf(`s${i}/r.tif`, ['Red', 'Green', 'Blue', 'Alpha']));

    it('is unavailable in a view with more layers than the split takes, with the reason, and the dataset map splits any number', () => {
        const over = rastersOf(MAX_SPLIT_LAYERS + 1);
        start(over, { view: viewOf(over) });
        expect(features.canCompare.value).toBe(false);
        expect(features.splitUnavailableReason.value).not.toBe('');
        features.toggleSplit();
        expect(features.splitMode.value).toBe(false);
        scope.stop();

        start(over);
        expect(features.canCompare.value).toBe(true);
        expect(features.splitUnavailableReason.value).toBe('');
        features.toggleSplit();
        expect(features.splitMode.value).toBe(true);
    });

    it('turns off when a layer over the limit is added while it is on', async () => {
        const within = rastersOf(MAX_SPLIT_LAYERS);
        start(within, { view: viewOf(within) });
        // The map has settled with its layers (the mode watches the layers' number between two ticks)
        await nextTick();
        features.toggleSplit();
        expect(features.splitMode.value).toBe(true);
        props.files = [...props.files, { path: 'ddb://x/y/extra/r.tif', entry: entryOf('extra/r.tif', ['Red']), selected: false }];
        rebuild();
        await nextTick();
        expect(features.splitMode.value).toBe(false);
        expect(features.rasterLayerList.value).toHaveLength(MAX_SPLIT_LAYERS + 1);
    });
});

describe('a pile chosen in the measurement list', () => {
    const pileOn = sourceRaster => {
        const feature = new Feature(new Polygon([[[0, 0], [10, 0], [10, 10], [0, 0]]]));
        feature.setProperties({ measurementType: 'stockpile', id: 'p1', netVolume: 5, sourceRaster });
        features.measureControls.value.source.addFeature(feature);
        return feature;
    };

    it('opens Stockpile Volume on the model the pile was measured on, and the panel works on that pile', () => {
        start([onGround(DSM), onGround(DTM)]);
        const feature = pileOn(DSM.path);
        expect(features.workOnStockpile(feature)).toBe(true);
        expect(features.stockpilePanelVisible.value).toBe(true);
        expect(features.analysisTargetPath.value).toBe(DSM.path);
        expect(features.stockpileResult.value).toMatchObject({ netVolume: 5 });
    });

    it('brings the pile into view', () => {
        start([onGround(DSM)]);
        const olMap = new OlMap({ view: new View({ center: [0, 0], zoom: 2 }) });
        olMap.setSize([800, 600]);
        const fit = vi.spyOn(olMap.getView(), 'fit').mockImplementation(() => {});
        features.map.value = olMap;
        const feature = pileOn(DSM.path);
        features.workOnStockpile(feature);
        expect(fit).toHaveBeenCalledWith(feature.getGeometry(), expect.objectContaining({ maxZoom: 21 }));
    });

    it('opens on the top model for a pile of a model that is not on the map', () => {
        start([onGround(DSM), onGround(DTM)]);
        expect(features.workOnStockpile(pileOn('elsewhere/dsm.tif'))).toBe(true);
        expect(features.analysisTargetPath.value).toBe(DTM.path);
    });

    it('does nothing for a measurement that is not a pile', () => {
        start([onGround(DSM)]);
        const area = new Feature(new Polygon([[[0, 0], [1, 0], [1, 1], [0, 0]]]));
        area.set('measurementType', 'area');
        expect(features.workOnStockpile(area)).toBe(false);
        expect(features.stockpilePanelVisible.value).toBe(false);
    });
});

describe('the georasters a point reads its elevation and coordinates from', () => {
    const dated = Array.from({ length: 3 }, (_, i) => datedRaster(i));

    // Rows are top first, the last file on top; the first source is also the reference raster
    it.each([
        ['the layers on show top-down', async () => start([DSM, DTM, ORTHO]), [ORTHO.path, DTM.path, DSM.path]],
        ['the raster of the analysis tools first', async () => { start([DSM, DTM, ORTHO]); await stockpileButton(); }, [DTM.path, ORTHO.path, DSM.path]],
        ['no layer whose eye is closed', async () => { start([DSM, DTM, ORTHO]); features.toggleRasterLayerVisible(ORTHO.path); }, [DTM.path, DSM.path]],
        ['only the current layer while the timeline is on', async () => start(dated, { view: viewOf(dated, { timeline: { current: dated[1].path } }) }), [dated[1].path]],
        ['not the raster of the analysis tools once the timeline is on', async () => {
            start(dated, { view: viewOf(dated) });
            await stockpileButton();
            expect(features.analysisTargetPath.value).toBe(dated[2].path);
            props.view = viewOf(dated, { timeline: { current: dated[1].path } });
            await nextTick();
        }, [dated[1].path]]
    ])('are %s', async (_, setup, expected) => {
        await setup();
        expect(features.elevationSources().map(s => s.path)).toEqual(expected);
        expect(features.referenceRaster()).toMatchObject({ path: expected[0] });
    });

    it('are none with no georaster, and no reference raster', () => {
        start([THERMAL]);
        expect(features.elevationSources()).toEqual([]);
        expect(features.referenceRaster()).toBeNull();
    });
});
