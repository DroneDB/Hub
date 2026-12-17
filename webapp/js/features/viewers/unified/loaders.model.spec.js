/**
 * A model opens on the globe, at its position, when its 3D Tiles place it on the Earth, and in a
 * flat local frame, upright, otherwise (also when its entry is flagged local). The scene is built
 * once, for the right frame, after the root of the tileset is read.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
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

describe('the loader of a model in blocks (a folder with the metadata.xml of DJI Terra)', () => {
    const folder = { path: 'terra_obj', type: ddb.entry.type.DIRECTORY };
    const blockPath = i => `terra_obj/Block${i}/Block${i}.obj`;
    /** Blocks 0 to 2; `unbuilt` have no 3D Tiles yet */
    function blocksDataset(unbuilt = []) {
        return {
            search: async () => [2, 0, 1].map(i => ({ path: blockPath(i), type: ddb.entry.type.MODEL, properties: { georefSource: 'terra_obj/metadata.xml' } })),
            Entry: e => {
                const built = !unbuilt.some(i => e.path === blockPath(i));
                return {
                    get3DTiles: () => (built ? `/b/${e.path}/tileset.json` : null),
                    readArtifactJson: async () => ({
                        geometricError: 10,
                        root: { transform: ECEF, geometricError: 10, boundingVolume: { sphere: [0, 0, 0, 5] }, children: [{ geometricError: 0, boundingVolume: { sphere: [0, 0, 0, 5] }, content: { uri: 'LOD-0/a.b3dm' } }] }
                    })
                };
            }
        };
    }
    /** The composed tileset the viewer was given, read from its Blob */
    async function composed() {
        const blob = URL.createObjectURL.mock.calls[0][0];
        return JSON.parse(await blob.text());
    }
    afterEach(() => vi.restoreAllMocks());

    it('shows the built blocks as one model on the globe, names those not built yet, and lets the tileset go once shown', async () => {
        vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:composed');
        const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const scene = { ...recordingScene(), notify: { info: vi.fn() } };

        await LOADERS[ddb.entry.type.DIRECTORY](scene, folder, blocksDataset([1]));

        expect(scene.calls[0]).toEqual(['setupGlobe', { nav: 'constrained' }]);
        // The tiles of each built block, read from where its tileset.json is
        expect((await composed()).root.children.map(c => c.children[0].content.uri)).toEqual([0, 2].map(i => new URL(`/b/${blockPath(i)}/LOD-0/a.b3dm`, window.location.href).href));
        expect(scene.notify.info).toHaveBeenCalledWith('1 of 3 blocks are not shown: their 3D Tiles are not built yet (Block1.obj).', expect.anything());
        expect(revoke).toHaveBeenCalledWith('blob:composed');
    });

    it('says so when no block is built yet', async () => {
        const scene = { ...recordingScene(), notify: { info: vi.fn() } };
        await expect(LOADERS[ddb.entry.type.DIRECTORY](scene, folder, blocksDataset([0, 1, 2]))).rejects.toThrow(/None of its 3 blocks/);
    });

    it('names the dataset when the blocks are looked for in its root', async () => {
        const root = { path: '', type: ddb.entry.type.DIRECTORY, label: 'Quarry' };
        await expect(LOADERS[ddb.entry.type.DIRECTORY](recordingScene(), root, { search: async () => [] })).rejects.toThrow(/^The dataset 'Quarry' holds no 3D model in blocks/);
    });
});
