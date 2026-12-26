import { describe, it, expect, afterEach, vi } from 'vitest';
import ddb from 'ddb';
import { fromLonLat } from 'ol/proj';
import { FileLayers, createVectorFileLayer, drawnBuildsKey, mercatorExtent } from './fileLayers';
import { forgetVideoTracks } from './videoTrackStore';
import { POINT_DOCUMENT, trackDocument } from './videoTrack.fixtures';
import { POINT_CLOUD_EXTENT_PAD } from './rasterLayers';
import { INITIAL_RESOLUTION, SOURCE_MIN_ZOOM } from './rasterZoom';

const square = { type: 'Polygon', coordinates: [[[10, 45], [10.001, 45], [10.001, 45.001], [10, 45.001], [10, 45]]] };
const raster = (path, hash = 'h') => ({
    path: `ddb://hub.example.com/o/d/${path}`,
    entry: { path, hash, type: ddb.entry.type.GEORASTER, polygon_geom: square, properties: {} }
});
const build = (fl, files) => fl.build(files, { shotStyle: 'shot' });
const rasterLayers = fl => fl.rasters.getLayers().getArray();

describe('FileLayers rasters', () => {
    it('keeps the layer (and its loaded tiles) of a raster that stays on show', () => {
        const fl = new FileLayers();
        build(fl, [raster('a.tif'), raster('b.tif')]);
        const [a, b] = rasterLayers(fl);
        const aSource = a.getSource();
        build(fl, [raster('b.tif'), raster('a.tif'), raster('c.tif')]);
        const [b2, a2, c] = rasterLayers(fl);
        expect(a2).toBe(a);
        expect(b2).toBe(b);
        expect(a2.getSource()).toBe(aSource);
        expect(c.file.entry.path).toBe('c.tif');
    });

    it('builds a new layer when the file content changed', () => {
        const fl = new FileLayers();
        build(fl, [raster('a.tif', 'h1')]);
        const [a] = rasterLayers(fl);
        build(fl, [raster('a.tif', 'h2')]);
        expect(rasterLayers(fl)[0]).not.toBe(a);
    });

    it('builds a new layer when the build of the file ended (the tiles asked for before were refused)', () => {
        const fl = new FileLayers();
        const file = raster('a.tif');
        build(fl, [file]);
        const [unbuilt] = rasterLayers(fl);
        file.entry.artifacts = [{ role: 'cog', path: 'cog.tif' }];
        build(fl, [file]);
        const [built] = rasterLayers(fl);
        expect(built).not.toBe(unbuilt);
        build(fl, [file]);
        expect(rasterLayers(fl)[0]).toBe(built);
        // Built again with the same hash: the layer of the build stays while the new one runs, and is made again when it ends
        file.entry.buildStatus = 'queued';
        build(fl, [file]);
        expect(rasterLayers(fl)[0]).toBe(built);
        delete file.entry.buildStatus;
        build(fl, [file]);
        expect(rasterLayers(fl)[0]).not.toBe(built);
    });

    it('does not touch the group when nothing changed', () => {
        const fl = new FileLayers();
        build(fl, [raster('a.tif')]);
        let changes = 0;
        fl.rasters.getLayers().on('remove', () => changes++);
        build(fl, [raster('a.tif')]);
        expect(changes).toBe(0);
    });

    it('keeps a slot for a placeholder file, in file order', () => {
        const fl = new FileLayers();
        build(fl, [raster('a.tif'), { path: 'x', entry: null, placeholder: { path: 'gone.tif', kind: 'missing', text: 'Missing' } }, raster('b.tif')]);
        expect(fl.rasterSlots.map(s => (s.olLayer ? s.file.entry.path : s.file.placeholder.path))).toEqual(['a.tif', 'gone.tif', 'b.tif']);
        expect(rasterLayers(fl)).toHaveLength(2);
    });
});

describe('FileLayers vector files', () => {
    const vector = (path, properties = {}) => ({ path: `ddb://hub.example.com/o/d/${path}`, entry: { path, type: ddb.entry.type.VECTOR, properties } });

    it('loads the vector files the map draws: no measurements file, no drawing without geolocation', () => {
        const files = [vector('plans/site.dxf'), vector('plans/floor_plan.dxf', { georeferenced: false }), vector('plans/measurements.geojson')];
        expect(build(new FileLayers(), files).map(f => f.entry.path)).toEqual(['plans/site.dxf']);
    });
});

describe('FileLayers videos', () => {
    afterEach(() => forgetVideoTracks());

    const track = name => [{ role: 'video.track', url: `/orgs/o/ds/d/build/${name}/video/track.geojson` }];
    const media = (path, type, lon = 9, extra = {}) => ({
        path: `ddb://hub.example.com/o/d/${path}`,
        entry: { path, hash: path, type, point_geom: { type: 'Point', coordinates: [lon, 45, 100] }, properties: { captureTime: 1000 }, ...extra },
        selected: false
    });
    const video = (path, lon = 9, artifacts = track(path)) => media(path, ddb.entry.type.GEOVIDEO, lon, { artifacts });
    const datasetWith = document => {
        const read = vi.fn(async () => document);
        return { read, Entry: () => ({ readArtifactJson: read }) };
    };
    const around = lon => {
        const [x, y] = fromLonLat([lon, 45]);
        return [x - 100, y - 100, x + 100, y + 100];
    };
    const lines = fl => fl.videoTracks.source.getFeatures();
    const flags = fl => fl.videoTracks.flagSource.getFeatures();

    it('makes the photos alone stops of the flight path', () => {
        const fl = new FileLayers();
        build(fl, [media('a.jpg', ddb.entry.type.GEOIMAGE, 9), video('v.mp4', 9.5), media('b.jpg', ddb.entry.type.GEOIMAGE, 9.001, { properties: { captureTime: 2000 } })]);
        const [path] = fl.pathFeatures.getFeatures();
        expect(path.getGeometry().getCoordinates().map(c => c.slice(0, 2))).toEqual([fromLonLat([9, 45]), fromLonLat([9.001, 45])]);
        // The video keeps its marker
        expect(fl.shotFeatures.getFeatures()).toHaveLength(3);
    });

    it('draws the track of a video in view or selected, broken at its gaps, with a flag at its start, once each', async () => {
        const fl = new FileLayers();
        const [near, far, chosen] = [video('near.mp4', 9), video('far.mp4', 12), video('chosen.mp4', 15)];
        chosen.selected = true;
        const dataset = datasetWith(trackDocument([0, 1, 2, 10, 11]));
        build(fl, [near, far, chosen]);
        await fl.videoTracks.loadInView(around(9), dataset);
        await fl.videoTracks.loadInView(around(9), dataset);
        expect(dataset.read).toHaveBeenCalledTimes(2);
        expect(lines(fl).map(f => f.file)).toEqual([near, chosen]);
        expect(lines(fl)[0].getGeometry().getLineStrings().map(part => part.getCoordinates().length)).toEqual([3, 2]);
        expect(flags(fl)[0].getGeometry().getCoordinates()).toEqual(fromLonLat([9, 45]));
    });

    it('keeps the lines it read when the files are drawn again, hides them with the flight path, and drops those that left', async () => {
        const fl = new FileLayers();
        const a = video('a.mp4');
        build(fl, [a]);
        await fl.videoTracks.loadInView(around(9), datasetWith(trackDocument([0, 1])));
        const [line] = lines(fl);
        const listedAgain = { ...a };
        build(fl, [listedAgain]);
        expect(lines(fl)).toEqual([line]);
        expect(line.file).toBe(listedAgain);
        expect(fl.extent()).toEqual(expect.arrayContaining([expect.any(Number)]));

        fl.setFlightPathVisible(false);
        expect([fl.videoTracks.layer.getVisible(), fl.videoTracks.flagLayer.getVisible()]).toEqual([false, false]);
        build(fl, []);
        expect(lines(fl)).toEqual([]);
        expect(flags(fl)).toEqual([]);
    });

    it('reads a track again once its video was built again', async () => {
        const fl = new FileLayers();
        const a = video('a.mp4');
        const dataset = datasetWith(trackDocument([0, 1]));
        build(fl, [a]);
        await fl.videoTracks.loadInView(around(9), dataset);
        build(fl, [video('a.mp4', 9, [])]);
        expect(lines(fl)).toEqual([]);
        build(fl, [a]);
        await fl.videoTracks.loadInView(around(9), dataset);
        expect(dataset.read).toHaveBeenCalledTimes(2);
    });

    it('draws nothing but the marker for a start position, and asks again after a read that failed', async () => {
        const fl = new FileLayers();
        build(fl, [video('p.mp4')]);
        const failing = datasetWith(null);
        await fl.videoTracks.loadInView(around(9), failing);
        await fl.videoTracks.loadInView(around(9), datasetWith(POINT_DOCUMENT));
        expect(failing.read).toHaveBeenCalledTimes(1);
        expect(lines(fl)).toEqual([]);
        expect(flags(fl)).toEqual([]);
        expect(fl.shotFeatures.getFeatures()).toHaveLength(1);
    });

    it('counts the track of a video among what the builds of the map make', () => {
        expect(drawnBuildsKey([video('a.mp4')])).not.toBe(drawnBuildsKey([video('a.mp4', 9, [])]));
    });
});

describe('FileLayers point clouds', () => {
    // The footprint libddb gives a cloud of one point: five times the same corner
    const onePoint = { type: 'Polygon', coordinates: [[[10, 45], [10, 45], [10, 45], [10, 45], [10, 45]]] };
    const cloud = (path, polygon) => ({
        path: `ddb://hub.example.com/o/d/${path}`,
        entry: { path, hash: path, type: ddb.entry.type.POINTCLOUD, polygon_geom: polygon, properties: {} }
    });
    // A point at the edge of the footprint is drawn up to 3 px past it, in the pixels of the coarsest (z14, 256 px) tiles
    const reachAtCoarsestTiles = 3 * INITIAL_RESOLUTION / 2 ** SOURCE_MIN_ZOOM;

    it('draws a cloud of one point: its layer extent has an area around the point', () => {
        const fl = new FileLayers();
        build(fl, [cloud('one.laz', onePoint)]);
        const [layer] = rasterLayers(fl);
        const [x, y] = mercatorExtent(onePoint);
        const [minX, minY, maxX, maxY] = layer.getExtent();
        expect(maxX - minX).toBeGreaterThan(0);
        expect(maxY - minY).toBeGreaterThan(0);
        expect(minX).toBeLessThanOrEqual(x - reachAtCoarsestTiles);
        expect(maxX).toBeGreaterThanOrEqual(x + reachAtCoarsestTiles);
        expect(minY).toBeLessThanOrEqual(y - reachAtCoarsestTiles);
        expect(maxY).toBeGreaterThanOrEqual(y + reachAtCoarsestTiles);
    });

    it('keeps the discs on the edge of a cloud, and no more: the footprint plus the disc reach of the coarsest tiles', () => {
        const fl = new FileLayers();
        build(fl, [cloud('c.laz', square)]);
        const footprint = mercatorExtent(square);
        const extent = rasterLayers(fl)[0].getExtent();
        expect(POINT_CLOUD_EXTENT_PAD).toBeCloseTo(reachAtCoarsestTiles, 6);
        expect(POINT_CLOUD_EXTENT_PAD).toBeLessThan(30);
        extent.forEach((v, i) => expect(v).toBeCloseTo(footprint[i] + (i < 2 ? -1 : 1) * POINT_CLOUD_EXTENT_PAD, 6));
    });

    it('lets a click on the drawn discs select the cloud, and fits the map to its footprint (a point: no size)', () => {
        const fl = new FileLayers();
        build(fl, [cloud('one.laz', onePoint)]);
        const layerExtent = rasterLayers(fl)[0].getExtent();
        expect(fl.extentFeatures.getFeatures()[0].getGeometry().getExtent()).toEqual(layerExtent);
        // The fit of a map stops at a set scale for an extent with no size (MapCore's fileFitOptions)
        const [x, y] = mercatorExtent(onePoint);
        expect(fl.extent()).toEqual([x, y, x, y]);
    });

    it('clips a georaster to its footprint, as before', () => {
        const fl = new FileLayers();
        build(fl, [raster('a.tif')]);
        expect(rasterLayers(fl)[0].getExtent()).toEqual(mercatorExtent(square));
    });
});

describe('mercatorExtent', () => {
    it('frames a polygon that reaches the South Pole on the world, not on hundreds of world heights south', () => {
        const world = { type: 'Polygon', coordinates: [[[-180, -90], [180, -90], [180, 83.6], [-180, 83.6], [-180, -90]]] };
        const [minX, minY, maxX, maxY] = mercatorExtent(world);
        const half = 20037508.342789244;
        expect([minX, minY, maxX, maxY].every(Number.isFinite)).toBe(true);
        expect(minY).toBeGreaterThanOrEqual(-half - 1);
        expect(maxY).toBeLessThanOrEqual(half + 1);
        expect(maxX - minX).toBeCloseTo(2 * half, 0);
    });
});

describe('createVectorFileLayer', () => {
    const datasetOf = () => ({
        Entry: () => ({
            dataset: { registry: { fetchRaw: async () => ({ ok: true, json: async () => ({ maxzoom: 14 }) }) } },
            getMvtMetadataUrl: () => 'meta',
            getMvtUrlTemplate: () => 'mvt/{z}/{x}/{y}.pbf'
        })
    });
    const layerOf = path => createVectorFileLayer({
        dataset: datasetOf(), file: { entry: { path, type: ddb.entry.type.VECTOR, polygon_geom: square, properties: {} } }, color: 'rgba(0, 0, 255, 0.8)', getZoom: () => 10
    });

    it('draws the texts of a CAD drawing all, and hides the overlapping ones of another vector file', async () => {
        expect((await layerOf('plans/site.dxf')).getDeclutter()).toBeFalsy();
        expect((await layerOf('plans/site.dwg')).getDeclutter()).toBeFalsy();
        expect((await layerOf('geo/roads.geojson')).getDeclutter()).toBeTruthy();
    });
});
