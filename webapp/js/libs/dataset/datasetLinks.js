// @ts-check
/**
 * The address of the dataset page: the one place that builds it and reads it back.
 *
 *   root address    /r/:org/:ds
 *   folder address  /r/:org/:ds/files/:segment/:segment...
 *
 * `files` is a fixed word, not a folder name. Each segment of a folder is one folder name, encoded with
 * encodeURIComponent: the characters A-Z a-z 0-9 - . _ ~ stay as they are, `/ ? # %` and the space are always encoded,
 * and the reader accepts the other characters literal (`a+b`) or encoded (`a%2Bb`). The query and the hash are not part
 * of the folder. The canonical address of a folder has no `/` at the end and no empty segment; a reader accepts both.
 *
 * Locations are paths, never `{ name, params }`: the router encodes a parameter in its own way (a `+` stays literal),
 * so a location by name could give an address that is not the one this module builds (the one that is copied, and the
 * one the page compares the address with).
 */
import { b64decode } from '@/libs/base64';
import pathutils from '@/libs/ddb/pathutils';
import { readHistoryState, replaceQueryKeys, writeHistoryState } from '@/libs/routeQuery';

/** The route names of the dataset page: the root, and a folder. */
export const DATASET_ROOT_ROUTE = 'ViewDataset';
export const DATASET_FOLDER_ROUTE = 'DatasetFolder';

/**
 * The keys this module keeps in the history state of the tab (libs/routeQuery.js reads and writes them). They must
 * not collide with the router's own (`current`, `back`, `position`) or with `mapView`.
 *  - `reveal`: the dataset path of the file the dataset page selects when it arrives at its folder;
 *  - `returnFolder`: the folder a report page or a saved view goes back to.
 */
export const REVEAL_STATE = 'reveal';
export const RETURN_FOLDER_STATE = 'returnFolder';

/** The query key a report page and a saved view take their return folder from, once, at load. */
export const RETURN_FOLDER_QUERY = 'from';

/** @typedef {{ org: string, ds: string }} DatasetRef */
/** @typedef {{ path: string, state?: { reveal: string } }} DatasetLocation  a router location, by path */
/** @typedef {{ name?: string | symbol | null, params?: Record<string, any>, query?: Record<string, any> }} RouteLike */

/** @param {string} path */
const segmentsOf = path => path.split('/').filter(Boolean);

/**
 * The folder path with no `/` at the start or the end and no empty segment.
 * @param {string | null | undefined} path
 */
export function normalizeFolder(path) {
    return segmentsOf(String(path ?? '')).join('/');
}

/**
 * Whether the folder path can name a folder of the dataset: no segment is `.` or `..`. The path of an address comes
 * from outside, and a segment like that must never get as far as the API.
 * @param {string | null | undefined} path
 */
export function isValidFolder(path) {
    return segmentsOf(String(path ?? '')).every(segment => segment !== '.' && segment !== '..');
}

/**
 * The address of a dataset page, as a string (to copy, or to load after a rename). A folder that is not valid gives the
 * root address: an address that goes up the tree is never built.
 * @param {DatasetRef} dataset
 * @param {{ folder?: string, baseUrl?: string }} [options]  baseUrl: origin of the Hub, no trailing slash; empty for a path
 */
export function datasetUrl(dataset, { folder = '', baseUrl = '' } = {}) {
    const root = `${baseUrl}/r/${encodeURIComponent(dataset.org)}/${encodeURIComponent(dataset.ds)}`;
    const segments = isValidFolder(folder) ? segmentsOf(folder) : [];
    return segments.length ? `${root}/files/${segments.map(encodeURIComponent).join('/')}` : root;
}

/**
 * The router location of a dataset page.
 * @param {DatasetRef} dataset
 * @param {{ folder?: string, reveal?: string }} [options]  reveal: dataset path of the file to select on arrival; it goes
 *   in the history state of the navigation, never in the address
 * @returns {DatasetLocation}
 */
export function datasetLocation(dataset, { folder = '', reveal = '' } = {}) {
    const path = datasetUrl(dataset, { folder });
    return reveal ? { path, state: { [REVEAL_STATE]: reveal } } : { path };
}

/** @param {RouteLike | null | undefined} route */
export function isDatasetPage(route) {
    return route?.name === DATASET_ROOT_ROUTE || route?.name === DATASET_FOLDER_ROUTE;
}

/**
 * Whether two routes are the dataset page of the same dataset, whatever their folders: the page stays, and so do its
 * title, its tabs and its unsaved work.
 * @param {RouteLike | null | undefined} to @param {RouteLike | null | undefined} from
 */
export function sameDatasetPage(to, from) {
    return isDatasetPage(to) && isDatasetPage(from) && !!to?.params?.org && !!to?.params?.ds &&
        String(to.params.org) === String(from?.params?.org) && String(to.params.ds) === String(from?.params?.ds);
}

/**
 * The folder path a dataset page route names, normalized; '' at the root and for a route that is not a folder address.
 * The path is not checked: it can hold `..` segments (isValidFolder tells), because the page needs to say which folder
 * it could not show.
 * @param {RouteLike | null | undefined} route
 */
export function folderOfRoute(route) {
    if (route?.name !== DATASET_FOLDER_ROUTE) return '';
    const folder = route.params?.folder;
    return normalizeFolder(Array.isArray(folder) ? folder.join('/') : folder);
}

/**
 * What the address of a viewer has for the dataset root, whose path is empty: an address needs something there, and no
 * entry has this path, so a link that names nothing stays one that cannot be read.
 */
const ROOT_IN_VIEWER_ADDRESS = '/';

/**
 * The path a viewer address is given for a dataset path (filePathOfRoute and isRootViewer read it back).
 * @param {string} path  dataset-relative; '' is the root
 */
export const pathInViewerAddress = path => (path === '' ? ROOT_IN_VIEWER_ADDRESS : path);

/** The path in the address of a viewer as it was given, or null for none and for one that cannot be read. @param {RouteLike | null | undefined} route */
function decodedPathOf(route) {
    const encoded = route?.params?.encodedPath;
    if (!encoded) return null;
    try {
        return b64decode(String(encoded));
    } catch {
        return null;
    }
}

/**
 * The dataset path the address of a file viewer names, or '' when it names none (a saved view), cannot be read (a cut
 * link) or names the dataset root (isRootViewer tells).
 * @param {RouteLike | null | undefined} route
 */
export const filePathOfRoute = route => normalizeFolder(decodedPathOf(route));

/**
 * Whether the address of a viewer names the dataset root, as a folder the viewer shows (the complete model of blocks
 * whose metadata.xml is in the root).
 * @param {RouteLike | null | undefined} route
 */
export const isRootViewer = route => decodedPathOf(route) === ROOT_IN_VIEWER_ADDRESS;

/** @param {string} filePath  the folder that holds the file */
const parentFolderOf = filePath => normalizeFolder(pathutils.getParentFolder(filePath));

/** The folder if it can be shown, else the root. @param {unknown} folder */
const validFolderOrRoot = folder => {
    const normalized = typeof folder === 'string' ? normalizeFolder(folder) : '';
    return isValidFolder(normalized) ? normalized : '';
};

/**
 * The folder the page of this route goes back to, from one source: the folder on show of a dataset page; the folder of
 * the file of a file viewer; for a report page or a saved view the one it kept in the history state (where it found it
 * in `from`, see takeReturnFolderFromAddress), else the root.
 * @param {RouteLike | null | undefined} route
 */
export function returnFolderOf(route) {
    if (isDatasetPage(route)) return validFolderOrRoot(folderOfRoute(route));
    if (route?.params?.encodedPath) return validFolderOrRoot(parentFolderOf(filePathOfRoute(route)));
    return validFolderOrRoot(readHistoryState(RETURN_FOLDER_STATE));
}

/**
 * The dataset page a viewer page goes back to. A file goes back to its folder, with the file to select; a page that
 * names no file (saved view, report) goes back to its return folder; any other case, to the root. A file that cannot be
 * placed (an undecodable address, a path that goes up the tree) counts as no file.
 * @param {RouteLike} route  a route of the dataset: its `org` and `ds` give the dataset
 * @param {string} [filePath]  the dataset path of the file the address names (filePathOfRoute), or ''
 * @param {string} [returnFolder]  the return folder of the page (returnFolderOf), or ''
 * @returns {DatasetLocation | null}  null when the route names no dataset
 */
export function datasetReturnLocation(route, filePath = '', returnFolder = '') {
    const { org, ds } = route?.params ?? {};
    if (!org || !ds) return null;
    const dataset = { org: String(org), ds: String(ds) };
    const file = normalizeFolder(filePath);
    if (file && isValidFolder(file)) return datasetLocation(dataset, { folder: parentFolderOf(file), reveal: file });
    return datasetLocation(dataset, { folder: validFolderOrRoot(returnFolder) });
}

/**
 * The dataset page the page of this route goes back to: every viewer page (file viewer, saved view, report) asks it
 * the same way, from its own route.
 * @param {RouteLike | null | undefined} route
 * @returns {DatasetLocation | null}  null when the route names no dataset
 */
export function returnLocationOf(route) {
    return datasetReturnLocation(/** @type {RouteLike} */ (route), filePathOfRoute(route), returnFolderOf(route));
}

/**
 * The query pieces (`from=<folder>`) that make a report page or a saved view go back to a folder: none for the root and
 * for a folder that is not valid. Only links that open a page of the Hub carry it, never one that is copied or shared.
 * @param {string | undefined} from  the folder path
 * @returns {string[]}
 */
export function returnFolderQuery(from) {
    const folder = normalizeFolder(from);
    return folder && isValidFolder(folder) ? [`${RETURN_FOLDER_QUERY}=${encodeURIComponent(folder)}`] : [];
}

/**
 * The entry parameter `from` of a report page or a saved view, taken once at load: it leaves the address (no history
 * entry), and its folder, when valid, stays in the history state of the entry, which a reload keeps. A page that loads
 * without `from` keeps the state it has, which is how a step back or a reload still knows its folder.
 * @param {RouteLike | null | undefined} route
 * @returns {string | null}  the folder taken ('' for the root), or null when the address had no `from`
 */
export function takeReturnFolderFromAddress(route) {
    const raw = route?.query?.[RETURN_FOLDER_QUERY];
    if (raw === undefined) return null;
    replaceQueryKeys({ [RETURN_FOLDER_QUERY]: null });
    const folder = validFolderOrRoot(Array.isArray(raw) ? raw[0] : raw);
    writeHistoryState(RETURN_FOLDER_STATE, folder || null);
    return folder;
}
