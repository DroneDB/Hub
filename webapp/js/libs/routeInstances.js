// @ts-check
/**
 * vue-router keeps, on each route record, the component it shows there (record.instances) and lets it go when that
 * component unmounts, but only on the record it was last shown for. A page shown for two records stays on the first
 * one once the address has moved to the second without a new page (the dataset page at its root and at a folder, which
 * the page itself rewrites; the map viewer of a file and of a saved view): the page stayed reachable from that record
 * after it was closed (the first dataset page of the tab, with its explorer) until that record was shown again. Once a
 * navigation is done, the records it does not show let go of their components.
 */

/**
 * Lets the records that a navigation does not show go of their components, after each navigation that is done.
 * A navigation that failed changes nothing: the records of the page on show keep theirs (its leave guards use them).
 * @param {import('vue-router').Router} router
 * @returns {() => void}  removes the hook
 */
export function releaseHiddenRouteInstances(router) {
    return router.afterEach((to, from, failure) => {
        if (failure) return;
        for (const record of router.getRoutes()) {
            if (to.matched.includes(record)) continue;
            for (const name of Object.keys(record.instances)) record.instances[name] = null;
        }
    });
}
