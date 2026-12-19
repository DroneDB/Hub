/**
 * The 2D map and the 3D viewer keep their measurements in the same file. Each view loads, saves
 * and deletes its own: the other view's features and metadata stay, and nothing left means no file.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Vector as VectorSource } from 'ol/source';
import { MeasurementStorage, MeasurementOwner, MeasurementNotLoadedError, MeasurementNotPlacedError, ownerOf, saveResultMessage, copyMeasurements } from './measurementStorage';
import { exportMeasurements as exportMap, importMeasurements as importMap } from './olMeasurementConverter';
import { exportMeasurements as exportCloud } from './potreeMeasurementConverter';
import { sectionOf, MODEL_FRAME } from './measurementFormat';
import {
    mapFile11, pointCloudFile10, mixedFile, cloudCoordinateSystem, CLOUD, GROUPS, UTM_18N_WKT
} from './measurementFormat.fixtures';
import { downloadText } from '@/libs/download';
import Registry from '@/libs/ddb/registry';
import { ApiError } from '@/libs/ddb/apiError';
import { buildStockpileFeature } from './stockpileStorage';
import { permissionsOfLevel } from '@/libs/datasetPermissions';

vi.mock('@/libs/download', () => ({ downloadText: vi.fn() }));

const { MAP, POINT_CLOUD, MODEL } = MeasurementOwner;
const feature = (measurementType, id, extra = {}) => ({ type: 'Feature', geometry: null, properties: { id, measurementType, ...extra } });
// What the 3D viewer writes: its local coordinates with every feature
const cloud = (measurementType, id) => feature(measurementType, id, { localCoordinates: [[1, 2, 3]] });
const collection = (features, metadata = {}) => ({ type: 'FeatureCollection', metadata, features });
const ids = geojson => geojson.features.map(f => f.properties.id);
// What a converter gives: the features and the view's section
const withSection = (features, view, section) => ({ ...collection(features), metadata: { views: { [view]: section } } });

// What the dataset tells of the permissions of the user: the level 0..3 (Read/Write/Delete by default)
const infoAt = (level = 2) => vi.fn(async () => [{ properties: { permissions: permissionsOfLevel(level) } }]);

function storageWith(fileFeatures, owner = MAP, metadata = {}, level = 2) {
    const dataset = {
        info: infoAt(level),
        getFileContents: vi.fn(async () => {
            if (!fileFeatures) throw Object.assign(new Error('Not found'), { status: 404 });
            return JSON.stringify(collection(fileFeatures, metadata));
        }),
        writeObj: vi.fn(async () => {}),
        deleteObj: vi.fn(async () => {})
    };
    const storage = new MeasurementStorage(dataset, { path: 'cloud.laz' }, owner);
    const written = async () => JSON.parse(await dataset.writeObj.mock.calls[0][1].text());
    return { dataset, storage, written };
}

describe('ownerOf', () => {
    it('gives the 3D viewer what it wrote (its points and areas too) and the map the rest', () => {
        expect(ownerOf(cloud('point', 'p'))).toBe(POINT_CLOUD);
        expect(ownerOf(cloud('area', 'a'))).toBe(POINT_CLOUD);
        expect(ownerOf(feature('distance', 'd'))).toBe(POINT_CLOUD);
        expect(ownerOf(feature('annotation', 'n'))).toBe(POINT_CLOUD);
        expect(ownerOf(feature('point', 'p'))).toBe(MAP);
        expect(ownerOf(feature('stockpile', 's'))).toBe(MAP);
        expect(ownerOf({ type: 'Feature', properties: {} })).toBe(MAP);
    });

    it('gives the 3D viewer of models what it marks with a frame, before the other rules', () => {
        // Its distances look like the point-cloud viewer's and its points and areas like the map's; its local features
        // have local coordinates of their own too
        expect(ownerOf(feature('distance', 'd', { frame: 'wgs84' }))).toBe(MODEL);
        expect(ownerOf(feature('point', 'p', { frame: 'local' }))).toBe(MODEL);
        expect(ownerOf(feature('area', 'a', { frame: 'wgs84' }))).toBe(MODEL);
        expect(ownerOf(feature('distance', 'd', { frame: 'local', localCoordinates: [[1, 2, 3]] }))).toBe(MODEL);
        // What is not a frame of the viewer is no mark
        expect(ownerOf(feature('point', 'p', { frame: 'other' }))).toBe(MAP);
        expect(ownerOf(feature('distance', 'd', { frame: null }))).toBe(POINT_CLOUD);
    });
});

describe('MeasurementStorage.load', () => {
    const file = [feature('length', 'l1'), feature('point', 'p1'), cloud('point', 'p3'), cloud('distance', 'd3')];

    it('gives each view its own measurements', async () => {
        expect(ids(await storageWith(file, MAP).storage.load())).toEqual(['l1', 'p1']);
        expect(ids(await storageWith(file, POINT_CLOUD).storage.load())).toEqual(['p3', 'd3']);
    });

    it('is null when the file has none of the view', async () => {
        expect(await storageWith([cloud('distance', 'd3')], MAP).storage.load()).toBeNull();
        expect(await storageWith(null, MAP).storage.load()).toBeNull();
    });
});

describe('MeasurementStorage.load of a file that is not listed', () => {
    it('does not ask for the file when the listing of its folder does not hold it', async () => {
        const { dataset, storage } = storageWith([cloud('distance', 'd3')], POINT_CLOUD);
        dataset.list = vi.fn().mockResolvedValue([{ path: 'cloud.laz' }]);
        expect(await storage.load()).toBeNull();
        expect(dataset.list).toHaveBeenCalledWith(null);
        expect(dataset.getFileContents).not.toHaveBeenCalled();
    });

    it('reads the file that the listing holds, and the file of a listing that failed', async () => {
        const listed = storageWith([cloud('distance', 'd3')], POINT_CLOUD);
        listed.dataset.list = vi.fn().mockResolvedValue([{ path: 'cloud_measurements.geojson' }]);
        expect(ids(await listed.storage.load())).toEqual(['d3']);

        const failed = storageWith([cloud('distance', 'd3')], POINT_CLOUD);
        failed.dataset.list = vi.fn().mockRejectedValue(new Error('offline'));
        expect(ids(await failed.storage.load())).toEqual(['d3']);
    });

    it('reads the file as the server holds it when it saves, whatever a listing says', async () => {
        const { dataset, storage } = storageWith([cloud('distance', 'd3')], POINT_CLOUD);
        dataset.list = vi.fn().mockResolvedValue([]);
        await storage.save({ type: 'FeatureCollection', features: [] }).catch(() => {});
        expect(dataset.list).not.toHaveBeenCalled();
        expect(dataset.getFileContents).toHaveBeenCalledTimes(1);
    });
});

describe('MeasurementStorage.save', () => {
    it('writes the stockpiles, contours and profiles of the 2D map once (they are on the map and in the file)', async () => {
        const mine = () => [feature('length', 'l1'), feature('stockpile', 's1'), feature('contour', 'c1'), feature('profile', 'r1')];
        const { dataset, storage, written } = storageWith(mine());
        const result = await storage.save(collection(mine()));
        expect(ids(await written())).toEqual(['l1', 's1', 'c1', 'r1']);
        expect(result).toMatchObject({ count: 4, deleted: false });
        // The file of the measurements is replaced, not refused as a name that exists
        expect(dataset.writeObj.mock.calls[0][2]).toEqual({ overwrite: true });
    });

    it('removes a stockpile deleted on the map', async () => {
        const { storage, written } = storageWith([feature('area', 'a1'), feature('stockpile', 's1')]);
        await storage.save(collection([feature('area', 'a1')]));
        expect(ids(await written())).toEqual(['a1']);
    });

    it('the map replaces its points and keeps those of the 3D viewer', async () => {
        const { storage, written } = storageWith([feature('point', 'p1'), cloud('point', 'p3'), cloud('area', 'a3')]);
        await storage.save(collection([feature('point', 'p2')]));
        expect(ids(await written())).toEqual(['p2', 'p3', 'a3']);
    });

    it('the 3D viewer replaces its measurements and keeps the map\'s, with the map\'s groups', async () => {
        const groups = [{ id: 'g1', name: 'Fence' }];
        const { storage, written } = storageWith([feature('length', 'l1'), cloud('distance', 'd3')], POINT_CLOUD, { groups });
        await storage.save(withSection([cloud('height', 'h3')], POINT_CLOUD, { pointCloudFile: 'cloud.laz' }));
        const file = await written();
        expect(ids(file)).toEqual(['h3', 'l1']);
        expect(file.metadata).toMatchObject({ version: '3.0', application: 'DroneDB Registry' });
        expect(file.metadata.views).toEqual({ map: { groups }, pointCloud: { pointCloudFile: 'cloud.laz' } });
        expect(file.metadata.groups).toBeUndefined();
    });

    it('the map\'s save replaces its groups (none left: none in the file) and keeps the 3D viewer\'s section', async () => {
        const { storage, written } = storageWith([feature('length', 'l1'), cloud('distance', 'd3')], MAP, { groups: [{ id: 'g1' }], pointCloudFile: 'cloud.laz' });
        await storage.save(collection([feature('length', 'l1')]));
        const file = await written();
        expect(file.metadata.views.map).toBeUndefined();
        // The 3D distance of the old file has no CRS to be corrected with yet: the 3D viewer's read does it
        expect(file.metadata.views.pointCloud).toEqual({ pointCloudFile: 'cloud.laz', legacyGeometry: true });
    });

    it('deletes the file when nothing is left', async () => {
        const { dataset, storage } = storageWith([feature('point', 'p1')]);
        const result = await storage.save(collection([]));
        expect(dataset.writeObj).not.toHaveBeenCalled();
        expect(dataset.deleteObj).toHaveBeenCalledWith('cloud_measurements.geojson');
        expect(result).toEqual({ path: 'cloud_measurements.geojson', fileName: 'cloud_measurements.geojson', count: 0, deleted: true, emptied: false, owner: MAP, refs: {}, renumbered: [], keptFromOthers: 0, otherOwners: [] });
    });

    it('an empty save without a file neither writes nor fails when the delete finds nothing', async () => {
        const { dataset, storage } = storageWith(null);
        dataset.deleteObj.mockRejectedValue(Object.assign(new Error('Not found'), { status: 404 }));
        const result = await storage.save(collection([]));
        expect(dataset.writeObj).not.toHaveBeenCalled();
        expect(result.deleted).toBe(true);
    });
});

// The server refuses a request that removes an entry to a user who may write but not delete: the file that would go with
// the last measurement stays, with no measurements in it
describe('MeasurementStorage.save with the last measurement gone, by level', () => {
    it.each([[1, 'Read/Write'], [0, 'Read Only']])('leaves the file with no measurements at %i (%s), sending no delete', async (level) => {
        const { dataset, storage, written } = storageWith([feature('point', 'p1')], MAP, {}, level);
        const result = await storage.save(collection([]));
        expect(dataset.deleteObj).not.toHaveBeenCalled();
        expect(ids(await written())).toEqual([]);
        expect(dataset.writeObj.mock.calls[0][2]).toEqual({ overwrite: true });
        expect(result).toMatchObject({ count: 0, deleted: false, emptied: true });
        expect(saveResultMessage(result)).toBe('Saved "cloud_measurements.geojson" with no measurements left: the file stays, since removing it needs delete access to the dataset');
    });

    it.each([[2, 'Read/Write/Delete'], [3, 'Admin']])('removes the file at %i (%s)', async (level) => {
        const { dataset, storage } = storageWith([feature('point', 'p1')], MAP, {}, level);
        const result = await storage.save(collection([]));
        expect(dataset.deleteObj).toHaveBeenCalledWith('cloud_measurements.geojson');
        expect(dataset.writeObj).not.toHaveBeenCalled();
        expect(result).toMatchObject({ deleted: true, emptied: false });
    });

    it('keeps the other view\'s measurements in the file at every level, which is a write', async () => {
        for (const level of [1, 2]) {
            const { dataset, storage, written } = storageWith([feature('length', 'l1'), cloud('distance', 'd3')], POINT_CLOUD, {}, level);
            await storage.save(collection([]));
            expect(dataset.deleteObj, `level ${level}`).not.toHaveBeenCalled();
            expect(ids(await written()), `level ${level}`).toEqual(['l1']);
        }
    });

    it('sends nothing for a file that is not there, at Read/Write', async () => {
        const { dataset, storage } = storageWith(null, MAP, {}, 1);
        const result = await storage.save(collection([]));
        expect(dataset.deleteObj).not.toHaveBeenCalled();
        expect(dataset.writeObj).not.toHaveBeenCalled();
        expect(result).toMatchObject({ deleted: true, emptied: false });
    });

    it('reads an emptied file back as a file with no measurements of the view', async () => {
        const { dataset, state } = memoryDataset(JSON.stringify(collection([feature('point', 'p1')])), 1);
        const storage = storageFor(dataset, MAP);
        await storage.save(collection([]));
        expect(state.deletes).toBe(0);
        const again = storageFor(dataset, MAP);
        const loaded = await again.load();
        expect(loaded === null || loaded.features.length === 0).toBe(true);
        // The next save writes into the same file
        await again.save(collection([feature('length', 'l2')]));
        expect(ids(JSON.parse(state.content))).toEqual(['l2']);
    });
});

describe('measurements the view could not place (keepUnplaced)', () => {
    it('refuse a save, which writes nothing, until the user deletes the saved measurements or a load shows them all', async () => {
        const { dataset, storage } = storageWith([cloud('distance', 'old')], POINT_CLOUD);
        await storage.load();
        storage.keepUnplaced(['old']);
        expect(storage.saveRefusal).toBeInstanceOf(MeasurementNotPlacedError);
        expect(storage.saveRefusal.message).toContain('1 saved measurement cannot be placed in this point cloud');
        await expect(storage.save(collection([cloud('distance', 'new')]))).rejects.toBeInstanceOf(MeasurementNotPlacedError);
        expect(dataset.writeObj).not.toHaveBeenCalled();
        // A new load says again what it could not show
        await storage.load();
        expect(storage.saveRefusal).toBeNull();
        storage.keepUnplaced(['old', 'older']);
        expect(storage.saveRefusal.message).toContain('2 saved measurements cannot');
        // The user chose to lose them
        await storage.deleteSaved();
        expect(dataset.deleteObj).toHaveBeenCalled();
        expect(storage.saveRefusal).toBeNull();
    });

    it('go alone with deleteUnplaced: the rest of the file stays as it is, also what another session saved, and a save is possible', async () => {
        // The file says that its geometry is WGS84 and states a CRS that cannot be read: the ones that stay are placed by their geometry
        const section = { coordinateSystem: { srs: 'EPSG:2056' } };
        const crs = { type: 'name', properties: { name: 'EPSG:4326' } };
        const metadata = { version: '3.0', createdAt: '2026-01-01T00:00:00.000Z', views: { pointCloud: section, map: { groups: GROUPS } } };
        const before = [feature('length', 'l1'), cloud('circle', 'bad'), cloud('distance', 'good'), cloud('circle', 'l1')];
        const state = { content: JSON.stringify({ ...collection(before, metadata), crs }) };
        const dataset = {
            info: infoAt(1), getFileContents: async () => state.content, deleteObj: vi.fn(),
            writeObj: vi.fn(async (path, blob) => { state.content = await blob.text(); })
        };
        const storage = new MeasurementStorage(dataset, { path: 'cloud.laz' }, POINT_CLOUD);
        await storage.load();
        storage.keepUnplaced(['bad', 'l1']);
        state.content = JSON.stringify({ ...collection([...before, cloud('distance', 'theirs')], metadata), crs });

        const result = await storage.deleteUnplaced();
        const file = JSON.parse(state.content);
        // The map's measurement with the same id is not the view's to delete
        expect(file.features).toEqual([before[0], before[2], cloud('distance', 'theirs')]);
        expect(file.crs).toEqual(crs);
        expect(file.metadata.views).toEqual(metadata.views);
        expect(result).toMatchObject({ count: 2, removed: 2, deleted: false, otherOwners: [MAP] });
        expect(saveResultMessage(result)).toBe('Deleted 2 measurements that could not be shown from "cloud_measurements.geojson"');
        expect(storage.saveRefusal).toBeNull();
        // The next save still keeps what the view has not read
        await storage.save(withSection([cloud('distance', 'good')], POINT_CLOUD, section));
        expect(ids(JSON.parse(state.content)).sort()).toEqual(['good', 'l1', 'theirs']);
    });

    it.each([
        ['the file goes with them for a user who may delete', 2, { deleted: true, emptied: false }, 1, 0],
        ['an empty file stays for a user who may only write', 1, { deleted: false, emptied: true }, 0, 1]
    ])('when nothing else is in the file, %s', async (_, level, expected, deletes, writes) => {
        const { dataset, storage } = storageWith([cloud('distance', 'old')], POINT_CLOUD, {}, level);
        await storage.load();
        storage.keepUnplaced(['old']);
        expect(await storage.deleteUnplaced()).toMatchObject({ count: 0, removed: 1, ...expected });
        expect(dataset.deleteObj).toHaveBeenCalledTimes(deletes);
        expect(dataset.writeObj).toHaveBeenCalledTimes(writes);
    });

    it('stay refused after a delete that failed', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { dataset, storage } = storageWith([cloud('distance', 'old'), cloud('distance', 'good')], POINT_CLOUD);
        await storage.load();
        storage.keepUnplaced(['old']);
        dataset.writeObj.mockRejectedValueOnce(new Error('offline'));
        await expect(storage.deleteUnplaced()).rejects.toThrow('Failed to delete measurements: offline');
        expect(storage.saveRefusal).toBeInstanceOf(MeasurementNotPlacedError);
    });
});

describe('MeasurementStorage.deleteSaved', () => {
    it('removes the view\'s measurements and keeps the other view\'s file', async () => {
        const { dataset, storage, written } = storageWith([feature('length', 'l1'), cloud('distance', 'd3')], POINT_CLOUD);
        const result = await storage.deleteSaved();
        expect(dataset.deleteObj).not.toHaveBeenCalled();
        expect(ids(await written())).toEqual(['l1']);
        expect(result).toMatchObject({ count: 0, deleted: false });
    });

    it('removes the file when only the view\'s measurements were in it', async () => {
        const { dataset, storage } = storageWith([feature('length', 'l1')], MAP);
        expect((await storage.deleteSaved()).deleted).toBe(true);
        expect(dataset.deleteObj).toHaveBeenCalledWith('cloud_measurements.geojson');
    });
});

describe('saveResultMessage', () => {
    const result = (count, deleted, owner = MAP) => ({ fileName: 'm.geojson', count, deleted, owner });
    it('names the views whose measurements stay, as many as the file has of them', () => {
        const staying = (owner, otherOwners) => saveResultMessage({ ...result(0, false, owner), otherOwners });
        expect(staying(MODEL, [MAP])).toBe('Removed the 3D model measurements from "m.geojson" (the 2D map ones stay)');
        expect(staying(MODEL, [MAP, POINT_CLOUD])).toBe('Removed the 3D model measurements from "m.geojson" (the 2D map and 3D viewer ones stay)');
        expect(staying(MAP, [MODEL])).toBe('Removed the 2D map measurements from "m.geojson" (the 3D model ones stay)');
        expect(staying(POINT_CLOUD, [MAP, MODEL])).toBe('Removed the 3D viewer measurements from "m.geojson" (the 2D map and 3D model ones stay)');
        // A result that does not say names the other of the two views a file had before the viewer of models
        expect(saveResultMessage(result(0, false, MODEL))).toBe('Removed the 3D model measurements from "m.geojson" (the 2D map ones stay)');
    });

    it('says what the file holds now', () => {
        expect(saveResultMessage(result(1, false))).toBe('Saved 1 measurement to "m.geojson"');
        expect(saveResultMessage(result(3, false))).toBe('Saved 3 measurements to "m.geojson"');
        expect(saveResultMessage(result(0, true))).toBe('Removed "m.geojson": no measurements left');
        expect(saveResultMessage(result(0, false))).toBe('Removed the 2D map measurements from "m.geojson" (the 3D viewer ones stay)');
        expect(saveResultMessage(result(0, false, POINT_CLOUD))).toBe('Removed the 3D viewer measurements from "m.geojson" (the 2D map ones stay)');
    });
});


// ---------------------------------------------------------------------------------------------
// A file in a dataset, with the files of the writers before 2.0
// ---------------------------------------------------------------------------------------------

function memoryDataset(initial, level = 2) {
    const state = { content: initial === undefined ? null : initial, writes: 0, deletes: 0 };
    const dataset = {
        info: infoAt(level),
        getFileContents: vi.fn(async () => {
            if (state.content === null) throw Object.assign(new Error('Not found'), { status: 404 });
            if (state.content instanceof Error) throw state.content;
            return state.content;
        }),
        writeObj: vi.fn(async (_path, blob) => { state.writes++; state.content = await blob.text(); }),
        deleteObj: vi.fn(async () => { state.deletes++; state.content = null; })
    };
    return { dataset, state, file: () => JSON.parse(state.content) };
}

const entry = { path: 'cloud.laz' };
const storageFor = (dataset, owner, options) => new MeasurementStorage(dataset, entry, owner, options);
const normalized = doc => ({
    ...doc,
    metadata: { ...doc.metadata, modifiedAt: undefined },
    features: [...doc.features].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
});
const closeTo = (actual, expected) => {
    expect(Math.abs(actual[0] - expected[0])).toBeLessThan(1e-7);
    expect(Math.abs(actual[1] - expected[1])).toBeLessThan(1e-7);
    expect(actual[2]).toBeCloseTo(expected[2], 6);
};
const cloudFeaturesOf = file => file.features.filter(f => ownerOf(f) === POINT_CLOUD);
// The features of a file without the id and the ref that the first save of either view gives them
const omit = (object, keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
const withoutNumbers = features => features.map(f => ({ ...f, properties: omit(f.properties, ['id', 'ref']) }));

// The 3D viewer with the measures of the fixture: the points the old file's features were measured at
class Vec {
    constructor(x, y, z) { this.x = x; this.y = y; this.z = z; }
    distanceTo(o) { return Math.hypot(this.x - o.x, this.y - o.y, this.z - o.z); }
}
function cloudViewer() {
    const measure = (uuid, locals, flags = {}) => ({
        uuid, ddbProperties: { id: uuid }, name: uuid, color: { getHexString: () => 'ff0000' }, showDistances: true, showEdges: true, closed: false,
        points: locals.map(l => ({ position: new Vec(...l) })), ...flags
    });
    return {
        scene: {
            measurements: [
                measure('m-dist', [CLOUD.A.local, CLOUD.B.local]),
                measure('m-area', [CLOUD.A.local, CLOUD.C.local, CLOUD.D.local], { showArea: true, closed: true })
            ],
            annotations: { traverse: fn => fn({ uuid: 'a-1', ddbProperties: { id: 'a-1' }, title: 'Crack', position: new Vec(...CLOUD.D.local) }) }
        }
    };
}

// The map: what it shows after a load, and what it saves
function mapSave(storage, loaded) {
    const source = new VectorSource();
    const { groups } = importMap(loaded, source, 'metric', null);
    return storage.save(exportMap(source, 'cloud.laz', 'metric', groups));
}

describe('a file written before 2.0', () => {
    beforeEach(() => vi.mocked(downloadText).mockClear());

    it('is migrated when read and left as it is on disk', async () => {
        const { dataset, state } = memoryDataset(JSON.stringify(mixedFile()));
        const before = state.content;
        const mapView = await storageFor(dataset, MAP).load();
        const cloudView = await storageFor(dataset, POINT_CLOUD, { pointCloudCrs: cloudCoordinateSystem() }).load();
        expect(dataset.writeObj).not.toHaveBeenCalled();
        expect(state.content).toBe(before);
        expect(mapView.metadata.version).toBe('3.0');
        expect(sectionOf(mapView, MAP).groups).toEqual(GROUPS);
        closeTo(cloudView.features.find(f => f.id === 'a-1').geometry.coordinates, CLOUD.D.geo);
    });

    it('gives each view its own section and features', async () => {
        const { dataset } = memoryDataset(JSON.stringify(mixedFile()));
        const mapView = await storageFor(dataset, MAP).load();
        const cloudView = await storageFor(dataset, POINT_CLOUD).load();
        expect(Object.keys(mapView.metadata.views)).toEqual([MAP]);
        expect(Object.keys(cloudView.metadata.views)).toEqual([POINT_CLOUD]);
        expect(cloudView.metadata.views.pointCloud.pointCloudFile).toBe('cloud.laz');
        expect(mapView.features.every(f => ownerOf(f) === MAP)).toBe(true);
        expect(cloudView.features.every(f => ownerOf(f) === POINT_CLOUD)).toBe(true);
    });

    it('the map saves its groups and shows them again after a reload', async () => {
        const { dataset, file } = memoryDataset(JSON.stringify(mapFile11()));
        const storage = storageFor(dataset, MAP);
        await mapSave(storage, await storage.load());
        expect(file().metadata.views.map.groups).toEqual(GROUPS);
        expect(file().metadata.groups).toBeUndefined();

        const source = new VectorSource();
        const { features, groups } = importMap(await storageFor(dataset, MAP).load(), source, 'metric', null);
        expect(groups).toEqual(GROUPS);
        expect(features).toHaveLength(3);
        expect(features.find(f => f.get('name') === 'Fence line').get('groupId')).toBe('g1');
    });

    it('a map save keeps the 3D viewer\'s features (corrected once) and section; a 3D save keeps the map\'s', async () => {
        const { dataset, file } = memoryDataset(JSON.stringify(mixedFile()));
        const map = storageFor(dataset, MAP);
        const before = await map.load();
        await mapSave(map, before);
        expect(cloudFeaturesOf(file())).toHaveLength(4);
        closeTo(cloudFeaturesOf(file()).find(f => f.id === 'a-1').geometry.coordinates, CLOUD.D.geo);
        expect(file().metadata.views.pointCloud.pointCloudFile).toBe('cloud.laz');
        expect(file().metadata.views.pointCloud.coordinateSystem).toEqual(cloudCoordinateSystem());

        const mapFeaturesBefore = file().features.filter(f => ownerOf(f) === MAP);
        await storageFor(dataset, POINT_CLOUD, { pointCloudCrs: cloudCoordinateSystem() }).save(exportCloud(cloudViewer(), 'cloud.laz', cloudCoordinateSystem()));
        expect(file().features.filter(f => ownerOf(f) === MAP)).toEqual(mapFeaturesBefore);
        expect(file().metadata.views.map.groups).toEqual(GROUPS);
    });

    it('map save, 3D save, then a third save changes nothing', async () => {
        const { dataset, file } = memoryDataset(JSON.stringify(mixedFile()));
        const map = storageFor(dataset, MAP);
        await mapSave(map, await map.load());
        const cloud = storageFor(dataset, POINT_CLOUD, { pointCloudCrs: cloudCoordinateSystem() });
        await cloud.save(exportCloud(cloudViewer(), 'cloud.laz', cloudCoordinateSystem()));
        const second = file();
        expect(second.metadata.version).toBe('3.0');
        expect(second.features.filter(f => ownerOf(f) === MAP)).toHaveLength(3);
        expect(cloudFeaturesOf(second).map(f => f.id).sort()).toEqual(['a-1', 'm-area', 'm-dist']);
        const dist = cloudFeaturesOf(second).find(f => f.id === 'm-dist').geometry.coordinates;
        closeTo(dist[0], CLOUD.A.geo);
        closeTo(dist[1], CLOUD.B.geo);
        expect(sectionOf(second, MAP).groups).toEqual(GROUPS);

        await mapSave(map, await map.load());
        expect(normalized(file())).toEqual(normalized(second));
        // and a fourth, from the 3D viewer
        await cloud.save(exportCloud(cloudViewer(), 'cloud.laz', cloudCoordinateSystem()));
        expect(normalized(file())).toEqual(normalized(second));
    });

    it('an older Hub saving over a 2.0 file: the next read takes its groups and works out the 3D geometry again', async () => {
        const { dataset, file, state } = memoryDataset(JSON.stringify(mixedFile()));
        const map = storageFor(dataset, MAP);
        await mapSave(map, await map.load());
        // The older Hub's map save: the metadata it does not know stays, it sets 1.1 and writes the groups at the top
        const current = file();
        const groups = [{ id: 'g2', name: 'Roads' }];
        const stale = current.features.map(f => (f.id === 'a-1' ? { ...f, geometry: { type: 'Point', coordinates: [500583, 4504507, 1] } } : f));
        state.content = JSON.stringify({ ...current, metadata: { ...current.metadata, version: '1.1', groups }, features: stale });

        expect(sectionOf(await storageFor(dataset, MAP).load(), MAP).groups).toEqual(groups);
        const cloudView = await storageFor(dataset, POINT_CLOUD).load();
        closeTo(cloudView.features.find(f => f.id === 'a-1').geometry.coordinates, CLOUD.D.geo);
        // The next save of the map writes 2.0 again, with the groups
        await mapSave(storageFor(dataset, MAP), await storageFor(dataset, MAP).load());
        expect(file().metadata.version).toBe('3.0');
        expect(file().metadata.groups).toBeUndefined();
        expect(file().metadata.views.map.groups).toEqual(groups);
    });

    it('a 3D save over a file with no point cloud features yet writes the cloud\'s section and corrected geometry', async () => {
        const { dataset, file } = memoryDataset(JSON.stringify(mapFile11()));
        await storageFor(dataset, POINT_CLOUD).save(exportCloud(cloudViewer(), 'cloud.laz', cloudCoordinateSystem(UTM_18N_WKT)));
        expect(file().features).toHaveLength(6);
        expect(file().metadata.views.map.groups).toEqual(GROUPS);
        expect(file().crs.properties.name).toBe('EPSG:4326');
    });

    it('a point cloud file with no SRS has no crs member after a save', async () => {
        const { dataset, file } = memoryDataset(JSON.stringify(pointCloudFile10({ srs: null })));
        await storageFor(dataset, POINT_CLOUD).save(exportCloud(cloudViewer(), 'cloud.laz', cloudCoordinateSystem(null)));
        expect('crs' in file()).toBe(false);
        expect(JSON.stringify(file())).not.toContain('EPSG:4326');
    });
});

describe('a save after a read that failed or is not over', () => {
    const FILE = collection([feature('length', 'l1')]);
    const failing = () => {
        const { dataset, state } = memoryDataset(JSON.stringify(FILE));
        const read = dataset.getFileContents;
        dataset.getFileContents = vi.fn()
            .mockRejectedValueOnce(Object.assign(new Error('Server Error'), { status: 500 }))
            .mockImplementation(read);
        return { dataset, state, storage: storageFor(dataset, MAP) };
    };
    beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });

    it('throws and writes nothing after a load that failed', async () => {
        const { dataset, state, storage } = failing();
        await expect(storage.load()).rejects.toThrow();
        expect(storage.loadState).toBe('failed');

        await expect(storage.save(collection([feature('length', 'l9')]))).rejects.toBeInstanceOf(MeasurementNotLoadedError);

        expect(dataset.writeObj).not.toHaveBeenCalled();
        expect(dataset.deleteObj).not.toHaveBeenCalled();
        expect(state.content).toBe(JSON.stringify(FILE));
    });

    it('saves once a load succeeds, with the measurements of the file kept next to the new ones', async () => {
        const { storage, state } = failing();
        await expect(storage.load()).rejects.toThrow();
        await storage.load();
        expect(storage.loadState).toBe('loaded');

        await storage.save(collection([feature('length', 'l1'), feature('length', 'l9')]));

        expect(ids(JSON.parse(state.content))).toEqual(['l1', 'l9']);
    });

    it('throws while the load is in flight, and the load that ends last decides the state', async () => {
        const { dataset, storage } = failing();
        let release;
        dataset.getFileContents = vi.fn(() => new Promise(resolve => { release = () => resolve(JSON.stringify(FILE)); }));
        const loading = storage.load();
        expect(storage.loadState).toBe('pending');

        await expect(storage.save(collection([]))).rejects.toBeInstanceOf(MeasurementNotLoadedError);
        release();
        await loading;

        expect(storage.loadState).toBe('loaded');
        expect(storage.saveRefusal).toBeNull();
    });

    it('does not refuse a delete: the user chose to lose the measurements, and the file is read by it', async () => {
        const { dataset, storage } = failing();
        await expect(storage.load()).rejects.toThrow();

        const result = await storage.deleteSaved();

        expect(result.deleted).toBe(true);
        expect(dataset.deleteObj).toHaveBeenCalled();
        expect(storage.loadState).toBe('loaded');
    });

    it('a view that has not read the file yet is not refused (only a read that went wrong is)', async () => {
        const { storage } = failing();
        expect(storage.loadState).toBe('idle');
        expect(storage.saveRefusal).toBeNull();
    });
});

describe('the message of a refused write', () => {
    beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });

    it('says what failed once, then the reason of the server (the views show it as it is)', async () => {
        const { dataset } = memoryDataset(JSON.stringify(mapFile11()));
        dataset.writeObj.mockRejectedValue(new Error('Your permission level (Read Only) does not allow this'));
        const storage = storageFor(dataset, MAP);
        await expect(storage.save(collection([feature('length', 'l9')])))
            .rejects.toThrow(new Error('Failed to save measurements: Your permission level (Read Only) does not allow this'));
        dataset.deleteObj.mockRejectedValue(new Error('Your permission level (Read Only) does not allow this'));
        await expect(storage.deleteSaved())
            .rejects.toThrow(new Error('Failed to delete measurements: Your permission level (Read Only) does not allow this'));
    });
});

describe('a file that cannot be read is not replaced', () => {
    const cases = {
        'text that is not JSON': '{"type": "FeatureCollection", "features": [',
        'JSON that is not a collection': JSON.stringify({ hello: 'world' }),
        'a file of another application': JSON.stringify({ ...mapFile11(), metadata: { ...mapFile11().metadata, application: 'QGIS' } }),
        'a file of a newer format': JSON.stringify({ ...mapFile11(), metadata: { ...mapFile11().metadata, version: '9.0' } }),
        'a read that failed': Object.assign(new Error('Network down'), { status: 500 })
    };
    beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
    for (const [label, content] of Object.entries(cases)) {
        it(`${label}: save and delete throw, nothing is written or removed`, async () => {
            const { dataset, state } = memoryDataset(content);
            const storage = storageFor(dataset, MAP);
            await expect(storage.save(collection([feature('length', 'l9')]))).rejects.toThrow(/Failed to save measurements/);
            await expect(storage.deleteSaved()).rejects.toThrow(/Failed to delete measurements/);
            await expect(storage.load()).rejects.toThrow();
            expect(dataset.writeObj).not.toHaveBeenCalled();
            expect(dataset.deleteObj).not.toHaveBeenCalled();
            expect(state.content).toBe(content);
        });
    }

    it('a missing or empty file is a new file', async () => {
        const missing = memoryDataset(undefined);
        await storageFor(missing.dataset, MAP).save(collection([feature('length', 'l1')]));
        expect(ids(missing.file())).toEqual(['l1']);
        expect(missing.file().metadata.createdAt).toBe(missing.file().metadata.modifiedAt);
        const empty = memoryDataset('  ');
        await storageFor(empty.dataset, MAP).save(collection([feature('length', 'l1')]));
        expect(ids(empty.file())).toEqual(['l1']);
    });
});

describe('a 3D file the 2D map saves first, with no CRS for the cloud in it (the map does not know it)', () => {
    // The 3D viewer's old file that does not say the cloud's CRS: its geometry is the old, wrong one
    const oldFileWithoutCrs = () => {
        const file = mixedFile();
        delete file.metadata.coordinateSystem;
        return file;
    };

    it('the map keeps the 3D features as they were; the 3D viewer\'s read corrects them; a third save changes nothing', async () => {
        const old = oldFileWithoutCrs();
        const { dataset, file, state } = memoryDataset(JSON.stringify(old));
        const map = storageFor(dataset, MAP);
        await mapSave(map, await map.load());

        const first = file();
        expect(first.metadata.version).toBe('3.0');
        expect(withoutNumbers(cloudFeaturesOf(first))).toEqual(cloudFeaturesOf(old));
        expect(first.metadata.views.pointCloud).toEqual({ pointCloudFile: 'cloud.laz', legacyGeometry: true });
        expect('crs' in first).toBe(false);
        // Another map save leaves the 3D features to the 3D viewer
        await mapSave(map, await map.load());
        expect(normalized(file())).toEqual(normalized(first));

        // The 3D viewer reads it with the SRS of its cloud: corrected, and nothing written
        const writes = state.writes;
        const cloud = storageFor(dataset, POINT_CLOUD, { pointCloudCrs: UTM_18N_WKT });
        const loaded = await cloud.load();
        expect(state.writes).toBe(writes);
        const dist = loaded.features.find(f => f.id === 'm-dist').geometry.coordinates;
        closeTo(dist[0], CLOUD.A.geo);
        closeTo(dist[1], CLOUD.B.geo);
        closeTo(loaded.features.find(f => f.id === 'a-1').geometry.coordinates, CLOUD.D.geo);
        expect(loaded.metadata.views.pointCloud).toEqual({ pointCloudFile: 'cloud.laz', coordinateSystem: { srs: UTM_18N_WKT } });

        // Its save writes the corrected geometry; a third save (the map's) changes nothing
        await cloud.save(exportCloud(cloudViewer(), 'cloud.laz', cloudCoordinateSystem()));
        const second = file();
        expect(second.metadata.views.pointCloud.legacyGeometry).toBeUndefined();
        expect(second.crs.properties.name).toBe('EPSG:4326');
        closeTo(cloudFeaturesOf(second).find(f => f.id === 'a-1').geometry.coordinates, CLOUD.D.geo);
        expect(sectionOf(second, MAP).groups).toEqual(GROUPS);
        await mapSave(map, await map.load());
        expect(normalized(file())).toEqual(normalized(second));
    });

    it('a map save after the 3D viewer\'s read (no 3D save) keeps the mark: the 3D viewer still corrects it', async () => {
        const { dataset, file } = memoryDataset(JSON.stringify(oldFileWithoutCrs()));
        const map = storageFor(dataset, MAP);
        await mapSave(map, await map.load());
        await storageFor(dataset, POINT_CLOUD, { pointCloudCrs: UTM_18N_WKT }).load();
        await mapSave(map, await map.load());
        expect(file().metadata.views.pointCloud.legacyGeometry).toBe(true);
        const loaded = await storageFor(dataset, POINT_CLOUD, { pointCloudCrs: cloudCoordinateSystem() }).load();
        closeTo(loaded.features.find(f => f.id === 'a-1').geometry.coordinates, CLOUD.D.geo);
    });
});

// ---------------------------------------------------------------------------------------------
// The dataset of the Registry client, on a fetch that answers as the Registry does
// ---------------------------------------------------------------------------------------------

const problem = (status, title, detail) => new Response(
    JSON.stringify({ type: 'https://tools.ietf.org/html/rfc9110', title, status, detail }),
    { status, headers: { 'Content-Type': 'application/problem+json' } });

/**
 * A dataset of the real client (Registry -> Organization -> Dataset -> http client) whose file is
 * `content` (null: not there, the Registry's 404 for a path that has no entry; a Response: that answer).
 */
function registryDataset(content, level = 2) {
    const state = { content, posts: [], deletes: 0 };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init = {}) => {
        const method = (init.method || 'GET').toUpperCase();
        const path = new URL(String(url)).pathname;
        // The single-file route: GET /orgs/{org}/ds/{ds}/download/{path}?inline=1
        if (method === 'GET' && path.includes('/download/')) {
            if (state.content instanceof Response) return state.content.clone();
            if (state.content === null) return problem(404, 'Not Found', "Cannot find 'cloud_measurements.geojson'");
            return new Response(state.content, { status: 200, headers: { 'Content-Type': 'application/geo+json' } });
        }
        // The permissions of the user in the dataset, read when the last measurement goes and the file would be removed
        if (method === 'GET' && path.endsWith('/ds/ds')) {
            return new Response(JSON.stringify([{ properties: { permissions: permissionsOfLevel(level) } }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (method === 'POST' && path.endsWith('/obj')) {
            const text = await init.body.get('file').text();
            state.posts.push({ overwrite: init.body.get('overwrite'), text });
            state.content = text;
            return new Response(JSON.stringify({ path: init.body.get('path') }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (method === 'DELETE' && path.endsWith('/obj')) {
            state.deletes++;
            if (state.content === null) return problem(404, 'Not Found', "Cannot find 'cloud_measurements.geojson'");
            state.content = null;
            return new Response(null, { status: 204 });
        }
        throw new Error(`Unexpected ${method} ${path}`);
    });
    const dataset = new Registry(`http://measurement-storage-${Math.random().toString(36).slice(2)}.test`).Organization('org').Dataset('ds');
    return { dataset, state, file: () => JSON.parse(state.content) };
}

describe('with the Registry client: a missing file is the client\'s 404, and the first save makes the file', () => {
    afterEach(() => vi.restoreAllMocks());

    it('the client raises an ApiError with status 404 for a file that is not there', async () => {
        const { dataset } = registryDataset(null);
        const error = await dataset.getFileContents('cloud_measurements.geojson').catch(e => e);
        expect(error).toBeInstanceOf(ApiError);
        expect(error.status).toBe(404);
        // The 404 carries the Registry's own text now; callers test the status
        expect(error.message).toBe("Cannot find 'cloud_measurements.geojson'");
    });

    it('the first save of the map writes a new 3.0 file; load before it is nothing', async () => {
        const { dataset, state, file } = registryDataset(null);
        const storage = storageFor(dataset, MAP);
        expect(await storage.load()).toBeNull();
        const result = await storage.save(collection([feature('length', 'l1')]));
        expect(result).toMatchObject({ count: 1, deleted: false });
        expect(state.posts).toHaveLength(1);
        expect(state.posts[0].overwrite).toBe('true');
        expect(file().metadata).toMatchObject({ version: '3.0', application: 'DroneDB Registry' });
        expect(ids(file())).toEqual(['l1']);
    });

    it('the first save of a stockpile writes it to a new file', async () => {
        const { dataset, file } = registryDataset(null);
        const pile = buildStockpileFeature({ type: 'Polygon', coordinates: [[[9, 45], [9.001, 45], [9.001, 45.001], [9, 45]]] },
            { id: 's1', title: 'North pile', netVolume: 8097.19, materialDensity: 1.68 });
        await storageFor(dataset, MAP).save(collection([pile]));
        expect(ids(file())).toEqual(['s1']);
        expect(file().features[0].properties).toMatchObject({ measurementType: 'stockpile', netVolume: 8097.19 });
    });

    it('the first save of the 3D viewer writes a new file', async () => {
        const { dataset, file } = registryDataset(null);
        await storageFor(dataset, POINT_CLOUD, { pointCloudCrs: UTM_18N_WKT }).save(exportCloud(cloudViewer(), 'cloud.laz', cloudCoordinateSystem()));
        expect(cloudFeaturesOf(file()).map(f => f.id).sort()).toEqual(['a-1', 'm-area', 'm-dist']);
    });

    it('an empty file (a 200 with no body) is a new file', async () => {
        const { dataset, file } = registryDataset('');
        await storageFor(dataset, MAP).save(collection([feature('length', 'l1')]));
        expect(ids(file())).toEqual(['l1']);
    });

    it('an empty save at Read/Write over a file sends a write of the file with no measurements, and no DELETE', async () => {
        const { dataset, state } = registryDataset(JSON.stringify(collection([feature('point', 'p1')])), 1);
        const result = await storageFor(dataset, MAP).save(collection([]));
        expect(result).toMatchObject({ deleted: false, emptied: true });
        expect(state.deletes).toBe(0);
        expect(state.posts).toHaveLength(1);
        expect(ids(JSON.parse(state.content))).toEqual([]);
    });

    it('an empty save at Read/Write with no file sends no DELETE and no write', async () => {
        const { dataset, state } = registryDataset(null, 1);
        const result = await storageFor(dataset, MAP).save(collection([]));
        expect(result.deleted).toBe(true);
        expect(state.deletes).toBe(0);
        expect(state.posts).toHaveLength(0);
    });

    it('an empty save with no file: the delete\'s 404 is not an error', async () => {
        const { dataset, state } = registryDataset(null);
        const result = await storageFor(dataset, MAP).save(collection([]));
        expect(result.deleted).toBe(true);
        expect(state.deletes).toBe(1);
        expect(state.posts).toHaveLength(0);
    });

    it.each([
        ['a server error', () => problem(500, 'Internal Server Error', 'boom')],
        ['no access', () => problem(403, 'Forbidden', 'No access')],
        ['a bad request that says "not found" in its text', () => problem(400, 'Bad Request', 'Path not found in the index')]
    ])('%s is not a missing file: save throws and writes nothing', async (_label, answer) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { dataset, state } = registryDataset(answer());
        await expect(storageFor(dataset, MAP).save(collection([feature('length', 'l1')]))).rejects.toThrow(/Failed to save measurements/);
        await expect(storageFor(dataset, MAP).load()).rejects.toThrow();
        expect(state.posts).toHaveLength(0);
        expect(state.deletes).toBe(0);
    });

    it('a network failure (the client\'s status 0) is not a missing file', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { dataset, state } = registryDataset(null);
        vi.mocked(globalThis.fetch).mockImplementationOnce(async () => { throw new TypeError('Failed to fetch'); });
        await expect(storageFor(dataset, MAP).save(collection([feature('length', 'l1')]))).rejects.toThrow(/Network error/);
        expect(state.posts).toHaveLength(0);
    });
});

describe('MeasurementStorage.exportToFile', () => {
    it('downloads the 3.0 document of the view: version, application, its section and its groups', () => {
        const source = new VectorSource();
        const { storage } = storageWith([feature('length', 'l1')]);
        importMap(mapFile11(), source, 'metric', null);
        storage.exportToFile(exportMap(source, 'cloud.laz', 'metric', GROUPS), 'm.geojson');
        const [text, name] = vi.mocked(downloadText).mock.calls.at(-1);
        const doc = JSON.parse(text);
        expect(name).toBe('m.geojson');
        expect(doc.metadata).toMatchObject({ version: '3.0', application: 'DroneDB Registry' });
        expect(doc.metadata.views.map.groups).toEqual(GROUPS);
        expect(doc.metadata.groups).toBeUndefined();
    });
});

describe('MeasurementStorage.annotationSchema', () => {
    const schema = { categories: [{ id: 'c', name: 'C', colour: '#000000' }], severities: [], statuses: [{ id: 's', name: 'S', closed: false }] };
    const datasetWith = getRequest => ({ registry: { getRequest }, baseApi: '/orgs/o/ds/d' });

    it('is the schema of the dataset\'s organization, read once', async () => {
        const getRequest = vi.fn(async () => ({ templates: [], schema }));
        const storage = new MeasurementStorage(datasetWith(getRequest), { path: 'a.laz' });
        expect(await storage.annotationSchema()).toBe(schema);
        expect(await storage.annotationSchema()).toBe(schema);
        expect(getRequest).toHaveBeenCalledTimes(1);
        expect(getRequest).toHaveBeenCalledWith('/orgs/o/ds/d/report-settings');
    });

    it('is the default schema when it cannot be read: the form has choices', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const storage = new MeasurementStorage(datasetWith(vi.fn(async () => { throw new Error('offline'); })), { path: 'a.laz' });
            const result = await storage.annotationSchema();
            expect(result.categories.map(c => c.id)).toContain('defect');
            expect(result.statuses.map(c => c.id)).toEqual(['open', 'in-progress', 'resolved']);
        } finally {
            warn.mockRestore();
        }
    });
});

describe('copyMeasurements', () => {
    /** A dataset of two files, by path: `files[path]` is a document, or none (404). */
    function datasetOf(files) {
        return {
            info: infoAt(),
            getFileContents: vi.fn(async path => {
                if (!files[path]) throw Object.assign(new Error('Not found'), { status: 404 });
                return JSON.stringify(files[path]);
            }),
            writeObj: vi.fn(async () => {}),
            deleteObj: vi.fn(async () => {})
        };
    }
    const FOLDER = { path: 'odm/measurements.geojson' };
    const ORTHO = { path: 'odm/ortho.tif' };
    const written = async dataset => JSON.parse(await dataset.writeObj.mock.calls[0][1].text());
    const refs = doc => Object.fromEntries(doc.features.map(f => [f.properties.id, f.properties.ref]));

    it('writes the map measurements of a file into the file of another entry, with their groups, and leaves the 3D ones', async () => {
        const dataset = datasetOf({
            'odm/measurements.geojson': collection([feature('point', 'a', { ref: '1' }), feature('area', 'b', { ref: '2' }), cloud('distance', 'c')],
                { version: '3.0', lastRef: 3, views: { map: { groups: [{ id: 'g1', name: 'Piles' }] } } })
        });
        expect(await copyMeasurements(dataset, FOLDER, ORTHO)).toBe(2);
        expect(dataset.writeObj.mock.calls[0][0]).toBe('odm/ortho_measurements.geojson');
        const doc = await written(dataset);
        expect(refs(doc)).toEqual({ a: '1', b: '2' });
        expect(sectionOf(doc, MAP).groups).toEqual([{ id: 'g1', name: 'Piles' }]);
    });

    it('keeps what the target holds, replaces a measurement of the same id, gives a copied one whose ref is taken the next ref, and keeps both groups', async () => {
        const dataset = datasetOf({
            'odm/measurements.geojson': collection([feature('point', 'a', { ref: '1', name: 'new' }), feature('point', 'b', { ref: '2' })],
                { version: '3.0', lastRef: 2, views: { map: { groups: [{ id: 'g1', name: 'Piles' }] } } }),
            'odm/ortho_measurements.geojson': collection([feature('point', 'a', { ref: '1', name: 'old' }), feature('length', 'x', { ref: '2' }), cloud('point', 'p')],
                { version: '3.0', lastRef: 2, views: { map: { groups: [{ id: 'g2', name: 'Cracks' }] } } })
        });
        expect(await copyMeasurements(dataset, FOLDER, ORTHO)).toBe(2);
        const doc = await written(dataset);
        expect(doc.features.find(f => f.properties.id === 'a').properties.name).toBe('new');
        expect(refs(doc)).toMatchObject({ a: '1', x: '2', b: '3' });
        expect(doc.features.some(f => f.properties.id === 'p')).toBe(true);
        expect(sectionOf(doc, MAP).groups.map(g => g.id)).toEqual(['g2', 'g1']);
    });

    it('writes nothing when the file has no map measurement', async () => {
        const dataset = datasetOf({ 'odm/measurements.geojson': collection([cloud('point', 'p')], { version: '3.0' }) });
        expect(await copyMeasurements(dataset, FOLDER, ORTHO)).toBe(0);
        expect(dataset.writeObj).not.toHaveBeenCalled();
    });
});

describe('a save keeps what another session saved after this view read the file', () => {
    // A feature with a place, as both views write them; the 3D viewer's carry their local coordinates
    const line = (id, extra) => feature('length', id, extra);

    it('the map keeps the measurement another session added since its read, and says how many it kept', async () => {
        const { dataset, state, file } = memoryDataset(JSON.stringify(collection([line('l1'), line('l2')])));
        const storage = storageFor(dataset, MAP);
        const loaded = await storage.load();
        expect(ids(loaded)).toEqual(['l1', 'l2']);
        // Another session saves l3 before this one saves
        state.content = JSON.stringify(collection([line('l1'), line('l2'), line('l3')]));

        const result = await storage.save(collection([line('l1'), line('l2'), line('l4')]));

        expect(ids(file()).sort()).toEqual(['l1', 'l2', 'l3', 'l4']);
        expect(result.keptFromOthers).toBe(1);
        expect(result.count).toBe(4);
    });

    it('still deletes what this view loaded and deleted, and keeps the other session\'s on the saves after', async () => {
        const { dataset, state, file } = memoryDataset(JSON.stringify(collection([line('l1'), line('l2')])));
        const storage = storageFor(dataset, MAP);
        await storage.load();
        state.content = JSON.stringify(collection([line('l1'), line('l2'), line('l3')]));

        await storage.save(collection([line('l1')]));
        expect(ids(file()).sort()).toEqual(['l1', 'l3']);

        // The measurement kept was never on this view's map: the next save keeps it again
        await storage.save(collection([line('l1'), line('l5')]));
        expect(ids(file()).sort()).toEqual(['l1', 'l3', 'l5']);
    });

    it('the 3D viewer keeps the measure another session saved, and its own measures follow what it shows', async () => {
        const { dataset, state, file } = memoryDataset(JSON.stringify(collection([cloud('distance', 'd1'), cloud('height', 'h1')])));
        const storage = storageFor(dataset, POINT_CLOUD);
        await storage.load();
        state.content = JSON.stringify(collection([cloud('distance', 'd1'), cloud('height', 'h1'), cloud('distance', 'd2'), line('m1')]));

        await storage.save(collection([cloud('distance', 'd1')]));

        // h1 was deleted here; d2 is another session's and kept; the map's m1 is untouched
        expect(ids(file()).sort()).toEqual(['d1', 'd2', 'm1']);
    });

    it('a file that was not there at the read is not this view\'s: what a session made meanwhile is kept', async () => {
        const { dataset, state, file } = memoryDataset();
        const storage = storageFor(dataset, MAP);
        expect(await storage.load()).toBeNull();
        state.content = JSON.stringify(collection([line('x1')]));

        await storage.save(collection([line('l1')]));

        expect(ids(file()).sort()).toEqual(['l1', 'x1']);
    });

    it('Delete saved removes all the view\'s measurements, the ones it never read too', async () => {
        const { dataset, state } = memoryDataset(JSON.stringify(collection([line('l1')])));
        const storage = storageFor(dataset, MAP);
        await storage.load();
        state.content = JSON.stringify(collection([line('l1'), line('l3')]));

        const result = await storage.deleteSaved();

        expect(result.deleted).toBe(true);
        expect(state.content).toBeNull();
    });

    it('a view that has not read the file writes what it shows, as before', async () => {
        const { dataset, file } = memoryDataset(JSON.stringify(collection([line('l1'), line('l2')])));
        await storageFor(dataset, MAP).save(collection([line('l9')]));
        expect(ids(file())).toEqual(['l9']);
    });
});


// ---------------------------------------------------------------------------------------------
// The third view: the 3D viewer of models and 3D Tiles sets
// ---------------------------------------------------------------------------------------------

describe('the 3D viewer of models in a file the other views write too', () => {
    // What it writes: a frame with every feature, and no local coordinates
    const model = (measurementType, id, frame = 'wgs84') => feature(measurementType, id, { frame });
    const mixed = () => [feature('length', 'l1'), feature('point', 'p1'), cloud('point', 'c1'), cloud('distance', 'c2'),
        model('distance', 'm1'), model('area', 'm2', 'local')];

    it('each view loads its own measurements only', async () => {
        expect(ids(await storageWith(mixed(), MAP).storage.load())).toEqual(['l1', 'p1']);
        expect(ids(await storageWith(mixed(), POINT_CLOUD).storage.load())).toEqual(['c1', 'c2']);
        expect(ids(await storageWith(mixed(), MODEL).storage.load())).toEqual(['m1', 'm2']);
    });

    it('is null when the file has no measurement of the 3D viewer of models', async () => {
        expect(await storageWith([feature('length', 'l1'), cloud('distance', 'c2')], MODEL).storage.load()).toBeNull();
    });

    it.each([
        [MAP, ['l1', 'p1'], () => [feature('point', 'new')]],
        [POINT_CLOUD, ['c1', 'c2'], () => [cloud('height', 'new')]],
        [MODEL, ['m1', 'm2'], () => [model('point', 'new')]]
    ])('a save of the %s view replaces its measurements and nothing else: the features and sections of the others stay as they were', async (owner, replaced, replacement) => {
        const sections = { map: { groups: [{ id: 'g1', name: 'Fence' }] }, pointCloud: { pointCloudFile: 'cloud.laz' }, model: { modelFile: 'model.obj' } };
        const { storage, written } = storageWith(mixed(), owner, { views: sections });
        await storage.load();
        await storage.save(withSection(replacement(), owner, sections[owner]));
        const file = await written();
        const before = mixed().filter(f => !replaced.includes(f.properties.id));
        // What stays is the same, feature by feature (the first save gives the refs); what is new is the view's
        const byId = list => Object.fromEntries(list.map(f => [f.properties.id, { ...f, properties: omit(f.properties, ['ref']) }]));
        expect(byId(file.features.filter(f => f.properties.id !== 'new'))).toEqual(byId(before));
        expect(ids(file)).toContain('new');
        // (a cloud with no CRS known is marked by the migration of the file, whoever saves)
        expect(file.metadata.views).toMatchObject(sections);
        expect(file.metadata.views.map).toEqual(sections.map);
        expect(file.metadata.views.model).toEqual(sections.model);
    });

    it('a view that removes its measurements leaves the others and its message names them', async () => {
        const { storage, dataset } = storageWith(mixed(), MODEL);
        await storage.load();
        const result = await storage.deleteSaved();
        const file = JSON.parse(await dataset.writeObj.mock.calls[0][1].text());
        expect(ids(file)).toEqual(['l1', 'p1', 'c1', 'c2']);
        expect(result.otherOwners.sort()).toEqual([MAP, POINT_CLOUD].sort());
        expect(saveResultMessage(result)).toBe('Removed the 3D model measurements from "cloud_measurements.geojson" (the 2D map and 3D viewer ones stay)');
    });

    it('a document with a feature in the model\'s own frame has no crs member, and one in WGS84 only has it', async () => {
        const local = storageWith([], MODEL);
        await local.storage.save(collection([model('point', 'm1', MODEL_FRAME.LOCAL)]));
        expect((await local.written()).crs).toBeUndefined();
        const wgs84 = storageWith([], MODEL);
        await wgs84.storage.save(collection([model('point', 'm1', MODEL_FRAME.WGS84)]));
        expect((await wgs84.written()).crs).toEqual({ type: 'name', properties: { name: 'EPSG:4326' } });
    });

    it('refuses a save while saved measurements are not shown, and says "this model"', async () => {
        const { storage, dataset } = storageWith(mixed(), MODEL);
        await storage.load();
        storage.keepUnplaced(['m1', 'm2']);
        const refusal = storage.saveRefusal;
        expect(refusal).toBeInstanceOf(MeasurementNotPlacedError);
        expect(refusal.message).toContain('2 saved measurements cannot be placed in this model');
        await expect(storage.save(collection([model('point', 'x')]))).rejects.toMatchObject({ name: 'MeasurementNotPlacedError', count: 2, message: refusal.message });
        expect(dataset.writeObj).not.toHaveBeenCalled();
    });

    it('keeps saying "this point cloud" for the point-cloud viewer', () => {
        expect(new MeasurementNotPlacedError(1).message).toContain('1 saved measurement cannot be placed in this point cloud');
        const { storage } = storageWith([], POINT_CLOUD);
        storage.keepUnplaced(['p1']);
        expect(storage.saveRefusal.message).toContain('in this point cloud');
    });
});
