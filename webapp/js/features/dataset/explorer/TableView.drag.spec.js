/**
 * Rows of the file table are dragged onto a folder row, as the tiles of the grid are. The table resets the
 * `draggable` of a row on every mousedown (its own row reordering), so a drag that began at the row itself
 * never started: what the browser drags is the nearest ancestor of the pressed element with draggable="true",
 * which these specs look up after a real mousedown.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { reactive } from 'vue';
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

const file = (name, type = ddb.entry.type.GENERIC, selected = false) => reactive({
    label: name, path: `ddb://h/o/d/${name}`, icon: 'fa-solid fa-file', selected,
    entry: { path: name, type, size: 10, mtime: 1, hash: `h-${name}` }
});

let w;
let datasetDrop;
function mountTable(files, level = 2) {
    setActivePinia(createPinia());
    datasetDrop = { move: vi.fn(), upload: vi.fn() };
    w = mount(TableView, {
        props: { files, dataset: { org: 'o', ds: 'd' }, permissions: permissionsOfLevel(level) },
        attachTo: document.body,
        global: { plugins: [PrimeVue], provide: { datasetDrop }, stubs: { ContextMenu: true, Toolbar: true, PathBreadcrumb: true } }
    });
    return w;
}

// The element the browser drags when the pointer goes down on `el`, once the mousedown handlers ran
async function dragSourceAfterMousedown(el) {
    await el.trigger('mousedown');
    return el.element.closest('[draggable="true"]');
}

// Folders are listed first: rows are found by their name
const rowOf = name => w.findAll('tbody tr').find(r => r.text().includes(name));

const dataTransfer = () => {
    const store = {};
    return { setData: (k, v) => { store[k] = v; }, getData: k => store[k] || '', types: ['item'], dropEffect: 'none', effectAllowed: 'none' };
};

async function dragRowOnto(sourceCell, targetRow) {
    const dt = dataTransfer();
    const source = await dragSourceAfterMousedown(sourceCell);
    expect(source).not.toBeNull();
    source.dispatchEvent(Object.assign(new Event('dragstart', { bubbles: true, cancelable: true }), { dataTransfer: dt }));
    for (const type of ['dragenter', 'dragover', 'drop']) {
        targetRow.element.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer: dt }));
    }
}

// jsdom has no `draggable` property, which the table sets on a row; a browser reflects it in the attribute
beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.defineProperty(HTMLElement.prototype, 'draggable', {
        configurable: true,
        get() { return this.getAttribute('draggable') === 'true'; },
        set(value) { this.setAttribute('draggable', value ? 'true' : 'false'); }
    });
});
afterEach(() => {
    w?.unmount();
    vi.restoreAllMocks();
    delete HTMLElement.prototype.draggable;
});

describe('TableView drag', () => {
    it('keeps something to drag under the pointer after the table handled the mousedown', async () => {
        mountTable([file('notes.txt'), file('docs', ddb.entry.type.DIRECTORY)]);
        await flushPromises();
        for (const cell of w.findAll('tbody tr:first-child td')) {
            expect(await dragSourceAfterMousedown(cell)).not.toBeNull();
        }
    });

    it('moves a dragged row onto a folder row', async () => {
        mountTable([file('notes.txt'), file('docs', ddb.entry.type.DIRECTORY)]);
        await flushPromises();
        await dragRowOnto(rowOf('notes.txt').find('td'), rowOf('docs'));
        expect(datasetDrop.move).toHaveBeenCalledTimes(1);
        expect(datasetDrop.move.mock.calls[0][0].entry.path).toBe('notes.txt');
        expect(datasetDrop.move.mock.calls[0][1].entry.path).toBe('docs');
    });

    it('moves the whole selection when a selected row is dragged', async () => {
        mountTable([file('a.txt', ddb.entry.type.GENERIC, true), file('b.txt', ddb.entry.type.GENERIC, true), file('docs', ddb.entry.type.DIRECTORY)]);
        await flushPromises();
        await dragRowOnto(rowOf('a.txt').find('td'), rowOf('docs'));
        expect(datasetDrop.move.mock.calls.map(c => c[0].entry.path).sort()).toEqual(['a.txt', 'b.txt']);
    });

    it('does not start the row reordering of the table: no insertion line over the rows the drag passes, no text of its own in the drag', async () => {
        mountTable([file('notes.txt'), file('a.txt'), file('docs', ddb.entry.type.DIRECTORY)]);
        await flushPromises();
        const dt = dataTransfer();
        const source = await dragSourceAfterMousedown(rowOf('notes.txt').find('td'));
        source.dispatchEvent(Object.assign(new Event('dragstart', { bubbles: true, cancelable: true }), { dataTransfer: dt }));
        // Over another row, without a drop
        for (const type of ['dragenter', 'dragover']) {
            rowOf('a.txt').element.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer: dt }));
        }
        await flushPromises();

        const lines = w.findAll('tbody tr').filter(r => r.classes().some(c => c.startsWith('p-datatable-dragpoint')) ||
            r.attributes('data-p-datatable-dragpoint-bottom') === 'true' || r.attributes('data-p-datatable-dragpoint-top') === 'true');
        expect(lines).toHaveLength(0);
        expect(dt.getData('text')).toBe('');
        // The drag itself is the explorer's
        expect(dt.getData('item')).not.toBe('');
    });

    it('offers nothing to drag to a user who cannot write', async () => {
        mountTable([file('notes.txt'), file('docs', ddb.entry.type.DIRECTORY)], 0);
        await flushPromises();
        for (const cell of w.findAll('tbody td')) {
            expect(await dragSourceAfterMousedown(cell)).toBeNull();
        }
    });

    it('still selects a row by a click', async () => {
        const files = [file('notes.txt'), file('docs', ddb.entry.type.DIRECTORY)];
        mountTable(files);
        await flushPromises();
        await w.find('tbody tr').find('td:nth-child(2)').trigger('click');
        expect(files.filter(f => f.selected)).toHaveLength(1);
    });
});
