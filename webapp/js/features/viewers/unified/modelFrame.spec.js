/**
 * Where a measurement of a model is kept: WGS84 of the model's own georeference on the globe (without the shift that rests
 * the model on the ground), the model's own frame in a flat scene, and the way from one to the other through the root
 * transform of the tileset.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createModelFrame } from './modelFrame';
import { crsToWgs84 } from '@/libs/map/crsProjection';

const libs = { THREE };
const toWgs84 = crsToWgs84('EPSG:4978');

// A root transform from a local east-north-up frame to Earth-centred coordinates (near 41 deg N, 81.7 deg W): the translation
// is 6.37e6 m long
const ENU_TO_ECEF = [
    0.9895365974240738, 0.144282092992812, 0, 0,
    -0.09508711820781401, 0.6521404109026098, 0.7521112447096563, 0,
    0.10851618455013821, -0.7442416019743783, 0.6590361716789842, 0,
    693139.4980681655, -4753790.898311776, 4181366.8952291664, 1
];
const placement = new THREE.Matrix4().fromArray(ENU_TO_ECEF);
const ECEF_UP = new THREE.Vector3(ENU_TO_ECEF[8], ENU_TO_ECEF[9], ENU_TO_ECEF[10]);

// What the viewer does to a model in a flat scene: the inverse of the root transform, then a turn that stands it up
const localWorld = turn => new THREE.Matrix4().multiplyMatrices(turn, placement.clone().invert());
const standUp = new THREE.Matrix4().makeRotationX(Math.PI / 2);
// What it does on the globe: the shift that rests it on the ground, along the vertical
const shiftBy = metres => new THREE.Matrix4().makeTranslation(...ECEF_UP.clone().multiplyScalar(-metres).toArray());

const content = new THREE.Vector3(12.5, -7.25, 3.5);
/** A point of the scene where `content` is, in a scene whose tileset is moved by `world` */
const sceneOf = (world, point = content) => point.clone().applyMatrix4(placement).applyMatrix4(world);
const near = (actual, expected, digits = 6) => {
    expect(actual.x).toBeCloseTo(expected.x, digits);
    expect(actual.y).toBeCloseTo(expected.y, digits);
    expect(actual.z).toBeCloseTo(expected.z, digits);
};

describe('a model in a flat scene', () => {
    const frameOf = turn => createModelFrame(libs, { world: localWorld(turn), rootTransform: ENU_TO_ECEF, mode: 'local' });

    it('keeps the point in its own frame, whatever the viewer did to stand the model up', () => {
        const plain = frameOf(new THREE.Matrix4());
        const upright = frameOf(standUp);
        expect(plain.name).toBe('local');
        const stored = plain.toStored(sceneOf(localWorld(new THREE.Matrix4())));
        expect(stored[0]).toBeCloseTo(12.5, 6);
        expect(stored[1]).toBeCloseTo(-7.25, 6);
        expect(stored[2]).toBeCloseTo(3.5, 6);
        // The same point of the model, seen in a scene that was turned upright: the same coordinates
        expect(upright.toStored(sceneOf(localWorld(standUp)))).toEqual(stored.map(v => expect.closeTo(v, 6)));
    });

    it('draws a saved point where the model is, in a scene that was turned differently than when it was saved', () => {
        const saved = frameOf(new THREE.Matrix4()).toStored(sceneOf(localWorld(new THREE.Matrix4())));
        const upright = frameOf(standUp);
        near(upright.fromStored('local', saved), sceneOf(localWorld(standUp)));
    });

    it('a model with no root transform keeps the tileset coordinates', () => {
        const frame = createModelFrame(libs, { world: new THREE.Matrix4().makeTranslation(5, 0, 0), rootTransform: undefined, mode: 'local' });
        expect(frame.toStored({ x: 6, y: 2, z: 3 })).toEqual([1, 2, 3]);
        near(frame.fromStored('local', [1, 2, 3]), { x: 6, y: 2, z: 3 });
        expect(frame.onEarth).toBe(false);
    });
});

describe('a model on the globe', () => {
    const frameOf = shift => createModelFrame(libs, { world: shiftBy(shift), rootTransform: ENU_TO_ECEF, mode: 'globe' });
    const georeference = toWgs84(...new THREE.Vector3().copy(content).applyMatrix4(placement).toArray());

    it('keeps the longitude, latitude and height of the model\'s own georeference: the shift that rests it on the ground is not in them', () => {
        const frame = frameOf(37.5);
        expect(frame.name).toBe('wgs84');
        const stored = frame.toStored(sceneOf(shiftBy(37.5)));
        expect(stored[0]).toBeCloseTo(georeference[0], 9);
        expect(stored[1]).toBeCloseTo(georeference[1], 9);
        // Down 37.5 m on screen is still the height the model has
        expect(stored[2]).toBeCloseTo(georeference[2], 3);
        // With no shift the same point has the same coordinates
        const unshifted = frameOf(0).toStored(sceneOf(shiftBy(0)));
        expect(unshifted[2]).toBeCloseTo(stored[2], 3);
    });

    it('shows a saved point at the same place of the model in a later session, whatever its shift is then', () => {
        const saved = frameOf(37.5).toStored(sceneOf(shiftBy(37.5)));
        // Another decimation of the geometry gave another ground: 12 m instead of 37.5 m
        near(frameOf(12).fromStored('wgs84', saved), sceneOf(shiftBy(12)), 3);
        near(frameOf(0).fromStored('wgs84', saved), sceneOf(shiftBy(0)), 3);
    });

    it('is placed even by a tileset with no root transform (its content is in Earth-centred coordinates)', () => {
        const frame = createModelFrame(libs, { world: new THREE.Matrix4(), rootTransform: undefined, mode: 'globe' });
        expect(frame.onEarth).toBe(true);
        const ecef = new THREE.Vector3(...new THREE.Vector3(1, 2, 3).applyMatrix4(placement).toArray());
        near(frame.fromStored('wgs84', frame.toStored(ecef)), ecef, 3);
    });
});

describe('a saved point of one frame in the other scene', () => {
    it('a point saved in the local frame shows at the same place of the model on the globe, through the root transform', () => {
        const local = createModelFrame(libs, { world: localWorld(standUp), rootTransform: ENU_TO_ECEF, mode: 'local' });
        const saved = local.toStored(sceneOf(localWorld(standUp)));
        const globe = createModelFrame(libs, { world: shiftBy(20), rootTransform: ENU_TO_ECEF, mode: 'globe' });
        const shown = globe.fromStored('local', saved);
        near(shown, sceneOf(shiftBy(20)), 3);
        // Where the model is: 6.37e6 m from the centre of the Earth, as the root transform places it
        expect(Math.hypot(shown.x, shown.y, shown.z)).toBeGreaterThan(6.3e6);
    });

    it('a point saved on the globe shows at the same place of the model in a flat scene', () => {
        const globe = createModelFrame(libs, { world: shiftBy(20), rootTransform: ENU_TO_ECEF, mode: 'globe' });
        const saved = globe.toStored(sceneOf(shiftBy(20)));
        const local = createModelFrame(libs, { world: localWorld(standUp), rootTransform: ENU_TO_ECEF, mode: 'local' });
        expect(local.onEarth).toBe(true);
        near(local.fromStored('wgs84', saved), sceneOf(localWorld(standUp)), 3);
    });

    it('a point saved on the globe has no place in the flat scene of a model that is not on the Earth', () => {
        for (const rootTransform of [undefined, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 20, 30, 1]]) {
            const flat = createModelFrame(libs, { world: new THREE.Matrix4(), rootTransform, mode: 'local' });
            expect(flat.onEarth).toBe(false);
            expect(flat.fromStored('wgs84', [10, 45, 100])).toBeNull();
            // Its own frame is always there
            expect(flat.fromStored('local', [1, 2, 3])).not.toBeNull();
        }
    });

    it('a point of a frame the viewer does not know, or without three numbers, has no place', () => {
        const frame = createModelFrame(libs, { world: new THREE.Matrix4(), rootTransform: ENU_TO_ECEF, mode: 'globe' });
        expect(frame.fromStored('projected', [1, 2, 3])).toBeNull();
        expect(frame.fromStored('wgs84', [1, 2])).toBeNull();
        expect(frame.fromStored('local', [1, 'x', 3])).toBeNull();
        expect(frame.fromStored(undefined, null)).toBeNull();
    });
});
