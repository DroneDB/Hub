/**
 * The format of the measurements file: files of the writers before 2.0 (fixtures in the shapes the old
 * map, 3D viewer and stockpile code wrote) are migrated on read, never on disk; a write keeps what
 * the other view has in the file.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
    read, write, writeNumbered, parse, sectionOf, ownerOf, VIEW, FORMAT_VERSION, APPLICATION_ID, MeasurementFileError, LEGACY_GEOMETRY,
    isFeatureGeoreferenced, isPointCloudGeoreferenced, savedPositions
} from './measurementFormat';
import {
    mapFile10, mapFile11, pointCloudFile10, pointCloudFile11, pointCloudFileNoSrs, mixedFile,
    legacyStockpileFile, orthophotoStockpileFile, cloudCoordinateSystem, CLOUD, GROUPS, CREATED, MODIFIED, UTM_18N_WKT
} from './measurementFormat.fixtures';
import { WGS84_WKT, UTM_33N_WKT } from './crs.fixtures';

afterEach(() => vi.useRealTimers());

// The features of a file as they were written, without the id that a read gives to a feature that has none
const withoutIds = features => features.map(f => {
    const { id, ...properties } = f.properties;
    return { ...f, properties: id && !/^[0-9a-f]{64}(-\d+)?$/.test(id) ? f.properties : properties };
});
const byId = (doc, id) => doc.features.find(f => f.id === id || (f.properties && f.properties.id === id));
const normalized = doc => ({
    ...doc,
    metadata: { ...doc.metadata, modifiedAt: undefined },
    features: [...doc.features].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
});
// 1e-7 degree is about 1 cm
const expectClose = (actual, expected) => {
    expect(actual).toHaveLength(expected.length);
    expect(Math.abs(actual[0] - expected[0])).toBeLessThan(1e-7);
    expect(Math.abs(actual[1] - expected[1])).toBeLessThan(1e-7);
    expect(actual[2]).toBeCloseTo(expected[2], 6);
};

describe('read: the 2D map\'s files', () => {
    it('1.0 becomes 2.0 with the map\'s own metadata in its section', () => {
        const file = mapFile10();
        const doc = read(file);
        expect(doc.metadata).toMatchObject({ version: FORMAT_VERSION, application: APPLICATION_ID, createdAt: CREATED, modifiedAt: MODIFIED });
        expect(doc.metadata.views).toEqual({ map: { orthophotoFile: 'ortho.tif', unitPreference: 'metric' } });
        expect(doc.metadata.orthophotoFile).toBeUndefined();
        expect(doc.crs.properties.name).toBe('EPSG:4326');
        expect(withoutIds(doc.features)).toEqual(file.features);
    });

    it('1.1: the groups move into the map\'s section', () => {
        const doc = read(mapFile11());
        expect(sectionOf(doc, VIEW.MAP).groups).toEqual(GROUPS);
        expect(doc.metadata.groups).toBeUndefined();
    });

    it('does not change the file it reads', () => {
        const file = mixedFile();
        const before = JSON.stringify(file);
        read(file, { pointCloudCrs: UTM_18N_WKT });
        expect(JSON.stringify(file)).toBe(before);
    });
});

describe('read: the 3D viewer\'s files', () => {
    it('the old file\'s geometry is far from the measured point, over 100 m (the migration has something to correct)', () => {
        const [lon, lat] = byId(pointCloudFile10(), 'a-1').geometry.coordinates;
        expect(Math.abs(lon - CLOUD.D.geo[0])).toBeGreaterThan(0.001);
        expect(Math.abs(lat - CLOUD.D.geo[1])).toBeGreaterThan(0.001);
    });

    it('1.0: the geometry is the measured position in WGS84 (the cloud\'s scale and offset are not applied twice)', () => {
        const doc = read(pointCloudFile10());
        expectClose(byId(doc, 'm-dist').geometry.coordinates[0], CLOUD.A.geo);
        expectClose(byId(doc, 'm-dist').geometry.coordinates[1], CLOUD.B.geo);
        const ring = byId(doc, 'm-area').geometry.coordinates[0];
        expect(ring).toHaveLength(4);
        [CLOUD.A, CLOUD.C, CLOUD.D, CLOUD.A].forEach((p, i) => expectClose(ring[i], p.geo));
        // An angle is its vertex, an annotation its position
        expect(byId(doc, 'm-angle').geometry.type).toBe('Point');
        expectClose(byId(doc, 'm-angle').geometry.coordinates, CLOUD.B.geo);
        expectClose(byId(doc, 'a-1').geometry.coordinates, CLOUD.D.geo);
        expect(doc.crs.properties.name).toBe('EPSG:4326');
        expect(doc.metadata).toMatchObject({ version: FORMAT_VERSION, application: APPLICATION_ID, createdAt: CREATED });
        expect(doc.metadata.views).toEqual({ pointCloud: { pointCloudFile: 'cloud.laz', coordinateSystem: cloudCoordinateSystem() } });
        expect(byId(doc, 'm-dist').properties.localCoordinates).toEqual([CLOUD.A.local, CLOUD.B.local]);
    });

    it('1.1: groups at the top belong to the map, never to the 3D viewer', () => {
        const doc = read(pointCloudFile11());
        expect(sectionOf(doc, VIEW.MAP).groups).toEqual(GROUPS);
        expect(sectionOf(doc, VIEW.POINT_CLOUD).groups).toBeUndefined();
    });

    it('with no SRS the 3D features stay as they were, marked for a later read with a CRS, and the file has no crs (never labelled WGS84)', () => {
        const file = pointCloudFileNoSrs();
        const doc = read(file);
        expect('crs' in doc).toBe(false);
        expect(withoutIds(doc.features)).toEqual(file.features);
        expect(sectionOf(doc, VIEW.POINT_CLOUD)[LEGACY_GEOMETRY]).toBe(true);
        expect(doc.metadata.version).toBe(FORMAT_VERSION);
        expect(JSON.stringify(doc)).not.toContain('EPSG:4326');
    });

    it('an SRS proj4 cannot use is no SRS', () => {
        const file = pointCloudFile10({ srs: 'EPSG:2056' });
        const doc = read(file);
        expect('crs' in doc).toBe(false);
        expect(byId(doc, 'a-1').geometry).toEqual(byId(file, 'a-1').geometry);
        expect(sectionOf(doc, VIEW.POINT_CLOUD)[LEGACY_GEOMETRY]).toBe(true);
    });

    it('the CRS of the point cloud is used when the file states none, and is kept in the file\'s section', () => {
        const doc = read(pointCloudFileNoSrs(), { pointCloudCrs: cloudCoordinateSystem() });
        expectClose(byId(doc, 'a-1').geometry.coordinates, CLOUD.D.geo);
        expect(doc.crs.properties.name).toBe('EPSG:4326');
        expect(sectionOf(doc, VIEW.POINT_CLOUD).coordinateSystem.srs).toBe(UTM_18N_WKT);
        // as a plain SRS too
        expectClose(byId(read(pointCloudFileNoSrs(), { pointCloudCrs: 'EPSG:32618' }), 'a-1').geometry.coordinates, CLOUD.D.geo);
    });

    it('the CRS the file states wins over the point cloud\'s', () => {
        const doc = read(pointCloudFile10(), { pointCloudCrs: 'EPSG:32633' });
        expectClose(byId(doc, 'a-1').geometry.coordinates, CLOUD.D.geo);
    });

    it('never puts the point cloud\'s CRS on coordinates of the CRS the file states, even one proj4 cannot use', () => {
        // The COPC is in UTM now; the file was saved when it was in another CRS
        const unusable = read(pointCloudFile10({ srs: 'EPSG:2056' }), { pointCloudCrs: UTM_18N_WKT });
        expect(sectionOf(unusable, VIEW.POINT_CLOUD).coordinateSystem.srs).toBe('EPSG:2056');
        expect(sectionOf(unusable, VIEW.POINT_CLOUD)[LEGACY_GEOMETRY]).toBe(true);
        expect('crs' in unusable).toBe(false);
        // Coordinates in longitude and latitude stay so: their geometry is worked out with the stated CRS
        const geographic = read(pointCloudFile10({ srs: WGS84_WKT }), { pointCloudCrs: UTM_18N_WKT });
        expect(sectionOf(geographic, VIEW.POINT_CLOUD).coordinateSystem.srs).toBe(WGS84_WKT);
        expectClose(byId(geographic, 'a-1').geometry.coordinates, CLOUD.D.local);
    });

    it('a feature with no local coordinates keeps its geometry', () => {
        const file = pointCloudFile10();
        delete file.features[0].properties.localCoordinates;
        const geometry = JSON.stringify(file.features[0].geometry);
        expect(JSON.stringify(read(file).features[0].geometry)).toBe(geometry);
    });
});

describe('read: mixed files and migration rules', () => {
    it('a file of both views: the map\'s groups and unit, the 3D viewer\'s file and cloud, each in its section', () => {
        const doc = read(mixedFile());
        expect(doc.metadata.views).toEqual({
            map: { orthophotoFile: 'cloud.laz', unitPreference: 'metric', groups: GROUPS },
            pointCloud: { pointCloudFile: 'cloud.laz', coordinateSystem: cloudCoordinateSystem() }
        });
        expectClose(byId(doc, 'a-1').geometry.coordinates, CLOUD.D.geo);
        expect(doc.features.filter(f => ownerOf(f) === VIEW.MAP)).toHaveLength(3);
        expect(doc.features.filter(f => ownerOf(f) === VIEW.POINT_CLOUD)).toHaveLength(4);
    });

    it('is idempotent: migrating what was migrated changes nothing', () => {
        for (const file of [mapFile10(), mapFile11(), pointCloudFile10(), pointCloudFile11(), pointCloudFileNoSrs(), mixedFile()]) {
            const once = read(file);
            expect(read(once)).toEqual(once);
            expect(read(JSON.parse(JSON.stringify(once)))).toEqual(once);
        }
    });

    it('a 2.0 file is not migrated again (its geometry and groups stay)', () => {
        const doc = read(mixedFile());
        doc.features.find(f => f.id === 'a-1').geometry.coordinates = [1, 2, 3];
        expect(read(doc, { pointCloudCrs: UTM_18N_WKT }).features.find(f => f.id === 'a-1').geometry.coordinates).toEqual([1, 2, 3]);
    });

    it('a file with no version is a 1.0 file', () => {
        const file = pointCloudFile10();
        delete file.metadata.version;
        expectClose(byId(read(file), 'a-1').geometry.coordinates, CLOUD.D.geo);
        const noMetadata = { type: 'FeatureCollection', features: mapFile10().features };
        expect(read(noMetadata).metadata).toMatchObject({ version: FORMAT_VERSION, application: APPLICATION_ID });
    });

    it('older Hub saves over a 2.0 file: the groups it writes at the top replace the map\'s, the rest of the views stays', () => {
        const current = write(read(mixedFile()), VIEW.MAP, mapFile11().features, { groups: GROUPS });
        // What an older Hub does: keeps the metadata it does not know (views), sets 1.1 and writes the groups at the top
        const newGroups = [{ id: 'g2', name: 'Roads' }];
        const older = { ...current, metadata: { ...current.metadata, version: '1.1', groups: newGroups } };
        const doc = read(older);
        expect(sectionOf(doc, VIEW.MAP).groups).toEqual(newGroups);
        expect(sectionOf(doc, VIEW.POINT_CLOUD).pointCloudFile).toBe('cloud.laz');
        expect(doc.metadata.groups).toBeUndefined();
        // Without the key (none left) the groups of the 2.0 file stay
        const withoutGroups = { ...older.metadata };
        delete withoutGroups.groups;
        expect(sectionOf(read({ ...older, metadata: withoutGroups }), VIEW.MAP).groups).toEqual(GROUPS);
        // The 3D features it wrote are worked out again from their local coordinates
        const stale = older.features.map(f => (f.id === 'a-1' ? { ...f, geometry: { type: 'Point', coordinates: [500583, 4504507, 1] } } : f));
        expectClose(byId(read({ ...older, features: stale }), 'a-1').geometry.coordinates, CLOUD.D.geo);
    });
});

describe('a pre-2.0 file with 3D features and no CRS, saved first by the 2D map', () => {
    const oldFile = () => {
        const file = mixedFile();
        delete file.metadata.coordinateSystem;
        return file;
    };
    const mapOnly = doc => doc.features.filter(f => ownerOf(f) === VIEW.MAP);
    const cloudOnly = doc => doc.features.filter(f => ownerOf(f) === VIEW.POINT_CLOUD);
    // What a save puts on disk and the next read gets back
    const disk = doc => JSON.parse(JSON.stringify(doc));
    const ctx = { pointCloudCrs: UTM_18N_WKT };

    it('is written as 3.0 with the 3D features as they were; the 3D viewer\'s read corrects them; the third save changes nothing', () => {
        const file = oldFile();
        const mapRead = read(file);
        const first = disk(write(mapRead, VIEW.MAP, mapOnly(mapRead), sectionOf(mapRead, VIEW.MAP)));
        expect(first.metadata.version).toBe(FORMAT_VERSION);
        expect(withoutIds(cloudOnly(first))).toEqual(cloudOnly(file));
        expect(sectionOf(first, VIEW.POINT_CLOUD)).toEqual({ pointCloudFile: 'cloud.laz', [LEGACY_GEOMETRY]: true });
        expect('crs' in first).toBe(false);
        // Read again without a CRS (the map): nothing changes
        expect(read(first)).toEqual(first);

        const cloudRead = read(first, ctx);
        expectClose(byId(cloudRead, 'm-dist').geometry.coordinates[0], CLOUD.A.geo);
        expectClose(byId(cloudRead, 'm-dist').geometry.coordinates[1], CLOUD.B.geo);
        expectClose(byId(cloudRead, 'm-angle').geometry.coordinates, CLOUD.B.geo);
        expectClose(byId(cloudRead, 'a-1').geometry.coordinates, CLOUD.D.geo);
        expect(sectionOf(cloudRead, VIEW.POINT_CLOUD)).toEqual({ pointCloudFile: 'cloud.laz', coordinateSystem: { srs: UTM_18N_WKT } });
        expect(cloudRead.crs.properties.name).toBe('EPSG:4326');
        expect(mapOnly(cloudRead)).toEqual(mapOnly(first));
        // Idempotent: what was corrected is not corrected again
        expect(read(disk(cloudRead), ctx)).toEqual(disk(cloudRead));

        const second = disk(write(cloudRead, VIEW.POINT_CLOUD, cloudOnly(cloudRead), sectionOf(cloudRead, VIEW.POINT_CLOUD)));
        expect(sectionOf(second, VIEW.POINT_CLOUD)[LEGACY_GEOMETRY]).toBeUndefined();
        const again = read(second);
        const third = disk(write(again, VIEW.MAP, mapOnly(again), sectionOf(again, VIEW.MAP)));
        expect(normalized(third)).toEqual(normalized(second));
        expect(sectionOf(third, VIEW.MAP).groups).toEqual(GROUPS);
    });

    it('a 2.0 file without the mark is never worked out again, with or without a CRS', () => {
        const doc = disk(read(mixedFile()));
        expect(read(doc, ctx)).toEqual(doc);
    });
});

describe('read: files of the stockpile panel and of other applications', () => {
    it('accepts the application ids of every writer', () => {
        for (const application of ['DroneDB Registry', 'Registry-Potree', 'Registry-Stockpile', 'Registry-Orthophoto']) {
            const file = mapFile10();
            file.metadata.application = application;
            expect(read(file).metadata.application).toBe(APPLICATION_ID);
        }
    });

    it('reads the legacy stockpile files: kind, polygon and the tagged pile', () => {
        const legacy = read(legacyStockpileFile());
        expect(legacy.metadata).toMatchObject({ kind: 'stockpile', version: FORMAT_VERSION });
        expect(legacy.features).toHaveLength(1);
        const piles = read(orthophotoStockpileFile()).features.filter(f => f.properties.measurementType === 'stockpile');
        expect(piles.map(f => f.properties.id)).toEqual(['s1']);
    });

    it('refuses a file of another application, a file that is not a collection, and a newer format', () => {
        const foreign = mapFile10();
        foreign.metadata.application = 'QGIS';
        expect(() => read(foreign)).toThrow(MeasurementFileError);
        expect(() => read(foreign)).toThrow(/another application/);
        expect(() => read({ type: 'Feature', geometry: null })).toThrow(/not a GeoJSON FeatureCollection/);
        expect(() => read([])).toThrow(MeasurementFileError);
        expect(() => read({ type: 'FeatureCollection', features: [], metadata: { version: '4.0' } })).toThrow(/newer format/);
        try { read(foreign); } catch (e) { expect(e.code).toBe('foreign'); }
    });
});

describe('read: format 3.0', () => {
    const file3 = () => ({
        type: 'FeatureCollection',
        metadata: { version: '3.0', kind: 'measurements', application: 'DroneDB Registry', createdAt: CREATED, modifiedAt: MODIFIED, lastRef: 2, views: {} },
        features: [
            { type: 'Feature', id: 'i1', geometry: { type: 'Point', coordinates: [9.3, 45.3] }, properties: { measurementType: 'point', id: 'i1', ref: '1', createdAt: CREATED, customKey: 5 } },
            { type: 'Feature', id: 'i2', geometry: { type: 'Point', coordinates: [9.4, 45.3] }, properties: { measurementType: 'point', id: 'i2', ref: '2', createdAt: CREATED } }
        ]
    });

    it('is read as it is, with every feature keeping its id, ref and other properties', () => {
        const file = file3();
        const doc = read(file);
        expect(doc.features).toEqual(file.features);
        expect(doc.metadata.version).toBe('3.0');
    });

    it('is refused when it is of a higher major version, and 3.x is read', () => {
        expect(() => read({ ...file3(), metadata: { ...file3().metadata, version: '4.0' } })).toThrow(/newer format/);
        expect(read({ ...file3(), metadata: { ...file3().metadata, version: '3.1' } }).features).toHaveLength(2);
        try { read({ ...file3(), metadata: { ...file3().metadata, version: '4.0' } }); } catch (e) { expect(e.code).toBe('unsupported'); }
    });

    it('is written without the lastRef counter an earlier writer kept (the next ref is worked out from the refs)', () => {
        const existing = read(file3());
        const kept = write(existing, VIEW.MAP, existing.features.slice(0, 1), {});
        expect(kept.metadata).not.toHaveProperty('lastRef');
        expect(write(null, VIEW.MAP, [], {}).metadata).not.toHaveProperty('lastRef');
        expect(writeNumbered(existing, VIEW.MAP, existing.features, {}).document.metadata).not.toHaveProperty('lastRef');
    });
});

describe('parse', () => {
    it('is null for an empty file, reads text and objects, and refuses text that is not JSON', () => {
        expect(parse('')).toBeNull();
        expect(parse('  \n')).toBeNull();
        expect(parse(null)).toBeNull();
        expect(parse(JSON.stringify(mapFile11())).metadata.version).toBe(FORMAT_VERSION);
        expect(parse(mapFile11()).metadata.version).toBe(FORMAT_VERSION);
        expect(() => parse('{"type": "FeatureColl')).toThrow(/not valid JSON/);
    });
});

describe('write', () => {
    it('makes a 3.0 document of the view\'s features and section', () => {
        const doc = write(null, VIEW.MAP, mapFile10().features, { orthophotoFile: 'ortho.tif', unitPreference: 'imperial', groups: GROUPS });
        expect(doc.type).toBe('FeatureCollection');
        expect(doc.metadata).toMatchObject({ version: '3.0', kind: 'measurements', application: 'DroneDB Registry' });
        expect(doc.metadata.createdAt).toBe(doc.metadata.modifiedAt);
        expect(doc.metadata.views).toEqual({ map: { orthophotoFile: 'ortho.tif', unitPreference: 'imperial', groups: GROUPS } });
        expect(doc.metadata.groups).toBeUndefined();
        expect(doc.crs.properties.name).toBe('EPSG:4326');
        expect(doc.features).toHaveLength(3);
    });

    it('keeps createdAt and sets modifiedAt', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-05T08:00:00.000Z'));
        const doc = write(read(mapFile11()), VIEW.MAP, mapFile11().features, { groups: GROUPS });
        expect(doc.metadata.createdAt).toBe(CREATED);
        expect(doc.metadata.modifiedAt).toBe('2026-01-05T08:00:00.000Z');
    });

    it('the map keeps the 3D viewer\'s features and section; the 3D viewer keeps the map\'s', () => {
        const existing = read(mixedFile());
        const mapSave = write(existing, VIEW.MAP, [mapFile10().features[2]], { groups: [] });
        expect(mapSave.features.filter(f => ownerOf(f) === VIEW.MAP)).toHaveLength(1);
        expect(mapSave.features.filter(f => ownerOf(f) === VIEW.POINT_CLOUD)).toEqual(existing.features.filter(f => ownerOf(f) === VIEW.POINT_CLOUD));
        expect(sectionOf(mapSave, VIEW.POINT_CLOUD)).toEqual(sectionOf(existing, VIEW.POINT_CLOUD));
        // Its groups went with the groups it saved
        expect(sectionOf(mapSave, VIEW.MAP).groups).toBeUndefined();

        const cloudSave = write(existing, VIEW.POINT_CLOUD, [byId(existing, 'a-1')], { pointCloudFile: 'cloud.laz', coordinateSystem: cloudCoordinateSystem() });
        expect(cloudSave.features.filter(f => ownerOf(f) === VIEW.MAP)).toEqual(existing.features.filter(f => ownerOf(f) === VIEW.MAP));
        expect(cloudSave.features.filter(f => ownerOf(f) === VIEW.POINT_CLOUD)).toHaveLength(1);
        expect(sectionOf(cloudSave, VIEW.MAP)).toEqual(sectionOf(existing, VIEW.MAP));
    });

    it('a view with no features has no section left', () => {
        const doc = write(read(mixedFile()), VIEW.POINT_CLOUD, [], { pointCloudFile: 'cloud.laz' });
        expect(doc.metadata.views.pointCloud).toBeUndefined();
        expect(doc.metadata.views.map.groups).toEqual(GROUPS);
        expect('crs' in doc).toBe(true);
    });

    it('has a crs member only when every geometry in it is WGS84', () => {
        const noSrs = read(pointCloudFileNoSrs());
        expect('crs' in write(noSrs, VIEW.MAP, [], {})).toBe(false);
        const withSrs = write(null, VIEW.POINT_CLOUD, read(pointCloudFile10()).features, { coordinateSystem: cloudCoordinateSystem() });
        expect(withSrs.crs.properties.name).toBe('EPSG:4326');
        const unreferenced = write(null, VIEW.POINT_CLOUD, read(pointCloudFileNoSrs()).features, { coordinateSystem: cloudCoordinateSystem(null) });
        expect('crs' in unreferenced).toBe(false);
    });

    it('migrates a document that is not 2.0 before writing, so nothing is written in an old shape', () => {
        const doc = write(mapFile11(), VIEW.POINT_CLOUD, [], {});
        expect(doc.metadata.groups).toBeUndefined();
        expect(doc.metadata.views.map.groups).toEqual(GROUPS);
    });

    it('is idempotent: writing what was read gives the same document (modifiedAt apart)', () => {
        const first = write(read(mixedFile()), VIEW.MAP, read(mixedFile()).features.filter(f => ownerOf(f) === VIEW.MAP), { ...sectionOf(read(mixedFile()), VIEW.MAP) });
        const second = write(read(JSON.parse(JSON.stringify(first))), VIEW.MAP, first.features.filter(f => ownerOf(f) === VIEW.MAP), sectionOf(first, VIEW.MAP));
        expect(normalized(second)).toEqual(normalized(first));
    });
});


describe('the 3D viewer of models: its features are marked by their frame', () => {
    const model = (measurementType, id, frame, coordinates = [10, 45, 100]) => ({
        type: 'Feature', geometry: { type: 'Point', coordinates }, properties: { id, measurementType, frame }
    });
    const cloudFeature = id => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [9, 45, 1] }, properties: { id, measurementType: 'distance', localCoordinates: [[1, 2, 3]] } });
    const mapFeature = id => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [9, 45] }, properties: { id, measurementType: 'point' } });

    it('is the owner before the point cloud\'s and the map\'s rules: its distance is not a cloud\'s, its point is not the map\'s', () => {
        expect(VIEW.MODEL).toBe('model');
        expect(ownerOf(model('distance', 'a', 'wgs84'))).toBe(VIEW.MODEL);
        expect(ownerOf(model('point', 'b', 'local'))).toBe(VIEW.MODEL);
        // Even with the local coordinates that make a feature the point cloud's otherwise
        expect(ownerOf({ ...model('area', 'c', 'local'), properties: { ...model('area', 'c', 'local').properties, localCoordinates: [[1, 2, 3]] } })).toBe(VIEW.MODEL);
        expect(ownerOf(cloudFeature('d'))).toBe(VIEW.POINT_CLOUD);
        expect(ownerOf(mapFeature('e'))).toBe(VIEW.MAP);
    });

    it('a write of one view keeps the features and the sections of the other two, byte for byte', () => {
        const base = write(null, VIEW.MAP, [mapFeature('m1')], { groups: [{ id: 'g1' }] });
        const withCloud = write(base, VIEW.POINT_CLOUD, [cloudFeature('c1')], { pointCloudFile: 'cloud.laz' });
        const all = write(withCloud, VIEW.MODEL, [model('distance', 'v1', 'wgs84')], { modelFile: 'model.obj' });
        expect(all.metadata.views).toEqual({ map: { groups: [{ id: 'g1' }] }, pointCloud: { pointCloudFile: 'cloud.laz' }, model: { modelFile: 'model.obj' } });
        const others = doc => JSON.stringify(doc.features.filter(f => ownerOf(f) !== VIEW.MODEL));
        expect(others(all)).toBe(others(withCloud));

        const again = write(all, VIEW.MODEL, [model('point', 'v2', 'wgs84')], { modelFile: 'model.obj' });
        expect(JSON.stringify(again.features.filter(f => ownerOf(f) !== VIEW.MODEL))).toBe(others(all));
        expect(again.metadata.views.map).toEqual(all.metadata.views.map);
        expect(again.metadata.views.pointCloud).toEqual(all.metadata.views.pointCloud);
        // The one view's write takes the other views' features out of its own list
        expect(write(all, VIEW.MAP, [], {}).features.map(f => f.properties.id).sort()).toEqual(['c1', 'v1']);
    });

    it('the crs member is WGS84 when every geometry is, and absent when a model feature is in its own frame', () => {
        expect(write(null, VIEW.MODEL, [model('point', 'a', 'wgs84')]).crs).toEqual({ type: 'name', properties: { name: 'EPSG:4326' } });
        expect(write(null, VIEW.MODEL, [model('point', 'a', 'wgs84'), model('point', 'b', 'local', [1, 2, 3])]).crs).toBeUndefined();
        // And it comes back when the local feature goes
        const mixed = write(null, VIEW.MODEL, [model('point', 'b', 'local', [1, 2, 3])]);
        expect(write(mixed, VIEW.MODEL, [model('point', 'a', 'wgs84')]).crs).toBeDefined();
    });

    it('a write of any view keeps the georeferencing of each view: the point cloud\'s and the map\'s features keep theirs beside a model\'s in its own frame', () => {
        // The point cloud's annotation, saved with the cloud's CRS (UTM 33N), the map's point, and a model's measurement in its own frame
        const tower = { type: 'Feature', geometry: { type: 'Point', coordinates: [13.8401234, 46.6801234, 600.5] }, properties: { id: 'c1', measurementType: 'annotation', localCoordinates: [[411295.168136401, 5170271.64613447, 600.5]] } };
        const base = write(write(null, VIEW.MAP, [mapFeature('m1')], { groups: [{ id: 'g1' }] }), VIEW.POINT_CLOUD, [tower], { pointCloudFile: 'cloud.laz', coordinateSystem: { srs: UTM_33N_WKT } });
        const all = write(base, VIEW.MODEL, [model('distance', 'v1', 'local', [0.4, -1, 0.5])], { modelFile: 'model.obj' });
        const georeferencing = doc => Object.fromEntries(doc.features.map(f => [f.properties.id, isFeatureGeoreferenced(doc, f)]));
        expect(all.crs).toBeUndefined();
        expect(georeferencing(all)).toEqual({ v1: false, m1: true, c1: true });
        expect(isPointCloudGeoreferenced(all)).toBe(true);

        const own = (doc, view) => doc.features.filter(f => ownerOf(f) === view);
        for (const view of [VIEW.MAP, VIEW.POINT_CLOUD, VIEW.MODEL]) {
            const saved = write(read(JSON.parse(JSON.stringify(all))), view, own(all, view), sectionOf(all, view));
            for (const other of Object.values(VIEW).filter(v => v !== view)) {
                expect(JSON.stringify(own(saved, other))).toBe(JSON.stringify(own(all, other)));
                expect(sectionOf(saved, other)).toEqual(sectionOf(all, other));
            }
            expect(georeferencing(saved)).toEqual(georeferencing(all));
            expect(saved.crs).toBeUndefined();
        }
    });

    it('a model\'s feature in WGS84 is georeferenced beside a point cloud\'s in local coordinates, which is not', () => {
        const local = write(null, VIEW.POINT_CLOUD, [cloudFeature('c1')], { pointCloudFile: 'cloud.laz' });
        const all = write(local, VIEW.MODEL, [model('point', 'v1', 'wgs84')], { modelFile: 'model.obj' });
        expect(all.crs).toBeUndefined();
        expect(isFeatureGeoreferenced(all, all.features.find(f => f.properties.id === 'v1'))).toBe(true);
        expect(isFeatureGeoreferenced(all, all.features.find(f => f.properties.id === 'c1'))).toBe(false);
        expect(isPointCloudGeoreferenced(all)).toBe(false);
    });

    it('a point cloud\'s features are placed in a COPC built again in another CRS beside a model\'s in its own frame, those without local coordinates too', () => {
        // Saved on a COPC in longitude and latitude; the COPC is in UTM 33N now: the points GDAL gives there
        const A = { geo: [13.8401234, 46.6801234, 600.5], utm: [411295.168136401, 5170271.64613447, 600.5] };
        const B = { geo: [13.8412345, 46.6812345, 610.25], utm: [411381.958876673, 5170393.85921773, 610.25] };
        const located = { type: 'Feature', geometry: { type: 'Point', coordinates: A.geo }, properties: { id: 'c1', measurementType: 'annotation', localCoordinates: [A.geo] } };
        const fromGeometry = { type: 'Feature', geometry: { type: 'LineString', coordinates: [A.geo, B.geo] }, properties: { id: 'c2', measurementType: 'distance' } };
        const cloud = write(null, VIEW.POINT_CLOUD, [located, fromGeometry], { pointCloudFile: 'cloud.laz', coordinateSystem: { srs: WGS84_WKT } });
        const all = read(JSON.parse(JSON.stringify(write(cloud, VIEW.MODEL, [model('point', 'v1', 'local', [1, 2, 3])], { modelFile: 'model.obj' }))));
        expect(all.crs).toBeUndefined();
        const positionsOf = savedPositions(all, { srs: UTM_33N_WKT });
        const near = (actual, expected) => actual.forEach((p, i) => {
            expect(Math.hypot(p[0] - expected[i][0], p[1] - expected[i][1])).toBeLessThan(0.01);
            expect(Math.abs(p[2] - expected[i][2])).toBeLessThan(0.01);
        });
        near(positionsOf(all.features.find(f => f.properties.id === 'c1')), [A.utm]);
        near(positionsOf(all.features.find(f => f.properties.id === 'c2')), [A.utm, B.utm]);
    });

    it('a read of a file with the three views gives every feature its id and keeps the model\'s as written', () => {
        const file = write(null, VIEW.MODEL, [{ ...model('distance', 'v1', 'wgs84'), properties: { measurementType: 'distance', frame: 'wgs84' } }], { modelFile: 'model.obj' });
        const doc = read(file);
        expect(ownerOf(doc.features[0])).toBe(VIEW.MODEL);
        expect(doc.features[0].properties.id).toMatch(/^[0-9a-f]{64}$/);
        expect(sectionOf(doc, VIEW.MODEL)).toEqual({ modelFile: 'model.obj' });
    });
});
