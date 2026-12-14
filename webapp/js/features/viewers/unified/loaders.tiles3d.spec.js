/**
 * A 3D Tiles archive is streamed with the decoders of this server: the basis transcoder and the
 * Draco decoder come from /wasm (webpack copies them), never from the renderer's defaults, which
 * are unpkg.com addresses (no tiles on an air-gapped install, unpinned remote code in a worker).
 */
import { describe, it, expect } from 'vitest';
import ddb from 'ddb';
import { LOADERS } from './loaders';
import { recordingScene } from './fixtures/recordingScene';

function fakeScene(options) {
    class Tiles3D {
        constructor(opts) { options.push(opts); this.tiles = {}; }
        getBoundingBox() { return null; }
    }
    return {
        view: {},
        libs: { Tiles3D, CoordinateSystem: { epsg3857: 'EPSG:3857' } },
        setupGlobe() {},
        setupInstance() {},
        shadeUntexturedTiles() {},
        configureTilesetStreaming() {},
        instance: { add: async () => {} }
    };
}

describe('3D Tiles loader', () => {
    it('points Tiles3D at the local Draco and basis decoders', async () => {
        const options = [];
        const dataset = { Entry: () => ({ get3DTiles: () => '/orgs/o/ds/d/tiles/tileset.json' }) };
        const entry = { path: 'a.3tz', type: ddb.entry.type.TILES3D, properties: {} };

        await expect(LOADERS[ddb.entry.type.TILES3D](fakeScene(options), entry, dataset)).rejects.toThrow(/empty or invalid/);

        expect(options).toHaveLength(1);
        expect(options[0]).toMatchObject({
            url: '/orgs/o/ds/d/tiles/tileset.json',
            dracoDecoderPath: '/wasm/draco/',
            ktx2DecoderPath: '/wasm/basis/'
        });
    });

    describe('frame of the scene', () => {
        const dataset = { Entry: () => ({ get3DTiles: () => '/tiles/tileset.json' }) };
        const archive = properties => ({ path: 'a.3tz', type: ddb.entry.type.TILES3D, properties });
        const names = scene => scene.calls.map(c => c[0]);

        it('puts an archive that is not flagged local on the globe, grounded after its first render', async () => {
            const scene = recordingScene();

            await LOADERS[ddb.entry.type.TILES3D](scene, archive({}), dataset);

            expect(scene.calls[0]).toEqual(['setupGlobe', { nav: 'constrained' }]);
            expect(names(scene)).toEqual(['setupGlobe', 'frameGlobe', 'addGlobeBasemap', 'groundGlobeTileset', 'frameGlobe']);
        });

        it('grounds the archive on its first frame when the loading indicator gave up waiting', async () => {
            const scene = recordingScene();
            const later = [];
            scene.waitForFirstRender = async () => false;
            scene.afterFirstRender = (ready, settle) => later.push(settle);

            await LOADERS[ddb.entry.type.TILES3D](scene, archive({}), dataset);
            expect(names(scene)).toEqual(['setupGlobe', 'frameGlobe', 'addGlobeBasemap']);
            later[0]();

            expect(names(scene)).toEqual(['setupGlobe', 'frameGlobe', 'addGlobeBasemap', 'groundGlobeTileset', 'frameGlobe']);
        });

        it('puts an archive flagged local in a flat scene, upright, with the free trackball', async () => {
            const scene = recordingScene();

            await LOADERS[ddb.entry.type.TILES3D](scene, archive({ georeferenced: false }), dataset);

            expect(scene.calls[0]).toEqual(['setupInstance', 'EPSG:3857', { nav: 'free' }]);
            expect(names(scene)).toEqual(['setupInstance', 'frameBox', 'uprightTileset']);
        });
    });
});
