// @ts-check
/**
 * The two addresses of one page: the address of a dataset page (`/r/{org}/{ds}{rest}`) and the address a share link
 * gives for it (`/s/{token}{rest}`). `rest` is the same in both, byte for byte: a file path in a viewer address is
 * base64 and keeps its encoded slashes.
 */
import { parseQuery } from 'vue-router';
import { applyQueryUpdates, splitAddress } from '@/libs/routeQuery';
import { DATASET_ROOT_ROUTE, datasetLocation, datasetUrl, folderOfRoute, isDatasetPage, normalizeFolder } from '@/libs/dataset/datasetLinks';
import { linkKey } from './tokenMemory';

/** The route name of the page of a share link. */
export const SHARE_ROUTE = 'Share';

/** The query key of a share address that names the file to select in the folder it opens. */
export const SELECT_QUERY = 'select';

/** An address of a dataset page, with or without an origin: the organization, the dataset and what follows them. */
const DATASET_ADDRESS = /^(?:[a-z][a-z0-9+.-]*:\/\/[^/?#]*)?\/r\/([^/?#]+)\/([^/?#]+)([^]*)$/i;

/** @param {string} segment */
function decoded(segment) {
    try {
        return decodeURIComponent(segment);
    } catch {
        return segment;
    }
}

/**
 * Whether `address` is a page of the dataset.
 * @param {string} address @param {{ org: string, ds: string }} dataset
 */
export function isAddressOf(address, dataset) {
    const match = DATASET_ADDRESS.exec(address);
    return !!match && linkKey({ org: decoded(match[1]), ds: decoded(match[2]) }) === linkKey(dataset);
}

/**
 * The address a share link gives for a page of its dataset: the one to copy, and the one a refused page goes to.
 *
 *   shareLinkPath(token)                                              the dataset
 *   shareLinkPath(token, savedViewUrl(dataset, uid))                  a saved view (the same for a report, a viewer
 *                                                                     and a folder, from the address of that page)
 *   shareLinkPath(token, datasetUrl(dataset, { folder }), { select }) a file that has no page of its own: its folder,
 *                                                                     with the file selected
 *
 * @param {string} token
 * @param {string} [address]  the `/r/{org}/{ds}...` address of the page (query and hash included); anything else gives
 *   the address of the dataset
 * @param {{ select?: string, baseUrl?: string }} [options]  select: the name of the file to select in the folder;
 *   baseUrl: origin of the Hub, no trailing slash; empty for a path
 * @returns {string}
 */
export function shareLinkPath(token, address = '', { select = '', baseUrl = '' } = {}) {
    let tail = DATASET_ADDRESS.exec(address)?.[3] ?? '';
    if (tail === '/') tail = '';
    if (select) {
        const at = tail.indexOf('#');
        const before = at < 0 ? tail : tail.slice(0, at);
        const hash = at < 0 ? '' : tail.slice(at);
        tail = `${before}${before.includes('?') ? '&' : '?'}${SELECT_QUERY}=${encodeURIComponent(select)}${hash}`;
    }
    return `${baseUrl}/s/${encodeURIComponent(token)}${tail}`;
}

/**
 * Where a share address leads once its link is open: the same page of the dataset, else (what follows the token is not a
 * page of this dataset) the dataset. The query and the hash stay as they are written, without `select`, which becomes the
 * file the dataset page reveals when it arrives at its folder (for replaceRoute of libs/routeQuery).
 * @param {import('vue-router').Router} router
 * @param {{ org: string, ds: string }} dataset
 * @param {string} shareAddress  the address of the share page: path, query and hash (currentPath)
 * @returns {{ address: string, state?: { reveal: string } }}  state: for the history entry of that page
 */
export function pageOfShareRoute(router, dataset, shareAddress) {
    const { path, search, hash } = splitAddress(shareAddress);
    const pagePath = path.replace(/^\/s\/[^/]*/, '');
    const root = datasetUrl(dataset);
    // What follows the token comes from whoever wrote the link: it is taken only when the router reads it, after the
    // address of this dataset, as a page of this dataset
    const candidate = router.resolve({ path: pagePath === '/' ? root : `${root}${pagePath}` });
    const record = candidate.matched[0]?.path ?? '';
    const rootRecord = router.getRoutes().find(r => r.name === DATASET_ROOT_ROUTE)?.path ?? '';
    const ownPage = (record === rootRecord || record.startsWith(`${rootRecord}/`))
        && candidate.params.org === dataset.org && candidate.params.ds === dataset.ds;
    const page = ownPage ? candidate : router.resolve({ path: root });

    const select = parseQuery(search)[SELECT_QUERY];
    const name = String((Array.isArray(select) ? select[0] : select) ?? '');
    const others = applyQueryUpdates(search, { [SELECT_QUERY]: null });
    const rest = `${others ? `?${others}` : ''}${hash}`;
    if (name && isDatasetPage(page)) {
        const folder = folderOfRoute(page);
        const location = datasetLocation(dataset, { folder, reveal: normalizeFolder(`${folder}/${name}`) });
        return { address: `${location.path}${rest}`, state: location.state };
    }
    return { address: `${page.path}${rest}` };
}
