/**
 * A folder the server refuses to list (403) in the tree: the list says the folder cannot be read (the selection the
 * tree reports is flagged `unreadable`) and the user is not also given an alert for it; the caret, which shows no list,
 * tells of the refusal once; a refusal that says the session has ended is the sign-in redirect's, so it gives no alert
 * and no list at all; any other failure is told by an alert and gives the list it always gave.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import ddb from 'ddb';
import { ApiError } from '@/libs/ddb/apiError';

const ROOT = 'ddb://hub.test/org/ds';
const T = ddb.entry.type;
const dir = path => ({ path, type: T.DIRECTORY });

const LISTING = { '': [dir('a'), dir('z')], a: [{ path: 'a/x.jpg', type: T.GENERIC }], z: [{ path: 'z/q.jpg', type: T.GENERIC }] };

let FileBrowser, TreeNode;
beforeAll(async () => {
    FileBrowser = (await import('./FileBrowser.vue')).default;
    TreeNode = (await import('./TreeNode.vue')).default;
});

// What each folder answers when it fails: the error it throws
let failing;
beforeEach(() => {
    failing = new Map();
    vi.spyOn(ddb, 'fetchEntries').mockImplementation(async uri => {
        const folder = uri.slice(ROOT.length).replace(/^\//, '');
        if (failing.has(folder)) throw failing.get(folder);
        return LISTING[folder] ?? [];
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const rootNodes = async () => [{ path: ROOT, label: 'ds', expanded: true, entry: { path: '', type: T.DRONEDB }, icon: 'fa-solid fa-database' }];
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

const events = (w, name) => w.emitted(name) ?? [];
// What the tree reported for the folders of the tests (a walk to the root, which every mount makes, is not one of them)
const folderSelections = (w, origin = 'user') => events(w, 'selectionChanged').filter(([files, meta]) => meta?.origin === origin && !files.some(f => f.entry.path === 'a' || f.entry.path === 'z'));
const nodeOf = (w, path) => w.findAllComponents(TreeNode).find(c => c.vm.node.entry?.path === path)?.vm;
const refusal = () => new ApiError('Forbidden', 403);
const sessionEnded = () => new ApiError('The session has ended', 403, { sessionEnded: true });

/** The user clicks a folder of the tree. */
async function click(w, path) {
    await w.vm.handleSelectionChanged([nodeOf(w, path)]);
    await flushPromises();
}

describe('FileBrowser and a folder that refuses its listing', () => {
    it('reports the folder the user clicks as unreadable, with no alert (the list says it)', async () => {
        failing.set('a', refusal());
        const w = mountBrowser();
        await flushPromises();
        await click(w, 'a');

        expect(folderSelections(w)).toEqual([[[], { origin: 'user', unreadable: true }]]);
        expect(events(w, 'error')).toEqual([]);
    });

    it('reports the folder the user opens by a double click the same way', async () => {
        failing.set('a', refusal());
        const w = mountBrowser();
        await flushPromises();
        await nodeOf(w, 'a').handleOpenDblClick({ stopPropagation() {}, preventDefault() {} });
        await flushPromises();

        expect(folderSelections(w)).toEqual([[[], { origin: 'user', unreadable: true }]]);
        expect(events(w, 'error')).toEqual([]);
    });

    it('tells of the refusal once when the caret opens the folder: no list says it there', async () => {
        failing.set('a', refusal());
        const w = mountBrowser();
        await flushPromises();
        await nodeOf(w, 'a').handleOpenCaret({ stopPropagation() {} });
        await flushPromises();
        expect(events(w, 'error')).toHaveLength(1);
        expect(events(w, 'error')[0][0].status).toBe(403);

        // Closed and opened again: the same refusal, said already
        await nodeOf(w, 'a').handleOpenCaret({ stopPropagation() {} });
        await nodeOf(w, 'a').handleOpenCaret({ stopPropagation() {} });
        await flushPromises();
        expect(events(w, 'error')).toHaveLength(1);
    });

    it('stops a walk at the refused folder and shows it as unreadable, with no end of walk and no alert', async () => {
        failing.set('a', refusal());
        const w = mountBrowser({ walkTarget: () => ({ folder: 'a/b', cause: 'navigation' }) });
        await flushPromises();

        expect(folderSelections(w, 'walk')).toEqual([[[], { origin: 'walk', unreadable: true }]]);
        expect(events(w, 'walkEnded')).toEqual([]);
        expect(events(w, 'error')).toEqual([]);
    });

    it('reports the folder as readable again when a later listing succeeds', async () => {
        failing.set('a', refusal());
        const w = mountBrowser();
        await flushPromises();
        await click(w, 'a');
        failing.clear();
        await w.vm.refreshAndNavigate('a', { cause: 'user' });
        await flushPromises();

        expect(events(w, 'walkEnded').at(-1)).toEqual([{ folder: 'a', file: null, reached: true }]);
        const last = folderSelections(w, 'walk').at(-1);
        expect(last[1].unreadable).toBe(false);
        expect(last[0].map(n => n.entry.path)).toEqual(['a/x.jpg']);
    });

    it.each([['a server error', () => new ApiError('Server error', 500)], ['a network failure', () => new ApiError('Network error', 0)], ['a missing folder', () => new ApiError('Not found', 404)]])(
        'keeps the alert and the empty list for %s: that is not a folder that cannot be read', async (_, error) => {
            failing.set('a', error());
            const w = mountBrowser();
            await flushPromises();
            await click(w, 'a');

            expect(events(w, 'error')).toHaveLength(1);
            expect(folderSelections(w)).toEqual([[[], { origin: 'user', unreadable: false }]]);
        });

    it('gives no alert and no list for a refusal that says the session has ended: the sign-in page takes over', async () => {
        failing.set('a', sessionEnded());
        failing.set('z', sessionEnded());
        const w = mountBrowser();
        await flushPromises();
        await click(w, 'a');
        await nodeOf(w, 'z').handleOpenCaret({ stopPropagation() {} });
        await flushPromises();

        expect(events(w, 'error')).toEqual([]);
        expect(folderSelections(w)).toEqual([]);
    });

    it('gives no alert for a tree that fails to list with a session that is not accepted (a 401 too)', async () => {
        failing.set('a', new ApiError('Unauthorized', 401));
        const w = mountBrowser();
        await flushPromises();
        await nodeOf(w, 'a').handleOpenCaret({ stopPropagation() {} });
        await flushPromises();

        expect(events(w, 'error')).toEqual([]);
    });
});
