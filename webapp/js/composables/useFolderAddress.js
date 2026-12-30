// @ts-check
/**
 * useFolderAddress - the folder on show of the dataset page and the address of the page follow each other. It owns every
 * router push and replace made for a folder change; the tree (FileBrowser) only reports what it does, the page only
 * shows what it is told.
 *
 * The page is in one of two states:
 *  - following: a tree load or a walk is under way. The page has a target folder and a cause, the list shows its loading
 *    state, and nothing the tree reports on the way (the root, an intermediate folder) changes the folder on show or the
 *    address. The walk ends by itself (walkEnded), by the user opening a folder, by a newer address, or by a search;
 *  - leading: nothing is under way, the folder on show is the folder of the address.
 *
 * The cause of a walk says what its end does to the address:
 *  - navigation (page load, Back, Forward, a link): the address is replaced by the canonical address of the folder reached,
 *    with a notice when the folder asked for is not in the dataset;
 *  - reload (Refresh, the end of a busy state, a search that is cleared, a change of the sort): the same, without a notice;
 *  - user (the Show action of the Map tab, an extracted archive): one history entry for the folder reached.
 * Opening a folder in the tree, the list, the breadcrumb or the results of a search is one history entry (a folder that
 * is the folder of the address is none). Everything else (a file selected, Refresh, a search, a busy state) adds none.
 *
 * Nothing here waits for time: every rule is an order of operations, which the events of the tree decide.
 *
 *   const address = useFolderAddress({ route, router, dataset, walk, notify, reveal });
 *   // the tree: <FileBrowser :walk-target="address.walkTarget" @tree-load-started=... @walk-ended="address.walkEnded" />
 */
import { watch } from 'vue';
import { isNavigationFailure, NavigationFailureType } from 'vue-router';
import {
    datasetLocation, datasetUrl, folderOfRoute, isValidFolder, normalizeFolder, sameDatasetPage,
    DATASET_ROOT_ROUTE, REVEAL_STATE
} from '@/libs/dataset/datasetLinks';
import pathutils from '@/libs/ddb/pathutils';
import { currentLocation, keepHash, readHistoryState, replacePath, writeHistoryState } from '@/libs/routeQuery';

/** Why a tree load or a walk starts. */
export const CAUSE = Object.freeze({ NAVIGATION: 'navigation', RELOAD: 'reload', USER: 'user', SEARCH: 'search' });

/**
 * Where a report of the tree comes from: the user opened a folder, a walk arrived, the tree opened its root after a
 * load, or the user selected something that is not a folder.
 */
export const ORIGIN = Object.freeze({ USER: 'user', WALK: 'walk', TREE: 'tree', SELECT: 'select' });

/** @typedef {'navigation' | 'reload' | 'user' | 'search'} Cause */
/** @typedef {'user' | 'walk' | 'tree' | 'select'} Origin */
/** @typedef {{ folder: string, requested: string, cause: Cause }} Target  folder: what the tree walks to; requested: what the address named */

/** The summary and the text of the notice for a folder that is not in the dataset (plain text, never markup). */
export const FOLDER_NOT_FOUND = Object.freeze({
    summary: 'Folder not found',
    message: (/** @type {string} */ folder) => `"${folder}" is not in this dataset.`
});

/**
 * @param {object} options
 * @param {{ params: Record<string, any>, name?: any, path: string, query?: any, hash?: string }} options.route  the reactive route of the page
 * @param {{ push: (to: any) => Promise<any> | any, replace: (to: any) => Promise<any> | any, afterEach: import('vue-router').Router['afterEach'] }} options.router
 * @param {{ org: string, ds: string }} options.dataset
 * @param {(folder: string, cause: Cause) => unknown} options.walk  asks the tree that is on the page to walk to a folder
 * @param {{ info: (message: string, options?: { summary?: string }) => void }} options.notify
 * @param {(path: string) => void} options.reveal  a file to select once the list shows its folder (its dataset path)
 */
export function useFolderAddress({ route, router, dataset, walk, notify, reveal }) {
    const onPage = () => sameDatasetPage(route, { name: DATASET_ROOT_ROUTE, params: dataset });

    // The folder of the address the page has accounted for: the one it was loaded with, navigated to, pushed or replaced
    let known = folderOfRoute(route);
    // The folder the page is walking to; null while it leads
    /** @type {Target | null} */
    let target = newTarget(known, CAUSE.NAVIGATION);
    // The cause of the tree load that last started: only the root report of a search load is a report to follow
    /** @type {Cause | null} */
    let loadCause = null;

    /** @param {string} requested @param {Cause} cause @returns {Target} */
    function newTarget(requested, cause) {
        // An address that goes up the tree (`..`) is never walked: the root is shown, and the notice names the address
        return { folder: isValidFolder(requested) ? requested : '', requested, cause };
    }

    /** The folder of the address, as a folder that can be shown: for the actions that reload the page at it. */
    const folder = () => (isValidFolder(known) ? known : '');

    /**
     * The router location of the canonical address of a folder, with the query and the hash of the address bar: a hash
     * written since the last navigation (the Plant Health panel) is not in the route yet.
     * @param {string} to  @param {Record<string, string | string[] | null>} [updates]  query keys to change
     */
    const locationOf = (to, updates) => ({ ...datasetLocation(dataset, { folder: to }), ...currentLocation(updates) });

    /**
     * Goes to the folder, with the hash of the address bar as it is written there.
     * @param {'push' | 'replace'} how
     * @param {string} to
     * @param {object} [extra]  more of the location (its state, `force`)
     */
    async function goTo(how, to, extra = {}) {
        const location = { ...locationOf(to), ...extra };
        const failure = await keepHash(router, location.hash, at => at.path === location.path && at.hash === location.hash, () => router[how](location));
        // The router reads a different spelling of the folder it is at (`a+b` for `a%2Bb`) as the same location and does
        // nothing: the address is written as it is, the router's state kept
        if (how === 'replace' && isNavigationFailure(failure, NavigationFailureType.duplicated)) replacePath(datasetUrl(dataset, { folder: to }));
    }

    /** One history entry for the folder, unless it is the folder of the address. @param {string} to */
    function pushFolder(to) {
        if (to === known) return;
        known = to;
        void goTo('push', to);
    }

    /**
     * The address becomes the canonical address of the folder, no history entry. `forgetReveal`: the entry carried a file
     * to reveal, which it must lose. The router keeps its own copy of the state of the entry and writes it back into the
     * entry when it next pushes (Back would then reveal the file again): only a navigation of the router replaces that
     * copy, so the replace goes through it even when the address is already the one it writes (`force`).
     * @param {string} to  @param {{ forgetReveal?: boolean }} [options]
     */
    function replaceFolder(to, { forgetReveal = false } = {}) {
        known = to;
        if (forgetReveal) {
            void goTo('replace', to, { state: { [REVEAL_STATE]: undefined }, force: true });
            return;
        }
        if (route.path === datasetUrl(dataset, { folder: to })) return;
        void goTo('replace', to);
    }

    /**
     * The file to select at the folder reached: the one the last segment of the address named, else the one the history
     * entry carries. The entry loses it either way (it is for one arrival), and a file that is not in this folder is
     * ignored: another folder is on show than the one it was for. Returns whether the entry carried one (the router's
     * copy of the entry loses it with the replace that follows, see replaceFolder).
     * @param {string} reached  @param {string | null} named  the name the last segment of the address gave
     */
    function takeReveal(reached, named) {
        const carried = readHistoryState(REVEAL_STATE);
        const had = carried !== undefined && carried !== null;
        if (had) writeHistoryState(REVEAL_STATE, null);
        const path = named ? pathutils.join(reached, named).replace(/^\//, '') : typeof carried === 'string' ? normalizeFolder(carried) : '';
        if (path && normalizeFolder(pathutils.getParentFolder(path)) === reached) reveal(path);
        return had;
    }

    // ---- What the tree reports -------------------------------------------------------------

    /**
     * A tree load starts (any caller: mount, Refresh, a search, a change of the sort). A search stops the walk: the list
     * shows the results and the address keeps the folder it had. Any other load is a walk to its folder.
     * @param {{ cause: Cause, folder?: string }} load
     */
    function treeLoadStarted({ cause, folder: to = '' }) {
        loadCause = cause;
        if (cause === CAUSE.SEARCH) {
            target = null;
            return;
        }
        if (!target || target.folder !== to || target.cause !== cause) target = newTarget(to, cause);
    }

    /**
     * Whether the page takes a report of the tree. The root the tree opens after a load is the load's, not a choice of
     * folder: only the load of a search shows it (the results), a walk shows its folder when it arrives.
     * @param {Origin} origin
     */
    const accepts = origin => origin !== ORIGIN.TREE || loadCause === CAUSE.SEARCH;

    /**
     * The tree reports a folder. Returns whether the page shows it. A folder the user opened is one history entry.
     * @param {string | null} reported  the folder path, '' for the root, null for none
     * @param {Origin} origin
     */
    function folderReported(reported, origin) {
        if (!accepts(origin)) return false;
        // What the user picks in the tree (a folder, a file, several nodes) ends the walk it interrupts: the tree stopped
        // it, so nothing (a Refresh, a tree that mounts) may walk to its target again
        if (origin === ORIGIN.USER || origin === ORIGIN.SELECT) target = null;
        // The user's folder decides
        if (origin === ORIGIN.USER && reported !== null) pushFolder(reported);
        return true;
    }

    /**
     * A walk ends at `reached`, the folder where it stopped. `named` is the name of the file the last segment of the
     * target gave when that segment is a file of that folder. The tree does not tell when it cannot read the dataset (not
     * found, no permission, sign-in, busy): the target and the cause stay, the address is not touched.
     * @param {{ folder: string, file?: string | null, reached: boolean }} end
     */
    function walkEnded({ folder: reached, file = null, reached: arrived }) {
        if (!target) return;
        const { cause, requested } = target;
        target = null;
        if (cause === CAUSE.USER) {
            pushFolder(reached);
            return;
        }
        const asked = arrived && requested === reached;
        const named = cause === CAUSE.NAVIGATION && !asked ? file : null;
        const carried = cause === CAUSE.NAVIGATION && takeReveal(reached, named);
        replaceFolder(reached, { forgetReveal: carried });
        if (cause === CAUSE.NAVIGATION && !asked && !named) notify.info(FOLDER_NOT_FOUND.message(requested), { summary: FOLDER_NOT_FOUND.summary });
    }

    // ---- What the page asks ------------------------------------------------------------------

    /** Where a tree that mounts walks to: the walk under way, else the folder of the address. */
    const walkTarget = () => (target ? { folder: target.folder, cause: target.cause } : { folder: folder(), cause: CAUSE.RELOAD });

    /** The Show action: the tree walks to a folder, which is one history entry once it arrives. @param {string} to */
    function show(to) {
        const wanted = normalizeFolder(to);
        target = newTarget(wanted, CAUSE.USER);
        walk(target.folder, CAUSE.USER);
    }

    /** Refresh: the walk under way starts again, else the tree walks to the folder of the address. No history entry. */
    function reload() {
        target ??= newTarget(folder(), CAUSE.RELOAD);
        walk(target.folder, target.cause);
    }

    /**
     * The tree on the page is another one that was already there (the layout changed, and the walk of the tree that
     * left stopped with it): the walk under way goes on in this one, with its target and its cause.
     */
    function treeChanged() {
        if (target) walk(target.folder, target.cause);
    }

    /**
     * The address with a change of its query only (no history entry, no change of folder): the canonical address of its
     * folder, and the query and the hash of the address bar with `updates` applied. An address that goes up the tree
     * keeps its path, which the walk under way replaces (with its notice).
     * @param {Record<string, string | string[] | null>} updates
     */
    function addressLocation(updates) {
        return isValidFolder(known) ? locationOf(known, updates) : { path: window.location.pathname, ...currentLocation(updates) };
    }

    /**
     * The folder on show is gone (deleted, renamed, moved by the user): the address takes the folder that opens in its
     * place, with no history entry and no notice. The tree reports that folder as one the user opened, which is then the
     * address already.
     * @param {string} to
     */
    function folderLeft(to) {
        target = null;
        replaceFolder(normalizeFolder(to));
    }

    // The address changes to another folder of this page (Back, Forward, a link): the older walk is over, the tree walks
    // to the new folder. A change of the query or the hash is not a change of folder; the page's own pushes and
    // replaces already are the folder `known`
    watch(() => (onPage() ? folderOfRoute(route) : null), to => {
        if (to === null || to === known) return;
        known = to;
        target = newTarget(to, CAUSE.NAVIGATION);
        walk(target.folder, CAUSE.NAVIGATION);
    });

    /** Whether a tree load or a walk is under way (the page follows it), rather than the page showing its folder. */
    const following = () => !!target;

    return { walkTarget, treeLoadStarted, accepts, folderReported, walkEnded, show, reload, treeChanged, folderLeft, folder, addressLocation, following };
}
