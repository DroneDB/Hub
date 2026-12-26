// @ts-check
/**
 * The new check of an open page of a share link: the link can end, be deleted or change while the page is open. The root
 * entry is read again when the Registry refuses a request of the API client about the dataset, and when the end date of
 * the link passes. What the viewers fetch themselves (tiles, point clouds, media) asks nothing: an open view stays.
 */
import { watch } from 'vue';
import { bindLinkRouter, isLinkRefusal, readPageRoot } from './linkSession';

/** The longest delay setTimeout takes (about 24.8 days): a longer one overflows and runs at once. */
export const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;

/**
 * How long after a check the next one comes while the end date has passed on this computer and the link still opens: a
 * clock ahead of the Registry's reaches the end date first.
 */
export const RECHECK_MS = 30_000;

/**
 * Whether a refused request of `endpoint` is about the dataset at `baseApi`, and is neither its root entry (whose refusal
 * is the check itself) nor the management of its links.
 * @param {string} endpoint @param {string} baseApi
 */
export function startsNewCheck(endpoint, baseApi) {
    if (!endpoint.startsWith(baseApi)) return false;
    const rest = endpoint.slice(baseApi.length);
    // The dataset's own address, with or without a query; another dataset whose slug starts with this one
    if (!/^\/[^?]/.test(rest)) return false;
    return !/^\/links([/?]|$)/.test(rest);
}

/**
 * @param {object} options
 * @param {import('vue-router').Router} options.router
 * @param {any} options.registry  the shared Registry client
 * @param {ReturnType<typeof import('@/stores/datasetSession').useDatasetSessionStore>} options.session
 * @returns {() => void}  stops the watch
 */
export function startLinkWatch({ router, registry, session }) {
    bindLinkRouter(router);

    /** The dataset of the page on show, or null. */
    function pageDataset() {
        const { org, ds } = router.currentRoute.value.params;
        return org && ds ? registry.Organization(String(org)).Dataset(String(ds)) : null;
    }

    let checking = false;
    // The end date passed while a check ran, which may have been answered before it: nothing else would ask again
    let endPassed = false;
    async function check() {
        // Only the page of a visitor of a link, one check at a time
        const dataset = session.sharedLink ? pageDataset() : null;
        if (checking || !dataset) return;
        checking = true;
        const onPage = () => pageDataset()?.baseApi === dataset.baseApi;
        // Nothing more to ask: the page is leaving for the link, or stayed after a refusal (unsaved changes the user keeps)
        let answered = false;
        try {
            const entries = await readPageRoot(dataset, { cache: false, httpCache: 'no-store' });
            answered = !entries;
            // The page goes on with what the link and the dataset say now; its content is not read again
            if (entries && onPage()) {
                const { sharedLink, meta } = entries[0]?.properties ?? {};
                // Before the link: a dataset that became Unlisted has none, and the header then shows its visibility
                if (meta?.visibility) session.setRootMeta('visibility', meta.visibility);
                session.setSharedLink(sharedLink);
            }
        } catch (e) {
            // No answer, or a refusal with no link to go to: the page stays as it is
            answered = isLinkRefusal(e);
            console.warn('Could not check the access to the dataset again:', e);
        } finally {
            checking = false;
            if (endPassed) {
                endPassed = false;
                void check();
            } else if (!answered && !stopped && onPage()) {
                checkAtEnd(RECHECK_MS);
            }
        }
    }

    let stopped = false;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    /**
     * Checks when the end date of the link passes, in as many steps as the timer needs; there is one timer, which goes
     * with the link.
     * @param {number} [ifPassed]  how long to wait when the end date has passed already
     */
    function checkAtEnd(ifPassed = 0) {
        clearTimeout(timer);
        const at = Date.parse(session.sharedLink?.expiresAt ?? '');
        if (!Number.isFinite(at)) return;
        const left = at - Date.now();
        timer = setTimeout(() => {
            if (Date.now() < at) checkAtEnd();
            else if (checking) endPassed = true;
            else void check();
        }, left > 0 ? Math.min(left, MAX_TIMER_DELAY_MS) : ifPassed);
    }

    // At once, not with the next render: the check that brought a new end date sets the timer after this does
    const stopEndDate = watch(() => session.sharedLink?.expiresAt ?? null, () => checkAtEnd(), { immediate: true, flush: 'sync' });

    const stopRefusals = registry.onRefused(/** @param {string} endpoint */ endpoint => {
        const dataset = pageDataset();
        if (dataset && startsNewCheck(endpoint, dataset.baseApi)) void check();
    });

    return () => {
        stopped = true;
        clearTimeout(timer);
        stopEndDate();
        stopRefusals();
        bindLinkRouter(null);
    };
}
