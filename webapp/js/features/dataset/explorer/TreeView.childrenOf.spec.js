/**
 * The tree knows what each folder it has loaded holds: the lightbox of a photo opened from the tree shows
 * the photos of the photo's folder, not the one item that picking the photo lists.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import ddb from 'ddb';

const T = ddb.entry.type;
const nodeOf = (path, type = T.GENERIC, extra = {}) => ({
    path: `ddb://host/org/ds/${path}`, label: path.split('/').pop(), selected: false, entry: { path, type }, isExpandable: type === T.DIRECTORY, ...extra
});

const TreeView = (await import('./TreeView.vue')).default;
const FileBrowser = (await import('./FileBrowser.vue')).default;

// The tree asks for the children of a node by its address
const FOLDERS = {
    'ddb://host/org/ds': [nodeOf('a.jpg', T.IMAGE), nodeOf('sub', T.DIRECTORY), nodeOf('lonely', T.DIRECTORY)],
    'ddb://host/org/ds/sub': [nodeOf('sub/b.jpg', T.IMAGE), nodeOf('sub/c.jpg', T.IMAGE)],
    'ddb://host/org/ds/lonely': []
};

let w;
async function mountTree() {
    const getChildren = vi.fn(async path => FOLDERS[path] ?? []);
    w = mount(TreeView, {
        props: { nodes: [nodeOf('', T.DRONEDB, { root: true, expanded: true, path: 'ddb://host/org/ds' })], getChildren },
        attachTo: document.body
    });
    await flushPromises();
    return w;
}
afterEach(() => w?.unmount());

describe('TreeView childrenOf', () => {
    it('lists what the root and an opened folder hold', async () => {
        await mountTree();
        // The folder is opened by a double click on its node
        const sub = w.findAll('.entry').find(e => e.text() === 'sub');
        await sub.trigger('dblclick');
        await flushPromises();

        expect(w.vm.childrenOf(null).map(n => n.entry.path)).toEqual(['a.jpg', 'sub', 'lonely']);
        expect(w.vm.childrenOf('sub').map(n => n.entry.path)).toEqual(['sub/b.jpg', 'sub/c.jpg']);
    });

    it('answers null for a folder the tree has not loaded or does not have', async () => {
        await mountTree();
        expect(w.vm.childrenOf('sub')).toBeNull();
        expect(w.vm.childrenOf('missing')).toBeNull();
    });
});

describe('FileBrowser folderFilesOf', () => {
    const browser = tree => ({ $refs: { treeView: tree }, folderFilesOf: path => FileBrowser.methods.folderFilesOf.call({ $refs: { treeView: tree } }, path) });

    it('asks the tree for the folder of the entry, the root for an entry at the root', () => {
        const childrenOf = vi.fn(() => [1]);
        const b = browser({ childrenOf });
        expect(b.folderFilesOf('sub/b.jpg')).toEqual([1]);
        expect(childrenOf).toHaveBeenLastCalledWith('sub');
        b.folderFilesOf('a.jpg');
        expect(childrenOf).toHaveBeenLastCalledWith(null);
    });

    it('answers null with no tree', () => {
        expect(browser(undefined).folderFilesOf('a.jpg')).toBeNull();
    });
});
