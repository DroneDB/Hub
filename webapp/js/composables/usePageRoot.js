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
 */
import { onBeforeUnmount } from 'vue';
import { readPageRoot } from '@/libs/shareLinks/linkSession';
import { tokenFor } from '@/libs/shareLinks/tokenMemory';
import { useDatasetSessionStore } from '@/stores/datasetSession';

/** @param {any} dataset  the ddb Dataset */
export function usePageRoot(dataset) {
    const session = useDatasetSessionStore();
    // Names this page in the session: a page that ends its wait late does not end the one of the page after it
    const page = {};
    /** @type {any} */
    let shown = null;
    let gone = false;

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
        if (!gone) waitForLink();
        const entries = await readPageRoot(dataset, options);
        const root = entries?.[0];
        // An answer that comes after the page went stays out of the session: nothing would take it out, and the
        // breadcrumb of the next page would name this dataset
        if (root && !gone) {
            shown = root;
            session.setRootEntry(root);
            session.endRootWait(page);
        }
        return entries;
    }

    return { readRoot };
}
