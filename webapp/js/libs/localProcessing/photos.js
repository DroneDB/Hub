// @ts-check
/** The photos and the ground control files of a selection of the explorer. */
import ddb from 'ddb';
import { createLimiter } from '@/libs/concurrency';
import { SEARCH_CONCURRENCY } from '@/libs/dataset/selection';
import { IMAGE_TYPES } from '@/libs/findEntries';
import { isHeld, sourcePathsOf } from '@/libs/photogrammetry/sourceSelection';

const GCP_FILE = 'gcp_list.txt';

/** A folder of this dataset (not a nested dataset, which is a dataset of its own). @param {any} entry */
const isFolder = entry => ddb.entry.isDirectory(entry) && !ddb.entry.isNestedDataset(entry);

/** @param {any} entry */
const isPhoto = entry => IMAGE_TYPES.includes(entry.type);

/** @param {string} path */
const isGcpFile = path => ddb.pathutils.basename(path).toLowerCase() === GCP_FILE;

/** Whether the selection has something that photos can come from. @param {any[]} files */
export const mayHoldPhotos = files => files.some(f => isPhoto(f.entry) || isFolder(f.entry));

/** The deepest folder that holds all the paths ('' is the root). @param {string[]} paths */
export function commonFolder(paths) {
    let common = null;
    for (const path of paths) {
        const folders = path.split('/').slice(0, -1);
        if (common === null) common = folders;
        const differs = common.findIndex((name, i) => name !== folders[i]);
        if (differs >= 0) common = common.slice(0, differs);
    }
    return (common ?? []).join('/');
}

/** @param {any} entry */
const photoOf = entry => ({
    path: entry.path,
    hash: entry.hash,
    size: entry.size,
    width: entry.properties?.width ?? null,
    height: entry.properties?.height ?? null
});

const byPath = (/** @type {string} */ a, /** @type {string} */ b) => (a < b ? -1 : Number(a > b));

/**
 * The photos of the selected files and folders, without the results of earlier runs and the files the Registry says are
 * not photos, and the ground control files among them. A photo selected both alone and with its folder counts once.
 * The list of the preview is capped, so only what it leaves out is read from it.
 * WebSfM refuses a launch with a photo that has no hash, as it checks each download against it: those are only counted.
 * @param {any} dataset
 * @param {any[]} files  the selected items of the explorer
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function collectPhotos(dataset, files, { signal } = {}) {
    const folders = sourcePathsOf(files.filter(f => isFolder(f.entry)));
    const alone = files.map(f => f.entry).filter(entry => !ddb.entry.isDirectory(entry));
    const limiter = createLimiter(SEARCH_CONCURRENCY);
    const search = (/** @type {string} */ query, /** @type {string} */ folder, /** @type {number} */ type) =>
        limiter.run(() => dataset.search(query, { path: folder || undefined, recursive: true, type, signal }));

    const [preview, found, control] = await Promise.all([
        dataset.previewPhotogrammetry({ paths: sourcePathsOf(files) }, { signal }),
        Promise.all(folders.flatMap(folder => IMAGE_TYPES.map(type => search('*', folder, type)))),
        Promise.all(folders.map(folder => search(GCP_FILE, folder, undefined)))
    ]);

    const excluded = new Set(preview.exclude);
    const isKept = (/** @type {string} */ path) => !excluded.has(path) && !isHeld(excluded, path);
    const kept = new Map([...alone.filter(isPhoto), ...found.flat()]
        .filter(entry => isKept(entry.path))
        .map(entry => [entry.path, photoOf(entry)]));
    const photos = [...kept.values()].filter(photo => photo.hash);
    const gcpFiles = new Set([...alone, ...control.flat()].map(entry => entry.path).filter(path => isGcpFile(path) && isKept(path)));

    return {
        photos: photos.sort((a, b) => byPath(a.path, b.path)),
        withoutHash: kept.size - photos.length,
        gcpFiles: [...gcpFiles].sort(byPath)
    };
}
