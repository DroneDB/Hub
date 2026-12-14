// @ts-nocheck
/**
 * A scene that records the calls a tileset loader makes, in order, for the specs of the loaders.
 */
import * as THREE from 'three';

const BOX = { min: { x: -1, y: -1, z: -1 }, max: { x: 1, y: 1, z: 1 } };

/** @returns the scene, its `calls` being the [name, ...args] of each call */
export function recordingScene() {
    const calls = [];
    const record = name => (...args) => { calls.push([name, ...args]); return args[0]; };
    class Tiles3D {
        constructor() { this.tiles = { group: { children: [{}] } }; }
        getBoundingBox() { return BOX; }
    }
    const scene = {
        calls,
        view: {},
        userInteracted: false,
        libs: { Tiles3D, THREE, CoordinateSystem: { epsg3857: 'EPSG:3857' } },
        setupGlobe: (options) => calls.push(['setupGlobe', options]),
        setupInstance: (crs, options) => calls.push(['setupInstance', crs, options]),
        shadeUntexturedTiles() {},
        configureTilesetStreaming() {},
        registerLayer() {},
        instance: { add: async () => {} },
        frameGlobe: (tileset, box) => calls.push(['frameGlobe', box]),
        addGlobeBasemap: () => calls.push(['addGlobeBasemap']),
        groundGlobeTileset: (tileset, box) => { calls.push(['groundGlobeTileset', box]); return { grounded: true }; },
        frameBox: record('frameBox'),
        localizeTileset: (tileset, box) => { calls.push(['localizeTileset']); return box; },
        uprightTileset: () => calls.push(['uprightTileset']),
        waitForFirstRender: async () => true,
        afterFirstRender() {}
    };
    return scene;
}
