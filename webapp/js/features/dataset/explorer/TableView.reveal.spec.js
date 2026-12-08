/**
 * The page arrives at a folder with a file to show: the table selects that row and no other, makes it the active row (the
 * arrow keys go on from it) and scrolls it into view. The table does not page or render only some rows (every row is in
 * the document), and its rows are `sortedFiles`: the position of the row is the position in the sort on screen.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h, reactive } from 'vue';
import PrimeVue from 'primevue/config';
import { createPinia, setActivePinia } from 'pinia';
import ddb from 'ddb';
import { permissionsOfLevel } from '@/libs/datasetPermissions';

vi.mock('@/libs/build/buildManager', () => ({
    default: { getBuildState: () => null, hasActiveBuild: () => false, on: vi.fn(), off: vi.fn() },
    BUILD_STATES: {}
}));
vi.mock('@/libs/build/buildHelpers', () => ({
    isBuildableFile: () => false, hasActiveBuild: () => false, canBuildFile: () => false, isFileBuilt: vi.fn(), buildFile: vi.fn(), isBuildComplete: () => false,
    isBuildLoading: () => false, getBuildBadge: () => null, getBuildBadgeTooltip: () => ''
}));

const TableView = (await import('./TableView.vue')).default;

const items = n => Array.from({ length: n }, (_, i) => reactive({
    label: `f${String(i).padStart(3, '0')}.bin`, path: `ddb://h/o/d/f${i}.bin`, icon: 'fa-solid fa-file', selected: false,
    entry: { path: `folder/f${String(i).padStart(3, '0')}.bin`, type: ddb.entry.type.GENERIC, size: 10, mtime: 1, hash: `h${i}` }
}));

// The table with its rows only: one row for each item, with what the table gives each row (its id among it). The cells of
// a real table are what is slow to draw for 500 rows, and the id of a real row is checked on the table with its cells
const RowsOnlyTable = defineComponent({
    name: 'DataTable',
    props: { value: { type: Array, default: () => [] }, pt: { type: Object, default: () => ({}) } },
    setup(props) {
        return () => h('table', [h('tbody', props.value.map((_, index) => h('tr', props.pt.bodyRow?.({ context: { index } }) ?? {})))]);
    }
});

let w;
function mountTable(files, { rowsOnly = false } = {}) {
    setActivePinia(createPinia());
    w = mount(TableView, {
        props: { files, dataset: { org: 'o', ds: 'd' }, permissions: permissionsOfLevel(2) },
        attachTo: document.body,
        global: { plugins: [PrimeVue], stubs: { ContextMenu: true, Toolbar: true, PathBreadcrumb: true, ...(rowsOnly ? { DataTable: RowsOnlyTable } : {}) } }
    });
    return w;
}
const selected = files => files.filter(f => f.selected).map(f => f.entry.path);

beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
afterEach(() => { w?.unmount(); vi.restoreAllMocks(); });

describe('TableView revealFile', () => {
    it('selects the row and only that one, and tells the page as a click does', async () => {
        const files = items(12);
        files[1].selected = true;
        mountTable(files);
        await flushPromises();

        expect(w.vm.revealFile('folder/f007.bin')).toBe(true);

        expect(selected(files)).toEqual(['folder/f007.bin']);
        expect(w.emitted('selectionChanged')).toEqual([[files[7]]]);
    });

    it('makes the row the active one, by its place in the sort on screen: the arrow keys go on from it', async () => {
        const files = items(12);
        mountTable(files);
        await flushPromises();
        // Name descending: the rows are the files in the other order
        w.vm.sortBy('name');
        await flushPromises();
        expect(w.vm.sortDirection).toBe('desc');
        expect(w.vm.sortedFiles[0].label).toBe('f011.bin');

        w.vm.revealFile('folder/f007.bin');
        await flushPromises();

        // Position 4 of the sorted rows, not 7 of the files
        expect(w.vm.nav.active.value).toBe(4);
        expect(w.findAll('tbody tr')[4].attributes('id')).toBe(w.find('table').attributes('aria-activedescendant'));
        await w.find('table').trigger('keydown', { key: 'ArrowDown' });
        expect(selected(files)).toEqual(['folder/f006.bin']);
    });

    it('scrolls the row into view (file 400 of 500: every row is in the document)', async () => {
        const files = items(500);
        mountTable(files, { rowsOnly: true });
        await flushPromises();
        const scrollIntoView = vi.fn();
        const row = w.findAll('tbody tr')[400].element;
        row.scrollIntoView = scrollIntoView;
        expect(w.findAll('tbody tr')).toHaveLength(500);

        w.vm.revealFile('folder/f400.bin');
        await flushPromises();

        expect(scrollIntoView).toHaveBeenCalledTimes(1);
        expect(w.vm.nav.active.value).toBe(400);
        expect(row.id).toBe(w.vm.nav.idOf(400));
    });

    it('does nothing for a file the folder does not hold', async () => {
        const files = items(6);
        files[1].selected = true;
        mountTable(files);
        await flushPromises();

        expect(w.vm.revealFile('folder/missing.bin')).toBe(false);

        expect(selected(files)).toEqual(['folder/f001.bin']);
        expect(w.emitted('selectionChanged')).toBeUndefined();
    });
});
