// @ts-check
/**
 * A 3D model exported in blocks (DJI Terra, ContextCapture): a folder that holds the `metadata.xml` of the mesh (its
 * coordinate system and origin, which libddb reads as the georeference of every block) and the blocks, each a model in
 * a folder right below it (`terra_obj/Block0/Block0.obj`, ...) or in the folder itself. The blocks share one frame, so
 * shown together they are the whole model. The explorer offers to open such a folder in the 3D viewer, which shows the
 * 3D Tiles of its blocks as one tileset (features/viewers/unified/modelSet.js).
 */
import ddb from 'ddb';

const { pathutils } = ddb;

/** The file that makes a folder a model in blocks. */
export const MODEL_SET_METADATA = 'metadata.xml';

/** The name of an entry, in lower case. @param {{ path?: string }} entry */
const nameOf = entry => pathutils.basename(entry?.path || '').toLowerCase();

/**
 * Whether the entries listed in a folder are those of a model in blocks: its metadata.xml and at least one folder or
 * model beside it (a metadata.xml alone is any file).
 * @param {Array<{ entry?: { path?: string, type?: number } }>} items  the explorer items of the folder
 */
export function holdsModelSet(items) {
    const entries = (items || []).map(i => i?.entry).filter(Boolean);
    const T = ddb.entry.type;
    return entries.some(e => e.type !== T.DIRECTORY && nameOf(e) === MODEL_SET_METADATA)
        && entries.some(e => e.type === T.DIRECTORY || e.type === T.MODEL);
}

/**
 * The blocks of the model in blocks of `folder`: the models in it and in the folders right below it, by path.
 * @template {{ path: string }} E
 * @param {string} folder  the dataset path of the folder
 * @param {E[]} models  the models found in the folder and below it
 * @returns {E[]}
 */
export function blocksOf(folder, models) {
    const prefix = folder ? `${folder}/` : '';
    return models
        .filter(m => m.path.startsWith(prefix) && m.path.slice(prefix.length).split('/').length <= 2)
        .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
}
