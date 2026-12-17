/**
 * The items of a report: the filter, the order, the references, the overdue rule, and whether an item has a place
 * on the map.
 */
import { describe, it, expect } from 'vitest';
import { buildItems, compareRefs, isOverdue, isGeoreferenced, localDateKey, NO_REF } from './reportItems';
import { mapFeature, cloudFeature, documentOf, definitionOf } from './reportModel.fixtures';
import { write, VIEW } from '@/libs/map/measurementFormat';
import { UTM_33N_WKT } from '@/libs/map/crs.fixtures';

const POINT = { type: 'Point', coordinates: [9.2, 45.1] };
const schema = { statuses: [{ id: 'open', closed: false }, { id: 'done', closed: true }] };
const build = (features, definition = definitionOf(['a.geojson'])) => buildItems(definition, [{ file: 'a.geojson', document: documentOf(features) }], schema, '2026-11-15');

describe('compareRefs', () => {
    it('puts 2 before 10 and A-2 before A-10', () => {
        expect(['10', '2', '1'].sort(compareRefs)).toEqual(['1', '2', '10']);
        expect(['A-10', 'A-2', 'A-1'].sort(compareRefs)).toEqual(['A-1', 'A-2', 'A-10']);
    });
});

describe('localDateKey', () => {
    it('is the local calendar date, not the UTC one', () => {
        expect(localDateKey(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
        expect(localDateKey(new Date(2026, 11, 31, 0, 5))).toBe('2026-12-31');
    });
});

describe('isOverdue', () => {
    it('needs a status that is not closed and a due date before today', () => {
        expect(isOverdue({ status: 'open', dueDate: '2026-11-14' }, schema, '2026-11-15')).toBe(true);
        expect(isOverdue({ status: 'open', dueDate: '2026-11-15' }, schema, '2026-11-15')).toBe(false);
        expect(isOverdue({ status: 'done', dueDate: '2026-01-01' }, schema, '2026-11-15')).toBe(false);
        expect(isOverdue({ status: null, dueDate: '2026-01-01' }, schema, '2026-11-15')).toBe(false);
        expect(isOverdue({ status: 'open', dueDate: null }, schema, '2026-11-15')).toBe(false);
    });

    it('takes a status the schema does not have as not closed', () => {
        expect(isOverdue({ status: 'old', dueDate: '2026-01-01' }, schema, '2026-11-15')).toBe(true);
        expect(isOverdue({ status: 'open', dueDate: '2026-01-01' }, {}, '2026-11-15')).toBe(true);
    });
});

describe('isGeoreferenced', () => {
    it('is always so for a 2D item, and for a 3D one when its file has a CRS and the geometry is not the old one', () => {
        const cloud = [cloudFeature('c', '1', 'point', POINT)];
        expect(isGeoreferenced(documentOf(cloud, { crs: false }), 'map')).toBe(true);
        expect(isGeoreferenced(documentOf(cloud), 'pointCloud')).toBe(true);
        // No crs member, and a cloud whose local coordinates are in no CRS proj4 can use
        expect(isGeoreferenced(documentOf(cloud, { crs: false }), 'pointCloud')).toBe(false);
        expect(isGeoreferenced(documentOf(cloud, { legacyGeometry: true }), 'pointCloud')).toBe(false);
        expect(isGeoreferenced(null, 'pointCloud')).toBe(false);
    });

    it('is so for a 3D one in a file without a crs member when the point cloud states a CRS proj4 can use', () => {
        const document = documentOf([cloudFeature('c', '1', 'point', POINT)], { crs: false });
        document.metadata.views.pointCloud.coordinateSystem = { srs: UTM_33N_WKT };
        expect(isGeoreferenced(document, 'pointCloud')).toBe(true);
    });
});

describe('a file with the measurements of the point cloud and of a model', () => {
    const LOCAL = { type: 'LineString', coordinates: [[0.44, -1, 0.56], [0.35, -0.58, 0]] };
    const TOWER = { type: 'Point', coordinates: [13.8401234, 46.6801234, 600.5] };
    const cloudSaved = coordinateSystem => write(null, VIEW.POINT_CLOUD,
        [cloudFeature('c1', '1', 'point', TOWER, { name: 'Tower', localCoordinates: [[411295.168136401, 5170271.64613447, 600.5]] })],
        { pointCloudFile: 'cloud.laz', coordinateSystem });
    const itemsOf = document => Object.fromEntries(buildItems(definitionOf(['a.geojson']), [{ file: 'a.geojson', document }], schema, '2026-11-15').items.map(i => [i.id, i]));

    it('keeps the point cloud\'s items georeferenced, with their geometry, when a model\'s measurement is in the model\'s own frame', () => {
        const document = write(cloudSaved({ srs: UTM_33N_WKT }), VIEW.MODEL, [mapFeature('m1', '2', 'distance', LOCAL, { frame: 'local', distance: 0.7, unit: 'm' })], { modelFile: 'site.glb' });
        expect(document.crs).toBeUndefined();
        const items = itemsOf(document);
        expect(items.c1).toMatchObject({ owner: 'pointCloud', georeferenced: true, geometry: TOWER });
        expect(items.m1).toMatchObject({ owner: 'model', georeferenced: false, geometry: null });
    });

    it('judges each by its own data: a model\'s measurement in WGS84 is georeferenced, the point cloud\'s in local coordinates are not', () => {
        const LINE = { type: 'LineString', coordinates: [[13.84, 46.68, 600], [13.8401, 46.6801, 600]] };
        const document = write(cloudSaved({}), VIEW.MODEL, [mapFeature('m1', '2', 'distance', LINE, { frame: 'wgs84', distance: 13.6, unit: 'm' })], { modelFile: 'site.glb' });
        expect(document.crs).toBeUndefined();
        const items = itemsOf(document);
        expect(items.m1).toMatchObject({ georeferenced: true, geometry: LINE });
        expect(items.c1).toMatchObject({ georeferenced: false, geometry: null });
    });
});

describe('isGeoreferenced for the 3D viewer of models', () => {
    it('is so for a feature in WGS84, whatever the file says, and not for one in the model\'s own frame', () => {
        expect(isGeoreferenced(documentOf([], { crs: false }), 'model', { properties: { frame: 'wgs84' } })).toBe(true);
        expect(isGeoreferenced(documentOf([]), 'model', { properties: { frame: 'local' } })).toBe(false);
        expect(isGeoreferenced(documentOf([]), 'model')).toBe(false);
    });
});

describe('items of the 3D viewer of models', () => {
    const LINE = { type: 'LineString', coordinates: [[-81.7, 41.3, 210], [-81.6999, 41.3001, 210]] };
    const LOCAL_LINE = { type: 'LineString', coordinates: [[0, 0, 0], [30, 0, 0]] };
    const modelFeature = (id, ref, type, geometry, frame, props = {}) => mapFeature(id, ref, type, geometry, { frame, ...props });
    // A cloud with a CRS the 3D measures are worked out in, in the same file
    const document = () => ({
        ...documentOf([
            modelFeature('w', '1', 'distance', LINE, 'wgs84', { distance: 14.3, unit: 'm' }),
            modelFeature('l', '2', 'distance', LOCAL_LINE, 'local', { distance: 30, unit: 'm', name: 'Wall' }),
            modelFeature('a', '3', 'area', { type: 'Polygon', coordinates: [[[0, 0, 0], [30, 0, 0], [30, 40, 0], [0, 0, 0]]] }, 'local', { area: 600, perimeter: 120, unit: 'm²' }),
            modelFeature('p', '4', 'point', POINT, 'wgs84'),
            cloudFeature('c', '5', 'distance', LINE, { distance: 5, unit: 'm', snapshot: { path: 's.webp' } })
        ]),
        crs: undefined
    });

    it('are listed as 3D items with the values they were saved with, and georeferenced only when saved in WGS84', () => {
        const { items, skipped } = buildItems(definitionOf(['a.geojson']), [{ file: 'a.geojson', document: { ...document(), crs: { type: 'name', properties: { name: 'EPSG:4326' } } } }], schema, '2026-11-15');
        expect(skipped).toBe(0);
        const byId = Object.fromEntries(items.map(i => [i.id, i]));
        expect(byId.w).toMatchObject({ owner: 'model', kind: 'length', georeferenced: true, geometry: LINE });
        expect(byId.w.measured.length).toBe(14.3);
        expect(byId.l).toMatchObject({ owner: 'model', kind: 'length', name: 'Wall', georeferenced: false, geometry: null });
        expect(byId.l.measured.length).toBe(30);
        expect(byId.a).toMatchObject({ kind: 'area', georeferenced: false, geometry: null });
        expect(byId.a.measured).toMatchObject({ area: 600, perimeter: 120 });
        expect(byId.p).toMatchObject({ kind: 'point', georeferenced: true });
    });

    it('have no capture and no point cloud, and keep their values: the cloud\'s recomputation is not theirs', () => {
        const { items } = buildItems(definitionOf(['a.geojson']), [{ file: 'a.geojson', document: document() }], schema, '2026-11-15');
        const byId = Object.fromEntries(items.map(i => [i.id, i]));
        expect(byId.w).toMatchObject({ snapshot: null, pointCloudFile: null });
        expect(byId.w.properties).toMatchObject({ distance: 14.3, unit: 'm', frame: 'wgs84' });
        // The point cloud's own item in the same file keeps its capture and its file
        expect(byId.c).toMatchObject({ owner: 'pointCloud', pointCloudFile: 'cloud.laz', snapshot: { path: 's.webp' } });
    });

    it('are told from the others by the filter on where they were made', () => {
        const definition = definitionOf(['a.geojson']);
        definition.filter.owners = ['model'];
        const { items } = buildItems(definition, [{ file: 'a.geojson', document: document() }], schema, '2026-11-15');
        expect(items.map(i => i.id).sort()).toEqual(['a', 'l', 'p', 'w']);
    });
});

describe('buildItems', () => {
    it('gives each item its fields, group name, photos and the point cloud of its file', () => {
        const document = documentOf([
            mapFeature('a', '1', 'point', POINT, { name: 'Gate', groupId: 'g1', category: 'defect', photos: [{ path: 'p.jpg', source: 'dataset' }, { nope: 1 }] }),
            cloudFeature('b', '2', 'point', POINT, { snapshot: { path: 's.webp', camera: { position: [0, 0, 0], target: [1, 1, 1] } } })
        ], { groups: [{ id: 'g1', name: 'Fence' }] });
        const { items } = buildItems(definitionOf(['a.geojson']), [{ file: 'a.geojson', document }], schema, '2026-11-15');
        expect(items[0]).toMatchObject({ id: 'a', ref: '1', numbered: true, name: 'Gate', group: 'g1', groupName: 'Fence', category: 'defect', owner: 'map', pointCloudFile: null, snapshot: null });
        expect(items[0].photos).toEqual([{ path: 'p.jpg', source: 'dataset', pixel: undefined, caption: undefined }]);
        expect(items[1]).toMatchObject({ owner: 'pointCloud', pointCloudFile: 'cloud.laz', snapshot: { path: 's.webp' } });
    });

    it('keeps the order of the file for equal references, and orders the unnumbered by creation time then file order', () => {
        const { items } = build([
            mapFeature('u1', null, 'point', POINT, { createdAt: undefined }),
            mapFeature('a', '2', 'point', POINT),
            mapFeature('b', '2', 'point', POINT),
            mapFeature('u2', null, 'point', POINT, { createdAt: '2026-01-01T00:00:00Z' }),
            mapFeature('u3', null, 'point', POINT, { createdAt: undefined })
        ]);
        expect(items.map(i => i.id)).toEqual(['a', 'b', 'u2', 'u1', 'u3']);
        expect(items.slice(2).every(i => i.displayRef === NO_REF && !i.numbered)).toBe(true);
    });

    it('orders by source first, then by reference', () => {
        const definition = definitionOf(['a.geojson', 'b.geojson']);
        const { items } = buildItems(definition, [
            { file: 'b.geojson', document: documentOf([mapFeature('b1', '1', 'point', POINT)]) },
            { file: 'a.geojson', document: documentOf([mapFeature('a10', '10', 'point', POINT), mapFeature('a9', '9', 'point', POINT)]) }
        ], schema, '2026-11-15');
        expect(items.map(i => i.displayRef)).toEqual(['A-9', 'A-10', 'B-1']);
    });

    it('does not count the repeats of the references of the items the filter left out', () => {
        const definition = definitionOf(['a.geojson']);
        definition.filter.statuses = ['open'];
        const { duplicates } = build([mapFeature('a', '1', 'point', POINT, { status: 'open' }), mapFeature('b', '1', 'point', POINT, { status: 'done' })], definition);
        expect(duplicates).toEqual([]);
    });

    it('counts what is no measurement and gives such a feature no item', () => {
        const result = build([mapFeature('a', '1', undefined, null), mapFeature('b', '2', 'point', POINT), 'junk', null]);
        expect(result.items.map(i => i.id)).toEqual(['b']);
        expect(result.skipped).toBe(3);
    });

    it('lists a source whose document is empty, or has an error object', () => {
        const definition = definitionOf(['a.geojson', 'b.geojson']);
        const { failed } = buildItems(definition, [{ file: 'a.geojson', document: null }, { file: 'b.geojson', error: new Error('boom') }], schema, '2026-11-15');
        expect(failed).toEqual([
            { label: 'A', file: 'a.geojson', error: 'The file is empty or missing' },
            { label: 'B', file: 'b.geojson', error: 'boom' }
        ]);
    });
});
