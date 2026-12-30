/**
 * The address of the dataset page and the folder on show follow each other. One test for each state the page can be in
 * and each thing that can happen to it: the page loads, the tree reports, a walk ends (at its folder, before it, by a
 * file), the user opens a folder, Back and Forward, a search, Refresh, the Show action, a busy state, a folder that
 * leaves. The router is a stub that follows the address it is given, and the walks of the tree are the page's calls:
 * the order of things is the order of the calls of the test (a walk ends when the test says so), never time.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { reactive, nextTick, defineComponent } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { createRouter, createWebHistory, useRoute, useRouter } from 'vue-router';
import { useFolderAddress, CAUSE, ORIGIN, FOLDER_NOT_FOUND } from './useFolderAddress';
import { datasetLocation, datasetUrl } from '@/libs/dataset/datasetLinks';
import { replaceHash, replaceRoute, readHistoryState, writeHistoryState, currentPath } from '@/libs/routeQuery';

const DATASET = { org: 'o', ds: 'd' };

/** The route a router gives for a path of this dataset: a folder address is DatasetFolder, the root address ViewDataset. */
function routeOf(path) {
    const match = /^\/r\/o\/d(?:\/files(?:\/(.*))?)?$/.exec(path);
    const segments = match?.[1] === undefined ? [] : match[1].split('/').map(decodeURIComponent);
    return { name: /\/files/.test(path) ? 'DatasetFolder' : 'ViewDataset', path, params: { ...DATASET, ...(/\/files/.test(path) ? { folder: segments } : {}) } };
}

/** A page at `path`, with a router that follows the locations it is given (as the real one does for a new location). */
function page(path = '/r/o/d') {
    const route = reactive({ ...routeOf(path), query: {}, hash: '' });
    const go = to => { Object.assign(route, routeOf(to.path)); };
    const router = {
        push: vi.fn(async to => { go(to); }),
        replace: vi.fn(async to => { go(to); }),
        afterEach: () => () => {}
    };
    const walk = vi.fn();
    const notify = { info: vi.fn() };
    const reveal = vi.fn();
    const address = useFolderAddress({ route, router, dataset: DATASET, walk, notify, reveal });
    return { route, router, walk, notify, reveal, address, go: path => { Object.assign(route, routeOf(path)); } };
}

/** The address bar at `url` with a router state, as a loaded page has. */
const loadAddress = url => window.history.replaceState({ current: url, back: '/before', position: 3 }, '', url);

beforeEach(() => loadAddress('/r/o/d'));
afterEach(() => vi.restoreAllMocks());

describe('useFolderAddress: the page loads', () => {
    it('follows the folder of its address, and changes nothing in the address', () => {
        const p = page('/r/o/d/files/a/b');
        expect(p.address.walkTarget()).toEqual({ folder: 'a/b', cause: CAUSE.NAVIGATION });
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.router.replace).not.toHaveBeenCalled();
    });

    it('follows the root for the root address', () => {
        expect(page('/r/o/d').address.walkTarget()).toEqual({ folder: '', cause: CAUSE.NAVIGATION });
    });

    it('walks the root for an address that goes up the tree, never the address itself, and names it in the notice', () => {
        const p = page('/r/o/d/files/a/../x');
        expect(p.address.walkTarget()).toEqual({ folder: '', cause: CAUSE.NAVIGATION });
        p.address.treeLoadStarted({ cause: CAUSE.NAVIGATION, folder: '' });
        p.address.walkEnded({ folder: '', file: null, reached: true });
        expect(p.router.replace).toHaveBeenCalledWith(expect.objectContaining({ path: '/r/o/d' }));
        expect(p.notify.info).toHaveBeenCalledWith(FOLDER_NOT_FOUND.message('a/../x'), { summary: 'Folder not found' });
    });
});

describe('useFolderAddress: following (a tree load or a walk is under way)', () => {
    it('ignores what the tree reports on the way: the root, a folder on the way', () => {
        const p = page('/r/o/d/files/a/b');
        p.address.treeLoadStarted({ cause: CAUSE.NAVIGATION, folder: 'a/b' });

        expect(p.address.accepts(ORIGIN.TREE)).toBe(false);
        expect(p.address.folderReported('', ORIGIN.TREE)).toBe(false);
        expect(p.address.folderReported('a', ORIGIN.TREE)).toBe(false);
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.router.replace).not.toHaveBeenCalled();
    });

    it('shows the folder a walk arrives at, which is a report of the walk', () => {
        const p = page('/r/o/d/files/a');
        p.address.treeLoadStarted({ cause: CAUSE.NAVIGATION, folder: 'a' });
        expect(p.address.folderReported('a', ORIGIN.WALK)).toBe(true);
        expect(p.router.push).not.toHaveBeenCalled();
    });

    it('keeps the target and the cause while the dataset cannot be read (the tree reports nothing): the address stays', () => {
        const p = page('/r/o/d/files/a/b');
        p.address.treeLoadStarted({ cause: CAUSE.NAVIGATION, folder: 'a/b' });
        // Busy, not found, no permission, sign-in: no walkEnded comes, the panels go
        expect(p.address.walkTarget()).toEqual({ folder: 'a/b', cause: CAUSE.NAVIGATION });
        expect(p.router.replace).not.toHaveBeenCalled();
        expect(p.router.push).not.toHaveBeenCalled();
    });

    it('walks to the same target with the same cause when the panels come back after a busy state at load', () => {
        const p = page('/r/o/d/files/a/b');
        p.address.treeLoadStarted({ cause: CAUSE.NAVIGATION, folder: 'a/b' });
        // The tree is gone (busy) and mounts again: it asks where to walk
        expect(p.address.walkTarget()).toEqual({ folder: 'a/b', cause: CAUSE.NAVIGATION });
        p.address.treeLoadStarted({ cause: CAUSE.NAVIGATION, folder: 'a/b' });
        p.address.walkEnded({ folder: 'a/b', file: null, reached: true });
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.router.replace).not.toHaveBeenCalled();
    });

    it('a user opening a folder ends the walk: one entry for that folder, and the older walk reports nothing more', () => {
        const p = page('/r/o/d/files/a/b');
        p.address.treeLoadStarted({ cause: CAUSE.NAVIGATION, folder: 'a/b' });

        expect(p.address.folderReported('x', ORIGIN.USER)).toBe(true);
        expect(p.router.push).toHaveBeenCalledTimes(1);
        expect(p.router.push).toHaveBeenCalledWith(expect.objectContaining({ path: '/r/o/d/files/x' }));

        // The older walk ends after all (a tree that did not hear of it): its end is not heard
        p.address.walkEnded({ folder: 'a/b', file: null, reached: true });
        expect(p.router.push).toHaveBeenCalledTimes(1);
        expect(p.router.replace).not.toHaveBeenCalled();
    });

    it('a file the user selects in the tree ends the walk it interrupts: Refresh then walks to the folder of the address, as a reload', () => {
        const p = page('/r/o/d/files/a');
        p.address.walkEnded({ folder: 'a', file: null, reached: true });
        p.address.show('images');
        p.address.treeLoadStarted({ cause: CAUSE.USER, folder: 'images' });

        // The tree stops its walk for the file the user selects, and reports the folder of that file
        expect(p.address.folderReported('a', ORIGIN.SELECT)).toBe(true);
        expect(p.address.walkTarget()).toEqual({ folder: 'a', cause: CAUSE.RELOAD });

        p.address.reload();
        expect(p.walk).toHaveBeenLastCalledWith('a', CAUSE.RELOAD);
        p.address.treeLoadStarted({ cause: CAUSE.RELOAD, folder: 'a' });
        p.address.walkEnded({ folder: 'a', file: null, reached: true });
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.router.replace).not.toHaveBeenCalled();
    });

    it('goes on in the other tree when the tree on the page changes (the layout), with the same target and cause', () => {
        const p = page('/r/o/d/files/a/b');
        p.address.treeLoadStarted({ cause: CAUSE.NAVIGATION, folder: 'a/b' });

        p.address.treeChanged();
        expect(p.walk).toHaveBeenCalledExactlyOnceWith('a/b', CAUSE.NAVIGATION);

        // Once the page leads, a tree that changes has nothing to walk to for it
        p.address.walkEnded({ folder: 'a/b', file: null, reached: true });
        p.address.treeChanged();
        expect(p.walk).toHaveBeenCalledTimes(1);
    });

    it('a new address ends the walk: the tree walks to the new folder as a navigation', () => {
        const p = page('/r/o/d/files/a/b');
        p.address.treeLoadStarted({ cause: CAUSE.NAVIGATION, folder: 'a/b' });

        p.go('/r/o/d/files/z');
        return nextTick().then(() => {
            expect(p.walk).toHaveBeenCalledWith('z', CAUSE.NAVIGATION);
            expect(p.address.walkTarget()).toEqual({ folder: 'z', cause: CAUSE.NAVIGATION });
            // The walk that ends at the new folder is what the page shows: the address is canonical, nothing to replace
            p.address.walkEnded({ folder: 'z', file: null, reached: true });
            expect(p.router.replace).not.toHaveBeenCalled();
            expect(p.router.push).not.toHaveBeenCalled();
        });
    });

    it('stops at a search: the list shows the results, the address keeps its folder', () => {
        const p = page('/r/o/d/files/a/b');
        p.address.treeLoadStarted({ cause: CAUSE.NAVIGATION, folder: 'a/b' });
        p.address.treeLoadStarted({ cause: CAUSE.SEARCH });

        // The root the tree opens for the results is shown, and is not a folder the user chose
        expect(p.address.folderReported('', ORIGIN.TREE)).toBe(true);
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.router.replace).not.toHaveBeenCalled();
        // The walk is over: a tree that mounts walks to the folder of the address
        expect(p.address.walkTarget()).toEqual({ folder: 'a/b', cause: CAUSE.RELOAD });
    });
});

describe('useFolderAddress: a walk ends at its target', () => {
    it('as a navigation, makes the address canonical with no history entry (a `/` at the end, an empty segment)', () => {
        const p = page('/r/o/d/files/a/b/');
        p.address.walkEnded({ folder: 'a/b', file: null, reached: true });
        expect(p.router.replace).toHaveBeenCalledTimes(1);
        expect(p.router.replace).toHaveBeenCalledWith({ path: '/r/o/d/files/a/b', query: {}, hash: '' });
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.notify.info).not.toHaveBeenCalled();
    });

    it('as a navigation, leaves an address that is canonical as it is', () => {
        const p = page('/r/o/d/files/a/b');
        p.address.walkEnded({ folder: 'a/b', file: null, reached: true });
        expect(p.router.replace).not.toHaveBeenCalled();
        expect(p.router.push).not.toHaveBeenCalled();
    });

    it('as a navigation, applies the file the history entry carries, which it then forgets', () => {
        loadAddress('/r/o/d/files/a/b');
        writeHistoryState('reveal', 'a/b/x.jpg');
        const p = page('/r/o/d/files/a/b');
        p.address.walkEnded({ folder: 'a/b', file: null, reached: true });
        expect(p.reveal).toHaveBeenCalledWith('a/b/x.jpg');
        expect(readHistoryState('reveal')).toBeUndefined();
    });

    it('as a navigation, ignores a file that is not in the folder it reached, and forgets it without a notice', () => {
        loadAddress('/r/o/d/files/a/b');
        writeHistoryState('reveal', 'a/other/x.jpg');
        const p = page('/r/o/d/files/a/b');
        p.address.walkEnded({ folder: 'a/b', file: null, reached: true });
        expect(p.reveal).not.toHaveBeenCalled();
        expect(readHistoryState('reveal')).toBeUndefined();
        expect(p.notify.info).not.toHaveBeenCalled();
    });

    it('as a reload, makes the address canonical and does not read the history entry for a file', () => {
        loadAddress('/r/o/d/files/a');
        writeHistoryState('reveal', 'a/x.jpg');
        const p = page('/r/o/d/files/a');
        p.address.treeLoadStarted({ cause: CAUSE.RELOAD, folder: 'a' });
        p.address.walkEnded({ folder: 'a', file: null, reached: true });
        expect(p.reveal).not.toHaveBeenCalled();
        expect(p.router.replace).not.toHaveBeenCalled();
        expect(p.router.push).not.toHaveBeenCalled();
    });

    it('for the user (the Show action) is one history entry when the folder is not the folder of the address', () => {
        const p = page('/r/o/d/files/a');
        p.address.show('images/2024');
        expect(p.walk).toHaveBeenCalledWith('images/2024', CAUSE.USER);
        expect(p.router.push).not.toHaveBeenCalled();

        p.address.treeLoadStarted({ cause: CAUSE.USER, folder: 'images/2024' });
        p.address.walkEnded({ folder: 'images/2024', file: null, reached: true });
        expect(p.router.push).toHaveBeenCalledTimes(1);
        expect(p.router.push).toHaveBeenCalledWith({ path: '/r/o/d/files/images/2024', query: {}, hash: '' });
        expect(p.router.replace).not.toHaveBeenCalled();
    });

    it('for the user adds nothing when the folder is the folder of the address', () => {
        const p = page('/r/o/d/files/a');
        p.address.show('a');
        p.address.walkEnded({ folder: 'a', file: null, reached: true });
        expect(p.router.push).not.toHaveBeenCalled();
    });
});

describe('useFolderAddress: a walk stops before its target', () => {
    it('as a navigation, shows the nearest folder, replaces the address and says so as plain text', () => {
        const p = page('/r/o/d/files/survey/old/x');
        p.address.walkEnded({ folder: 'survey', file: null, reached: false });
        expect(p.router.replace).toHaveBeenCalledTimes(1);
        expect(p.router.replace).toHaveBeenCalledWith({ path: '/r/o/d/files/survey', query: {}, hash: '' });
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.notify.info).toHaveBeenCalledTimes(1);
        expect(p.notify.info).toHaveBeenCalledWith('"survey/old/x" is not in this dataset.', { summary: 'Folder not found' });
    });

    it('as a navigation, gives the folder path of the address to the notice as text, never as markup', () => {
        const hostile = 'a/<img src=x onerror=alert(1)>';
        const p = page(datasetUrl(DATASET, { folder: hostile }));
        p.address.walkEnded({ folder: 'a', file: null, reached: false });
        expect(p.notify.info).toHaveBeenCalledWith(`"${hostile}" is not in this dataset.`, { summary: 'Folder not found' });
    });

    it('as a navigation, when the last segment names a file of the folder: that folder, the file revealed, no notice', () => {
        const p = page('/r/o/d/files/images/DJI_0001.JPG');
        p.address.walkEnded({ folder: 'images', file: 'DJI_0001.JPG', reached: false });
        expect(p.router.replace).toHaveBeenCalledWith({ path: '/r/o/d/files/images', query: {}, hash: '' });
        expect(p.reveal).toHaveBeenCalledWith('images/DJI_0001.JPG');
        expect(p.notify.info).not.toHaveBeenCalled();
    });

    it('as a navigation, a file at the root is revealed at the root', () => {
        const p = page('/r/o/d/files/DJI_0001.JPG');
        p.address.walkEnded({ folder: '', file: 'DJI_0001.JPG', reached: false });
        expect(p.router.replace).toHaveBeenCalledWith({ path: '/r/o/d', query: {}, hash: '' });
        expect(p.reveal).toHaveBeenCalledWith('DJI_0001.JPG');
    });

    it('as a reload (Refresh, a busy state that ended), shows the nearest folder and replaces the address, with no notice', () => {
        const p = page('/r/o/d/files/survey/2024');
        p.address.reload();
        p.address.treeLoadStarted({ cause: CAUSE.RELOAD, folder: 'survey/2024' });
        p.address.walkEnded({ folder: 'survey', file: null, reached: false });
        expect(p.router.replace).toHaveBeenCalledWith({ path: '/r/o/d/files/survey', query: {}, hash: '' });
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.notify.info).not.toHaveBeenCalled();
    });

    it('for the user, is one history entry for the folder reached, with no notice', () => {
        const p = page('/r/o/d/files/survey');
        p.address.show('survey/gone');
        p.address.walkEnded({ folder: 'survey', file: null, reached: false });
        expect(p.router.push).not.toHaveBeenCalled();

        const q = page('/r/o/d');
        q.address.show('a/gone');
        q.address.walkEnded({ folder: 'a', file: null, reached: false });
        expect(q.router.push).toHaveBeenCalledWith({ path: '/r/o/d/files/a', query: {}, hash: '' });
        expect(q.notify.info).not.toHaveBeenCalled();
    });
});

describe('useFolderAddress: leading (nothing is under way)', () => {
    /** A page that has arrived at its folder. */
    function leading(path = '/r/o/d/files/a/b', folder = 'a/b') {
        const p = page(path);
        p.address.walkEnded({ folder, file: null, reached: true });
        p.router.replace.mockClear();
        return p;
    }

    it('adds one history entry when the user opens another folder, and none for the same folder', () => {
        const p = leading();
        p.address.folderReported('a/b/c', ORIGIN.USER);
        expect(p.router.push).toHaveBeenCalledTimes(1);
        expect(p.router.push).toHaveBeenCalledWith({ path: '/r/o/d/files/a/b/c', query: {}, hash: '' });
        p.address.folderReported('a/b/c', ORIGIN.USER);
        expect(p.router.push).toHaveBeenCalledTimes(1);
    });

    it('adds none for a file or nodes the user selects in the tree', () => {
        const p = leading();
        expect(p.address.folderReported('a/b', ORIGIN.SELECT)).toBe(true);
        expect(p.address.folderReported('other', ORIGIN.SELECT)).toBe(true);
        expect(p.address.folderReported(null, ORIGIN.SELECT)).toBe(true);
        expect(p.router.push).not.toHaveBeenCalled();
    });

    it('keeps the query and the hash of the address bar in the entry it adds (the Plant Health hash survives)', () => {
        const p = leading();
        replaceHash('#path=a/b/ortho.tif');
        window.history.replaceState(window.history.state, '', `${window.location.pathname}?tab=map${window.location.hash}`);
        p.address.folderReported('x', ORIGIN.USER);
        expect(p.router.push).toHaveBeenCalledWith({ path: '/r/o/d/files/x', query: { tab: 'map' }, hash: '#path=a/b/ortho.tif' });
    });

    it('walks the folder that the Show action names, as the user: Following again', () => {
        const p = leading();
        p.address.show('images');
        expect(p.walk).toHaveBeenCalledWith('images', CAUSE.USER);
        expect(p.address.walkTarget()).toEqual({ folder: 'images', cause: CAUSE.USER });
        expect(p.router.push).not.toHaveBeenCalled();
    });

    it('walks the folder of the address on Refresh, as a reload, with no entry and no change of address', () => {
        const p = leading();
        p.address.reload();
        expect(p.walk).toHaveBeenCalledWith('a/b', CAUSE.RELOAD);
        p.address.treeLoadStarted({ cause: CAUSE.RELOAD, folder: 'a/b' });
        p.address.walkEnded({ folder: 'a/b', file: null, reached: true });
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.router.replace).not.toHaveBeenCalled();
    });

    it('goes back to following the folder of the address when the dataset becomes busy and the panels come back', () => {
        const p = leading();
        // The tree is gone and mounts again: where does it walk
        expect(p.address.walkTarget()).toEqual({ folder: 'a/b', cause: CAUSE.RELOAD });
        p.address.treeLoadStarted({ cause: CAUSE.RELOAD, folder: 'a/b' });
        p.address.walkEnded({ folder: 'a/b', file: null, reached: true });
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.router.replace).not.toHaveBeenCalled();
    });

    it('a search leaves the address, and the root the tree opens for its results is shown with no entry', () => {
        const p = leading();
        p.address.treeLoadStarted({ cause: CAUSE.SEARCH });
        expect(p.address.folderReported('', ORIGIN.TREE)).toBe(true);
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.router.replace).not.toHaveBeenCalled();
    });

    it('a search that is cleared is a reload walk to the folder of the address, which hides the root of its load', () => {
        const p = leading();
        p.address.treeLoadStarted({ cause: CAUSE.SEARCH });
        // The tree asks where to walk, then starts the load
        const { folder } = p.address.walkTarget();
        p.address.treeLoadStarted({ cause: CAUSE.RELOAD, folder });
        expect(folder).toBe('a/b');
        expect(p.address.accepts(ORIGIN.TREE)).toBe(false);
        p.address.walkEnded({ folder: 'a/b', file: null, reached: true });
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.router.replace).not.toHaveBeenCalled();
    });

    it('Back or Forward to another folder is a navigation walk, with no entry and no replace of its own', async () => {
        const p = leading();
        p.go('/r/o/d/files/a');
        await nextTick();
        expect(p.walk).toHaveBeenCalledTimes(1);
        expect(p.walk).toHaveBeenCalledWith('a', CAUSE.NAVIGATION);
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.router.replace).not.toHaveBeenCalled();
    });

    it('a change of the query or the hash only is not a change of folder', async () => {
        const p = leading();
        p.route.query = { tab: 'tasks' };
        p.route.hash = '#x';
        await nextTick();
        expect(p.walk).not.toHaveBeenCalled();
    });

    it('a navigation to another page (a viewer) is not a folder: the page does not walk', async () => {
        const p = leading();
        Object.assign(p.route, { name: 'ViewMap', path: '/r/o/d/view/abc/map', params: { ...DATASET, encodedPath: 'abc' } });
        await nextTick();
        expect(p.walk).not.toHaveBeenCalled();
    });

    it('the folder on show that leaves the dataset replaces the address, with no entry and no notice, and the folder that opens in its place adds none', () => {
        const p = leading();
        p.address.folderLeft('a');
        expect(p.router.replace).toHaveBeenCalledTimes(1);
        expect(p.router.replace).toHaveBeenCalledWith({ path: '/r/o/d/files/a', query: {}, hash: '' });
        // The tree opens that folder for the user, as it does for every folder
        p.address.folderReported('a', ORIGIN.USER);
        expect(p.router.push).not.toHaveBeenCalled();
        expect(p.notify.info).not.toHaveBeenCalled();
        expect(p.address.folder()).toBe('a');
    });
});

describe('useFolderAddress: the address as the router reads it', () => {
    let router;
    const Blank = { render: () => null };
    const routerOf = () => createRouter({
        history: createWebHistory(),
        routes: [
            { path: '/r/:org/:ds', name: 'ViewDataset', component: Blank },
            { path: '/r/:org/:ds/files/:folder(.*)*', name: 'DatasetFolder', component: Blank }
        ]
    });
    beforeEach(() => { router = routerOf(); });
    afterEach(() => {
        router.options.history.destroy();
        vi.unstubAllGlobals();
    });

    /**
     * The history of the tab as a browser keeps it, for a router made after it: happy-dom loads the document again on
     * back(), where a browser stays in the document and tells it with a popstate. Each entry keeps its address and a
     * structured clone of its state; the address bar is happy-dom's.
     */
    function browserHistory() {
        const bar = window.history;
        const entries = [{ url: currentPath(), state: bar.state }];
        let at = 0;
        const show = url => bar.replaceState(null, '', url);
        const tab = {
            get state() { return entries[at].state; },
            get length() { return entries.length; },
            scrollRestoration: 'manual',
            pushState(state, _title, url) {
                entries.splice(at + 1, Infinity, { url, state: structuredClone(state) });
                at++;
                show(url);
            },
            replaceState(state, _title, url) {
                entries[at] = { url: url ?? entries[at].url, state: structuredClone(state) };
                if (url) show(url);
            },
            go(delta) {
                at += delta;
                show(entries[at].url);
                window.dispatchEvent(new PopStateEvent('popstate', { state: entries[at].state }));
            },
            back() { tab.go(-1); }
        };
        vi.stubGlobal('history', tab);
        return tab;
    }

    /** The dataset page under the router, with the router's reactive route. */
    let pages = [];
    function pageOn(on) {
        const p = { walk: vi.fn(), reveal: vi.fn(), notify: { info: vi.fn() }, address: null };
        const Page = defineComponent({
            setup() {
                p.address = useFolderAddress({ route: useRoute(), router: useRouter(), dataset: DATASET, walk: p.walk, notify: p.notify, reveal: p.reveal });
                return () => null;
            }
        });
        pages.push(mount(Page, { global: { plugins: [on] } }));
        return p;
    }
    afterEach(() => {
        pages.forEach(w => w.unmount());
        pages = [];
    });

    it('reveals a file once: not again when Back comes to its entry, nor when the tab reloads there', async () => {
        const tab = browserHistory();
        router.options.history.destroy();
        router = routerOf();
        await router.push('/r/o/d');
        // The back arrow of a viewer: the folder of the file, the file in the state of the navigation
        await router.push(datasetLocation(DATASET, { folder: 'a', reveal: 'a/x.jpg' }));
        const p = pageOn(router);

        p.address.walkEnded({ folder: 'a', file: null, reached: true });
        await flushPromises();
        expect(p.reveal).toHaveBeenCalledExactlyOnceWith('a/x.jpg');
        expect(readHistoryState('reveal')).toBeUndefined();

        // The user opens another folder (one entry), then goes Back to the folder of the file
        p.address.folderReported('b', ORIGIN.USER);
        await flushPromises();
        expect(window.location.pathname).toBe('/r/o/d/files/b');
        tab.back();
        await flushPromises();
        expect(window.location.pathname).toBe('/r/o/d/files/a');
        expect(p.walk).toHaveBeenLastCalledWith('a', CAUSE.NAVIGATION);
        p.address.walkEnded({ folder: 'a', file: null, reached: true });
        await flushPromises();

        expect(p.reveal).toHaveBeenCalledTimes(1);
        expect(readHistoryState('reveal')).toBeUndefined();

        // A reload of the tab there: the page that loads reads the same entry
        const reloaded = pageOn(router);
        reloaded.address.walkEnded({ folder: 'a', file: null, reached: true });
        await flushPromises();
        expect(reloaded.reveal).not.toHaveBeenCalled();
        // Nothing of this added an entry: the root, a, b
        expect(tab.length).toBe(3);
        expect(window.location.pathname).toBe('/r/o/d/files/a');
    });

    // The style of a raster in the map (libs/map/vizParamsHash): the router encodes its `%` again
    const STYLE = '#path=a%26b%2Bc.tif&formula=NDVI&rescale=0%2C1';

    it('keeps the hash as it is written when it selects the file an address carries and when the folder changes', async () => {
        // A share link with a file to select: the page of the link goes to the folder, the file in the state of the entry
        await replaceRoute(router, `/r/o/d/files/a${STYLE}`, { reveal: 'a/x.jpg' });
        const p = pageOn(router);
        p.address.walkEnded({ folder: 'a', file: null, reached: true });
        await flushPromises();
        expect(p.reveal).toHaveBeenCalledExactlyOnceWith('a/x.jpg');
        expect(currentPath()).toBe(`/r/o/d/files/a${STYLE}`);

        p.address.folderReported('b', ORIGIN.USER);
        await flushPromises();
        expect(currentPath()).toBe(`/r/o/d/files/b${STYLE}`);
        expect(window.history.state.current).toBe(currentPath());
    });

    it('leaves the hash of a navigation that overtook its own, to the same folder, alone', async () => {
        await replaceRoute(router, `/r/o/d/files/a${STYLE}`);
        const p = pageOn(router);
        const held = Promise.withResolvers();
        router.beforeEach(to => (to.hash === '#other' ? true : held.promise));
        p.address.folderReported('b', ORIGIN.USER);
        // It waits in the guard
        await flushPromises();
        await router.push('/r/o/d/files/b#other');
        expect(currentPath()).toBe('/r/o/d/files/b#other');

        held.resolve(true);
        await flushPromises();
        expect(currentPath()).toBe('/r/o/d/files/b#other');
    });

    it('a change of the query only writes the canonical path of the folder, with the hash of the address bar', async () => {
        await router.push('/r/o/d/files/A&B/a+b?tab=tasks&other=1');
        const p = pageOn(router);
        replaceHash('#ph=ndvi');
        const length = window.history.length;

        await router.replace(p.address.addressLocation({ tab: null }));

        expect(currentPath()).toBe('/r/o/d/files/A%26B/a%2Bb?other=1#ph=ndvi');
        expect(window.history.length).toBe(length);
        expect(p.walk).not.toHaveBeenCalled();
    });

    it('writes the canonical spelling in place when the router takes it for the same location (a+b for a%2Bb), keeping its state', async () => {
        await router.push('/r/o/d/files/a+b');
        const address = useFolderAddress({
            route: router.currentRoute.value, router, dataset: DATASET, walk: vi.fn(), notify: { info: vi.fn() }, reveal: vi.fn()
        });
        const length = window.history.length;
        const state = window.history.state;

        address.walkEnded({ folder: 'a+b', file: null, reached: true });
        await flushPromises();

        // The router answered that this is the same location, and the address was written as it is
        expect(window.location.pathname).toBe('/r/o/d/files/a%2Bb');
        expect(window.history.length).toBe(length);
        expect(window.history.state).toMatchObject({ back: state.back, position: state.position, current: '/r/o/d/files/a%2Bb' });
    });

    it('replaces through the router when the folder is another one, with the query and the hash of the address bar', async () => {
        await router.push('/r/o/d/files/survey/old?tab=map#h');
        const address = useFolderAddress({
            route: router.currentRoute.value, router, dataset: DATASET, walk: vi.fn(), notify: { info: vi.fn() }, reveal: vi.fn()
        });
        const length = window.history.length;

        address.walkEnded({ folder: 'survey', file: null, reached: false });
        await flushPromises();

        expect(router.currentRoute.value.fullPath).toBe('/r/o/d/files/survey?tab=map#h');
        expect(window.history.length).toBe(length);
    });
});
