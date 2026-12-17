/**
 * The elevation of a point: the first georaster of the host that is an elevation model and holds the point gives it,
 * in metres with its raster, and the point keeps it only while the question is still the one the point asks.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import { fromLonLat } from 'ol/proj';
import { createPointElevation } from './pointElevation';

// A square of one degree, as the WGS 84 polygon of an entry
const footprint = (west, south) => ({
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [[[west, south], [west + 1, south], [west + 1, south + 1], [west, south + 1], [west, south]]] }
});
const source = (path, west = 11, south = 43, vizParams = undefined) => ({ path, entry: { polygon_geom: footprint(west, south) }, vizParams });
const DSM = { bandCount: 1, dataType: 'Float32' };
const ORTHO = { bandCount: 3, dataType: 'Byte' };

let infos;
let values;
let dataset;
let sources;
let alive;
let elevation;
beforeEach(() => {
    infos = { 'dsm.tif': DSM, 'ortho.tif': ORTHO };
    values = { 'dsm.tif': 123.456 };
    dataset = {
        getRasterValueInfo: vi.fn(async path => infos[path]),
        getRasterPointValueAt: vi.fn(async path => ({ value: values[path] ?? null }))
    };
    sources = [source('ortho.tif'), source('dsm.tif')];
    alive = true;
    elevation = createPointElevation({ getDataset: () => dataset, getSources: () => sources, isLive: () => alive });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const point = (lon = 11.5, lat = 43.5) => new Feature({ geometry: new Point(fromLonLat([lon, lat])), measurementType: 'point' });
const moveTo = (feature, lon, lat) => feature.getGeometry().setCoordinates(fromLonLat([lon, lat]));
/** A question whose answer the test gives when it likes */
const deferred = () => {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return { promise, resolve };
};

describe('read', () => {
    it('gives the value of the topmost elevation model that holds the point, skipping an image, with its raster', async () => {
        expect(await elevation.read([11.5, 43.5])).toEqual({ elevation: 123.456, raster: 'dsm.tif' });
        expect(dataset.getRasterPointValueAt).toHaveBeenCalledTimes(1);
        expect(dataset.getRasterPointValueAt).toHaveBeenCalledWith('dsm.tif', 11.5, 43.5, { nodata: undefined });
    });

    it('is the raster of the analysis tools when the host lists it first, and the nodata value of the layer goes with the question', async () => {
        infos['other.tif'] = DSM;
        values['other.tif'] = 9;
        sources = [source('other.tif', 11, 43, { nodata: -9999 }), source('dsm.tif')];
        expect(await elevation.read([11.5, 43.5])).toEqual({ elevation: 9, raster: 'other.tif' });
        expect(dataset.getRasterPointValueAt).toHaveBeenCalledWith('other.tif', 11.5, 43.5, { nodata: -9999 });
    });

    it('asks no raster whose footprint does not hold the point', async () => {
        expect(await elevation.read([20, 43.5])).toBeNull();
        expect(dataset.getRasterValueInfo).not.toHaveBeenCalled();
        expect(dataset.getRasterPointValueAt).not.toHaveBeenCalled();
    });

    it('asks the value info of a raster once', async () => {
        await elevation.read([11.5, 43.5]);
        await elevation.read([11.6, 43.6]);
        expect(dataset.getRasterValueInfo.mock.calls.filter(([path]) => path === 'dsm.tif')).toHaveLength(1);
    });

    it('gives the elevation in metres of a model that is in feet, as the unit of its band says', async () => {
        infos['dsm.tif'] = { ...DSM, unit: 'ft' };
        values['dsm.tif'] = 100;
        expect((await elevation.read([11.5, 43.5])).elevation).toBeCloseTo(30.48, 6);
    });

    it('does not take a raster whose unit is no length for an elevation model', async () => {
        infos['dsm.tif'] = { ...DSM, unit: '°C' };
        expect(await elevation.read([11.5, 43.5])).toBeNull();
        expect(dataset.getRasterPointValueAt).not.toHaveBeenCalled();
    });

    it('skips a vegetation index above the elevation model, though it is one band of floating point values too', async () => {
        // With an outlier beyond 1, so the name of the file is what says it
        infos['index/NDVI.tif'] = { ...DSM, valueMin: -3.5, valueMax: 0.959 };
        values['index/NDVI.tif'] = 0.42;
        sources = [source('index/NDVI.tif'), source('dsm.tif')];
        expect(await elevation.read([11.5, 43.5])).toEqual({ elevation: 123.456, raster: 'dsm.tif' });
    });

    it('gives none for no data at the point, and not the value of a model below', async () => {
        infos['below.tif'] = DSM;
        values['below.tif'] = 5;
        sources = [source('dsm.tif'), source('below.tif')];
        values['dsm.tif'] = null;
        expect(await elevation.read([11.5, 43.5])).toBeNull();
        expect(dataset.getRasterPointValueAt).toHaveBeenCalledTimes(1);
    });

    it('goes on to the next raster when the value info of one cannot be read', async () => {
        infos['dsm.tif'] = undefined;
        dataset.getRasterValueInfo.mockImplementation(async path => { if (path === 'bad.tif') throw new Error('500'); return infos[path]; });
        infos['good.tif'] = DSM;
        values['good.tif'] = 7;
        sources = [source('bad.tif'), source('good.tif')];
        expect(await elevation.read([11.5, 43.5])).toEqual({ elevation: 7, raster: 'good.tif' });
    });

    it('rejects when the value of the point cannot be read', async () => {
        dataset.getRasterPointValueAt.mockRejectedValue(new Error('500'));
        await expect(elevation.read([11.5, 43.5])).rejects.toThrow('500');
    });

    it('shares one request between two askers of the same place', async () => {
        await Promise.all([elevation.read([11.5, 43.5]), elevation.read([11.5, 43.5])]);
        expect(dataset.getRasterPointValueAt).toHaveBeenCalledTimes(1);
    });

    it('gives none with no georaster or no dataset', async () => {
        sources = [];
        expect(await elevation.read([11.5, 43.5])).toBeNull();
        sources = [source('dsm.tif')];
        dataset = null;
        expect(await elevation.read([11.5, 43.5])).toBeNull();
    });
});

describe('refresh of a point', () => {
    it('stores the elevation and its raster on the point', async () => {
        const feature = point();
        await elevation.refresh(feature);
        expect(feature.get('elevation')).toBe(123.456);
        expect(feature.get('elevationRaster')).toBe('dsm.tif');
    });

    it('takes the old elevation off at once, before the new one is read, and leaves none when the new place has none', async () => {
        const feature = point();
        await elevation.refresh(feature);
        moveTo(feature, 20, 43.5);
        const done = elevation.refresh(feature);
        expect(feature.get('elevation')).toBeUndefined();
        expect(feature.get('elevationRaster')).toBeUndefined();
        await done;
        expect(feature.get('elevation')).toBeUndefined();
    });

    it('keeps the elevation of the last place when the answer of the first comes last', async () => {
        const first = deferred();
        // The first question waits for the test; the second is answered at once
        dataset.getRasterPointValueAt.mockImplementationOnce(async () => (await first.promise, { value: 1 }));
        dataset.getRasterPointValueAt.mockImplementationOnce(async () => ({ value: 2 }));
        const feature = point();
        const slow = elevation.refresh(feature);
        moveTo(feature, 11.7, 43.5);
        await elevation.refresh(feature);
        first.resolve();
        await slow;
        expect(feature.get('elevation')).toBe(2);
    });

    it('drops the answer for a place the point has left even when it was not asked again', async () => {
        const pending = deferred();
        dataset.getRasterPointValueAt.mockImplementation(async () => (await pending.promise, { value: 3 }));
        const feature = point();
        const done = elevation.refresh(feature);
        moveTo(feature, 11.9, 43.5);
        pending.resolve();
        await done;
        expect(feature.get('elevation')).toBeUndefined();
    });

    it('drops the answer for a point that is no longer on the map', async () => {
        const feature = point();
        const done = elevation.refresh(feature);
        alive = false;
        await done;
        expect(feature.get('elevation')).toBeUndefined();
    });

    it('drops the answer that comes after the map was left', async () => {
        const feature = point();
        const done = elevation.refresh(feature);
        elevation.release();
        await done;
        expect(feature.get('elevation')).toBeUndefined();
    });

    it('leaves the point with no elevation, and says nothing to its caller, when the read fails', async () => {
        dataset.getRasterPointValueAt.mockRejectedValue(new Error('500'));
        const feature = point();
        await expect(elevation.refresh(feature)).resolves.toBeUndefined();
        expect(feature.get('elevation')).toBeUndefined();
    });
});
