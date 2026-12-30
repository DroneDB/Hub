// @ts-check
/**
 * What a share link opens first: a file, a folder, a saved view or a report of its dataset. A link stores none of them:
 * the item is only in the address that is copied, `/s/{token}` followed by what follows the dataset in the address of
 * the item (libs/shareLinks/shareAddresses), so one link serves every item.
 */
import ddb from 'ddb';
import { datasetUrl } from '@/libs/dataset/datasetLinks';
import { defaultViewFor } from '@/libs/openItemDefaults';
import { fileViewUrl, reportUrl, savedViewUrl, viewerUrl } from '@/libs/views/viewLinks';
import { shareLinkPath } from './shareAddresses';
import { sharedOrigin } from '@/libs/branding/sharedOrigin';

/**
 * @typedef {object} ShareItem
 * @property {'file'|'folder'|'view'|'report'} kind
 * @property {string} name     as the user knows it
 * @property {string} address  its page, `/r/{org}/{ds}...` (for a file without a page, the page of its folder)
 * @property {string} [select] the name of the file to select in that folder
 */

/** @typedef {{ org: string, ds: string }} DatasetRef */

/**
 * The folder of a folder entry, relative to the dataset; '' for the root of the tree, which has the address of the
 * dataset as its path.
 * @param {any} entry
 */
export function folderPathOf(entry) {
    return ddb.entry.isDatasetRoot(entry) ? '' : entry.path || '';
}

/**
 * A file or a folder. A file opens in its default viewer; one that has none (a photo, a video, a PDF, a text file, any
 * other file) has no page of its own, so its folder opens with the file selected.
 * @param {DatasetRef} dataset
 * @param {any} entry
 * @returns {ShareItem}
 */
export function fileShareItem(dataset, entry) {
    const where = { org: dataset.org, ds: dataset.ds };
    if (ddb.entry.isDirectory(entry)) {
        const folder = folderPathOf(entry);
        return { kind: 'folder', name: ddb.pathutils.basename(folder), address: datasetUrl(where, { folder }) };
    }
    const name = ddb.pathutils.basename(entry.path);
    const view = defaultViewFor(entry);
    if (view) return { kind: 'file', name, address: viewerUrl({ baseUrl: '', ...where, path: entry.path, view }) };
    return { kind: 'file', name, address: datasetUrl(where, { folder: ddb.pathutils.getParentFolder(entry.path) ?? '' }), select: name };
}

/** @param {DatasetRef} dataset @param {{ uid: string, name?: string }} view @returns {ShareItem} */
export function viewShareItem(dataset, view) {
    return { kind: 'view', name: view.name || '', address: savedViewUrl(dataset, view.uid) };
}

/** @param {DatasetRef} dataset @param {{ uid: string, name?: string }} report @returns {ShareItem} */
export function reportShareItem(dataset, report) {
    return { kind: 'report', name: report.name || '', address: reportUrl(dataset, report.uid) };
}

/**
 * What the Copy link panel of the map links to: a saved view, or a file on the map (that page, whatever the file opens in
 * by default: it is what the user sees).
 * @param {any} dataset  the ddb dataset of the map
 * @param {{ uid?: string, path?: string }} target
 * @param {string} [viewName]
 * @returns {ShareItem}
 */
export function mapShareItem(dataset, { uid, path = '' }, viewName) {
    if (uid) return viewShareItem(dataset, { uid, name: viewName });
    return { kind: 'file', name: ddb.pathutils.basename(path), address: fileViewUrl(dataset, path) };
}

/**
 * The address of a link to copy: for the item, or for the dataset when there is none.
 * @param {string} token
 * @param {ShareItem | null | undefined} [item]
 * @param {{ org?: string, ds?: string }} [dataset]  the dataset of the link: its site gives the origin
 */
export function shareAddressOf(token, item, dataset) {
    return shareLinkPath(token, item?.address, { select: item?.select, baseUrl: sharedOrigin(dataset) });
}
