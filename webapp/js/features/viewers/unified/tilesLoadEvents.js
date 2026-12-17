// @ts-check
/**
 * Giro3D's Tiles3D waits for the first content of its tileset with the 3d-tiles-renderer event "load-content", which the
 * renderer still sends but calls deprecated: it logs a warning each time a listener of it is added or removed (twice on
 * every tileset the 3D viewer opens). The renderer sends "load-tileset" (a tileset, the root first) and "load-model" (the
 * model of a tile) where it sent "load-content", right after it in the same call, so a listener of "load-content" is
 * given those two: it is called at the same moments for the tilesets and the models, and nothing is logged.
 */

/** The events of the renderer that replace "load-content", as its warning says. */
export const CURRENT_LOAD_EVENTS = Object.freeze(['load-tileset', 'load-model']);

/**
 * Makes the listeners of "load-content" of a TilesRenderer listen to CURRENT_LOAD_EVENTS instead. Called before the
 * entity is added to the instance, where Giro3D adds its listener.
 * @param {{ addEventListener: Function, removeEventListener: Function } | null | undefined} tiles  the renderer of a Tiles3D
 */
export function listenWithCurrentLoadEvents(tiles) {
    if (!tiles || typeof tiles.addEventListener !== 'function' || typeof tiles.removeEventListener !== 'function') return;
    const add = tiles.addEventListener;
    const remove = tiles.removeEventListener;
    /** @param {Function} method @returns {(type: string, listener: Function) => void} */
    const translated = method => (type, listener) => {
        if (type !== 'load-content') method.call(tiles, type, listener);
        else for (const current of CURRENT_LOAD_EVENTS) method.call(tiles, current, listener);
    };
    tiles.addEventListener = translated(add);
    tiles.removeEventListener = translated(remove);
}
