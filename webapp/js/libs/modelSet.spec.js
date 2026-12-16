/**
 * A model exported in blocks (DJI Terra): a folder with its metadata.xml and the models it placed (their georefSource,
 * which libddb writes). The explorer marks the metadata.xml of such a folder, and makes it the entry point of the whole
 * model once every block is built; the viewer of a block finds the model from the block's georefSource.
 */
import { describe, it, expect, vi } from 'vitest';
import ddb from 'ddb';
import { blocksOf, markModelSet, modelSetIn, modelSetOfBlock, OPEN_MODEL_SET } from './modelSet';

const T = ddb.entry.type;
const TILES = [{ role: 'model.3dtiles', url: '/b/tileset.json' }];
/** A model placed by `source` (none: placed by no sidecar), built unless `built` is false */
const model = (path, source, { built = true } = {}) => ({
    path, type: T.MODEL, properties: source ? { georefSource: source } : {}, artifacts: built ? TILES : []
});
const item = (path, type = T.GENERIC) => ({ icon: 'fa-solid fa-file', entry: { path, type } });

describe('blocksOf', () => {
    it('keeps the models that the metadata.xml of the folder placed, in the order of their numbers', () => {
        const models = [
            model('t/Block10/Block10.obj', 't/metadata.xml'), model('t/Block2/Block2.obj', 't/metadata.xml'),
            model('t/Block1/Block1.obj', 't/Metadata.XML'),
            // Placed by another file, by the metadata.xml of another folder, by none
            model('t/odm/odm.obj', 't/odm/coords.txt'), model('t/Block3/Block3.obj', 't/Block3/metadata.xml'), model('t/x.obj')
        ];
        expect(blocksOf('t', models).map(m => m.path)).toEqual(['t/Block1/Block1.obj', 't/Block2/Block2.obj', 't/Block10/Block10.obj']);
    });
});

/** A dataset whose search finds `models` below the folder asked for */
function datasetOf(models, { fail = false } = {}) {
    const search = vi.fn(async (_query, { path }) => {
        if (fail) throw new Error('403');
        return models.filter(m => !path || m.path.startsWith(`${path}/`));
    });
    return { search };
}

const TERRA = [model('terra_obj/Block0/Block0.obj', 'terra_obj/metadata.xml'), model('terra_obj/Block1/Block1.obj', 'terra_obj/metadata.xml')];
const terraItems = () => [item('terra_obj/Block0', T.DIRECTORY), item('terra_obj/Block1', T.DIRECTORY), item('terra_obj/metadata.xml')];

describe('markModelSet', () => {
    it.each([
        ['every block built: the entry point, with the icon of the whole model', TERRA, { blocks: 2, built: true }, OPEN_MODEL_SET.icon],
        ['a block not built yet: marked, its icon kept', [TERRA[0], model('terra_obj/Block1/Block1.obj', 'terra_obj/metadata.xml', { built: false })],
            { blocks: 2, built: false }, 'fa-solid fa-file'],
        ['one block only', [TERRA[0]], null, 'fa-solid fa-file'],
        ['blocks indexed before libddb named the metadata.xml', [model('terra_obj/Block0/Block0.obj'), model('terra_obj/Block1/Block1.obj')], null, 'fa-solid fa-file']
    ])('%s', async (_, models, expected, icon) => {
        const items = await markModelSet(datasetOf(models), terraItems());
        const metadata = items[2];
        expect(metadata.modelSet ? { blocks: metadata.modelSet.blocks.length, built: metadata.modelSet.built } : null).toEqual(expected);
        expect(metadata.icon).toBe(icon);
        expect(modelSetIn(items)?.folder ?? null).toBe(expected ? 'terra_obj' : null);
    });

    it('reads nothing for a folder without a metadata.xml and something beside it, and leaves the items when it cannot read', async () => {
        for (const items of [[item('a/metadata.xml')], [item('a/Block0', T.DIRECTORY), item('a/notes.xml')], []]) {
            const dataset = datasetOf(TERRA);
            await markModelSet(dataset, items);
            expect(dataset.search).not.toHaveBeenCalled();
        }
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const items = await markModelSet(datasetOf(TERRA, { fail: true }), terraItems());
        expect(modelSetIn(items)).toBeNull();
    });
});

describe('modelSetOfBlock', () => {
    it.each([
        ['a block of DJI Terra', TERRA[1], 'terra_obj'],
        ['a model placed by another file', model('odm/odm_texturing/a.obj', 'odm/odm_georeferencing/coords.txt'), null],
        ['a model placed by nothing', model('other/house.obj'), null],
        ['the only block', model('one/Block0/Block0.obj', 'one/metadata.xml'), null]
    ])('%s', async (_, entry, folder) => {
        const set = await modelSetOfBlock(datasetOf([...TERRA, model('one/Block0/Block0.obj', 'one/metadata.xml')]), entry);
        expect(set?.folder ?? null).toBe(folder);
    });
});
