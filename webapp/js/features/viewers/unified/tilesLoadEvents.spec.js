/**
 * The renderer of a 3D tileset (3d-tiles-renderer's TilesRenderer, the one Giro3D's Tiles3D makes) logs a deprecation
 * warning when a listener of "load-content" is added or removed, which Giro3D does on every tileset. A tileset of the 3D
 * viewer answers that listener with the current events, at the same moments, and logs nothing.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import ddb from 'ddb';
import { TilesRenderer } from '3d-tiles-renderer';
import { LOADERS } from './loaders';
import { recordingScene } from './fixtures/recordingScene';
import { listenWithCurrentLoadEvents } from './tilesLoadEvents';

/** What Giro3D's Tiles3D does when it is added: it waits for the first content, then stops listening. */
function giro3dWaitsForContent(tiles) {
    const seen = [];
    const success = event => {
        seen.push(event.type);
        tiles.removeEventListener('load-content', success);
    };
    tiles.addEventListener('load-content', success);
    return seen;
}

/** The events the renderer sends once the root tileset is loaded, in its order. */
const rootLoaded = tiles => ['needs-update', 'load-content', 'load-tileset'].forEach(type => tiles.dispatchEvent({ type, tileset: {} }));

afterEach(() => vi.restoreAllMocks());

describe('listenWithCurrentLoadEvents', () => {
    it('calls a listener of load-content when the root tileset is loaded, once, and logs no warning', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const tiles = new TilesRenderer();
        listenWithCurrentLoadEvents(tiles);
        const seen = giro3dWaitsForContent(tiles);
        rootLoaded(tiles);
        rootLoaded(tiles);
        expect(seen).toEqual(['load-tileset']);
        expect(warn).not.toHaveBeenCalled();
    });

    it('calls it for the model of a tile too, and leaves the other events as they are', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const tiles = new TilesRenderer();
        listenWithCurrentLoadEvents(tiles);
        const content = vi.fn();
        const model = vi.fn();
        tiles.addEventListener('load-content', content);
        tiles.addEventListener('load-model', model);
        tiles.dispatchEvent({ type: 'load-model', scene: {}, tile: {} });
        expect(content).toHaveBeenCalledTimes(1);
        expect(model).toHaveBeenCalledTimes(1);
        tiles.removeEventListener('load-model', model);
        tiles.dispatchEvent({ type: 'load-model', scene: {}, tile: {} });
        expect(content).toHaveBeenCalledTimes(2);
        expect(model).toHaveBeenCalledTimes(1);
    });
});

describe('a tileset of the 3D viewer', () => {
    it('is added to the scene without the deprecation warning of load-content', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const scene = recordingScene();
        let seen = null;
        scene.libs.Tiles3D = class {
            constructor() { this.tiles = new TilesRenderer(); }
            getBoundingBox() { return null; }
        };
        scene.instance.add = async entity => {
            if (!entity.tiles) return;
            seen = giro3dWaitsForContent(entity.tiles);
            rootLoaded(entity.tiles);
        };
        const dataset = { Entry: () => ({ get3DTiles: () => '/tiles/tileset.json' }) };
        await LOADERS[ddb.entry.type.TILES3D](scene, { path: 'a.3tz', type: ddb.entry.type.TILES3D, properties: {} }, dataset).catch(() => {});
        expect(seen).toEqual(['load-tileset']);
        expect(warn.mock.calls.flat().join('\n')).not.toMatch(/load-content/);
    });
});
