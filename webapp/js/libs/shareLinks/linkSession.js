// @ts-check
/**
 * How the pages of a dataset follow the share link this browser opened it with. The root entry of the dataset says
 * whether the visitor may still read it: a refusal sends the page to the address of the link, which opens it again or
 * says why it cannot. That happens once: a dataset still refused after its link was opened shows its usual state.
 */
import { NavigationFailureType, isNavigationFailure } from 'vue-router';
import { isSessionEnded } from '@/libs/ddb/apiError';
import { currentPath, replaceRoute } from '@/libs/routeQuery';
import { SHARE_ROUTE, isAddressOf, shareLinkPath } from './shareAddresses';
import { forgetToken, linkKey, tokenFor } from './tokenMemory';

/** @typedef {{ org: string, ds: string }} DatasetRef */

/** The datasets whose link was opened and whose root entry has not answered since. */
const opened = new Set();

/** @type {import('vue-router').Router | null} */
let router = null;

/**
 * The router the pages move with (libs/shareLinks/linkWatch); without one (an embedded view, which has no link session)
 * no page moves.
 * @param {import('vue-router').Router | null} appRouter
 */
export function bindLinkRouter(appRouter) {
    router = appRouter;
}

/** The link of the dataset has just been opened. @param {DatasetRef} dataset */
export function markOpened(dataset) {
    opened.add(linkKey(dataset));
}

/**
 * A refusal of the root entry a link can answer: not accepted, forbidden, or not there (the dataset was renamed or
 * moved). A session the server ended is the account's, which goes to the sign-in page.
 * @param {any} error
 */
export function isLinkRefusal(error) {
    return !isSessionEnded(error) && [401, 403, 404].includes(error?.status);
}

/**
 * Where the refused page of the dataset goes, or null: no page moves here, no link is remembered, the link was just
 * opened, or the address bar is not a page of this dataset.
 * @param {DatasetRef} dataset
 * @returns {string|null}
 */
export function linkPathOfPage(dataset) {
    const token = router ? tokenFor(dataset) : null;
    if (!token || opened.has(linkKey(dataset))) return null;
    const address = currentPath();
    return isAddressOf(address, dataset) ? shareLinkPath(token, address) : null;
}

/** The move under way: several refusals of one page ask for it, and its question about unsaved changes shows once. */
let moving = /** @type {{ path: string, done: Promise<boolean> } | null} */ (null);

/**
 * Takes the refused page of the dataset to its link.
 * @param {DatasetRef} dataset
 * @returns {Promise<boolean>}  whether the page is leaving (false: it stays, and shows its usual state)
 */
export function moveToLink(dataset) {
    const path = linkPathOfPage(dataset);
    if (!router || !path) return Promise.resolve(router?.currentRoute.value.name === SHARE_ROUTE);
    if (moving?.path !== path) {
        const move = {
            path,
            done: replaceRoute(router, path)
                // Stopped by the page (unsaved changes the user keeps): it stays
                .then(failure => !isNavigationFailure(failure, NavigationFailureType.aborted))
                .finally(() => { if (moving === move) moving = null; })
        };
        moving = move;
    }
    return moving.done;
}

/**
 * The root entry of the dataset answered. A signed-in user who reads it without a link needs none: the token is
 * forgotten, so that the end of their session asks them to sign in, not for the link.
 * @param {any} dataset  the ddb Dataset
 * @param {any} root  its root entry
 */
function rootEntryAnswered(dataset, root) {
    opened.delete(linkKey(dataset));
    if (root && !root.properties?.sharedLink && dataset.registry?.isLoggedIn?.()) forgetToken(dataset);
}

/**
 * The root entry of the dataset, read for a page or for a new check of its access.
 * @param {any} dataset  the ddb Dataset
 * @param {object} [options]  request options (Registry.makeRequest)
 * @returns {Promise<any[]>}
 */
export async function readRootEntry(dataset, options = {}) {
    let entries;
    try {
        entries = await dataset.info(options);
    } catch (e) {
        // The answers kept from before the refusal would still say that the dataset opens
        if (isLinkRefusal(e)) dataset.registry?.invalidateCache(dataset.baseApi);
        throw e;
    }
    rootEntryAnswered(dataset, entries?.[0]);
    return entries;
}

/**
 * readRootEntry for the page that shows the dataset: a refusal that the link of the dataset answers takes the page there.
 * @param {any} dataset @param {object} [options]
 * @returns {Promise<any[]|null>}  null: the page is leaving for the link, and shows nothing of this answer
 * @throws the refusal when the page stays
 */
export async function readPageRoot(dataset, options) {
    try {
        return await readRootEntry(dataset, options);
    } catch (e) {
        if (isLinkRefusal(e) && await moveToLink(dataset)) return null;
        throw e;
    }
}
