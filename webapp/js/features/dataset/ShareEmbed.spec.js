/**
 * The Share window of a file in a Private dataset: its links work only for members, and the
 * window says that sharing them makes the whole dataset Unlisted, and asks before it does.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import PrimeVue from 'primevue/config';
import Select from 'primevue/select';
import ddb from 'ddb';
import { permissionsOfLevel } from '@/libs/datasetPermissions';

const h = vi.hoisted(() => ({ dataset: null }));
const copied = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('clipboard-copy', () => ({ default: copied }));
vi.mock('ddb', async importOriginal => {
    const module = await importOriginal();
    const real = module.default;
    return { ...module, default: { ...real, utils: { ...real.utils, datasetPathFromUri: () => [h.dataset, ''] } } };
});

const { default: ShareEmbed } = await import('./ShareEmbed.vue');
const { VIEWER_ONLY_HELP } = await import('@/libs/views/viewLinks');
const { noteRootAddress } = await import('@/libs/branding/sharedOrigin');

const WindowStub = { props: ['title', 'sizeClass', 'fixedSize'], template: '<div :data-size-class="sizeClass"><h1 data-title>{{ title }}</h1><slot /><slot name="footer" /></div>' };
const photo = { path: 'ddb://h/org/ds/a.jpg', entry: { path: 'a.jpg', type: ddb.entry.type.GEOIMAGE } };
const ortho = { path: 'ddb://h/org/ds/flights/ortho.tif', entry: { path: 'flights/ortho.tif', type: ddb.entry.type.GEORASTER } };
const folder = { path: 'ddb://h/org/ds/images', entry: { path: 'images', type: ddb.entry.type.DIRECTORY } };

let wrapper;
async function open(file, page) {
    wrapper = mount(ShareEmbed, {
        props: file ? { file } : { page },
        attachTo: document.body,
        global: {
            plugins: [PrimeVue],
            stubs: { Window: WindowStub, OgcUsageHints: true },
            mocks: { $route: { params: { org: 'org', ds: 'ds' } } }
        }
    });
    await flushPromises();
}
const origin = () => window.location.origin;
const orthoPrefix = () => `${origin()}/r/org/ds/view/ZmxpZ2h0cy9vcnRoby50aWY%3D/map`;
const linkInput = () => document.body.querySelector('input[aria-label="Share link"]');
const viewerOnlyBox = () => document.body.querySelector('[data-testid="share-viewer-only"]');
async function chooseMode(value) {
    wrapper.findComponent(Select).vm.$emit('update:modelValue', value);
    await flushPromises();
}
const button = text => [...document.body.querySelectorAll('button')].find(b => b.textContent.trim() === text);

// The root entry of the dataset: its visibility, and what the user may do with it
let visibility;
let level;
const rootEntry = () => ({ properties: { meta: { visibility: { data: visibility } }, permissions: permissionsOfLevel(level) } });
const LINK = { id: 'l1', token: 'tok', name: 'Acme', hasPassword: false, hideDownloads: false, expiresAt: null, state: 'active', createdAt: '2027-01-02T10:00:00Z', version: 1 };

beforeEach(() => {
    setActivePinia(createPinia());
    copied.mockClear();
    visibility = ddb.Visibility.PRIVATE;
    level = 1;
    h.dataset = {
        org: 'org', ds: 'ds',
        info: vi.fn(() => Promise.resolve([rootEntry()])),
        getShareLinks: vi.fn(() => Promise.resolve([])),
        getVisibility: vi.fn(async () => visibility),
        setVisibility: vi.fn(() => Promise.resolve()),
        Entry: e => ({ ...e, findArtifact: () => null }),
        downloadUrl: p => `/download/${p}`
    };
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
});

describe('ShareEmbed', () => {
    it('says that sharing a link of a Private dataset makes the whole dataset Unlisted', async () => {
        await open(photo);
        expect(document.body.textContent).toContain('This dataset is Private');
        expect(button('Make the dataset Unlisted...')).toBeTruthy();
        expect(button('Allow access to anyone with the link')).toBeUndefined();
    });

    it('asks before it changes the visibility, and changes nothing on Cancel', async () => {
        await open(photo);
        button('Make the dataset Unlisted...').click();
        await flushPromises();
        expect(document.body.textContent).toContain('This changes the visibility of the dataset ds from Private to Unlisted');
        expect(document.body.textContent).toContain('not only this one');
        button('Cancel').click();
        await flushPromises();
        expect(h.dataset.setVisibility).not.toHaveBeenCalled();
    });

    it('makes the dataset Unlisted once confirmed, then shows the link', async () => {
        await open(photo);
        button('Make the dataset Unlisted...').click();
        await flushPromises();
        button('Make Unlisted').click();
        await flushPromises();
        expect(h.dataset.setVisibility).toHaveBeenCalledWith(ddb.Visibility.UNLISTED);
        expect(document.body.textContent).not.toContain('This dataset is Private');
    });

    it('gives the addresses of the customer\'s site when the dataset has one, and says who sees the brand', async () => {
        visibility = ddb.Visibility.UNLISTED;
        h.dataset.info = vi.fn(async () => {
            const root = { properties: { ...rootEntry().properties, brand: { id: 'a', address: 'https://acme.dronedb.app' } } };
            noteRootAddress(h.dataset, root);
            return [root];
        });
        await open(ortho);
        expect(linkInput().value).toContain('https://acme.dronedb.app/r/org/ds/view/');
        expect(document.body.querySelector('[data-testid="share-site-note"]').textContent).toContain('People see this page with your brand.');
        noteRootAddress(h.dataset, null);
    });

    it('names the item in the title: the file, or the folder', async () => {
        await open(photo);
        expect(wrapper.find('[data-title]').text()).toBe('Share a.jpg');
        wrapper.unmount();
        await open(ortho);
        expect(wrapper.find('[data-title]').text()).toBe('Share ortho.tif');
        wrapper.unmount();
        await open(folder);
        expect(wrapper.find('[data-title]').text()).toBe('Share Folder images');
    });

    it('gives the window the size class dialog-xl, so its width does not change with the share type', async () => {
        await open(ortho);
        const size = () => wrapper.find('[data-size-class]').attributes('data-size-class');
        expect(size()).toBe('dialog-xl');
        await chooseMode('tms');
        expect(size()).toBe('dialog-xl');
        await chooseMode('link');
        expect(size()).toBe('dialog-xl');
    });

    describe('QGIS', () => {
        const gpkg = { path: 'ddb://h/org/ds/bounds.gpkg', entry: { path: 'bounds.gpkg', type: ddb.entry.type.VECTOR } };
        const steps = id => document.body.querySelector(`[data-testid="${id}"]`);
        const qgisUrlInput = () => document.body.querySelector('input[aria-label="QGIS URL"]');

        beforeEach(() => {
            visibility = ddb.Visibility.UNLISTED;
            h.dataset.Entry = e => ({ ...e, findArtifact: () => `/artifacts/${e.path}` });
        });

        it('shows the steps for a vector layer and the URL', async () => {
            await open(gpkg);
            await chooseMode('qgis');
            expect(steps('qgis-steps-vector').textContent.replace(/\s+/g, ' ').trim()).toBe(
                'Layer → Add Layer → Add Vector Layer → Source Type Protocol: HTTP(S) → paste the URL below (GeoPackage).');
            expect(steps('qgis-steps-generic')).toBeNull();
            expect(qgisUrlInput().value).toBe(`${origin()}/artifacts/bounds.gpkg`);
        });

        it('keeps the steps of a raster and shows no vector steps for it', async () => {
            await open(ortho);
            await chooseMode('qgis');
            expect(document.body.textContent).toContain('Add Raster Layer');
            expect(steps('qgis-steps-vector')).toBeNull();
            expect(steps('qgis-steps-generic')).toBeNull();
        });

        it('shows a generic hint for a type with no steps of its own', async () => {
            await open(photo);
            await wrapper.setData({ buildUrl: '/artifacts/a.jpg' });
            await chooseMode('qgis');
            expect(steps('qgis-steps-generic').textContent).toContain('choose the layer type that matches this file');
            expect(steps('qgis-steps-vector')).toBeNull();
            expect(qgisUrlInput().value).toBe(`${origin()}/artifacts/a.jpg`);
        });
    });

    describe('Viewer only', () => {
        beforeEach(() => {
            // A link of a Private dataset is replaced by the prompt; these tests need the link
            visibility = ddb.Visibility.UNLISTED;
        });

        it('offers an unchecked checkbox and a plain link for a file with a default view', async () => {
            await open(ortho);
            expect(viewerOnlyBox().checked).toBe(false);
            expect(linkInput().value).toBe(orthoPrefix());
            expect(linkInput().value).not.toContain('embed');
            // The explanation sits with the option, checked or not
            expect(document.body.textContent).toContain(VIEWER_ONLY_HELP);
            expect(document.body.textContent).not.toMatch(/restrict|secure|protect/i);
        });

        it('adds embed=1 exactly once and explains the option when checked', async () => {
            await open(ortho);
            viewerOnlyBox().click();
            await flushPromises();
            expect(linkInput().value).toBe(`${orthoPrefix()}?embed=1`);
            expect(linkInput().value.match(/embed=1/g)).toHaveLength(1);
            expect(document.body.textContent).toContain(VIEWER_ONLY_HELP);
            viewerOnlyBox().click();
            await flushPromises();
            expect(linkInput().value).toBe(orthoPrefix());
        });

        it('gives the Embed code the same iframe as ever, whatever the checkbox says', async () => {
            await open(ortho);
            viewerOnlyBox().click();
            await flushPromises();
            await chooseMode('embed');
            const expected = '<iframe frameborder="0" width="600" height="400" allowfullscreen mozallowfullscreen="true" ' +
                `webkitallowfullscreen="true" allow="fullscreen" src="${orthoPrefix()}?embed=1"></iframe>`;
            expect(document.body.querySelector('textarea[aria-label="Embed code"]').value).toBe(expected);
            expect(viewerOnlyBox()).toBeNull();
        });

        it('says under the embed code that the page with it must be served over http or https, and that a file opened from disk shows no embed', async () => {
            await open(ortho);
            expect(document.body.querySelector('[data-testid="share-embed-help"]')).toBeNull();
            await chooseMode('embed');
            const help = document.body.querySelector('[data-testid="share-embed-help"]');
            expect(help.textContent).toBe('The page with this code must be served over http or https. A page opened as a file from your disk does not show the embed.');
            // Under the code: after the textarea and its copy button
            expect(help.previousElementSibling.querySelector('textarea[aria-label="Embed code"]')).not.toBeNull();
            // Only the Embed method says it
            await chooseMode('link');
            expect(document.body.querySelector('[data-testid="share-embed-help"]')).toBeNull();
        });

        it('is off again when the window is opened again', async () => {
            await open(ortho);
            viewerOnlyBox().click();
            await flushPromises();
            expect(viewerOnlyBox().checked).toBe(true);
            wrapper.unmount();
            document.body.innerHTML = '';
            await open(ortho);
            expect(viewerOnlyBox().checked).toBe(false);
            expect(linkInput().value).toBe(orthoPrefix());
        });

        // The links the dialog built before the viewer links moved to one module: origin, org, ds,
        // the path in base64 and the viewer of the route, then embed=1 when asked
        it.each([
            ['markdown', ddb.entry.type.MARKDOWN, undefined, 'markdown'],
            ['georaster', ddb.entry.type.GEORASTER, undefined, 'map'],
            ['point cloud', ddb.entry.type.POINTCLOUD, undefined, 'pointcloud'],
            ['model', ddb.entry.type.MODEL, undefined, 'model'],
            ['panorama', ddb.entry.type.PANORAMA, undefined, 'panorama'],
            ['geo panorama', ddb.entry.type.GEOPANORAMA, undefined, 'panorama'],
            ['vector', ddb.entry.type.VECTOR, undefined, 'map'],
            ['local drawing', ddb.entry.type.VECTOR, { georeferenced: false }, 'drawing', 'site/plan.dxf'],
            ['local 3D drawing', ddb.entry.type.VECTOR, { georeferenced: false, vector: { is3d: true } }, 'unified', 'site/cube.dxf'],
            ['gaussian splat', ddb.entry.type.GAUSSIAN_SPLAT, undefined, 'splat'],
            ['3D tiles', ddb.entry.type.TILES3D, undefined, 'unified']
        ])('gives the same link as ever for a %s, with and without Viewer only', async (_, type, properties, view, drawingPath) => {
            const path = drawingPath ?? 'sub dir/ünï.file';
            await open({ path: `ddb://h/org/ds/${path}`, entry: { path, type, properties } });
            const plain = `${origin()}/r/org/ds/view/${encodeURIComponent(Buffer.from(path).toString('base64'))}/${view}`;
            expect(linkInput().value).toBe(plain);
            viewerOnlyBox().click();
            await flushPromises();
            expect(linkInput().value).toBe(`${plain}?embed=1`);
        });

        it('is not offered for a file with no default view, whose link is the download address', async () => {
            await open(photo);
            expect(viewerOnlyBox()).toBeNull();
            expect(linkInput().value).toBe(`${origin()}/download/a.jpg`);
        });

        it('is not offered while the dataset is Private', async () => {
            visibility = ddb.Visibility.PRIVATE;
            await open(ortho);
            expect(viewerOnlyBox()).toBeNull();
        });
    });

    describe('Methods this item cannot use', () => {
        // The list as the user sees it once opened: each option, greyed out or not, and the reason under it
        async function openList() {
            wrapper.findComponent(Select).vm.show();
            await flushPromises();
            return [...document.body.querySelectorAll('li.p-select-option')].map(li => ({
                label: li.getAttribute('aria-label'),
                disabled: li.getAttribute('aria-disabled') === 'true',
                reason: li.querySelector('[data-testid="share-mode-reason"]')?.textContent.trim() ?? ''
            }));
        }
        const groupReasons = () => [...document.body.querySelectorAll('[data-testid="share-mode-group-reason"]')]
            .map(e => e.textContent.trim());
        const byLabel = (options, label) => options.find(o => o.label === label);

        beforeEach(() => {
            visibility = ddb.Visibility.UNLISTED;
        });

        it('greys out what a photo cannot use: Embed, QGIS and every OGC service, said once for the group', async () => {
            await open(photo);
            const options = await openList();
            expect(options.filter(o => !o.disabled).map(o => o.label)).toEqual(['Link', 'TMS (Tile Map Service)']);
            expect(byLabel(options, 'Embed').reason).toBe('Only a file that opens in a viewer can be embedded.');
            expect(byLabel(options, 'QGIS').reason).toBe('This file cannot be streamed directly into QGIS: download it instead.');
            const ogc = options.slice(4);
            expect(ogc).toHaveLength(6);
            expect(ogc.every(o => o.disabled && o.reason === '')).toBe(true);
            expect(groupReasons()).toEqual(['Only GeoRaster and Vector entries can be shared via OGC services.']);
            expect(options.some(o => o.label.includes('(n/a)'))).toBe(false);
        });

        it('greys out only the vector services of a built orthophoto, each with its reason', async () => {
            h.dataset.Entry = e => ({ ...e, findArtifact: () => `/artifacts/${e.path}` });
            await open(ortho);
            const options = await openList();
            expect(options.filter(o => o.disabled).map(o => [o.label, o.reason])).toEqual([
                ['WFS (Web Feature Service)', 'WFS is only available for Vector entries.'],
                ['OGC API Features', 'OGC API Features is only available for Vector entries.']
            ]);
            expect(groupReasons()).toEqual([]);
        });

        it('says that QGIS waits for the build of a file that is not built yet', async () => {
            await open(ortho);
            const options = await openList();
            expect(byLabel(options, 'QGIS')).toEqual({ label: 'QGIS', disabled: true, reason: 'Available once the file is built.' });
        });

        it('lists the OGC API services of a folder greyed out, after its Link', async () => {
            await open(folder);
            const options = await openList();
            expect(options.filter(o => o.disabled).map(o => o.label)).toEqual(['OGC API Features', 'OGC API Tiles']);
            expect(options[0]).toMatchObject({ label: 'Link', disabled: false });
            expect(options[1]).toMatchObject({ label: 'WMS (Web Map Service)', disabled: false });
        });
    });

    describe('Share a folder', () => {
        const folderAt = path => ({ path: `ddb://h/org/ds/${path}`, entry: { path, type: ddb.entry.type.DIRECTORY } });
        const mode = () => wrapper.findComponent(Select).props('modelValue');
        const labels = group => group.items.map(i => i.label);
        const groups = () => wrapper.findComponent(Select).props('options');
        const ogcLabels = ['WMS (Web Map Service)', 'WMTS (Web Map Tile Service)', 'WFS (Web Feature Service)', 'WCS (Web Coverage Service)',
            'OGC API Features', 'OGC API Tiles'];

        beforeEach(() => {
            visibility = ddb.Visibility.UNLISTED;
        });

        it('opens on Link, whose value is the address of the folder', async () => {
            await open(folderAt('survey/2024'));
            expect(mode()).toBe('link');
            expect(linkInput().value).toBe(`${origin()}/r/org/ds/files/survey/2024`);
        });

        it('has a Standard group with Link alone, before the OGC services that stay as they were', async () => {
            await open(folderAt('survey/2024'));
            const [standard, ogc] = groups();
            expect(standard.label).toBe('Standard');
            expect(labels(standard)).toEqual(['Link']);
            expect(ogc.label).toBe('OGC services');
            expect(labels(ogc)).toEqual(ogcLabels);
            expect(ogc.items.filter(i => !i.disabled).map(i => i.value)).toEqual(['wms', 'wmts', 'wfs', 'wcs']);
            expect(groups().flatMap(labels).filter(l => ['Embed', 'QGIS'].includes(l) || l.startsWith('TMS'))).toEqual([]);
        });

        it('still gives the OGC addresses of the folder', async () => {
            await open(folderAt('survey/2024'));
            await chooseMode('wms');
            const urls = [...document.body.querySelectorAll('input[aria-label="GetCapabilities URL"]')].map(i => i.value);
            expect(urls).toHaveLength(1);
            expect(urls[0]).toContain(`${origin()}/orgs/org/ds/`);
            expect(urls[0]).toContain('survey');
        });

        it('encodes each segment of a folder name with characters of an address', async () => {
            await open(folderAt('a#b/c?d'));
            expect(linkInput().value).toBe(`${origin()}/r/org/ds/files/a%23b/c%3Fd`);
            expect(new URL(linkInput().value).search).toBe('');
            expect(new URL(linkInput().value).hash).toBe('');
        });

        // The entry of the root, as the server lists it, has the ddb:// address of the dataset as its path
        it.each([
            ['a folder with no path', { path: '', type: ddb.entry.type.DIRECTORY }],
            ['the entry of the dataset', { path: 'ddb://h/org/ds', type: ddb.entry.type.DRONEDB }]
        ])('gives the addresses of the dataset for the root: %s', async (_, entry) => {
            await open({ path: 'ddb://h/org/ds', entry });
            expect(mode()).toBe('link');
            expect(linkInput().value).toBe(`${origin()}/r/org/ds`);
            await chooseMode('wms');
            expect(document.body.querySelector('input[aria-label="GetCapabilities URL"]').value)
                .toBe(`${origin()}/orgs/org/ds/ds/wms?service=WMS&request=GetCapabilities&version=1.3.0`);
        });

        it('offers no Viewer only, whose option is for a file in a viewer', async () => {
            await open(folderAt('survey/2024'));
            expect(viewerOnlyBox()).toBeNull();
            expect(document.body.textContent).not.toContain(VIEWER_ONLY_HELP);
        });

        it('shows the prompt to make a Private dataset Unlisted with Link, and the address once it is', async () => {
            visibility = ddb.Visibility.PRIVATE;
            await open(folderAt('survey/2024'));
            expect(mode()).toBe('link');
            expect(document.body.textContent).toContain('This dataset is Private');
            expect(linkInput()).toBeNull();
            button('Make the dataset Unlisted...').click();
            await flushPromises();
            button('Make Unlisted').click();
            await flushPromises();
            expect(linkInput().value).toBe(`${origin()}/r/org/ds/files/survey/2024`);
        });
    });

    describe('Share links of a Private dataset', () => {
        const active = () => [...document.body.querySelectorAll('[data-testid="share-active-link"] .link-label')].map(e => e.textContent);
        const membersOnly = () => document.body.querySelector('[data-testid="share-members-only"]');
        // The three choices of an editor, by the order they are in the window
        const choices = () => [...document.body.querySelectorAll('[data-testid="share-active-link"] button, [data-testid="share-link-create"], .make-unlisted button')]
            .map(b => b.textContent.trim());
        const view = { dataset: null, item: { kind: 'view', name: 'North', address: '/r/org/ds/views/v_1' } };

        beforeEach(() => {
            h.dataset.getShareLinks.mockResolvedValue([LINK, { ...LINK, id: 'l2', name: 'Old', state: 'ended' }]);
        });

        it('offers an editor the active links, a new one and Unlisted, in this order', async () => {
            await open(ortho);
            expect(active()).toEqual(['Acme']);
            expect(choices()).toEqual(['Copy', 'Create a share link', 'Make the dataset Unlisted...']);
            expect(viewerOnlyBox()).toBeNull();
            expect(linkInput()).toBeNull();
        });

        it.each([
            ['a viewer file', ortho, () => `/s/tok/view/ZmxpZ2h0cy9vcnRoby50aWY%3D/map`],
            ['a photo', photo, () => '/s/tok?select=a.jpg'],
            ['a folder', folder, () => '/s/tok/files/images']
        ])('copies the address of %s', async (_, file, expected) => {
            await open(file);
            button('Copy').click();
            await flushPromises();
            expect(copied).toHaveBeenCalledWith(`${origin()}${expected()}`);
        });

        it('offers a saved view the Link method alone, with the same choices and its own address', async () => {
            await open(null, { ...view, dataset: h.dataset });
            expect(wrapper.find('[data-title]').text()).toBe('Share View North');
            expect(wrapper.findComponent(Select).props('options').flatMap(g => g.items.map(i => i.value))).toEqual(['link']);
            button('Copy').click();
            await flushPromises();
            expect(copied).toHaveBeenCalledWith(`${origin()}/s/tok/views/v_1`);
        });

        it('gives the /r/ address of a saved view of a dataset that is not Private', async () => {
            visibility = ddb.Visibility.UNLISTED;
            await open(null, { ...view, dataset: h.dataset });
            expect(linkInput().value).toBe(`${origin()}/r/org/ds/views/v_1`);
            expect(viewerOnlyBox()).toBeNull();
        });

        describe('that is Unlisted or Public now', () => {
            const manage = () => document.body.querySelectorAll('[data-testid="share-links-manage"]');
            const page = kind => ({ dataset: h.dataset, item: { kind, name: 'North', address: `/r/org/ds/${kind}s/v_1` } });

            it.each([
                ['a viewer file', ddb.Visibility.UNLISTED, () => [ortho]],
                ['a photo', ddb.Visibility.PUBLIC, () => [photo]],
                ['a folder', ddb.Visibility.UNLISTED, () => [folder]],
                ['a saved view', ddb.Visibility.PUBLIC, () => [null, page('view')]],
                ['a report', ddb.Visibility.UNLISTED, () => [null, page('report')]]
            ])('gives an editor the way to the links that still exist, from %s', async (_, now, args) => {
                visibility = now;
                await open(...args());
                expect(manage()).toHaveLength(1);
                manage()[0].click();
                await vi.waitFor(() => expect(document.body.querySelectorAll('[data-testid="share-link"]')).toHaveLength(2));
            });

            it('gives a reader none', async () => {
                visibility = ddb.Visibility.PUBLIC;
                level = 0;
                await open(ortho);
                expect(manage()).toHaveLength(0);
            });
        });

        it('has one button for the links while it is Private', async () => {
            await open(ortho);
            expect(document.body.querySelectorAll('[data-testid="share-links-manage"]')).toHaveLength(1);
        });

        it('offers a member who cannot edit the dataset none of them', async () => {
            level = 0;
            await open(ortho);
            expect(membersOnly()).not.toBeNull();
            expect(choices()).toEqual([]);
            await chooseMode('tms');
            expect(membersOnly()).not.toBeNull();
            expect(button('Make the dataset Unlisted...')).toBeUndefined();
            expect(h.dataset.getShareLinks).not.toHaveBeenCalled();
        });
    });
});
