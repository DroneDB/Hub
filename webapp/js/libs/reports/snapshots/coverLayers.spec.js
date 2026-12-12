/**
 * The layers of a snapshot: the map's own rule decides which of the cover view's layers can be drawn, the order is bottom
 * first, what a file is now is asked once per path for a minute, and a layer is drawn with the default bands of its raster
 * as the map draws it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/libs/map/georasterLayers', () => ({ resolveLayer: vi.fn() }));

import ddb from 'ddb';
import { resolveLayer } from '@/libs/map/georasterLayers';
import { resolveCoverLayers, RESOLVED_TTL_MS } from './coverLayers';
import { buildLayers } from './olEngine';

const polygon = { type: 'Polygon', coordinates: [] };
const dataset = () => ({ remoteUri: path => `ddb://h/o/d/${path}` });

beforeEach(() => {
    resolveLayer.mockReset();
    resolveLayer.mockImplementation(async (ds, path) => (path === 'gone.tif'
        ? { status: 'missing', entry: null, reason: 'Missing' }
        : { status: 'ok', entry: { path, polygon_geom: polygon }, reason: '' }));
});

describe('resolveCoverLayers', () => {
    it('gives the drawable layers bottom first with their opacity and parameters, as ddb addresses', async () => {
        const ds = dataset();
        const layers = await resolveCoverLayers(ds, [
            { path: 'top.tif', opacity: 0.5, vizParams: { formula: 'NDVI' } },
            { path: 'bottom.tif' }
        ]);
        expect(layers.map(l => [l.file.path, l.opacity, l.vizParams])).toEqual([['ddb://h/o/d/bottom.tif', 1, null], ['ddb://h/o/d/top.tif', 0.5, { formula: 'NDVI' }]]);
        expect(layers[0].file.entry.path).toBe('bottom.tif');
    });

    it('leaves out a layer the map could not draw (missing, not built, not a georaster) and draws the rest', async () => {
        const ds = dataset();
        resolveLayer.mockImplementation(async (d, path) => (path === 'a.tif' ? { status: 'unavailable', entry: { path }, reason: 'Building' } : path === 'gone.tif' ? { status: 'missing', entry: null, reason: 'Missing' } : { status: 'ok', entry: { path, polygon_geom: polygon }, reason: '' }));
        const layers = await resolveCoverLayers(ds, [{ path: 'a.tif' }, { path: 'gone.tif' }, { path: 'b.tif' }]);
        expect(layers.map(l => l.file.entry.path)).toEqual(['b.tif']);
    });

    it('asks once per path for a minute, for every snapshot of a page, and again after it', async () => {
        const ds = dataset();
        let now = 1000;
        await resolveCoverLayers(ds, [{ path: 'a.tif' }], { now: () => now });
        await resolveCoverLayers(ds, [{ path: 'a.tif' }], { now: () => now + 10 });
        expect(resolveLayer).toHaveBeenCalledTimes(1);
        now += RESOLVED_TTL_MS + 1;
        await resolveCoverLayers(ds, [{ path: 'a.tif' }], { now: () => now });
        expect(resolveLayer).toHaveBeenCalledTimes(2);
    });

    it('does not share what it knows between datasets', async () => {
        await resolveCoverLayers(dataset(), [{ path: 'a.tif' }]);
        await resolveCoverLayers(dataset(), [{ path: 'a.tif' }]);
        expect(resolveLayer).toHaveBeenCalledTimes(2);
    });

    it('has no layers for none', async () => {
        expect(await resolveCoverLayers(dataset(), [])).toEqual([]);
    });
});

// A merged multispectral raster keeps the order of its files (Blue, Green, Red, NIR, Rededge): the map draws it with the
// bands named Red, Green and Blue, and the cover map of a report draws it the same way, or its blue would show as red
describe('the default bands of the layers of a cover view', () => {
    const MERGED = ['Blue', 'Green', 'Red', 'NIR', 'Rededge'].map((name, i) => ({ index: i + 1, name }));
    const GENERIC = ['Band 1', 'Band 2', 'Band 3', 'Band 4', 'Band 5'].map((name, i) => ({ index: i + 1, name }));
    const square = { type: 'Polygon', coordinates: [[[10, 45], [10.001, 45], [10.001, 45.001], [10, 45.001], [10, 45]]] };
    // A georaster of five bands of UInt16 that GDAL calls Gray
    const georaster = path => ({
        path, hash: 'h', type: ddb.entry.type.GEORASTER, polygon_geom: square,
        properties: { bands: Array.from({ length: 5 }, () => ({ type: 'UInt16', colorInterp: 'Gray' })) }
    });
    const datasetWith = getRasterInfo => ({ remoteUri: path => `ddb://hub.example.com/o/d/${path}`, getRasterInfo });

    beforeEach(() => {
        resolveLayer.mockImplementation(async (ds, path) => ({ status: 'ok', entry: georaster(path), reason: '' }));
    });

    /** The query of a tile of each raster of the snapshot of these layers, bottom first. */
    async function tileQueries(ds, layers) {
        const rasters = await resolveCoverLayers(ds, layers);
        const plan = { width: 400, height: 250, frame: null, view: null, rasters, basemap: null, items: [], itemId: null };
        return buildLayers(plan).rasters.map(layer => {
            const image = {};
            layer.getSource().tileLoadFunction({ tileCoord: [18, 140000, 95000], setState: () => {}, getImage: () => image });
            return new URL(image.src, 'http://localhost').searchParams;
        });
    }

    it('asks the tiles of a raster whose band 1 is Blue with the bands named Red, Green and Blue', async () => {
        const ds = datasetWith(vi.fn(async () => ({ bands: MERGED })));
        const [query] = await tileQueries(ds, [{ path: 'bands/merged.tif', vizParams: null }]);
        expect(query.get('bands')).toBe('3,2,1');
        expect(ds.getRasterInfo).toHaveBeenCalledWith('bands/merged.tif');
    });

    it('asks no bands of a raster whose bands have no colour name', async () => {
        const ds = datasetWith(vi.fn(async () => ({ bands: GENERIC })));
        const [query] = await tileQueries(ds, [{ path: 'generic.tif' }]);
        expect(query.get('bands')).toBeNull();
    });

    it('keeps the band choice the view records, and gives no bands to a formula', async () => {
        const ds = datasetWith(vi.fn(async () => ({ bands: MERGED })));
        const [formula, chosen] = await tileQueries(ds, [
            { path: 'chosen.tif', vizParams: { bands: '4,3,2' } },
            { path: 'ndvi.tif', vizParams: { formula: 'NDVI', colormap: 'rdylgn' } }
        ]);
        expect(chosen.get('bands')).toBe('4,3,2');
        expect(formula.get('bands')).toBeNull();
        expect(formula.get('formula')).toBe('NDVI');
    });

    it('draws the plain tiles of a raster whose info cannot be read, and the snapshot goes on', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const ds = datasetWith(vi.fn(async () => { throw new Error('500'); }));
        const [query] = await tileQueries(ds, [{ path: 'bands/merged.tif' }]);
        expect(query.get('bands')).toBeNull();
    });

    it('reads the info of a raster once for every snapshot of a page', async () => {
        const ds = datasetWith(vi.fn(async () => ({ bands: MERGED })));
        await tileQueries(ds, [{ path: 'bands/merged.tif' }]);
        const [query] = await tileQueries(ds, [{ path: 'bands/merged.tif' }]);
        expect(query.get('bands')).toBe('3,2,1');
        expect(ds.getRasterInfo).toHaveBeenCalledTimes(1);
    });
});
