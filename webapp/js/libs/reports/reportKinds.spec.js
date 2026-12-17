/**
 * What an annotation is to a report: its kind, the total it adds to, and what it measures.
 */
import { describe, it, expect } from 'vitest';
import { kindOfFeature, totalKeyOf, metresPerUnit, measuredOf, pointCloudMeasures, KIND_ORDER, KIND_LABELS } from './reportKinds';
import { MEASUREMENT_KINDS } from './reportDefinition';
import { geodesicLength, geodesicArea } from '@/libs/map/geodesic';
import { mapFeature, cloudFeature, square, documentOf } from './reportModel.fixtures';
import { US_FOOT_WKT } from '@/libs/map/crs.fixtures';

const POINT = { type: 'Point', coordinates: [9.2, 45.1] };
const LINE = { type: 'LineString', coordinates: [[9.2, 45.1], [9.2005, 45.1005]] };
const POLYGON = square(9.2, 45.1, 10);
// A feature of the 3D viewer of models: its frame says whose it is (it has no local coordinates)
const modelFeature = (id, ref, type, geometry, props = {}) => mapFeature(id, ref, type, geometry, { frame: 'wgs84', ...props });

describe('the kind of an annotation', () => {
    it.each([
        ['map', 'point', POINT, 'point'],
        ['map', 'length', LINE, 'length'],
        ['map', 'area', POLYGON, 'area'],
        ['map', 'profile', LINE, 'profile'],
        ['map', 'stockpile', POLYGON, 'volume'],
        ['pointCloud', 'point', POINT, 'point'],
        ['pointCloud', 'annotation', POINT, 'point'],
        ['pointCloud', 'distance', LINE, 'length'],
        ['pointCloud', 'height', LINE, 'length'],
        ['pointCloud', 'area', POLYGON, 'area'],
        ['pointCloud', 'circle', POINT, 'measure3d'],
        ['pointCloud', 'angle', POINT, 'measure3d'],
        ['model', 'point', POINT, 'point'],
        ['model', 'distance', LINE, 'length'],
        ['model', 'area', POLYGON, 'area']
    ])('is as the table says: %s %s is %s', (owner, type, geometry, kind) => {
        const make = { map: mapFeature, pointCloud: cloudFeature, model: modelFeature }[owner];
        expect(kindOfFeature(make('x', '1', type, geometry))).toMatchObject({ owner, kind, measurementType: type });
    });

    it('is by its geometry for a map feature with no type or an unknown one', () => {
        expect(kindOfFeature(mapFeature('x', '1', undefined, POINT)).kind).toBe('point');
        expect(kindOfFeature(mapFeature('x', '1', 'unknown', LINE)).kind).toBe('length');
        expect(kindOfFeature(mapFeature('x', '1', 'whatever', POLYGON)).kind).toBe('area');
    });

    it('does not fail for a feature of the 3D viewer of models, whatever its type: its geometry says the kind', () => {
        expect(kindOfFeature(modelFeature('x', '1', 'height', LINE))).toMatchObject({ owner: 'model', kind: 'length' });
        expect(kindOfFeature(modelFeature('x', '1', undefined, POLYGON, { frame: 'local' }))).toMatchObject({ owner: 'model', kind: 'area' });
        expect(kindOfFeature(modelFeature('x', '1', 'distance', null))).toMatchObject({ owner: 'model', kind: 'length' });
    });

    it('is none for a contour line, which is no annotation', () => {
        expect(kindOfFeature(mapFeature('x', '', 'contour', LINE))).toBeNull();
    });

    it('is none for a geometry that is no point, line or polygon, and no feature', () => {
        expect(kindOfFeature(mapFeature('x', '1', undefined, { type: 'MultiPoint', coordinates: [[1, 2]] }))).toBeNull();
        expect(kindOfFeature(mapFeature('x', '1', undefined, null))).toBeNull();
        expect(kindOfFeature(null)).toBeNull();
    });

    it('uses the kinds the filter and the definition know, in the order of the tables', () => {
        expect([...KIND_ORDER]).toEqual([...MEASUREMENT_KINDS]);
        expect(Object.keys(KIND_LABELS)).toEqual([...MEASUREMENT_KINDS]);
    });
});

describe('the total an item adds to', () => {
    it('is length for a length or a distance, not for a height or a profile', () => {
        expect(totalKeyOf({ kind: 'length', measurementType: 'length' })).toBe('length');
        expect(totalKeyOf({ kind: 'length', measurementType: 'distance' })).toBe('length');
        expect(totalKeyOf({ kind: 'length', measurementType: 'height' })).toBeNull();
        expect(totalKeyOf({ kind: 'profile', measurementType: 'profile' })).toBeNull();
    });

    it('is area for an area, volume for a stockpile, and none for the rest', () => {
        expect(totalKeyOf({ kind: 'area', measurementType: 'area' })).toBe('area');
        expect(totalKeyOf({ kind: 'volume', measurementType: 'stockpile' })).toBe('volume');
        expect(totalKeyOf({ kind: 'point', measurementType: 'point' })).toBeNull();
        expect(totalKeyOf({ kind: 'measure3d', measurementType: 'circle' })).toBeNull();
    });
});

describe('metresPerUnit', () => {
    it('knows the units of a point cloud CRS, squared or not', () => {
        expect(metresPerUnit('m')).toBe(1);
        expect(metresPerUnit('m²')).toBe(1);
        expect(metresPerUnit('ft')).toBe(0.3048);
        expect(metresPerUnit('ft²')).toBe(0.3048);
        expect(metresPerUnit('ftUS²')).toBeCloseTo(1200 / 3937, 12);
    });

    it('is metres for no unit, and null for one it does not know', () => {
        expect(metresPerUnit(undefined)).toBe(1);
        expect(metresPerUnit('')).toBe(1);
        expect(metresPerUnit('furlong')).toBeNull();
    });
});

describe('what an item measures', () => {
    it('is, for a 2D item, the geodesic length or area and perimeter of its geometry', () => {
        const length = mapFeature('x', '1', 'length', LINE);
        expect(measuredOf({ owner: 'map', kind: 'length' }, length).length).toBe(geodesicLength(LINE.coordinates));
        const area = mapFeature('x', '1', 'area', POLYGON);
        const measured = measuredOf({ owner: 'map', kind: 'area' }, area);
        expect(measured.area).toBe(geodesicArea(POLYGON.coordinates));
        expect(measured.perimeter).toBeCloseTo(40, 0);
    });

    it('is, for a 3D item, what it was saved with in metres', () => {
        const distance = cloudFeature('x', '1', 'distance', LINE, { distance: 10, unit: 'ft' });
        expect(measuredOf({ owner: 'pointCloud', kind: 'length' }, distance).length).toBeCloseTo(3.048, 9);
        const circle = cloudFeature('x', '1', 'circle', POINT, { radius: 2, circumference: 12.5, area: 12.5, unit: 'm' });
        expect(measuredOf({ owner: 'pointCloud', kind: 'measure3d' }, circle)).toMatchObject({ radius: 2, circumference: 12.5, area: 12.5 });
        const angle = cloudFeature('x', '1', 'angle', POINT, { angle: 45, unit: 'degrees' });
        expect(measuredOf({ owner: 'pointCloud', kind: 'measure3d' }, angle).angle).toBe(45);
    });

    it('is, for an item of the 3D viewer of models, what it was saved with in metres, whichever frame its geometry is in', () => {
        const distance = modelFeature('x', '1', 'distance', LINE, { distance: 12.5, unit: 'm' });
        expect(measuredOf({ owner: 'model', kind: 'length' }, distance).length).toBe(12.5);
        // The geometry of a feature in the model's own frame is no longitude and latitude: it is not measured
        const local = modelFeature('x', '1', 'area', { type: 'Polygon', coordinates: [[[0, 0, 0], [30, 0, 0], [30, 40, 0], [0, 0, 0]]] }, { frame: 'local', area: 600, perimeter: 120, unit: 'm²' });
        expect(measuredOf({ owner: 'model', kind: 'area' }, local)).toMatchObject({ area: 600, perimeter: 120 });
        expect(measuredOf({ owner: 'model', kind: 'point' }, modelFeature('x', '1', 'point', POINT)).length).toBeNull();
    });

    it('is nothing for a point and a stockpile (it has its own figures), and says when a unit cannot be converted', () => {
        expect(measuredOf({ owner: 'map', kind: 'point' }, mapFeature('x', '1', 'point', POINT)).length).toBeNull();
        expect(measuredOf({ owner: 'map', kind: 'volume' }, mapFeature('x', '1', 'stockpile', POLYGON)).area).toBeNull();
        const odd = cloudFeature('x', '1', 'distance', LINE, { distance: 1, unit: 'furlong' });
        expect(measuredOf({ owner: 'pointCloud', kind: 'length' }, odd)).toMatchObject({ length: null, unconvertible: true });
    });
});

describe('pointCloudMeasures: the values of the 3D measures of a file, from their points', () => {
    const feetFile = features => {
        const doc = documentOf(features);
        doc.metadata.views.pointCloud.coordinateSystem = { srs: US_FOOT_WKT };
        return doc;
    };
    const square3d = [[2000000, 500000, 10], [2000010, 500000, 10], [2000010, 500010, 10], [2000000, 500010, 10]];

    it('measures in the unit of the CRS the file states', () => {
        const area = cloudFeature('a', '1', 'area', POLYGON, { localCoordinates: square3d, area: 1, unit: 'm²' });
        const height = cloudFeature('h', '2', 'height', LINE, { localCoordinates: [[2000000, 500000, 10], [2000003, 500004, 22]], distance: 1, unit: 'm' });
        const valuesOf = pointCloudMeasures(feetFile([area, height]));
        expect(valuesOf(area)).toEqual({ area: 100, perimeter: 40, unit: 'ftUS²' });
        expect(valuesOf(height)).toEqual({ distance: 12, unit: 'ftUS' });
    });

    it('measures in the CRS of the COPC when it is given, which wins over the one the file states', () => {
        const distance = cloudFeature('d', '1', 'distance', LINE, { localCoordinates: [[2000000, 500000, 10], [2000100, 500000, 10]], distance: 100, unit: 'm' });
        expect(pointCloudMeasures(feetFile([distance]), US_FOOT_WKT)(distance)).toEqual({ distance: 100, unit: 'ftUS' });
    });

    it('leaves a feature with too few points, no points, or of a kind with no values to its stored values', () => {
        const one = cloudFeature('d', '1', 'distance', LINE, { distance: 5, unit: 'm' });
        const none = mapFeature('n', '2', 'distance', LINE, { distance: 5, unit: 'm' });
        const point = cloudFeature('p', '3', 'point', POINT);
        const valuesOf = pointCloudMeasures(feetFile([one, none, point]));
        expect([valuesOf(one), valuesOf(none), valuesOf(point)]).toEqual([null, null, null]);
    });
});

