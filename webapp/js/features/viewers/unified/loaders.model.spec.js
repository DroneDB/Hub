/**
 * A model opens on the globe, at its position, when its 3D Tiles place it on the Earth, and in a
 * flat local frame, upright, otherwise (also when its entry is flagged local). The scene is built
 * once, for the right frame, after the root of the tileset is read.
 */
import { describe, it, expect } from 'vitest';
import ddb from 'ddb';
import { LOADERS } from './loaders';
import { recordingScene } from './fixtures/recordingScene';

// A root transform from a local east-north-up frame to Earth-centred coordinates (near 41 deg N)
const ECEF = [
    0.9895365974240738, 0.144282092992812, 0, 0,
    -0.09508711820781401, 0.6521404109026098, 0.7521112447096563, 0,
    0.10851618455013821, -0.7442416019743783, 0.6590361716789842, 0,
    693139.4980681655, -4753790.898311776, 4181366.8952291664, 1
];
const LOCAL = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** The dataset of a model whose tileset.json starts with `root` (null: the tileset cannot be read) */
function datasetOf(root) {
    const reads = [];
    const dataset = {
        reads,
        Entry: () => ({
            get3DTiles: () => '/tiles/tileset.json',
            readArtifactJson: async role => { reads.push(role); return root; }
        })
    };
    return dataset;
}

const model = properties => ({ path: 'odm_textured_model_geo.obj', type: ddb.entry.type.MODEL, properties });
const names = scene => scene.calls.map(c => c[0]);

describe('the 3D model loader', () => {
    it('opens a model whose tileset is placed on the Earth on the globe: constrained, framed from the globe, grounded after the first render', async () => {
        const scene = recordingScene();
        const dataset = datasetOf({ root: { transform: ECEF } });

        await LOADERS[ddb.entry.type.MODEL](scene, model({}), dataset);

        expect(scene.calls[0]).toEqual(['setupGlobe', { nav: 'constrained' }]);
        expect(names(scene)).toEqual(['setupGlobe', 'frameGlobe', 'addGlobeBasemap', 'groundGlobeTileset', 'frameGlobe']);
        // The camera is framed again on the box rested on the ground
        expect(scene.calls[4][1]).toEqual({ grounded: true });
        // The model stays in the frame of the Earth: not brought back to a local one
        expect(names(scene)).not.toContain('localizeTileset');
        expect(names(scene)).not.toContain('uprightTileset');
        expect(dataset.reads).toEqual(['model.3dtiles']);
    });

    it('does not move the camera of a user who moved it while the model loaded', async () => {
        const scene = recordingScene();
        scene.waitForFirstRender = async () => { scene.userInteracted = true; return true; };

        await LOADERS[ddb.entry.type.MODEL](scene, model({}), datasetOf({ root: { transform: ECEF } }));

        expect(names(scene)).toEqual(['setupGlobe', 'frameGlobe', 'addGlobeBasemap', 'groundGlobeTileset']);
    });

    it('opens a model whose tileset is in a local frame flat and upright, with the free trackball', async () => {
        const scene = recordingScene();

        await LOADERS[ddb.entry.type.MODEL](scene, model({}), datasetOf({ root: { transform: LOCAL } }));

        expect(scene.calls[0]).toEqual(['setupInstance', 'EPSG:3857', { nav: 'free' }]);
        expect(names(scene)).toEqual(['setupInstance', 'localizeTileset', 'frameBox', 'uprightTileset']);
        expect(names(scene)).not.toContain('setupGlobe');
    });

    it('opens a model flat when its tileset has no root transform or cannot be read', async () => {
        for (const root of [{ root: {} }, null]) {
            const scene = recordingScene();
            await LOADERS[ddb.entry.type.MODEL](scene, model({}), datasetOf(root));
            expect(names(scene)).toEqual(['setupInstance', 'localizeTileset', 'frameBox', 'uprightTileset']);
        }
    });

    it('opens a model flagged local flat, even when its tileset is placed on the Earth', async () => {
        const scene = recordingScene();
        const dataset = datasetOf({ root: { transform: ECEF } });

        await LOADERS[ddb.entry.type.MODEL](scene, model({ georeferenced: false }), dataset);

        expect(scene.calls[0]).toEqual(['setupInstance', 'EPSG:3857', { nav: 'free' }]);
        expect(names(scene)).toEqual(['setupInstance', 'localizeTileset', 'frameBox', 'uprightTileset']);
        // The flag decides: the tileset is not even read
        expect(dataset.reads).toEqual([]);
    });
});
