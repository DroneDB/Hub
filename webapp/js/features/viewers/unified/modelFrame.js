// @ts-check
/**
 * modelFrame - where the points a user measures on a model or a 3D Tiles set are, in what a measurements file keeps.
 *
 * Three frames are in play. The scene is what is on screen: on the globe the Earth-centred coordinates (ECEF) of the
 * tileset moved by the shift that rests it on the ground (UnifiedScene.groundGlobeTileset); in a flat scene the
 * local frame of the model brought back from the Earth (localizeTileset) and stood up (uprightTileset). The tileset
 * frame is the one the renderer builds the tiles in: the root transform of the tileset is part of each tile's own
 * matrix, so the world matrix of the tileset (its object) is only what the scene did to it, the shift or the
 * corrections above. The content frame is the one below the root transform: the east-north-up metres of a model
 * that has a place on the Earth (the root transform takes them to ECEF), or the model's own coordinates.
 *
 *   scene point = world x tileset point        tileset point = root transform x content point
 *
 * A model on the globe is saved in WGS84: the tileset point is the position of the model on the Earth, as its own
 * georeference gives it, without the ground shift (which comes from the geometry that happened to be sampled, so it
 * is not stable and is not part of the model). The shift stays in `world` and is applied again on load, so a
 * measurement shows at the same place on the model in a later session even if the shift is not the same. A model
 * in a flat scene is saved in its content frame, which does not depend on the corrections the viewer makes to show
 * it. Either file shows in either scene when the model has a place on the Earth (the root transform is the way from
 * one to the other); a WGS84 point of a model that has none is not placed.
 *
 * The matrices are those of the moment the frame was made, which is after the scene has placed the tileset.
 */
import { geocentricPlacementInverse } from './contentOrientation';
import { crsToWgs84, wgs84ToCrs } from '@/libs/map/crsProjection';
import { MODEL_FRAME } from '@/libs/map/measurementFormat';

/**
 * @template {Function} F
 * @param {F | null} helper
 * @returns {F}
 */
function required(helper) {
    if (!helper) throw new Error('The geocentric CRS (EPSG:4978) is not known to the projection library');
    return helper;
}

// The longitude, latitude and height of an ECEF point, and back (the helpers the scene grounds a tileset with: Giro3D's
// toGeodetic has an altitude that is off by a distance that grows with the latitude)
const geocentricToWgs84 = required(crsToWgs84('EPSG:4978'));
const wgs84ToGeocentric = required(wgs84ToCrs('EPSG:4978'));

/** @typedef {'globe' | 'local'} ModelSceneMode */

/** @typedef {import('@/libs/map/modelMeasurementConverter').ModelFrame} ModelFrame */

/** @param {unknown} transform @returns {transform is number[]} */
const isTransform = transform => Array.isArray(transform) && transform.length === 16 && transform.every(Number.isFinite);

/** @param {unknown} coordinates @returns {coordinates is number[]} */
const isPoint = coordinates => Array.isArray(coordinates) && coordinates.length >= 3 && coordinates.slice(0, 3).every(Number.isFinite);

/**
 * The frame of a placed tileset.
 * @param {{ THREE: any }} libs
 * @param {object} placement
 * @param {any} placement.world  the world matrix of the tileset's object: what the scene did to it (a THREE.Matrix4)
 * @param {unknown} [placement.rootTransform]  the `transform` of the root tile of the tileset (16 numbers), none when it has none
 * @param {ModelSceneMode} placement.mode  the scene the tileset is in
 * @returns {ModelFrame}
 */
export function createModelFrame(libs, { world, rootTransform, mode }) {
    const { THREE } = libs;
    const sceneFromTileset = world.clone();
    const tilesetFromScene = sceneFromTileset.clone().invert();
    // A tileset without a usable root transform has its content in its own frame
    const tilesetFromContent = isTransform(rootTransform) ? new THREE.Matrix4().fromArray(rootTransform) : new THREE.Matrix4();
    const contentFromTileset = tilesetFromContent.clone().invert();
    const globe = mode === 'globe';
    // On the globe the tileset frame is the Earth's; in a flat scene it is the Earth's only for a model that is placed on it
    const onEarth = globe || geocentricPlacementInverse(libs, isTransform(rootTransform) ? rootTransform : undefined) !== null;
    const name = globe ? MODEL_FRAME.WGS84 : MODEL_FRAME.LOCAL;

    return {
        name,
        onEarth,
        toStored(point) {
            const tileset = new THREE.Vector3(point.x, point.y, point.z).applyMatrix4(tilesetFromScene);
            if (globe) return geocentricToWgs84(tileset.x, tileset.y, tileset.z);
            const content = tileset.applyMatrix4(contentFromTileset);
            return [content.x, content.y, content.z];
        },
        fromStored(frame, coordinates) {
            if (!isPoint(coordinates)) return null;
            const [a, b, c] = coordinates;
            if (frame === MODEL_FRAME.WGS84) {
                if (!onEarth) return null;
                const [x, y, z] = wgs84ToGeocentric(a, b, c);
                return new THREE.Vector3(x, y, z).applyMatrix4(sceneFromTileset);
            }
            if (frame === MODEL_FRAME.LOCAL) return new THREE.Vector3(a, b, c).applyMatrix4(tilesetFromContent).applyMatrix4(sceneFromTileset);
            return null;
        }
    };
}
