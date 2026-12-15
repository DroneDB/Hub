/**
 * The page arrives at a folder with a file to show (the back arrow of a viewer, an address that ends in a file): the grid
 * selects that file and no other, makes it the active tile (the arrow keys go on from it) and scrolls it into view, in the
 * virtual grid that renders only the rows on screen too. The page hears the selection as it hears a click.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, reactive } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import ddb from 'ddb';

vi.mock('@/libs/build/buildManager', () => ({
    default: { getBuildState: () => null, hasActiveBuild: () => false, on: vi.fn(), off: vi.fn() },
    BUILD_STATES: {}
}));
vi.mock('@/libs/build/buildHelpers', () => ({
    isBuildableFile: () => false, hasActiveBuild: () => false, canBuildFile: () => false, isFileBuilt: vi.fn(), buildFile: vi.fn(), isBuildComplete: () => false,
    isBuildLoading: () => false, getBuildBadge: () => null, getBuildBadgeTooltip: () => ''
}));

const DatasetExplorer = (await import('./DatasetExplorer.vue')).default;

const COLUMNS = 6;
const items = n => Array.from({ length: n }, (_, i) => reactive({
    label: `f${i}.bin`, path: `ddb://h/o/d/f${i}.bin`, icon: 'fa-solid fa-file', selected: false,
    entry: { path: `folder/f${i}.bin`, type: ddb.entry.type.GENERIC, size: 10, hash: `h${i}` }
}));

// The virtual grid without layout: it renders no row, it scrolls where it is told
const scrollToIndex = vi.fn();
const VirtualScrollerStub = defineComponent({
    name: 'VirtualScroller',
    props: { items: { type: Array, default: () => [] }, itemSize: { type: Number, default: 0 }, minHeight: { type: Number, default: 0 } },
    setup(_, { expose }) {
        expose({ scrollToIndex, scrollElement: { scrollTop: 0 } });
        return () => h('div', { class: 'virtual-scroller' });
    }
});

let w;
async function mountGrid(files) {
    setActivePinia(createPinia());
    w = mount(DatasetExplorer, {
        props: { files, dataset: { org: 'o', ds: 'd' }, tileSize: 's' },
        attachTo: document.body,
        global: { stubs: { ContextMenu: true, Toolbar: true, PathBreadcrumb: true, VirtualScroller: VirtualScrollerStub } }
    });
    w.vm.gridWidth = COLUMNS * 140;
    w.vm.fitColumns();
    await flushPromises();
    scrollToIndex.mockClear();
}
const selected = files => files.filter(f => f.selected).map(f => f.entry.path);

afterEach(() => { w?.unmount(); vi.clearAllMocks(); });

describe('DatasetExplorer revealFile', () => {
    it('selects the file and only that one, and tells the page as a click does', async () => {
        const files = items(12);
        files[2].selected = true;
        files[5].selected = true;
        await mountGrid(files);

        expect(w.vm.revealFile('folder/f7.bin')).toBe(true);

        expect(selected(files)).toEqual(['folder/f7.bin']);
        expect(w.emitted('selectionChanged')).toEqual([[files[7]]]);

        // several (the files of a type of the detail panel): all of them, the first one told and active
        expect(w.vm.selectWhere(f => ['folder/f3.bin', 'folder/f9.bin'].includes(f.entry.path))).toBe(true);
        expect(selected(files)).toEqual(['folder/f3.bin', 'folder/f9.bin']);
        expect(w.emitted('selectionChanged')[1]).toEqual([files[3]]);
        expect(w.vm.nav.active.value).toBe(3);
    });

    it('makes the file the active tile: the arrow keys go on from it', async () => {
        const files = items(12);
        await mountGrid(files);
        w.vm.revealFile('folder/f7.bin');
        await flushPromises();

        expect(w.find('#explorer').attributes('aria-activedescendant')).toBe(w.findAll('[role="option"]')[7].attributes('id'));
        await w.find('#explorer').trigger('keydown', { key: 'ArrowRight' });
        expect(selected(files)).toEqual(['folder/f8.bin']);
    });

    it('scrolls the row of the file into view in the virtual grid, which renders only the rows on screen (file 400 of 500)', async () => {
        const files = items(500);
        await mountGrid(files);
        expect(w.vm.virtualGrid).toBe(true);
        expect(w.vm.columnCount()).toBe(COLUMNS);

        w.vm.revealFile('folder/f400.bin');
        await flushPromises();

        expect(scrollToIndex).toHaveBeenCalledExactlyOnceWith(Math.floor(400 / COLUMNS));
        expect(selected(files)).toEqual(['folder/f400.bin']);
        expect(w.vm.nav.active.value).toBe(400);
    });

    it('scrolls the tile into view in a grid that renders every tile', async () => {
        const files = items(12);
        await mountGrid(files);
        const scrollIntoView = vi.fn();
        const tile = w.findAll('[role="option"]')[9].element;
        tile.scrollIntoView = scrollIntoView;

        w.vm.revealFile('folder/f9.bin');
        await flushPromises();

        expect(scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it('does nothing for a file the folder does not hold', async () => {
        const files = items(6);
        files[1].selected = true;
        await mountGrid(files);

        expect(w.vm.revealFile('folder/missing.bin')).toBe(false);

        expect(selected(files)).toEqual(['folder/f1.bin']);
        expect(w.emitted('selectionChanged')).toBeUndefined();
    });
});
