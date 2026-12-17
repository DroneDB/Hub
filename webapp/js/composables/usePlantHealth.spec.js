import { describe, it, expect, vi, afterEach } from 'vitest';
import ddb from 'ddb';
import { effectScope, shallowRef } from 'vue';
import { Group as LayerGroup, Tile as TileLayer } from 'ol/layer';
import { createRasterSource } from '@/libs/map/rasterLayers';
import { FileLayers } from '@/libs/map/fileLayers';
import { readsDefaultBands } from '@/libs/map/rasterDefaultBands';
import { usePlantHealth } from './usePlantHealth';

const layerFor = path => {
    const layer = new TileLayer({ source: createRasterSource({ url: `ddb://h/o/d/${path}`, native: 20, retina: false }) });
    layer.file = { path: `ddb://h/o/d/${path}`, entry: { path, hash: 'h' } };
    layer.set('rasterNativeZoom', 20);
    return layer;
};

describe('usePlantHealth refreshRasterLayers', () => {
    it('restyles only the layers whose parameters changed', () => {
        const a = layerFor('a.tif');
        const b = layerFor('b.tif');
        const group = shallowRef(new LayerGroup({ layers: [a, b] }));
        const ph = effectScope().run(() => usePlantHealth({ dataset: () => null, rasterLayer: group, entry: () => null }));
        const bSource = b.getSource();

        ph.vizParamsByPath.value = { 'a.tif': { formula: 'NDVI' } };
        ph.refreshRasterLayers();
        expect(a.getSource().vizParams).toEqual({ formula: 'NDVI' });
        expect(b.getSource()).toBe(bSource);

        const aSource = a.getSource();
        const aKey = aSource.getKey();
        ph.refreshRasterLayers();
        expect(a.getSource()).toBe(aSource);
        expect(aSource.getKey()).toBe(aKey);

        ph.vizParamsByPath.value = {};
        ph.refreshRasterLayers();
        expect(a.getSource().vizParams).toBeNull();
        expect(b.getSource()).toBe(bSource);
    });
});

// A new style does not blank the layer while its tiles load
describe('usePlantHealth restyle in place', () => {
    it('keeps the source of the layer and gives its tiles a new key, so the tiles it has stay drawn until the new ones load', () => {
        const a = layerFor('a.tif');
        const group = shallowRef(new LayerGroup({ layers: [a] }));
        const ph = effectScope().run(() => usePlantHealth({ dataset: () => null, rasterLayer: group, entry: () => null }));
        const source = a.getSource();
        const plainKey = source.getKey();
        const plainLoad = source.tileLoadFunction;

        ph.vizParamsByPath.value = { 'a.tif': { colormap: 'viridis', rescale: '-6.3,216' } };
        ph.refreshRasterLayers();
        // The same source: OpenLayers draws the tiles of its previous key (stale tiles) until those of the new key load
        expect(a.getSource()).toBe(source);
        expect(source.vizParams).toEqual({ colormap: 'viridis', rescale: '-6.3,216' });
        expect(source.getKey()).not.toBe(plainKey);
        expect(source.tileLoadFunction).not.toBe(plainLoad);
        const styledKey = source.getKey();

        // The same parameters in another order are the same tiles
        source.setVizParams({ rescale: '-6.3,216', colormap: 'viridis' });
        expect(source.getKey()).toBe(styledKey);

        ph.vizParamsByPath.value = {};
        ph.refreshRasterLayers();
        expect(a.getSource()).toBe(source);
        expect(source.vizParams).toBeNull();
        expect(source.getKey()).toBe(plainKey);
    });
});

// A georaster entry of the bands given, as the explorer lists it
const georaster = (path, bands = 1) => ({
    path, hash: 'h', type: ddb.entry.type.GEORASTER,
    properties: { bands: Array.from({ length: bands }, () => ({ colorInterp: 'Gray' })) }
});
const rasterLayer = (path, bands) => {
    const layer = layerFor(path);
    layer.file.entry = georaster(path, bands);
    return layer;
};
// LisbonElevation.tif: negative heights, no NoData value; the stretch is ddb's
const LISBON = { bandCount: 1, dataType: 'Float32', isThermal: false, unit: '', valueMin: -6.3, valueMax: 216, stretch: [{ min: -6.3, max: 216 }] };

function seedSetup(layers, getRasterValueInfo = vi.fn(async () => ({ ...LISBON })), savedLayers = []) {
    const group = shallowRef(new LayerGroup({ layers }));
    // The bands of a raster no profile names: their colour interpretations
    const dataset = { getRasterValueInfo, getRasterInfo: vi.fn(async () => ({ bands: [{ index: 1, name: 'Gray' }, { index: 2, name: 'Gray' }, { index: 3, name: 'Gray' }] })) };
    const saved = { value: savedLayers };
    const ph = effectScope().run(() => usePlantHealth({ dataset: () => dataset, rasterLayer: group, entry: () => null, savedLayers: () => saved.value }));
    return { ph, dataset, saved };
}

// A single-band georaster is drawn with a ramp stretched to its values when the map loads it
describe('usePlantHealth seedRasterDefaults', () => {
    it('gives a single-band georaster without a style the default of its value info, once', async () => {
        const dem = rasterLayer('dem/LisbonElevation.tif', 1);
        const { ph, dataset } = seedSetup([dem]);
        await ph.seedRasterDefaults();
        expect(dataset.getRasterValueInfo).toHaveBeenCalledWith('dem/LisbonElevation.tif');
        expect(ph.vizParamsByPath.value).toEqual({ 'dem/LisbonElevation.tif': { colormap: 'viridis', rescale: '-6.3,216' } });
        expect(dem.getSource().vizParams).toEqual({ colormap: 'viridis', rescale: '-6.3,216' });

        // The user removes the style (Original view): the next load does not put it back
        ph.vizParamsByPath.value = {};
        await ph.seedRasterDefaults();
        expect(dataset.getRasterValueInfo).toHaveBeenCalledTimes(1);
        expect(ph.vizParamsByPath.value).toEqual({});
    });

    it('leaves a multi-band orthophoto, a layer that has a style and a Byte image as they are', async () => {
        const rgb = rasterLayer('ortho.tif', 3);
        const styled = rasterLayer('styled.tif', 1);
        const byte = rasterLayer('byte.tif', 1);
        const { ph, dataset } = seedSetup([rgb, styled, byte],
            vi.fn(async path => (path === 'byte.tif' ? { ...LISBON, dataType: 'Byte' } : { ...LISBON })));
        ph.vizParamsByPath.value = { 'styled.tif': { colormap: 'magma' } };
        await ph.seedRasterDefaults();
        expect(dataset.getRasterValueInfo.mock.calls.map(c => c[0])).toEqual(['byte.tif']);
        expect(ph.vizParamsByPath.value).toEqual({ 'styled.tif': { colormap: 'magma' } });
    });

    it('does not replace a style that the user set while the value info was read', async () => {
        const dem = rasterLayer('dem.tif', 1);
        let answer;
        const { ph } = seedSetup([dem], vi.fn(() => new Promise(resolve => { answer = resolve; })));
        const seeding = ph.seedRasterDefaults();
        ph.vizParamsByPath.value = { 'dem.tif': { colormap: 'magma', rescale: '0,5' } };
        answer({ ...LISBON });
        await seeding;
        expect(ph.vizParamsByPath.value['dem.tif']).toEqual({ colormap: 'magma', rescale: '0,5' });
    });

    // A saved view records the style of its layers, none included (a view saved before the default, or in
    // the Original view): opening it changes no style
    it('leaves a layer of the saved view without a style, and seeds one the user added to it', async () => {
        const saved = rasterLayer('dem/saved.tif', 1);
        const added = rasterLayer('dem/added.tif', 1);
        const { ph, dataset } = seedSetup([saved, added], undefined, ['dem/saved.tif']);
        await ph.seedRasterDefaults();
        expect(dataset.getRasterValueInfo.mock.calls.map(c => c[0])).toEqual(['dem/added.tif']);
        expect(ph.vizParamsByPath.value).toEqual({ 'dem/added.tif': { colormap: 'viridis', rescale: '-6.3,216' } });
        expect(saved.getSource().vizParams).toBeNull();
    });

    it('does not style a layer that the saved view shown meanwhile records', async () => {
        let answer;
        const { ph, saved } = seedSetup([rasterLayer('dem.tif', 1)], vi.fn(() => new Promise(resolve => { answer = resolve; })));
        const seeding = ph.seedRasterDefaults();
        saved.value = ['dem.tif'];
        answer({ ...LISBON });
        await seeding;
        expect(ph.vizParamsByPath.value).toEqual({});
    });

    it('reads at most 3 value infos at once, and styles each layer as its answer comes', async () => {
        const layers = ['a', 'b', 'c', 'd', 'e'].map(n => rasterLayer(`${n}.tif`, 1));
        const pending = [];
        let inFlight = 0;
        let most = 0;
        const read = vi.fn(() => {
            inFlight++;
            most = Math.max(most, inFlight);
            return new Promise(resolve => pending.push(() => { inFlight--; resolve({ ...LISBON }); }));
        });
        const { ph } = seedSetup(layers, read);
        const seeding = ph.seedRasterDefaults();
        await Promise.resolve();
        expect(read).toHaveBeenCalledTimes(3);
        pending.shift()();
        await new Promise(r => setTimeout(r, 0));
        // The first layer is styled before the others answer; the fourth request goes out
        expect(layers[0].getSource().vizParams).toEqual({ colormap: 'viridis', rescale: '-6.3,216' });
        expect(read).toHaveBeenCalledTimes(4);
        while (pending.length) {
            pending.shift()();
            await new Promise(r => setTimeout(r, 0));
        }
        await seeding;
        expect(read).toHaveBeenCalledTimes(5);
        expect(most).toBe(3);
        expect(Object.keys(ph.vizParamsByPath.value)).toEqual(['a.tif', 'b.tif', 'c.tif', 'd.tif', 'e.tif']);
    });

    it('leaves a layer without a style when its value info cannot be read', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { ph } = seedSetup([rasterLayer('dem.tif', 1)], vi.fn(async () => { throw new Error('500'); }));
        await ph.seedRasterDefaults();
        expect(ph.vizParamsByPath.value).toEqual({});
    });
});

// A merged raster has its bands in the order of its files: band 1 is Blue. Its tiles with no parameter are the first three
// bands, blue drawn as red; the panel shows the bands named Red, Green and Blue, and the map draws those
describe('usePlantHealth default bands', () => {
    const MERGED = ['Blue', 'Green', 'Red', 'NIR', 'Rededge'].map((name, i) => ({ index: i + 1, name }));
    const GENERIC = ['Band 1', 'Band 2', 'Band 3', 'Band 4', 'Band 5'].map((name, i) => ({ index: i + 1, name }));
    const entryBands = (type, ...colorInterps) => colorInterps.map(colorInterp => ({ type, colorInterp }));
    const POLYGON = { type: 'Polygon', coordinates: [[[10, 45], [10.01, 45], [10.01, 45.01], [10, 45.01], [10, 45]]] };
    const layerOf = entry => {
        const layer = layerFor(entry.path);
        layer.file.entry = entry;
        return layer;
    };
    // A georaster of five bands of UInt16 that GDAL calls Gray, and the GeoImage the five photos of a capture merge into
    const georasterOf = (path, bands = entryBands('UInt16', 'Gray', 'Gray', 'Gray', 'Gray', 'Gray')) =>
        layerOf({ path, hash: 'h', type: ddb.entry.type.GEORASTER, properties: { bands } });
    const geoImageOf = path => layerOf({ path, hash: 'h', type: ddb.entry.type.GEOIMAGE, polygon_geom: POLYGON, properties: {} });

    /** The query of the tile the layer asks for now. */
    const tileQuery = layer => {
        const image = {};
        layer.getSource().tileLoadFunction({ tileCoord: [18, 140000, 95000], setState: () => {}, getImage: () => image });
        return new URL(image.src, 'http://localhost').searchParams;
    };

    function setup(layers, { bands = MERGED, savedLayers = [] } = {}) {
        const group = shallowRef(new LayerGroup({ layers }));
        const dataset = {
            getRasterValueInfo: vi.fn(async () => ({ ...LISBON })),
            getRasterInfo: vi.fn(async () => ({ bands }))
        };
        const ph = effectScope().run(() => usePlantHealth({ dataset: () => dataset, rasterLayer: group, entry: () => null, savedLayers: () => savedLayers }));
        return { ph, dataset };
    }

    it('asks the tiles of a georaster whose bands are named with the bands called Red, Green and Blue, and keeps no style for them', async () => {
        const merged = georasterOf('bands/merged.tif');
        const { ph, dataset } = setup([merged]);
        expect(tileQuery(merged).get('bands')).toBeNull();
        await ph.seedRasterDefaults();
        expect(dataset.getRasterInfo).toHaveBeenCalledWith('bands/merged.tif');
        expect(tileQuery(merged).get('bands')).toBe('3,2,1');
        // A fact of the raster, not a style: the state of the map (and a view saved from it) has none
        expect(ph.vizParamsByPath.value).toEqual({});
        // Once per raster
        await ph.seedRasterDefaults();
        expect(dataset.getRasterInfo).toHaveBeenCalledTimes(1);
    });

    it('asks the tiles of a GeoImage base of a saved view with no band choice with them, and the view keeps no style', async () => {
        const image = geoImageOf('bands/IMG_0180_merged.tif');
        const { ph } = setup([image], { savedLayers: ['bands/IMG_0180_merged.tif'] });
        await ph.seedRasterDefaults();
        expect(tileQuery(image).get('bands')).toBe('3,2,1');
        expect(ph.vizParamsByPath.value).toEqual({});
    });

    it('asks no bands for a raster whose bands have no colour name, and reads none for a plain colour image', async () => {
        const generic = georasterOf('generic.tif');
        const { ph } = setup([generic], { bands: GENERIC });
        await ph.seedRasterDefaults();
        expect(tileQuery(generic).get('bands')).toBeNull();
        expect(generic.getSource().vizParams).toBeNull();

        const ortho = georasterOf('ortho.tif', entryBands('Byte', 'Red', 'Green', 'Blue', 'Alpha'));
        const rgb = setup([ortho]);
        await rgb.ph.seedRasterDefaults();
        expect(rgb.dataset.getRasterInfo).not.toHaveBeenCalled();
        expect(tileQuery(ortho).get('bands')).toBeNull();
    });

    it('leaves the bands of a style that chooses its own: bands, a formula, a preset', async () => {
        const merged = georasterOf('bands/merged.tif');
        const { ph } = setup([merged]);
        await ph.seedRasterDefaults();
        ph.vizParamsByPath.value = { 'bands/merged.tif': { bands: '4,2,1' } };
        ph.refreshRasterLayers();
        expect(tileQuery(merged).get('bands')).toBe('4,2,1');

        ph.vizParamsByPath.value = { 'bands/merged.tif': { formula: 'NDVI', colormap: 'rdylgn' } };
        ph.refreshRasterLayers();
        expect(tileQuery(merged).get('formula')).toBe('NDVI');
        expect(tileQuery(merged).get('bands')).toBeNull();

        ph.vizParamsByPath.value = { 'bands/merged.tif': { preset: 'false-color-ir' } };
        ph.refreshRasterLayers();
        expect(tileQuery(merged).get('preset')).toBe('false-color-ir');
        expect(tileQuery(merged).get('bands')).toBeNull();
    });

    it('keeps the bands the user picks, goes back to the default after a formula, and keeps no style for the default picked', async () => {
        const merged = georasterOf('bands/merged.tif');
        const { ph } = setup([merged]);
        await ph.seedRasterDefaults();
        ph.openPlantHealth('bands/merged.tif');

        ph.handleVizParamsChanged({ bands: '4,3,2' });
        expect(ph.vizParamsByPath.value).toEqual({ 'bands/merged.tif': { bands: '4,3,2' } });
        expect(tileQuery(merged).get('bands')).toBe('4,3,2');

        ph.handleVizParamsChanged({});
        ph.handleVizParamsChanged({ formula: 'NDVI', colormap: 'rdylgn', rescale: '-0.062,0.353' });
        expect(tileQuery(merged).get('bands')).toBeNull();
        // Formula None, no bands chosen: the default again
        ph.handleVizParamsChanged({});
        expect(tileQuery(merged).get('bands')).toBe('3,2,1');
        expect(ph.vizParamsByPath.value).toEqual({});

        // The bands the selector showed, picked: no choice, so no view changes
        ph.handleVizParamsChanged({ bands: '3,2,1' });
        expect(ph.vizParamsByPath.value).toEqual({});
        expect(tileQuery(merged).get('bands')).toBe('3,2,1');
    });

    it('writes nothing to the layers of a map closed while their infos were read, and ends without an error', async () => {
        const merged = georasterOf('bands/merged.tif');
        const group = shallowRef(new LayerGroup({ layers: [merged] }));
        const answers = [];
        const later = value => () => new Promise(resolve => answers.push(() => resolve(value)));
        const dataset = { getRasterValueInfo: vi.fn(later({ ...LISBON })), getRasterInfo: vi.fn(later({ bands: MERGED })) };
        const ph = effectScope().run(() => usePlantHealth({ dataset: () => dataset, rasterLayer: group, entry: () => null, savedLayers: () => [] }));
        const seeding = ph.seedRasterDefaults();
        await Promise.resolve();
        expect(answers.length).toBeGreaterThan(0);
        const source = merged.getSource();
        const restyle = vi.spyOn(source, 'setVizParams');
        // As MapCore closes: its layers leave the group and are disposed, and the group is let go
        group.value.getLayers().clear();
        merged.dispose();
        group.value = null;
        while (answers.length) answers.shift()();

        await expect(seeding).resolves.toBeUndefined();
        expect(restyle).not.toHaveBeenCalled();
    });
});

// A view opens with one set of tile requests: a raster whose default bands are read asks for its tiles once they are known
describe('usePlantHealth the first tiles of a raster whose default bands are read', () => {
    const MERGED = ['Blue', 'Green', 'Red', 'NIR', 'Rededge'].map((name, i) => ({ index: i + 1, name }));
    const POLYGON = { type: 'Polygon', coordinates: [[[10, 45], [10.01, 45], [10.01, 45.01], [10, 45.01], [10, 45]]] };
    const fileOf = entry => ({ path: `ddb://h/o/d/${entry.path}`, entry: { hash: 'h', polygon_geom: POLYGON, ...entry } });
    const bandsOf = (type, ...colorInterps) => colorInterps.map(colorInterp => ({ type, colorInterp }));
    const MERGED_RASTER = fileOf({ path: 'bands/merged.tif', type: ddb.entry.type.GEORASTER, properties: { bands: bandsOf('UInt16', 'Gray', 'Gray', 'Gray', 'Gray', 'Gray') } });
    const MERGED_IMAGE = fileOf({ path: 'bands/IMG_0180_merged.tif', type: ddb.entry.type.GEOIMAGE, properties: {} });
    const ORTHO = fileOf({ path: 'odm_orthophoto.tif', type: ddb.entry.type.GEORASTER, properties: { bands: bandsOf('Byte', 'Red', 'Green', 'Blue', 'Alpha') } });
    // The 12 tiles a frame of the view shows
    const COORDS = Array.from({ length: 12 }, (_, i) => [18, 140000 + (i % 4), 95000 + Math.floor(i / 4)]);

    /**
     * The map as MapCore builds it (FileLayers that holds the rasters whose default bands are read, then
     * refreshRasterLayers in the same task), and the requests of its frames: a frame asks for the 12 tiles of each layer
     * whose tiles changed (a new source, or a new key) since the frame before, as OpenLayers does.
     */
    function mapOf(files, { getRasterInfo = async () => ({ bands: MERGED }), standalone = false, styles = {} } = {}) {
        const fl = new FileLayers({ waitsForStyle: readsDefaultBands });
        fl.build(files, { standalone, shotStyle: 'shot' });
        const dataset = { getRasterValueInfo: vi.fn(async () => { throw new Error('not single-band'); }), getRasterInfo: vi.fn(getRasterInfo) };
        const ph = effectScope().run(() => usePlantHealth({ dataset: () => dataset, rasterLayer: shallowRef(fl.rasters), entry: () => null, savedLayers: () => [] }));
        ph.vizParamsByPath.value = styles;
        ph.refreshRasterLayers();
        const requests = [];
        const drawn = new Map();
        const frame = () => fl.rasters.getLayers().forEach(layer => {
            const source = layer.getSource();
            if (!source || drawn.get(layer) === source.getKey()) return;
            drawn.set(layer, source.getKey());
            for (const tileCoord of COORDS) {
                const image = {};
                source.tileLoadFunction({ tileCoord, setState: () => {}, getImage: () => image });
                requests.push(new URL(image.src, 'http://localhost'));
            }
        });
        return { ph, dataset, frame, requests };
    }
    const styledWith = (requests, key) => requests.filter(url => url.pathname.includes('/tiles-ex/')).map(url => url.searchParams.get(key));
    const plain = requests => requests.filter(url => !url.pathname.includes('/tiles-ex/'));

    let warn;
    afterEach(() => warn?.mockRestore());

    it.each([
        ['a georaster of named bands, as a layer', [MERGED_RASTER], false],
        ['a GeoImage of named bands, as the base of the single-file map', [MERGED_IMAGE], true]
    ])('%s: no tile before its default bands are known, then 12 with them', async (_, files, standalone) => {
        const map = mapOf(files, { standalone });
        // The first frames, while the info is read: nothing is asked (no plain tiles in the colours of bands 1, 2, 3)
        map.frame();
        expect(map.requests).toEqual([]);
        await map.ph.seedRasterDefaults();
        map.frame();
        map.frame();
        expect(map.requests).toHaveLength(12);
        expect(styledWith(map.requests, 'bands')).toEqual(Array(12).fill('3,2,1'));
    });

    it('asks for the tiles of a plain colour image at once, and reads nothing for it', async () => {
        const map = mapOf([ORTHO]);
        map.frame();
        expect(map.requests).toHaveLength(12);
        expect(plain(map.requests)).toHaveLength(12);
        await map.ph.seedRasterDefaults();
        map.frame();
        expect(map.dataset.getRasterInfo).not.toHaveBeenCalled();
        expect(map.requests).toHaveLength(12);
    });

    it('asks for the plain tiles when the info cannot be read: the layer does not stay blank', async () => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const map = mapOf([MERGED_RASTER], { getRasterInfo: async () => { throw new Error('502 Bad Gateway'); } });
        map.frame();
        expect(map.requests).toEqual([]);
        await map.ph.seedRasterDefaults();
        map.frame();
        expect(map.requests).toHaveLength(12);
        expect(plain(map.requests)).toHaveLength(12);
    });

    it('does not wait for a style of its own (bands, a formula, a preset): its tiles are asked at once, once', async () => {
        for (const style of [{ bands: '4,3,1' }, { formula: 'NDVI', colormap: 'rdylgn' }, { preset: 'false-color-ir' }]) {
            const map = mapOf([MERGED_RASTER], { styles: { 'bands/merged.tif': style } });
            map.frame();
            expect(map.requests).toHaveLength(12);
            await map.ph.seedRasterDefaults();
            map.frame();
            expect(map.requests).toHaveLength(12);
            expect(plain(map.requests)).toEqual([]);
        }
    });
});

// The link restores the formula, the colormap and the range
describe('usePlantHealth restorePlantHealthFromHash', () => {
    afterEach(() => {
        window.location.hash = '';
    });
    const HASH = '#path=rinconada/odm_orthophoto.tif&formula=NDVI&colormap=rdylgn&rescale=-0.272%2C0.644&stretch=percentile';

    it('opens the panel with the formula, colormap, rescale and stretch of the link, and styles the layer at once', () => {
        const layer = layerFor('rinconada/odm_orthophoto.tif');
        const ph = effectScope().run(() => usePlantHealth({ dataset: () => null, rasterLayer: shallowRef(new LayerGroup({ layers: [layer] })), entry: () => null }));
        window.location.hash = HASH;
        ph.restorePlantHealthFromHash([{ entry: { path: 'rinconada/odm_orthophoto.tif' } }]);
        const style = { formula: 'NDVI', colormap: 'rdylgn', rescale: '-0.272,0.644', stretch: 'percentile' };
        expect(ph.plantHealthVisible.value).toBe(true);
        expect(ph.plantHealthFilePath.value).toBe('rinconada/odm_orthophoto.tif');
        expect(ph.plantHealthInitialParams.value).toEqual(style);
        expect(ph.vizParamsByPath.value['rinconada/odm_orthophoto.tif']).toEqual(style);
        expect(layer.getSource().vizParams).toEqual(style);
    });

    // The Copy Link of earlier releases wrote a rescale and a stretch without a formula
    it('decodes an old link with a rescale and no formula, and applies it', () => {
        const layer = layerFor('rinconada/odm_orthophoto.tif');
        const ph = effectScope().run(() => usePlantHealth({ dataset: () => null, rasterLayer: shallowRef(new LayerGroup({ layers: [layer] })), entry: () => null }));
        window.location.hash = '#path=rinconada%2Fodm_orthophoto.tif&bands=4%2C2%2C1&rescale=0.1%2C0.9&stretch=percentile';
        ph.restorePlantHealthFromHash([{ entry: { path: 'rinconada/odm_orthophoto.tif' } }]);
        const style = { bands: '4,2,1', rescale: '0.1,0.9', stretch: 'percentile' };
        expect(ph.plantHealthVisible.value).toBe(true);
        expect(ph.plantHealthInitialParams.value).toEqual(style);
        expect(layer.getSource().vizParams).toEqual(style);
    });

    it('restores once, and ignores a link to a file the map does not have', () => {
        const ph = effectScope().run(() => usePlantHealth({ dataset: () => null, rasterLayer: shallowRef(null), entry: () => null }));
        window.location.hash = HASH;
        ph.restorePlantHealthFromHash([{ entry: { path: 'other.tif' } }]);
        expect(ph.plantHealthVisible.value).toBe(false);
        ph.restorePlantHealthFromHash([{ entry: { path: 'rinconada/odm_orthophoto.tif' } }]);
        expect(ph.plantHealthInitialParams.value.formula).toBe('NDVI');
        ph.closePlantHealth();
        ph.restorePlantHealthFromHash([{ entry: { path: 'rinconada/odm_orthophoto.tif' } }]);
        expect(ph.plantHealthVisible.value).toBe(false);
    });
});

// A formula the raster cannot compute (the server refuses its tiles) is told to the panel
describe('usePlantHealth formula tile errors', () => {
    const setup = () => {
        const a = layerFor('a.tif');
        const group = shallowRef(new LayerGroup({ layers: [a] }));
        const ph = effectScope().run(() => usePlantHealth({ dataset: () => null, rasterLayer: group, entry: () => null }));
        ph.plantHealthFilePath.value = 'a.tif';
        return { ph, source: a.getSource() };
    };

    it('flags the failed tiles of the formula of the open panel, and a tile that loads clears the flag', () => {
        const { ph, source } = setup();
        ph.vizParamsByPath.value = { 'a.tif': { formula: 'VARI' } };
        ph.refreshRasterLayers();
        expect(ph.plantHealthFormulaError.value).toBe(false);

        source.dispatchEvent({ type: 'tileloaderror' });
        expect(ph.plantHealthFormulaError.value).toBe(true);

        source.dispatchEvent({ type: 'tileloadend' });
        expect(ph.plantHealthFormulaError.value).toBe(false);
    });

    it('does not flag the failed tiles of a style without a formula, or of another layer than the panel shows', () => {
        const { ph, source } = setup();
        ph.vizParamsByPath.value = { 'a.tif': { colormap: 'viridis', rescale: '0,1' } };
        ph.refreshRasterLayers();
        source.dispatchEvent({ type: 'tileloaderror' });
        expect(ph.plantHealthFormulaError.value).toBe(false);

        ph.vizParamsByPath.value = { 'a.tif': { formula: 'VARI' } };
        ph.refreshRasterLayers();
        ph.plantHealthFilePath.value = 'b.tif';
        source.dispatchEvent({ type: 'tileloaderror' });
        expect(ph.plantHealthFormulaError.value).toBe(false);
    });

    it('does not flag a network error after tiles of the formula loaded: the formula is not refused', () => {
        const { ph, source } = setup();
        ph.vizParamsByPath.value = { 'a.tif': { formula: 'NDVI' } };
        ph.refreshRasterLayers();
        const tile = { key: source.getKey() };
        source.dispatchEvent({ type: 'tileloadend', tile });
        source.dispatchEvent({ type: 'tileloadend', tile });
        // A timeout, a 5xx or a lost connection on the next tiles
        source.dispatchEvent({ type: 'tileloaderror', tile });
        source.dispatchEvent({ type: 'tileloaderror', tile });
        expect(ph.plantHealthFormulaError.value).toBe(false);
    });

    it('does not flag the failed tiles while the browser is offline', () => {
        const { ph, source } = setup();
        ph.vizParamsByPath.value = { 'a.tif': { formula: 'VARI' } };
        ph.refreshRasterLayers();
        const online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
        try {
            source.dispatchEvent({ type: 'tileloaderror', tile: { key: source.getKey() } });
            expect(ph.plantHealthFormulaError.value).toBe(false);
        } finally {
            online.mockRestore();
        }
    });

    it('counts the tiles per style: the loaded tiles of the former style and its late errors do not decide', () => {
        const { ph, source } = setup();
        ph.vizParamsByPath.value = { 'a.tif': { formula: 'NDVI' } };
        ph.refreshRasterLayers();
        const ndvi = { key: source.getKey() };
        source.dispatchEvent({ type: 'tileloadend', tile: ndvi });

        ph.handleVizParamsChanged({ formula: 'VARI' });
        const vari = { key: source.getKey() };
        expect(vari.key).not.toBe(ndvi.key);
        // A tile of NDVI that was still loading ends after the change: it is not a tile of VARI
        source.dispatchEvent({ type: 'tileloadend', tile: ndvi });
        source.dispatchEvent({ type: 'tileloaderror', tile: vari });
        expect(ph.plantHealthFormulaError.value).toBe(true);
        // A late error of NDVI does not decide either
        ph.handleVizParamsChanged({ formula: 'NDVI' });
        source.dispatchEvent({ type: 'tileloaderror', tile: vari });
        expect(ph.plantHealthFormulaError.value).toBe(false);
    });

    it('clears the flag when the panel changes the style, and when it closes', () => {
        const { ph, source } = setup();
        ph.vizParamsByPath.value = { 'a.tif': { formula: 'VARI' } };
        ph.refreshRasterLayers();
        source.dispatchEvent({ type: 'tileloaderror' });
        expect(ph.plantHealthFormulaError.value).toBe(true);
        ph.handleVizParamsChanged({ formula: 'EXG' });
        expect(ph.plantHealthFormulaError.value).toBe(false);

        source.dispatchEvent({ type: 'tileloaderror' });
        expect(ph.plantHealthFormulaError.value).toBe(true);
        ph.closePlantHealth();
        expect(ph.plantHealthFormulaError.value).toBe(false);
    });
});
