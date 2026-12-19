/**
 * The measurements of a model as the file keeps them: the shapes of the viewer to features in the frame of the model that is
 * shown, and back, with the values in metres, the identity of each shape and what the file holds besides.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { exportModelMeasurements, importModelMeasurements, applyModelRefs, modelMeasureValues } from './modelMeasurementConverter';
import { PROPERTY_BAG } from './potreeMeasurementConverter';
import { VIEW, ownerOf, write, read, sectionOf } from './measurementFormat';
import { createModelFrame } from '@/features/viewers/unified/modelFrame';
import { surfaceArea } from './scaledGeometry';

const libs = { THREE };
const ENU_TO_ECEF = [
    0.9895365974240738, 0.144282092992812, 0, 0,
    -0.09508711820781401, 0.6521404109026098, 0.7521112447096563, 0,
    0.10851618455013821, -0.7442416019743783, 0.6590361716789842, 0,
    693139.4980681655, -4753790.898311776, 4181366.8952291664, 1
];
const placement = new THREE.Matrix4().fromArray(ENU_TO_ECEF);
const ECEF_UP = new THREE.Vector3(ENU_TO_ECEF[8], ENU_TO_ECEF[9], ENU_TO_ECEF[10]);

const globe = shift => createModelFrame(libs, { world: new THREE.Matrix4().makeTranslation(...ECEF_UP.clone().multiplyScalar(-shift).toArray()), rootTransform: ENU_TO_ECEF, mode: 'globe' });
const flat = () => createModelFrame(libs, { world: placement.clone().invert(), rootTransform: ENU_TO_ECEF, mode: 'local' });
const notOnEarth = () => createModelFrame(libs, { world: new THREE.Matrix4(), rootTransform: undefined, mode: 'local' });

// The points of a model's content (metres, east-north-up)
const contentPoints = [[0, 0, 0], [30, 0, 0], [30, 40, 0], [0, 40, 2]];
/** Where they are in the scene of a flat frame: where they are in the model */
const flatScene = () => contentPoints.map(c => new THREE.Vector3(...c));
/** Where they are on the globe, the model rested `shift` metres lower than its georeference */
const globeScene = shift => contentPoints.map(c => new THREE.Vector3(...c).applyMatrix4(placement).addScaledVector(ECEF_UP, -shift));
const shape = (kind, points, holder = {}) => ({ kind, points: points.map(p => ({ x: p.x, y: p.y, z: p.z })), holder });
const SCALE = [1, 1, 1];
const options = { modelFile: 'odm/model.obj', scale: SCALE };
const close = (actual, expected, digits = 3) => expect(actual).toBeCloseTo(expected, digits);

describe('modelMeasureValues', () => {
    const points = [{ x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 0 }, { x: 3, y: 4, z: 0 }];

    it('is the length along the points and the area of the ring, in metres, to 2 decimals', () => {
        expect(modelMeasureValues('distance', points, SCALE)).toEqual({ distance: 7, unit: 'm' });
        expect(modelMeasureValues('area', points, SCALE)).toEqual({ area: 6, perimeter: 12, unit: 'm²' });
        expect(modelMeasureValues('point', points.slice(0, 1), SCALE)).toEqual({});
    });

    it('follows the scale of the scene and does not depend on how far the points are from the origin (the globe)', () => {
        expect(modelMeasureValues('distance', points, [2, 2, 2])).toEqual({ distance: 14, unit: 'm' });
        const far = points.map(p => ({ x: p.x + 6.37e6, y: p.y - 4.7e6, z: p.z + 4.1e6 }));
        expect(modelMeasureValues('area', far, SCALE)).toEqual({ area: 6, perimeter: 12, unit: 'm²' });
    });

    it('measures a slope as far as it is, as the viewer\'s label does', () => {
        const slope = [{ x: 0, y: 0, z: 0 }, { x: 4, y: 0, z: 0 }, { x: 4, y: 3, z: 4 }, { x: 0, y: 3, z: 4 }];
        expect(modelMeasureValues('area', slope, SCALE).area).toBe(rounded(surfaceArea(slope.map(p => [p.x, p.y, p.z]))));
    });
});
const rounded = v => parseFloat(v.toFixed(2));

describe('exportModelMeasurements', () => {
    it('on the globe: WGS84 of the model\'s own georeference, the frame said in each feature, the values in metres', () => {
        const frame = globe(25);
        const scene = globeScene(25);
        const shapes = [shape('point', scene.slice(0, 1)), shape('distance', scene.slice(0, 2)), shape('area', scene.slice(0, 3))];
        const document = exportModelMeasurements(shapes, frame, options);

        expect(document.metadata.views.model).toEqual({ modelFile: 'odm/model.obj' });
        expect(document.crs).toEqual({ type: 'name', properties: { name: 'EPSG:4326' } });
        const [point, distance, area] = document.features;
        expect(point.geometry.type).toBe('Point');
        expect(point.properties).toMatchObject({ measurementType: 'point', frame: 'wgs84' });
        expect(point.geometry.coordinates[0]).toBeGreaterThan(-82);
        expect(point.geometry.coordinates[0]).toBeLessThan(-81);
        expect(distance.geometry).toMatchObject({ type: 'LineString' });
        expect(distance.properties).toMatchObject({ measurementType: 'distance', frame: 'wgs84', distance: 30, unit: 'm' });
        expect(area.geometry.type).toBe('Polygon');
        expect(area.geometry.coordinates[0]).toHaveLength(4);
        expect(area.geometry.coordinates[0][0]).toEqual(area.geometry.coordinates[0][3]);
        expect(area.properties).toMatchObject({ measurementType: 'area', frame: 'wgs84', unit: 'm²' });
        // 30 m by 40 m, the third vertex of the ring at the end of its diagonal: half a rectangle
        expect(area.properties.area).toBe(600);
        for (const feature of document.features) expect(ownerOf(feature)).toBe(VIEW.MODEL);
    });

    it('in a flat scene: the model\'s own coordinates, no crs member, the same values', () => {
        const frame = flat();
        const points = flatScene();
        const document = exportModelMeasurements([shape('distance', points.slice(0, 2)), shape('area', points.slice(0, 3))], frame, options);
        expect(document.crs).toBeUndefined();
        const [distance, area] = document.features;
        expect(distance.properties).toMatchObject({ frame: 'local', distance: 30, unit: 'm' });
        expect(distance.geometry.coordinates.map(c => c.map(v => Math.round(v * 1e6) / 1e6 + 0))).toEqual([[0, 0, 0], [30, 0, 0]]);
        expect(area.properties).toMatchObject({ frame: 'local', area: 600, perimeter: 120, unit: 'm²' });
    });

    it('gives each shape an id that it keeps, and no ref until a save numbers it', () => {
        const holder = {};
        const points = flatScene().slice(0, 2);
        const first = exportModelMeasurements([shape('distance', points, holder)], flat(), options).features[0];
        const second = exportModelMeasurements([shape('distance', points, holder)], flat(), options).features[0];
        expect(first.id).toBeTruthy();
        expect(first.id).toBe(first.properties.id);
        expect(second.id).toBe(first.id);
        expect(first.properties.ref).toBeUndefined();
        expect(holder[PROPERTY_BAG].createdAt).toEqual(first.properties.createdAt);
    });

    it('takes a ref a save gave back into the shape, by id', () => {
        const holder = {};
        const points = flatScene().slice(0, 2);
        const shapes = [shape('distance', points, holder)];
        const { id } = exportModelMeasurements(shapes, flat(), options).features[0];
        applyModelRefs(shapes, { [id]: '7', other: '9' });
        expect(holder[PROPERTY_BAG].ref).toBe('7');
        expect(exportModelMeasurements(shapes, flat(), options).features[0].properties.ref).toBe('7');
    });
});

describe('importModelMeasurements', () => {
    const points = flatScene();
    const kinds = [['point', 1], ['distance', 2], ['area', 3]];
    const sameScenePoints = (placed, expected) => {
        expect(placed).toHaveLength(expected.length);
        placed.forEach((p, i) => {
            close(p.x, expected[i].x);
            close(p.y, expected[i].y);
            close(p.z, expected[i].z);
        });
    };

    it.each([['globe', () => globe(18)], ['a flat scene', flat]])('puts back what was saved in %s, where it was', (_, makeFrame) => {
        const frame = makeFrame();
        const scenePoints = frame.name === 'wgs84' ? globeScene(18) : flatScene();
        const shapes = kinds.map(([kind, n]) => shape(kind, scenePoints.slice(0, n)));
        const document = exportModelMeasurements(shapes, frame, options);
        const { placed, unplaced } = importModelMeasurements(document, frame);
        expect(unplaced).toEqual([]);
        expect(placed.map(p => p.kind)).toEqual(['point', 'distance', 'area']);
        placed.forEach((item, i) => sameScenePoints(item.points, shapes[i].points));
    });

    it('keeps the identity, the fields and what the file holds besides, and writes them back', () => {
        const frame = flat();
        const stored = exportModelMeasurements([shape('distance', points.slice(0, 2))], frame, options).features[0];
        const file = {
            ...stored,
            properties: { ...stored.properties, ref: '4', category: 'crack', name: 'North wall', color: '#ff0000', photos: [{ path: 'a.jpg' }], odd: { n: 1 }, createdAt: '2026-01-02T03:04:05.000Z' }
        };
        const { placed } = importModelMeasurements({ features: [file] }, frame);
        expect(placed[0].bag).toEqual({
            id: stored.properties.id, ref: '4', category: 'crack', photos: [{ path: 'a.jpg' }], createdAt: '2026-01-02T03:04:05.000Z',
            extra: { name: 'North wall', color: '#ff0000', odd: { n: 1 } }
        });
        // A save of the shape as it was loaded gives the same feature, and none of the viewer's values is taken for the file's
        const again = exportModelMeasurements([{ ...shape('distance', placed[0].points), holder: { [PROPERTY_BAG]: placed[0].bag } }], frame, options).features[0];
        expect(again.properties).toMatchObject({ ref: '4', category: 'crack', name: 'North wall', color: '#ff0000', odd: { n: 1 }, frame: 'local', createdAt: '2026-01-02T03:04:05.000Z' });
        expect(again.id).toBe(stored.id);
    });

    it('does not place WGS84 features in a model that has no place on the Earth, and counts them', () => {
        const onGlobe = exportModelMeasurements([shape('distance', globeScene(0).slice(0, 2)), shape('point', globeScene(0).slice(0, 1))], globe(0), options);
        const flatDocument = exportModelMeasurements([shape('area', points.slice(0, 3))], notOnEarth(), options);
        const mixed = { features: [...onGlobe.features, ...flatDocument.features] };
        const { placed, unplaced } = importModelMeasurements(mixed, notOnEarth());
        expect(unplaced).toHaveLength(2);
        expect(placed.map(p => p.kind)).toEqual(['area']);
    });

    it('counts a feature of a kind the viewer does not draw, one with too few points, and one without a frame', () => {
        const frame = flat();
        const f = (measurementType, coordinates, props = {}) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: { measurementType, frame: 'local', ...props } });
        const document = {
            features: [
                f('height', [[0, 0, 0], [0, 0, 5]]),
                f('distance', [[0, 0, 0]]),
                { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[0, 0, 0], [1, 0, 0], [0, 0, 0]]] }, properties: { measurementType: 'area', frame: 'local' } },
                f('distance', [[0, 0, 0], [1, 0, 0]], { frame: undefined }),
                { type: 'Feature', geometry: null, properties: { measurementType: 'point', frame: 'local' } },
                f('distance', [[0, 0, 0], [1, 0, 0]])
            ]
        };
        const { placed, unplaced } = importModelMeasurements(document, frame);
        expect(placed).toHaveLength(1);
        expect(unplaced).toHaveLength(5);
    });

    it('is empty for no document', () => {
        expect(importModelMeasurements(null, flat())).toEqual({ placed: [], unplaced: [] });
    });
});

describe('what the file keeps of the other views when the model\'s measurements are written', () => {
    it('the document of the viewer holds its features and its section only, which the storage merges', () => {
        const points = flatScene().slice(0, 2);
        const document = exportModelMeasurements([shape('distance', points)], flat(), options);
        const file = write(null, VIEW.POINT_CLOUD, [{ type: 'Feature', geometry: { type: 'Point', coordinates: [9, 45, 0] }, properties: { measurementType: 'distance', localCoordinates: [[1, 2, 3]], id: 'c1' } }], { pointCloudFile: 'cloud.laz' });
        const merged = write(file, VIEW.MODEL, document.features, sectionOf(document, VIEW.MODEL));
        expect(merged.features.map(f => ownerOf(f))).toEqual([VIEW.MODEL, VIEW.POINT_CLOUD]);
        expect(read(merged).features).toHaveLength(2);
        expect(sectionOf(merged, VIEW.POINT_CLOUD).pointCloudFile).toBe('cloud.laz');
        expect(sectionOf(merged, VIEW.MODEL).modelFile).toBe('odm/model.obj');
    });
});
