/**
 * The walk of the tree: the one operation that mount, Refresh, a search that is cleared, a change of the sort, the Show
 * action and a new address share. It reads the tree, goes down it one folder at a time to a target, compares the segments of the
 * target with the names the tree lists (nothing else), and tells the page when a tree load starts and where the walk ended.
 * What is on the way is not reported as a folder; a newer request (a folder the user opens, a search, a newer walk) takes
 * over in whichever order the listings answer. The listings of the dataset are held and released by the tests: the
 * order of the answers is the order of the calls, never time.
 *
 * What is counted as a listing: the calls of ddb.fetchEntries that read the children of a folder (the root included). The
 * root entry itself (its permissions, its name) is the page's rootNodes call, not a listing.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import ddb from 'ddb';
import emitter from '@/libs/eventBus';

const ROOT = 'ddb://hub.test/org/ds';
const T = ddb.entry.type;
const dir = path => ({ path, type: T.DIRECTORY });
const file = path => ({ path, type: T.GENERIC });

// The dataset: a/b/c three folders deep, a second folder z, a file at the root and files in the folders
const LISTING = {
    '': [dir('a'), dir('z'), file('top.jpg')],
    a: [dir('a/b'), file('a/x.jpg')],
    'a/b': [dir('a/b/c')],
    'a/b/c': [file('a/b/c/p.jpg')],
    z: [file('z/q.jpg')]
};

const deferred = () => {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return { promise, resolve };
};

let FileBrowser, TreeView, TreeNode;
beforeAll(async () => {
    FileBrowser = (await import('./FileBrowser.vue')).default;
    TreeView = (await import('./TreeView.vue')).default;
    TreeNode = (await import('./TreeNode.vue')).default;
});

/** The listings: what each folder answers, which ones are held, and the order they were asked. */
let listed;
let holds;
let failing;
let searchEntries;
beforeEach(() => {
    listed = [];
    holds = new Map();
    failing = new Set();
    vi.spyOn(ddb, 'fetchEntries').mockImplementation(uri => {
        const folder = uri.slice(ROOT.length).replace(/^\//, '');
        listed.push(folder);
        if (failing.has(folder)) return Promise.reject(new Error('The listing failed'));
        const answer = LISTING[folder] ?? [];
        const held = holds.get(folder);
        return held ? held.promise.then(() => answer) : Promise.resolve(answer);
    });
    searchEntries = vi.spyOn(ddb, 'searchEntries').mockResolvedValue([{ path: 'a/x.jpg', type: T.GENERIC }]);
    vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

/** Holds the listing of a folder until `release` is called. */
function hold(folder) {
    const held = deferred();
    holds.set(folder, held);
    return () => { holds.delete(folder); held.resolve(); };
}

const rootNodes = vi.fn(async () => [{ path: ROOT, label: 'ds', expanded: true, entry: { path: '', type: T.DRONEDB }, icon: 'fa-solid fa-database' }]);

let wrapper;
const mountBrowser = (props = {}) => {
    wrapper = mount(FileBrowser, {
        props: { rootNodes, ...props },
        attachTo: document.body,
        global: { plugins: [PrimeVue], stubs: { SavedViews: true, ReportsList: true, ContextMenu: true, LoadingSpinner: true } }
    });
    return wrapper;
};
afterEach(() => { wrapper?.unmount(); wrapper = null; });

const events = (w, name) => (w.emitted(name) ?? []).map(args => args);
const reports = (w, origin) => events(w, 'currentUriChanged').filter(([, meta]) => meta?.origin === origin).map(([uri]) => uri);
const nodeComponent = (w, path) => w.findAllComponents(TreeNode).find(c => c.vm.node.entry?.path === path)?.vm;
const target = (folder, cause = 'navigation') => () => ({ folder, cause });

describe('FileBrowser walk to a folder', () => {
    it('lists each folder of the path once, the root included (depth 3: four listings), and reports where it ended', async () => {
        const w = mountBrowser({ walkTarget: target('a/b/c') });
        await flushPromises();

        expect(listed).toEqual(['', 'a', 'a/b', 'a/b/c']);
        expect(events(w, 'walkEnded')).toEqual([[{ folder: 'a/b/c', file: null, reached: true }]]);
        expect(reports(w, 'walk')).toEqual([`${ROOT}/a/b/c`]);
    });

    it('does not report the root or a folder on the way as a folder: the root the tree opens is the load\'s own', async () => {
        const w = mountBrowser({ walkTarget: target('a/b/c') });
        await flushPromises();

        expect(reports(w, 'user')).toEqual([]);
        expect(reports(w, 'select')).toEqual([]);
        // The only reports before the end are the root's, tagged as the load's
        expect(reports(w, 'tree')).toEqual([ROOT]);
        const order = events(w, 'currentUriChanged').map(([, meta]) => meta.origin);
        expect(order.at(-1)).toBe('walk');
    });

    it('lists the root once when the root that opens itself is still reading as the walk goes down', async () => {
        const release = hold('');
        const w = mountBrowser({ walkTarget: target('a') });
        await flushPromises();
        // The root listing is the one that is held: the walk waits for it instead of asking again
        expect(listed).toEqual(['']);

        release();
        await flushPromises();

        expect(listed).toEqual(['', 'a']);
        expect(events(w, 'walkEnded')).toEqual([[{ folder: 'a', file: null, reached: true }]]);
    });

    it('starts at the root for a target that is empty, and tells the page the load and its cause', async () => {
        const w = mountBrowser({ walkTarget: target('', 'reload') });
        await flushPromises();

        expect(events(w, 'treeLoadStarted')).toEqual([[{ cause: 'reload', folder: '' }]]);
        expect(events(w, 'walkEnded')).toEqual([[{ folder: '', file: null, reached: true }]]);
    });

    it('selects the folder it reached in the tree', async () => {
        const w = mountBrowser({ walkTarget: target('a/b') });
        await flushPromises();

        const selected = w.findComponent(TreeView).vm.selectedNodes;
        expect(selected.map(n => n.node.entry.path)).toEqual(['a/b']);
        expect(nodeComponent(w, 'a/b').selected).toBe(true);
    });

    it('compares the segments with the names it lists and sends nothing else: a segment that goes up the tree stops the walk', async () => {
        const w = mountBrowser();
        await flushPromises();
        listed.length = 0;

        await w.vm.refreshAndNavigate('a/../../etc', { cause: 'navigation' });

        expect(listed).toEqual(['', 'a']);
        expect(listed.some(folder => folder.includes('..') || folder.includes('etc'))).toBe(false);
        expect(events(w, 'walkEnded').at(-1)).toEqual([{ folder: 'a', file: null, reached: false }]);
    });

    // A DroneDB entry with a plain path is a folder with a .ddb of its own: the Registry lists its files as it lists a folder's
    it('goes down a nested dataset as down a folder, to a folder of its own at depth 2 and to a file in it', async () => {
        Object.assign(LISTING, {
            '': [...LISTING[''], { path: 'nest', type: T.DRONEDB }],
            nest: [dir('nest/sub'), file('nest/a.txt')],
            'nest/sub': [file('nest/sub/b.txt')]
        });
        try {
            const w = mountBrowser();
            await flushPromises();
            await w.vm.refreshAndNavigate('nest/sub', { cause: 'navigation' });
            expect(listed).toEqual(['', '', 'nest', 'nest/sub']);
            expect(events(w, 'walkEnded').at(-1)).toEqual([{ folder: 'nest/sub', file: null, reached: true }]);
            expect(nodeComponent(w, 'nest').isExpandable).toBe(true);

            await w.vm.refreshAndNavigate('nest/a.txt', { cause: 'navigation' });
            expect(events(w, 'walkEnded').at(-1)).toEqual([{ folder: 'nest', file: 'a.txt', reached: false }]);
        } finally {
            delete LISTING.nest;
            delete LISTING['nest/sub'];
            LISTING[''] = LISTING[''].filter(e => e.path !== 'nest');
        }
    });

    it('stops at the nearest folder that exists', async () => {
        const w = mountBrowser();
        await flushPromises();
        await w.vm.refreshAndNavigate('a/gone/deeper', { cause: 'navigation' });
        expect(events(w, 'walkEnded').at(-1)).toEqual([{ folder: 'a', file: null, reached: false }]);
    });

    it('reports the file when the last segment names a file of the last folder, and enters folders only', async () => {
        const w = mountBrowser();
        await flushPromises();

        await w.vm.refreshAndNavigate('a/x.jpg', { cause: 'navigation' });
        expect(events(w, 'walkEnded').at(-1)).toEqual([{ folder: 'a', file: 'x.jpg', reached: false }]);
        expect(listed).not.toContain('a/x.jpg');
    });

    it('does not report a file that is not the last segment: that is a folder that is not there', async () => {
        const w = mountBrowser();
        await flushPromises();
        await w.vm.refreshAndNavigate('a/x.jpg/more', { cause: 'navigation' });
        expect(events(w, 'walkEnded').at(-1)).toEqual([{ folder: 'a', file: null, reached: false }]);
    });

    it('reports a file at the root with the root', async () => {
        const w = mountBrowser();
        await flushPromises();
        await w.vm.refreshAndNavigate('top.jpg', { cause: 'navigation' });
        expect(events(w, 'walkEnded').at(-1)).toEqual([{ folder: '', file: 'top.jpg', reached: false }]);
    });

    it('reports nothing when the dataset cannot be read (busy, not found, no permission): the page keeps its target', async () => {
        const w = mountBrowser({ rootNodes: async () => [], walkTarget: target('a/b') });
        await flushPromises();

        expect(events(w, 'treeLoadStarted')).toHaveLength(1);
        expect(events(w, 'walkEnded')).toEqual([]);
        expect(events(w, 'currentUriChanged')).toEqual([]);
    });

    it.each([['the root', ''], ['a folder on the way', 'a']])('reports nothing when %s cannot be listed: that is not a folder missing from the dataset', async (_, folder) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        failing.add(folder);
        const w = mountBrowser({ walkTarget: target('a/b') });
        await flushPromises();

        expect(events(w, 'walkEnded')).toEqual([]);
        expect(reports(w, 'walk')).toEqual([]);
        // The user is told of the error, as for any listing that fails
        expect(events(w, 'error')).toHaveLength(1);

        // The listing works again: the walk (Refresh) goes down to its target
        failing.clear();
        await w.vm.refreshAndNavigate('a/b', { cause: 'navigation' });
        expect(events(w, 'walkEnded')).toEqual([[{ folder: 'a/b', file: null, reached: true }]]);
    });

    it('reports nothing when it goes away while a listing is on its way', async () => {
        const release = hold('a');
        const w = mountBrowser({ walkTarget: target('a/b') });
        await flushPromises();
        w.unmount();
        wrapper = null;

        release();
        await flushPromises();

        expect(events(w, 'walkEnded')).toEqual([]);
        expect(reports(w, 'walk')).toEqual([]);
    });
});

describe('FileBrowser walk and the requests that come while it is on its way', () => {
    // Which of the two listings answers first must not matter: the folder the user chose is the one that ends up on show
    it.each([['the walk', 'the user'], ['the user', 'the walk']])('the folder the user opens wins, whether %s answers first', async (first, second) => {
        const releaseWalk = hold('a');
        const releaseUser = hold('z');
        const w = mountBrowser({ walkTarget: target('a/b') });
        await flushPromises();
        expect(listed).toEqual(['', 'a']);

        // The user clicks z while the walk waits for a: the tree reports z only once it has read it
        const click = w.vm.handleSelectionChanged([nodeComponent(w, 'z')]);
        const release = { 'the walk': releaseWalk, 'the user': releaseUser };
        release[first]();
        await flushPromises();
        release[second]();
        await click;
        await flushPromises();

        expect(reports(w, 'user')).toEqual([`${ROOT}/z`]);
        expect(reports(w, 'walk')).toEqual([]);
        expect(events(w, 'walkEnded')).toEqual([]);
        // The walk did not go on to a/b
        expect(listed).not.toContain('a/b');
    });

    it('a folder opened from the breadcrumb or the list (the bus) takes over from the walk', async () => {
        const releaseWalk = hold('a');
        const w = mountBrowser({ walkTarget: target('a/b') });
        await flushPromises();

        emitter.emit('folderOpened', ['/', 'z']);
        await flushPromises();
        releaseWalk();
        await flushPromises();

        expect(reports(w, 'user')).toEqual([`${ROOT}/z`]);
        expect(events(w, 'walkEnded')).toEqual([]);
        expect(listed).not.toContain('a/b');
    });

    it('a newer walk replaces an older one: only the newer one ends', async () => {
        const releaseA = hold('a');
        const w = mountBrowser({ walkTarget: target('a/b') });
        await flushPromises();

        const newer = w.vm.refreshAndNavigate('z', { cause: 'navigation' });
        await flushPromises();
        releaseA();
        await newer;
        await flushPromises();

        expect(events(w, 'walkEnded')).toEqual([[{ folder: 'z', file: null, reached: true }]]);
    });

    it('a search stops the walk: the page hears the load of the search, not the end of the walk', async () => {
        const releaseA = hold('a');
        const w = mountBrowser({ walkTarget: target('a/b') });
        await flushPromises();

        await w.vm.search('x');
        await flushPromises();
        releaseA();
        await flushPromises();

        expect(events(w, 'treeLoadStarted').map(([load]) => load.cause)).toEqual(['navigation', 'search']);
        expect(events(w, 'walkEnded')).toEqual([]);
        // The root the tree opens for the results is the load's root report
        expect(reports(w, 'tree').at(-1)).toBe(ROOT);
    });
});

describe('FileBrowser walk and the search', () => {
    it('a search whose results come after a newer walk (Back, Forward) is not shown: the walk wins, the search box is empty', async () => {
        const w = mountBrowser({ walkTarget: target('', 'reload') });
        await flushPromises();
        const results = deferred();
        searchEntries.mockReturnValueOnce(results.promise);

        // The user types and the search waits for its results; Back comes meanwhile
        w.vm.filterRaw = 'x';
        const searching = w.vm.search('x');
        await flushPromises();
        await w.vm.refreshAndNavigate('a', { cause: 'navigation' });
        results.resolve([{ path: 'a/x.jpg', type: T.GENERIC }]);
        await searching;
        await flushPromises();

        expect({ paths: w.vm.searchStaticPaths, filter: w.vm.filter, text: w.vm.filterRaw }).toEqual({ paths: null, filter: null, text: null });
        expect(events(w, 'treeLoadStarted').map(([load]) => load.cause)).toEqual(['reload', 'navigation']);
        expect(events(w, 'walkEnded').at(-1)).toEqual([{ folder: 'a', file: null, reached: true }]);
        expect(reports(w, 'walk').at(-1)).toBe(`${ROOT}/a`);
        expect(events(w, 'currentUriChanged').at(-1)).toEqual([`${ROOT}/a`, { origin: 'walk' }]);
    });

    it('clears an active search before it reads the tree: the walk goes through the dataset, not through the results', async () => {
        const w = mountBrowser();
        await flushPromises();
        await w.vm.search('x');
        await flushPromises();
        expect(w.vm.searchStaticPaths).not.toBeNull();

        // What the tree holds of the search at the moment it reads the roots again
        let searchWhenReading = 'not read';
        rootNodes.mockImplementationOnce(async () => {
            searchWhenReading = { paths: w.vm.searchStaticPaths, filter: w.vm.filter, noResults: w.vm.noResults, text: w.vm.filterRaw };
            return [{ path: ROOT, label: 'ds', expanded: true, entry: { path: '', type: T.DRONEDB } }];
        });
        listed.length = 0;
        await w.vm.refreshAndNavigate('a', { cause: 'navigation' });

        expect(searchWhenReading).toEqual({ paths: null, filter: null, noResults: false, text: null });
        // The root was listed by the dataset, not taken from the results of the search
        expect(listed).toEqual(['', 'a']);
        expect(events(w, 'walkEnded').at(-1)).toEqual([{ folder: 'a', file: null, reached: true }]);
    });

    it('clearing the search is a reload walk to the folder the page is at', async () => {
        const w = mountBrowser({ walkTarget: target('a') });
        await flushPromises();
        await w.vm.search('x');
        await flushPromises();

        await w.vm.clearSearch();

        expect(events(w, 'treeLoadStarted').map(([load]) => load)).toEqual([
            { cause: 'navigation', folder: 'a' }, { cause: 'search', folder: '' }, { cause: 'reload', folder: 'a' }
        ]);
        expect(events(w, 'walkEnded').at(-1)).toEqual([{ folder: 'a', file: null, reached: true }]);
        expect(w.vm.searchStaticPaths).toBeNull();
    });

    it('a search does not report a walk: its results are the root of its load, hidden from the address', async () => {
        const w = mountBrowser();
        await flushPromises();
        const before = events(w, 'walkEnded').length;

        await w.vm.search('x');
        await flushPromises();

        expect(searchEntries).toHaveBeenCalledWith(ROOT, '*x*');
        expect(events(w, 'walkEnded')).toHaveLength(before);
        expect(events(w, 'treeLoadStarted').at(-1)).toEqual([{ cause: 'search', folder: '' }]);
    });

    it('a change of the sort, with no search, is a reload walk to the folder the page is at', async () => {
        const w = mountBrowser({ walkTarget: target('a/b', 'reload') });
        await flushPromises();
        const loads = events(w, 'treeLoadStarted').length;

        w.vm.sortDescending = !w.vm.sortDescending;
        await flushPromises();

        expect(events(w, 'treeLoadStarted').slice(loads)).toEqual([[{ cause: 'reload', folder: 'a/b' }]]);
        expect(events(w, 'walkEnded').at(-1)).toEqual([{ folder: 'a/b', file: null, reached: true }]);
    });
});

describe('FileBrowser mounted by a layout switch', () => {
    it('walks to the folder the page is at, as a reload', async () => {
        const w = mountBrowser({ walkTarget: target('a/b', 'reload') });
        await flushPromises();

        expect(events(w, 'treeLoadStarted')).toEqual([[{ cause: 'reload', folder: 'a/b' }]]);
        expect(events(w, 'walkEnded')).toEqual([[{ folder: 'a/b', file: null, reached: true }]]);
    });
});
