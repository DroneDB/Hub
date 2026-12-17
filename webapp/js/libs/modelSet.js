// @ts-check
/**
 * A 3D model exported in blocks (DJI Terra, ContextCapture): a folder that holds the `metadata.xml` of the mesh (its
 * coordinate system and origin, which libddb reads as the georeference of every block, and names as the entry's
 * `georefSource`) and the blocks, each a model in a folder right below it (`terra_obj/Block0/Block0.obj`, ...) or in the
 * folder itself. The blocks share one frame, so shown together they are the whole model. The explorer offers to open
 * such a folder in the 3D viewer, which shows the 3D Tiles of its blocks as one tileset
 * (features/viewers/unified/modelSet.js); once every block is built, the metadata.xml is its entry point (its icon, and
 * opening it opens the whole model).
 */
import ddb from 'ddb';
import { viewerUrl } from '@/libs/views/viewLinks';
import { ArtifactRole, findArtifactIn } from '@/libs/ddb/buildArtifacts';

const { pathutils } = ddb;
const T = ddb.entry.type;

/** The file that makes a folder a model in blocks. */
export const MODEL_SET_METADATA = 'metadata.xml';

/** The action that opens a model in blocks whole, as the explorer, its detail panel and the viewer of a block name it. */
export const OPEN_MODEL_SET = Object.freeze({ label: 'Open complete 3D model', icon: 'fa-solid fa-cubes' });

/** The name of an entry, in lower case. @param {{ path?: string }} entry */
const nameOf = entry => pathutils.basename(entry?.path || '').toLowerCase();

/** The folder of a dataset path: '' for the root. @param {string} path */
const folderOf = path => pathutils.getParentFolder(path) ?? '';

/** Whether `entry` is a metadata.xml. @param {{ path?: string, type?: number }} entry */
const isModelSetMetadata = entry => entry.type !== T.DIRECTORY && nameOf(entry) === MODEL_SET_METADATA;

/**
 * @typedef {object} ModelSet
 * @property {string} folder     the dataset path of the folder of its metadata.xml ('' for the root)
 * @property {Array<{ path: string, properties?: any, artifacts?: any[] }>} blocks  the models it places, by path
 * @property {boolean} built     every block has its 3D Tiles: the whole model opens
 */

/**
 * The blocks of the model in blocks of `folder`: the models that libddb placed with the metadata.xml of the folder (their
 * `georefSource`), in the order of their numbers. A model beside a metadata.xml that did not place it (one that is not
 * a model's, or an index from before libddb read them) is not a block.
 * @template {{ path: string, properties?: any, artifacts?: any[] }} E
 * @param {string} folder  the dataset path of the folder
 * @param {E[]} models  the models found in the folder and below it
 * @returns {E[]}
 */
export function blocksOf(folder, models) {
    return models
        .filter(m => {
            const source = m.properties?.georefSource;
            return typeof source === 'string' && folderOf(source) === folder && nameOf({ path: source }) === MODEL_SET_METADATA;
        })
        .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
}

/**
 * The model in blocks of `folder`, read from the dataset: null when its metadata.xml places fewer than two models.
 * @param {{ search: Function }} dataset
 * @param {string} folder
 * @returns {Promise<ModelSet | null>}
 */
export async function readModelSet(dataset, folder) {
    const blocks = blocksOf(folder, await dataset.search('*', { path: folder, recursive: true, type: T.MODEL }));
    if (blocks.length < 2) return null;
    return { folder, blocks, built: blocks.every(b => !!findArtifactIn(b, ArtifactRole.MODEL_3DTILES)) };
}

/**
 * Marks the metadata.xml among the explorer items of a folder when it places a model in blocks: the item gets the set
 * (`modelSet`), and, when every block is built, the icon of the whole model, as the entry point that opens it. Read once
 * per listing, before it is shown, and only for a folder with a metadata.xml and a folder or a model beside it; a
 * folder that cannot be read leaves the items as they are.
 * @template {{ entry?: { path: string, type?: number }, icon?: string, modelSet?: ModelSet }} I
 * @param {any} dataset  the dataset of the items (null: nothing is read)
 * @param {I[]} items
 * @returns {Promise<I[]>}
 */
export async function markModelSet(dataset, items) {
    const metadata = items.find(i => i?.entry && isModelSetMetadata(i.entry));
    if (!dataset || !metadata || !items.some(i => i?.entry?.type === T.DIRECTORY || i?.entry?.type === T.MODEL)) return items;
    try {
        const set = await readModelSet(dataset, folderOf(metadata.entry.path));
        if (set) {
            metadata.modelSet = set;
            if (set.built) metadata.icon = OPEN_MODEL_SET.icon;
        }
    } catch (e) {
        console.warn('Could not read the blocks of a model:', e);
    }
    return items;
}

/**
 * The model in blocks among the explorer items of a folder (markModelSet), or null.
 * @param {Array<{ modelSet?: ModelSet }>} items
 * @returns {ModelSet | null}
 */
export function modelSetIn(items) {
    return (items || []).find(i => i?.modelSet)?.modelSet ?? null;
}

/**
 * Where the 3D viewer opens the model in blocks of `folder`.
 * @param {{ org: string, ds: string }} dataset
 * @param {string} folder  the dataset path of the folder ('' for the root)
 * @param {{ viewerOnly?: boolean }} [options]  viewerOnly: from a viewer opened as Viewer only, so it stays one
 */
export function modelSetUrl(dataset, folder, { viewerOnly = false } = {}) {
    return viewerUrl({ baseUrl: '', org: dataset.org, ds: dataset.ds, path: folder, view: 'unified', viewerOnly });
}

/**
 * Opens the model in blocks of `folder` in the 3D viewer, in a tab of its own as a file's viewer.
 * @param {{ org: string, ds: string }} dataset
 * @param {string} folder
 */
export function openModelSet(dataset, folder) {
    window.open(modelSetUrl(dataset, folder), `${folder}-unified`);
}

/**
 * The model in blocks that the model `entry` is one block of: the one of the metadata.xml that placed it. Null when
 * no metadata.xml placed it, or it is the only block.
 * @param {{ search: Function }} dataset
 * @param {{ path: string, properties?: any }} entry
 * @returns {Promise<ModelSet | null>}
 */
export async function modelSetOfBlock(dataset, entry) {
    const source = entry?.properties?.georefSource;
    if (typeof source !== 'string' || nameOf({ path: source }) !== MODEL_SET_METADATA) return null;
    const set = await readModelSet(dataset, folderOf(source));
    return set && set.blocks.some(b => b.path === entry.path) ? set : null;
}
