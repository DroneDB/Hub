// @ts-check
/**
 * usePageRoot - the root entry of the dataset a page shows (the dataset page, a viewer, a report), read and kept in the
 * session while the page is there:
 *
 *   const { readRoot } = usePageRoot(dataset);
 *   const entries = await readRoot({ signal });   // null: the page is leaving for the share link of the dataset
 *
 * The entry is in the session as soon as it is read, and goes with the page unless another page has put its own there.
 * While a dataset this browser opened with a share link has no answer yet, the session says so (waitForRoot): only the
 * root entry tells whether the link hides the download buttons. The wait starts with the page and ends with the answer or
 * with the page. A request that fails says nothing about the link: the wait goes on, for a later read to end.
 *
 * The root entry also says the brand of the owner of the dataset (libs/branding/pageBrand.js), which the header of a
 * visitor waits for. A read that fails for a passing reason keeps the brand that was said; without one the header names
 * nobody, until a later read says whose dataset it is. On the custom subdomain of a customer the root entry of anybody
 * else's dataset is "not found". `settleRoot()` is for a page that gave up before it read the root entry: a visitor's header waits for it.
 */
import { onBeforeUnmount } from 'vue';
import { readPageRoot } from '@/libs/shareLinks/linkSession';
import { tokenFor } from '@/libs/shareLinks/tokenMemory';
import { useDatasetSessionStore } from '@/stores/datasetSession';
import { ApiError } from '@/libs/ddb/apiError';
import { failPageBrand, setPageBrand } from '@/libs/branding/pageBrand';
import { belongsHere } from '@/libs/branding/site';

/** @param {any} dataset  the ddb Dataset */
export function usePageRoot(dataset) {
    const session = useDatasetSessionStore();
    const scope = `${dataset.org}/${dataset.ds}`;
    // Names this page in the session: a page that ends its wait late does not end the one of the page after it
    const page = {};
    /** @type {any} */
    let shown = null;
    let gone = false;
    let asked = false;

    const waitForLink = () => { if (tokenFor(dataset)) session.waitForRoot(page); };

    waitForLink();
    onBeforeUnmount(() => {
        gone = true;
        session.endRootWait(page);
        if (shown && session.rootEntry === shown) session.setRootEntry(null);
    });

    /**
     * @param {object} [options]  request options (Registry.makeRequest)
     * @returns {Promise<any[]|null>}  as readPageRoot
     */
    async function readRoot(options) {
        asked = true;
        if (!gone) waitForLink();
        let entries;
        try {
            entries = await readPageRoot(dataset, options);
        } catch (e) {
            // A refusal: whoever may not read the dataset sees no brand of it, also one said before
            if (!gone) {
                if ([401, 403, 404].includes(/** @type {any} */ (e)?.status)) setPageBrand(scope, null);
                else failPageBrand(scope);
            }
            throw e;
        }
        const root = entries?.[0];
        // The router asks this before the page opens (router.js), but lets the page through when the Registry could not
        // say then whose the dataset is
        if (entries && !belongsHere(root?.properties?.brand?.id)) throw new ApiError('Dataset not found', 404);
        // An answer that comes after the page went stays out of the session: nothing would take it out, and the
        // breadcrumb of the next page would name this dataset
        if (root && !gone) {
            shown = root;
            session.setRootEntry(root);
            session.endRootWait(page);
            setPageBrand(scope, root.properties?.brand);
        } else if (entries && !gone) {
            // An answer that names no dataset says no brand either
            failPageBrand(scope);
        }
        return entries;
    }

    function settleRoot() {
        if (gone || asked || dataset.registry?.isLoggedIn?.() !== false) return;
        readRoot().catch(e => console.warn('Cannot read the dataset:', e));
    }

    return { readRoot, settleRoot };
}
