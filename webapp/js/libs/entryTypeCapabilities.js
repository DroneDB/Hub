// @ts-check
/**
 * What libddb does with each entry type, as the server says it:
 * `GET /sys/features` carries `entryTypes` (libddb's DDBGetEntryTypes: id, buildable, thumbnail
 * none|file|build, ...) and `archiveExtensions` (what the archive extractor accepts). The Hub
 * is loaded after the features are (see main.js), so every question here is answered from
 * that data and the Hub keeps no type rule of its own.
 *
 * FALLBACK_* is not a second source of truth: it is what the Hub did before the server told it,
 * used only when the features did not load (the request failed) so the file list still works.
 * It is never read once the server's data is present.
 */

import reg from '@/libs/api/sharedRegistry';
import { Features } from '@/libs/features';
import { isVideoType } from '@/libs/videoProperties';

/**
 * @typedef {{ id: number, buildable: boolean, thumbnail: 'none' | 'file' | 'build', sidecarExtensions?: string[] }} EntryTypeCapability
 */

/** Entry type ids (libddb's, the values of ddb.entry.type) the fallback knows. */
const FALLBACK_TYPE_ROWS = /** @type {EntryTypeCapability[]} */ ([
    { id: 3, buildable: false, thumbnail: 'file' },   // GeoImage
    { id: 4, buildable: true, thumbnail: 'file' },    // GeoRaster
    { id: 5, buildable: true, thumbnail: 'build' },   // PointCloud
    { id: 6, buildable: false, thumbnail: 'file' },   // Image
    { id: 9, buildable: false, thumbnail: 'file', sidecarExtensions: ['srt'] },   // Video
    { id: 10, buildable: true, thumbnail: 'file', sidecarExtensions: ['srt'] },   // GeoVideo
    { id: 11, buildable: true, thumbnail: 'none' },   // Model
    { id: 12, buildable: false, thumbnail: 'file' },  // Panorama
    { id: 13, buildable: false, thumbnail: 'file' },  // GeoPanorama
    { id: 14, buildable: true, thumbnail: 'none', sidecarExtensions: ['cpg', 'dbf', 'shx', 'prj', 'xsd', 'gfs'] },   // Vector
    { id: 15, buildable: true, thumbnail: 'build' },  // GaussianSplat
    { id: 16, buildable: true, thumbnail: 'none' }    // Tiles3D
]);

/** Lowercase, no dot, compound suffixes first (as the server lists them). */
const FALLBACK_ARCHIVE_EXTENSIONS = Object.freeze([
    'tar.gz', 'tar.bz2', 'tar.xz', 'tgz', 'tbz2', 'txz', 'zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'
]);

/** @type {Map<number, EntryTypeCapability>} */
let capabilities = new Map();
/** @type {unknown} */
let capabilitiesOf = null;

/** Capability of each type id: the server's rows, else the fallback; rebuilt when the features reload. */
function typeCapabilities() {
    const served = reg.features.value(Features.ENTRY_TYPES);
    const rows = Array.isArray(served) && served.length ? served : FALLBACK_TYPE_ROWS;
    if (rows !== capabilitiesOf) {
        capabilities = new Map(rows.map(row => [row.id, row]));
        capabilitiesOf = rows;
    }
    return capabilities;
}

/**
 * Whether libddb builds entries of this type (they have a build state, artifacts and a build action).
 * @param {number | string} type  an entry type (a string from a list response is read as its number)
 * @returns {boolean}
 */
export function isBuildableType(type) {
    return typeCapabilities().get(Number(type))?.buildable === true;
}

/**
 * Whether libddb gives entries of this type a thumbnail ("file": rendered from the entry, "build":
 * from an artifact once built). The server answers 404 for the others, so they are not asked for.
 * @param {number | string} type
 * @returns {boolean}
 */
export function hasThumbnail(type) {
    const thumbnail = typeCapabilities().get(Number(type))?.thumbnail;
    return thumbnail === 'file' || thumbnail === 'build';
}

/**
 * The entry types that can give the dataset its cover: pictures and rasters, whose thumbnail libddb renders from the
 * file itself (no build needed). A video has such a thumbnail too, its cover picture, but it is not a picture.
 * @returns {number[]}
 */
export function fileThumbnailTypes() {
    return [...typeCapabilities().values()].filter(row => row.thumbnail === 'file' && !isVideoType(row.id)).map(row => row.id);
}

/**
 * The extensions (lowercase, no dot) of the companion files of an entry of this type: files of the same name that
 * libddb reads with it (the .dbf of a shapefile, the .srt of a video).
 * @param {number | string} type
 * @returns {readonly string[]}
 */
export function sidecarExtensionsOf(type) {
    return typeCapabilities().get(Number(type))?.sidecarExtensions ?? [];
}

/**
 * Whether a path names a companion file of some entry type: when one is added, libddb reads its main file again, so the
 * entry of another file changes.
 * @param {string | null | undefined} path
 * @returns {boolean}
 */
export function isSidecarPath(path) {
    const name = String(path ?? '').toLowerCase();
    return [...typeCapabilities().values()].some(row => row.sidecarExtensions?.some(ext => name.endsWith(`.${ext}`)));
}

/**
 * Whether a path names an archive the server can extract (its extension is one of the extractor's).
 * @param {string | null | undefined} path
 * @returns {boolean}
 */
export function isArchivePath(path) {
    if (!path) return false;
    const served = reg.features.value(Features.ARCHIVE_EXTENSIONS);
    const extensions = Array.isArray(served) && served.length ? served : FALLBACK_ARCHIVE_EXTENSIONS;
    const name = path.toLowerCase();
    return extensions.some(ext => name.endsWith(`.${ext}`));
}
