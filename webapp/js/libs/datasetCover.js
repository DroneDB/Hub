// @ts-check
/**
 * The cover of a dataset (its thumbnail in the dataset list): a file in the dataset root whose name is one of the
 * server's candidates (`datasetThumbnailCandidates` of /sys/features; the server shows the first one the dataset has).
 * Every place that sets or removes a cover (the Edit dataset window, Dataset Settings, Set as Dataset Thumbnail) goes
 * through here, so a new cover is always the one the server shows.
 */
import reg from '@/libs/api/sharedRegistry';
import { Features } from '@/libs/features';
import { fetchImageBlob } from '@/libs/imageBlob';
import { can } from '@/libs/datasetPermissions';

/**
 * The server's default candidates, used only when the features did not load: the order is the server's (the first one
 * a dataset has is its cover). It is never read once the server's list is present.
 */
const FALLBACK_CANDIDATES = Object.freeze([
    'thumbnail.webp', 'thumbnail.jpg', 'thumbnail.png', 'cover.webp', 'cover.jpg', 'cover.png'
]);

/**
 * @typedef {Partial<import('@/libs/datasetPermissions').Permissions> | null | undefined} Perm
 *   the user's permissions in the dataset, as `can()` takes them
 */

/** The file name extensions of each image type a cover can have. */
const EXTENSIONS_OF_TYPE = Object.freeze({
    'image/webp': ['webp'],
    'image/jpeg': ['jpg', 'jpeg'],
    'image/png': ['png']
});

/** The image types a cover can be, for the `accept` of a file input. */
export const COVER_ACCEPT = Object.keys(EXTENSIONS_OF_TYPE).join(',');

/** The long side, in pixels, of the thumbnail of a file that becomes the cover. */
export const COVER_SOURCE_SIZE = 1024;

/** @param {string} name @returns {string} the extension of a file name, lowercase, without the dot ('' when none) */
const extensionOf = name => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');

/** @returns {string[]} the names a cover can have, in the server's order */
export function coverCandidates() {
    const served = reg.features.value(Features.DATASET_THUMBNAIL_CANDIDATES);
    return Array.isArray(served) && served.length ? served : [...FALLBACK_CANDIDATES];
}

/**
 * Whether `path` is a cover file: a candidate name in the dataset root (any letter case).
 * @param {string | null | undefined} path
 */
export function isCoverPath(path) {
    if (!path || path.includes('/')) return false;
    const name = path.toLowerCase();
    return coverCandidates().some(c => c.toLowerCase() === name);
}

/**
 * The candidate a cover of this image type is written to: the first one with an extension of the type.
 * @param {string} type  the MIME type of the image
 * @returns {string}
 * @throws {Error} when the type is not one a cover can be, or the server takes no cover of that type
 */
export function coverNameFor(type) {
    const extensions = EXTENSIONS_OF_TYPE[/** @type {keyof typeof EXTENSIONS_OF_TYPE} */ ((type || '').toLowerCase())];
    if (!extensions) throw new Error('Choose a WebP, JPEG or PNG image');
    const name = coverCandidates().find(c => extensions.includes(extensionOf(c)));
    if (!name) throw new Error(`This server takes no ${extensions[0].toUpperCase()} cover`);
    return name;
}

/**
 * The cover files the dataset has.
 * @param {any} dataset
 * @returns {Promise<string[]>}
 */
export async function coverFiles(dataset) {
    return ((await dataset.list()) || []).map((/** @type {{ path: string }} */ e) => e.path).filter(isCoverPath);
}

/**
 * @typedef {{ file: Blob } | { entryPath: string } | { remove: true }} CoverChange
 *   `file`: an image the user chose; `entryPath`: a file of the dataset, whose thumbnail becomes the cover; `remove`:
 *   the dataset has no cover
 */

/**
 * @typedef {{ written: string | null, removed: string[] }} CoverResult
 *   `written`: the file the cover was saved as; `removed`: the cover files deleted
 */

/** What a user without delete access is told when removing the cover is asked of them. */
export const COVER_REMOVE_NEEDS_DELETE = 'Removing the thumbnail deletes its file, which needs delete access to the dataset.';

/**
 * The file a new cover of `type` is written to, and the cover files it replaces. The new cover is written first and the
 * other cover files are deleted after it (one of them would be shown in its place), so a failure leaves a cover.
 *
 * Without delete access nothing can be deleted, so the cover is made without removing a file: no cover yet gets the
 * first candidate of the type, and the one cover file of the same image type is written over in place (the server
 * takes the file named so as a replace). Another image type, or several cover files, would leave two files that compete
 * for the cover, or none: that is refused with the reason, before anything is written.
 * @param {string[]} existing  the cover files the dataset has
 * @param {string | null} type  the MIME type of the new cover (null when the thumbnail of a file is not read yet)
 * @param {Perm} permissions  the user's in the dataset
 * @returns {{ name: string | null, removes: string[] }}  `name` is null when only the type is missing to decide
 * @throws {Error} when the cover cannot be replaced by this user, with the plain reason
 */
export function coverPlan(existing, type, permissions) {
    if (can('entry.delete', permissions)) {
        if (type === null) return { name: null, removes: [] };
        const name = coverNameFor(type);
        return { name, removes: existing.filter(p => p.toLowerCase() !== name.toLowerCase()) };
    }
    if (!existing.length) return { name: type === null ? null : coverNameFor(type), removes: [] };
    if (existing.length > 1) {
        throw new Error(`The dataset has several thumbnail files (${existing.join(', ')}): making a new one the thumbnail deletes the others, which needs delete access to the dataset.`);
    }
    const [current] = existing;
    if (type === null) return { name: null, removes: [] };
    const extensions = EXTENSIONS_OF_TYPE[/** @type {keyof typeof EXTENSIONS_OF_TYPE} */ ((type || '').toLowerCase())];
    if (!extensions) throw new Error('Choose a WebP, JPEG or PNG image');
    if (!extensions.includes(extensionOf(current))) {
        throw new Error(`The thumbnail is ${current}: an image of another type would need that file deleted, which needs delete access to the dataset. Choose a ${extensionOf(current).toUpperCase()} image instead.`);
    }
    return { name: current, removes: [] };
}

/**
 * Why `change` cannot be applied by this user, or null: the same decision as applyCoverChange, asked before anything is
 * chosen or changed so a window can say it at once. A user with delete access is never refused here.
 * @param {any} dataset
 * @param {CoverChange} change
 * @param {Perm} permissions
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<string | null>}
 */
export async function coverChangeRefusal(dataset, change, permissions, { signal } = {}) {
    if (can('entry.delete', permissions)) return null;
    try {
        if ('remove' in change) throw new Error(COVER_REMOVE_NEEDS_DELETE);
        const existing = await coverFiles(dataset);
        // The type of the thumbnail of a file is known once it is read, and only a cover to replace needs it
        const type = 'file' in change ? change.file.type : existing.length ? (await entryCoverImage(dataset, change.entryPath, { signal })).type : null;
        coverPlan(existing, type, permissions);
        return null;
    } catch (e) {
        return e instanceof Error ? e.message : String(e);
    }
}

/**
 * Makes `image` the cover (see coverPlan for what a user without delete access can do).
 * @param {any} dataset
 * @param {Blob} image
 * @param {Perm} permissions  the user's in the dataset
 * @returns {Promise<CoverResult>}
 */
export async function setCover(dataset, image, permissions) {
    // Read before the write: the new file is one of them
    const existing = await coverFiles(dataset);
    const { name, removes } = coverPlan(existing, image.type, permissions);
    const target = /** @type {string} */ (name);
    await dataset.uploadObj(target, image instanceof File ? image : new File([image], target, { type: image.type }), { overwrite: true });
    if (removes.length) await dataset.deleteObjs(removes);
    return { written: target, removed: removes };
}

/**
 * Deletes every cover file of the dataset: it needs delete access, and a user without it is told so before any request.
 * @param {any} dataset
 * @param {Perm} permissions  the user's in the dataset
 * @returns {Promise<CoverResult>}
 */
export async function removeCover(dataset, permissions) {
    if (!can('entry.delete', permissions)) throw new Error(COVER_REMOVE_NEEDS_DELETE);
    const existing = await coverFiles(dataset);
    if (existing.length) await dataset.deleteObjs(existing);
    return { written: null, removed: existing };
}

/**
 * The thumbnail of a file of the dataset, as an image to make the cover.
 * @param {any} dataset
 * @param {string} path
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<Blob>}
 */
export function entryCoverImage(dataset, path, { signal } = {}) {
    return fetchImageBlob(dataset, dataset.thumbUrl(path, COVER_SOURCE_SIZE), { api: true, signal });
}

/**
 * Applies a change of the cover.
 * @param {any} dataset
 * @param {CoverChange} change
 * @param {Perm} permissions  the user's in the dataset
 * @returns {Promise<CoverResult>}
 */
export async function applyCoverChange(dataset, change, permissions) {
    if ('remove' in change) return removeCover(dataset, permissions);
    const image = 'file' in change ? change.file : await entryCoverImage(dataset, change.entryPath);
    return setCover(dataset, image, permissions);
}
