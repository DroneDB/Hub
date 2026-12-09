/**
 * The previews of the expanded table are requested at the size they are shown, pixel ratio included:
 * the 48 px box that `object-fit: cover` fills along the long side of a 16:9 photo is 86 CSS px,
 * so 128 px at ratio 1 and 256 px at ratio 2 - not the 48 px bitmap that was blurry at 200%.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { reactive } from 'vue';
import PrimeVue from 'primevue/config';
import { createPinia, setActivePinia } from 'pinia';
import ddb, { thumbs } from 'ddb';
import { permissionsOfLevel } from '@/libs/datasetPermissions';
import { applyBuildFields } from '@/libs/build/entryBuild';

vi.mock('@/libs/build/buildManager', () => ({
    default: { getBuildState: () => null, hasActiveBuild: () => false, on: vi.fn(), off: vi.fn() },
    BUILD_STATES: {}
}));
vi.mock('@/libs/build/buildHelpers', () => ({
    isBuildableFile: () => false, hasActiveBuild: () => false, canBuildFile: () => false, isFileBuilt: vi.fn(), buildFile: vi.fn(), isBuildComplete: () => false,
    isBuildLoading: () => false, getBuildBadge: () => null, getBuildBadgeTooltip: () => ''
}));

const TableView = (await import('./TableView.vue')).default;

const photo = name => reactive({
    label: name, path: `ddb://h/o/d/${name}`, icon: 'fa-solid fa-image', selected: false,
    entry: { path: name, type: ddb.entry.type.GEOIMAGE, size: 10, mtime: 1, hash: `hash-${name}` }
});

// The scroll container shows the first `shownRows` rows: the observer says so of each row's preview as it is observed
let shownRows = Infinity;
const rowOf = el => { const tr = el.closest('tr'); return [...tr.parentElement.children].indexOf(tr); };
class RowObserver {
    constructor(callback) { this.callback = callback; }
    observe(el) { this.callback([{ target: el, isIntersecting: rowOf(el) < shownRows }]); }
    unobserve() {}
    disconnect() {}
}

let w;
async function mountTable(ratio) {
    vi.stubGlobal('IntersectionObserver', RowObserver);
    vi.stubGlobal('devicePixelRatio', ratio);
    setActivePinia(createPinia());
    w = mount(TableView, {
        props: { files: [photo('a.jpg'), photo('b.jpg')], dataset: { org: 'o', ds: 'd' }, permissions: permissionsOfLevel(2), expandedGrid: true },
        attachTo: document.body,
        global: { plugins: [PrimeVue], stubs: { ContextMenu: true, Toolbar: true, PathBreadcrumb: true } }
    });
    await flushPromises();
}

beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(thumbs, 'fetch').mockImplementation((uri, size) => `/thumb?size=${size}`);
});
afterEach(() => { w?.unmount(); vi.unstubAllGlobals(); vi.restoreAllMocks(); shownRows = Infinity; });

describe('TableView previews', () => {
    it('requests 128 px at ratio 1', async () => {
        await mountTable(1);
        expect(thumbs.fetch.mock.calls.map(c => c[1])).toEqual([128, 128]);
        expect(w.findAll('.thumb-preview img').map(i => i.attributes('src'))).toEqual(['/thumb?size=128', '/thumb?size=128']);
    });

    it('requests 256 px at ratio 2', async () => {
        await mountTable(2);
        expect(thumbs.fetch.mock.calls.map(c => c[1])).toEqual([256, 256]);
    });

    it('passes the hash of the entry, so a changed file is another bitmap', async () => {
        await mountTable(1);
        expect(thumbs.fetch.mock.calls.map(c => c[2])).toEqual(['hash-a.jpg', 'hash-b.jpg']);
    });
});

// A folder of many photos in the list: the previews load through the loader of the grid, at most 6 at once, and the
// next one starts when one has loaded (the browser's lazy loading started some 60 at once)
describe('TableView previews of a large folder', () => {
    const many = n => Array.from({ length: n }, (_, i) => photo(`p${String(i).padStart(4, '0')}.jpg`));
    const loading = () => w.findAll('img').filter(i => i.attributes('src'));

    it('loads at most 6 previews at once, the rows in view only, and the next one when one has loaded', async () => {
        shownRows = 8;
        vi.stubGlobal('IntersectionObserver', RowObserver);
        vi.stubGlobal('devicePixelRatio', 1);
        setActivePinia(createPinia());
        w = mount(TableView, {
            props: { files: many(60), dataset: { org: 'o', ds: 'd' }, permissions: permissionsOfLevel(2), expandedGrid: true },
            attachTo: document.body,
            global: { plugins: [PrimeVue], stubs: { ContextMenu: true, Toolbar: true, PathBreadcrumb: true } }
        });
        await flushPromises();
        expect(loading()).toHaveLength(6);
        expect(loading().map(i => i.attributes('alt'))).toEqual(many(6).map(f => `${f.label} preview`));

        await loading()[0].trigger('load');
        await flushPromises();
        expect(loading()).toHaveLength(7);

        // A failed preview gives its slot back too, and its row shows the type icon
        await loading()[1].trigger('error');
        await flushPromises();
        expect(loading()).toHaveLength(7);

        // Every row in view has its preview; the rows out of view ask for none
        for (let i = 0; i < 10; i++) for (const img of loading()) await img.trigger('load');
        await flushPromises();
        expect(loading()).toHaveLength(7);
    });
});

// The Registry draws the thumbnail of a raster from its build and answers 404 until the build has finished: the row
// shows the type icon until the entry says it is built (the listing copies the build fields of the entry read again
// when its build ends), and its preview is asked for then
describe('TableView preview of a file that is not built', () => {
    const raster = () => reactive({
        label: 'ortho.tif', path: 'ddb://h/o/d/ortho.tif', icon: 'fa-solid fa-map', selected: false,
        entry: { path: 'ortho.tif', type: ddb.entry.type.GEORASTER, size: 10, mtime: 1, hash: 'hash-ortho', buildStatus: 'queued' }
    });
    const previews = () => w.findAll('.thumb-preview img').map(i => i.attributes('src'));

    it('shows the icon and asks for nothing until the file is built, then asks once', async () => {
        vi.stubGlobal('IntersectionObserver', RowObserver);
        vi.stubGlobal('devicePixelRatio', 1);
        setActivePinia(createPinia());
        const file = raster();
        w = mount(TableView, {
            props: { files: [file, photo('a.jpg')], dataset: { org: 'o', ds: 'd' }, permissions: permissionsOfLevel(2), expandedGrid: true },
            attachTo: document.body,
            global: { plugins: [PrimeVue], stubs: { ContextMenu: true, Toolbar: true, PathBreadcrumb: true } }
        });
        await flushPromises();
        expect(previews()).toEqual(['/thumb?size=128']);
        expect(w.findAll('.thumb-preview')).toHaveLength(1);
        expect(w.find('i.fa-map').exists()).toBe(true);

        applyBuildFields(file.entry, { artifacts: [{ role: 'raster.cog', url: '/build/ortho.tif' }] });
        await flushPromises();
        expect(previews()).toEqual(['/thumb?size=128', '/thumb?size=128']);
        expect(w.find('i.fa-map').exists()).toBe(false);
    });
});
