// @ts-check
/**
 * globePlacement - the one rule that decides whether the 3D Tiles of an entry open on the globe
 * or in a flat local scene.
 *
 * An entry the index flagged `georeferenced: false` is local. A 3D Tiles archive is otherwise on
 * the globe (libddb flags it at index time from the root bounding volume). A model's entry carries
 * no such flag, and the same tileset of a model with no georeference sits in a local frame: it is on
 * the globe only when the root transform of its tileset places it on the Earth.
 */
import ddb from 'ddb';
import { geocentricPlacementInverse } from './contentOrientation';

/**
 * Whether the tileset of `entry` opens on the globe.
 *
 * @param {{ THREE: any }} libs
 * @param {{ type?: number, properties?: { georeferenced?: boolean } }} entry
 * @param {() => Promise<number[] | null | undefined>} [readRootTransform]  the `transform` of the root
 *   tile of the tileset: asked for only when the decision needs it (a model that is not flagged local)
 * @returns {Promise<boolean>}
 */
export async function opensOnGlobe(libs, entry, readRootTransform) {
    if (entry.properties && entry.properties.georeferenced === false) return false;
    if (entry.type !== ddb.entry.type.MODEL) return true;
    const transform = readRootTransform ? await readRootTransform() : null;
    return geocentricPlacementInverse(libs, transform ?? undefined) !== null;
}
