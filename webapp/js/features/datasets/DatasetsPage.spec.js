/**
 * The organization's dataset table shows when each dataset last changed, from the server's
 * `lastModified`, and asks the server to sort by it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { can, permissionsOfLevel } from '@/libs/datasetPermissions';

const reg = vi.hoisted(() => ({
    isAdmin: () => false,
    isLoggedIn: () => true,
    features: { get: () => false, value: () => undefined },
    Organization: null
}));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));

const { default: DatasetsPage } = await import('./DatasetsPage.vue');
const { datasetListQuery } = await import('@/libs/datasetList');
const { PREF, applyAccountValue, _resetPrefListenersForTests } = await import('@/libs/preferences');
const { ApiError } = await import('@/libs/ddb/apiError');

const serverDataset = extra => ({
    slug: 'ds', creationDate: '2026-01-01T00:00:00Z', size: 1, properties: { entries: 2, meta: {} },
    permissions: { canRead: true }, lastModified: null, ...extra
});

describe('DatasetsPage rows', () => {
    it('maps the date of the last change to milliseconds, and keeps an unknown one null', () => {
        const row = DatasetsPage.methods.toRow;
        expect(row.call({}, serverDataset({ lastModified: '2026-03-04T05:06:07Z' })).lastModified).toBe(Date.parse('2026-03-04T05:06:07Z'));
        expect(row.call({}, serverDataset()).lastModified).toBeNull();
        expect(row.call({}, serverDataset({ lastModified: undefined })).lastModified).toBeNull();
    });
});

describe('DatasetsPage table', () => {
    async function render(sortColumn, items = [serverDataset({ lastModified: '2026-03-04T05:06:07Z' })]) {
        globalThis.HubOptions = {};
        localStorage.clear();
        if (sortColumn) localStorage.setItem('dataset_table_prefs', JSON.stringify({ sortColumn, sortDirection: 'desc' }));
        const datasetsPage = vi.fn(() => Promise.resolve({ items, total: items.length }));
        reg.Organization = vi.fn(() => ({
            info: () => Promise.resolve({ name: 'Org', slug: 'org', permissions: {} }),
            datasetsPage
        }));
        const wrapper = mount(DatasetsPage, {
            global: {
                plugins: [PrimeVue],
                components: { RouterLink: RouterLinkStub },
                mocks: { $route: { params: { org: 'org' } }, $router: { push: vi.fn() } },
                stubs: { DatasetDialog: true, ImportDatasetDialog: true, OrganizationDialog: true, OrganizationMembersDialog: true, MessageDialog: true, DialogHost: true, EmptyState: true, Paginator: true }
            }
        });
        await flushPromises();
        return { wrapper, datasetsPage };
    }

    it('has a sortable Modified column that appears with the wide layouts', async () => {
        const { wrapper } = await render();
        const header = wrapper.findAll('th').find(th => th.text().includes('Modified'));
        expect(header).toBeTruthy();
        expect(header.classes()).toContain('d-xl-table-cell');
        expect(header.attributes('aria-sort')).toBeDefined();
        expect(wrapper.find('tbody .relative-time').exists()).toBe(true);
        wrapper.unmount();
    });

    it('keeps the place of each action on every row, so the buttons line up (an empty place where one does not apply)', async () => {
        const { wrapper } = await render(undefined, [
            serverDataset({ slug: 'both', permissions: { canRead: true, canWrite: true, canDelete: true } }),
            serverDataset({ slug: 'edit', permissions: { canRead: true, canWrite: true } }),
            serverDataset({ slug: 'none' })
        ]);
        // The edit button's hidden reason (a span) is not a place
        const places = wrapper.findAll('.ds-row-buttons').map(row => [...row.element.children]
            .filter(el => el.tagName === 'BUTTON' || el.classList.contains('row-action-placeholder'))
            .map(el => el.tagName === 'BUTTON' ? el.getAttribute('aria-label') : null));
        expect(places).toEqual([['Edit dataset', 'Delete dataset'], ['Edit dataset', null], [null, null]]);
        wrapper.unmount();
    });

    it('asks the server to sort by lastModified when that is the stored sort', async () => {
        const { wrapper, datasetsPage } = await render('lastModified');
        expect(datasetsPage).toHaveBeenCalledWith(datasetListQuery({ page: 1, pageSize: 10, sortColumn: 'lastModified', sortDirection: 'desc' }), expect.anything());
        wrapper.unmount();
    });
});

describe('DatasetsPage map view', () => {
    let wrapper;
    let locations;

    beforeEach(() => {
        globalThis.HubOptions = {};
        _resetPrefListenersForTests();
        localStorage.clear();
    });
    afterEach(() => {
        wrapper?.unmount();
        wrapper = null;
        _resetPrefListenersForTests();
    });

    /** `datasetLocations` calls: each stays pending until the test settles it. */
    function pendingLocations() {
        const calls = [];
        locations = vi.fn(({ signal }) => new Promise((resolve, reject) => {
            calls.push({ signal, resolve, reject });
            signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
        }));
        return calls;
    }

    /** What a dataset of the organization does when it is edited. */
    const datasetApi = {
        metaSet: vi.fn(() => Promise.resolve()),
        metaUnset: vi.fn(() => Promise.resolve()),
        rename: vi.fn(slug => Promise.resolve({ slug })),
        update: vi.fn(() => Promise.resolve(true)),
        list: vi.fn(() => Promise.resolve([])),
        uploadObj: vi.fn(() => Promise.resolve({})),
        deleteObjs: vi.fn(() => Promise.resolve({})),
        datasetThumbUrl: vi.fn((size, version) => `/thumb?size=${size}&v=${version}`)
    };

    // The dataset of the row has the permissions of `level` (a user who may delete in it by default)
    async function render(view, level = 2) {
        if (view) localStorage.setItem(PREF.DATASET_TABLE, JSON.stringify({ view }));
        reg.Organization = vi.fn(() => ({
            info: () => Promise.resolve({ name: 'Org', slug: 'org', permissions: {} }),
            datasetsPage: () => Promise.resolve({ items: [serverDataset({ permissions: permissionsOfLevel(level) })], total: 1 }),
            datasetLocations: locations,
            datasets: () => Promise.resolve([]),
            Dataset: () => datasetApi
        }));
        wrapper = mount(DatasetsPage, {
            global: {
                plugins: [PrimeVue],
                components: { RouterLink: RouterLinkStub },
                mocks: { $route: { params: { org: 'org' } }, $router: { push: vi.fn() }, $notify: { success: vi.fn(), error: vi.fn() } },
                stubs: {
                    DatasetDialog: true, ImportDatasetDialog: true, OrganizationDialog: true, OrganizationMembersDialog: true, MessageDialog: true,
                    DialogHost: true, EmptyState: true, Paginator: true,
                    DatasetLocationsMap: { props: ['groups', 'loading'], template: '<div class="map-stub" />' }
                }
            }
        });
        await flushPromises();
    }
    const mapProps = () => wrapper.findComponent('.map-stub').props();
    const stored = () => JSON.parse(localStorage.getItem(PREF.DATASET_TABLE));

    it('shows the table, and asks nothing of the locations, by default', async () => {
        pendingLocations();
        await render();
        expect(wrapper.find('.ds-table').exists()).toBe(true);
        expect(wrapper.find('.map-stub').exists()).toBe(false);
        expect(wrapper.find('.view-select').exists()).toBe(true);
        expect(locations).not.toHaveBeenCalled();
    });

    it('has the search and the view in the toolbar above the table, and Report settings, Import and Create in the header', async () => {
        pendingLocations();
        await render();
        const toolbar = wrapper.find('.list-toolbar');
        expect(toolbar.find('input[aria-label="Search datasets"]').exists()).toBe(true);
        expect(toolbar.find('.view-select').exists()).toBe(true);
        expect(wrapper.find('.org-header .org-actions').exists()).toBe(false); // a user who cannot write
        wrapper.vm.orgInfo = { ...wrapper.vm.orgInfo, permissions: { canWrite: true, isMember: true } };
        await flushPromises();
        const actions = wrapper.find('.org-header .org-actions');
        expect(actions.findAll('button').map(b => b.attributes('title') || b.text())).toEqual(['Report settings', 'Import Dataset', 'Create Dataset']);
        expect(actions.find('input').exists()).toBe(false);
    });

    it('keeps the search in the map view, where it filters the pins, and keeps the view where it was', async () => {
        pendingLocations();
        await render('map');
        expect(wrapper.find('.list-toolbar input[aria-label="Search datasets"]').exists()).toBe(true);
        expect(wrapper.find('.list-toolbar .view-select').exists()).toBe(true);
    });

    // A phone turned: the header took most of the screen; the map, 20rem high, ran past it with nothing to scroll, and the
    // table kept 11 px for its rows (844 x 390) and cut its pager (740 x 360)
    it('makes its content a column that scrolls, which the map, or the table with its pager, fills (fill-column, app.scss)', async () => {
        pendingLocations();
        await render('map');
        expect(wrapper.find('.ds-content').classes()).toContain('fill-column');
        expect(wrapper.find('.map-stub').classes()).toContain('fill-rest');
        expect(wrapper.find('.ds-list-area').exists()).toBe(false);
        wrapper.vm.view = 'list';
        await flushPromises();
        expect(wrapper.find('.ds-content').classes()).toContain('fill-column');
        const list = wrapper.find('.ds-content > .ds-list-area');
        expect(list.classes()).toContain('fill-rest');
        expect(wrapper.find('.map-stub').exists()).toBe(false);
    });

    it('shows the map of the organization instead of the table when that is the stored view', async () => {
        const calls = pendingLocations();
        await render('map');
        expect(wrapper.find('.ds-table').exists()).toBe(false);
        expect(locations).toHaveBeenCalledTimes(1);
        expect(mapProps().loading).toBe(true);
        const datasets = [{ slug: 'a', name: 'A', bbox: [1, 1, 2, 2] }];
        calls[0].resolve(datasets);
        await flushPromises();
        expect(mapProps()).toEqual({ groups: [{ org: 'org', orgName: 'Org', logoUrl: null, datasets }], loading: false });
    });

    it('asks once for the visit, however often the view is switched', async () => {
        const calls = pendingLocations();
        await render();
        wrapper.vm.view = 'map';
        await flushPromises();
        calls[0].resolve([]);
        await flushPromises();
        wrapper.vm.view = 'list';
        await flushPromises();
        wrapper.vm.view = 'map';
        await flushPromises();
        expect(locations).toHaveBeenCalledTimes(1);
        expect(mapProps().loading).toBe(false);
    });

    it('ends the request when the map is left before it answers, and asks again when it is shown', async () => {
        const calls = pendingLocations();
        await render('map');
        wrapper.vm.view = 'list';
        await flushPromises();
        expect(calls[0].signal.aborted).toBe(true);
        expect(wrapper.vm.locationsLoading).toBe(false);
        wrapper.vm.view = 'map';
        await flushPromises();
        expect(locations).toHaveBeenCalledTimes(2);
        expect(calls[1].signal.aborted).toBe(false);
    });

    it('ends the request when the page goes away', async () => {
        const calls = pendingLocations();
        await render('map');
        wrapper.unmount();
        wrapper = null;
        expect(calls[0].signal.aborted).toBe(true);
    });

    it('says why the map is empty when the locations cannot be read', async () => {
        const calls = pendingLocations();
        await render('map');
        calls[0].reject(Object.assign(new Error('Forbidden'), { status: 403 }));
        await flushPromises();
        expect(wrapper.vm.error).toBe('Forbidden');
        expect(wrapper.vm.locationsLoading).toBe(false);
    });

    it('asks again after a dataset was added or removed while the map is shown', async () => {
        const calls = pendingLocations();
        await render('map');
        calls[0].resolve([]);
        await flushPromises();
        await wrapper.vm.reloadDatasets();
        await flushPromises();
        expect(locations).toHaveBeenCalledTimes(2);
    });

    it('asks again after a dataset was renamed in the list, and shows the new slug on the map', async () => {
        const calls = pendingLocations();
        await render('map');
        calls[0].resolve([{ slug: 'ds', name: 'ds', bbox: [1, 1, 2, 2] }]);
        await flushPromises();
        wrapper.vm.view = 'list';
        await flushPromises();

        datasetApi.rename.mockClear();
        wrapper.vm.handleEdit(wrapper.vm.datasets[0]);
        await wrapper.vm.saveDataset({ name: 'Roof 2026', visibility: 0, tagline: '', slug: 'roof-2026', changeSlug: true });
        await flushPromises();
        expect(datasetApi.rename).toHaveBeenCalledWith('roof-2026');
        expect(wrapper.vm.datasets[0].slug).toBe('roof-2026');
        // The list does not need the locations
        expect(locations).toHaveBeenCalledTimes(1);

        wrapper.vm.view = 'map';
        await flushPromises();
        expect(locations).toHaveBeenCalledTimes(2);
        calls[1].resolve([{ slug: 'roof-2026', name: 'Roof 2026', bbox: [1, 1, 2, 2] }]);
        await flushPromises();
        expect(mapProps().groups[0].datasets.map(d => d.slug)).toEqual(['roof-2026']);
    });

    it('saves a new name as the display name only: the slug, and so the URL, stays', async () => {
        pendingLocations();
        await render();
        for (const fn of Object.values(datasetApi)) fn.mockClear();
        wrapper.vm.handleEdit(wrapper.vm.datasets[0]);
        await wrapper.vm.saveDataset({ name: 'Roof 2026', visibility: 0, tagline: '', slug: 'ds', changeSlug: false });
        await flushPromises();
        expect(datasetApi.metaSet).toHaveBeenCalledWith('name', 'Roof 2026');
        expect(datasetApi.rename).not.toHaveBeenCalled();
        // The visibility only: the name is not sent a second time
        expect(datasetApi.update).toHaveBeenCalledWith(undefined, 0);
        expect(wrapper.vm.datasets[0]).toMatchObject({ slug: 'ds', name: 'Roof 2026' });
    });

    it('asks before a dataset with share links opens by its address, and writes nothing on Cancel', async () => {
        pendingLocations();
        datasetApi.getShareLinks = vi.fn(() => Promise.resolve([{ state: 'active' }]));
        await render();
        for (const fn of Object.values(datasetApi)) fn.mockClear();
        wrapper.vm.handleEdit(wrapper.vm.datasets[0]);
        const saving = wrapper.vm.saveDataset({ name: 'Roof 2026', visibility: 1, tagline: '', slug: 'ds', changeSlug: false });
        await flushPromises();
        const question = wrapper.vm.dialogs.stack.value.at(-1);
        expect(question.props.warningTitle).toMatch(/1 active share link/);
        question.finish('cancel');
        // False: the dialog stays open
        expect(await saving).toBe(false);
        expect(datasetApi.metaSet).not.toHaveBeenCalled();
        expect(datasetApi.update).not.toHaveBeenCalled();
        delete datasetApi.getShareLinks;
    });

    it('renames the dataset only when the user asked to change the URL', async () => {
        pendingLocations();
        await render();
        for (const fn of Object.values(datasetApi)) fn.mockClear();
        wrapper.vm.handleEdit(wrapper.vm.datasets[0]);
        await wrapper.vm.saveDataset({ name: 'Roof 2026', visibility: 0, tagline: '', slug: 'roof', changeSlug: true });
        await flushPromises();
        expect(datasetApi.rename).toHaveBeenCalledWith('roof');
        expect(datasetApi.metaSet).toHaveBeenCalledWith('name', 'Roof 2026');
        // The rename goes first: the name and the rest go to the dataset at its new slug
        expect(datasetApi.rename.mock.invocationCallOrder[0]).toBeLessThan(datasetApi.metaSet.mock.invocationCallOrder[0]);
        expect(wrapper.vm.datasets[0].slug).toBe('roof');
    });

    // The dialog runs the request, so a refusal is thrown for it to show at its field; no toast, the dialog stays open
    it('sends nothing else when the rename is refused, and throws the refusal for the dialog', async () => {
        pendingLocations();
        await render();
        for (const fn of Object.values(datasetApi)) fn.mockClear();
        const taken = Object.assign(new Error("Dataset 'roof' already exists"), { status: 400, errors: { slug: ["Dataset 'roof' already exists"] } });
        datasetApi.rename.mockImplementationOnce(() => Promise.reject(taken));
        const notify = wrapper.vm.$notify;
        notify.error.mockClear();
        wrapper.vm.handleEdit(wrapper.vm.datasets[0]);
        await expect(wrapper.vm.saveDataset({ name: 'Roof 2026', visibility: 0, tagline: '', slug: 'roof', changeSlug: true })).rejects.toBe(taken);
        await flushPromises();
        expect(datasetApi.rename).toHaveBeenCalledWith('roof');
        expect(datasetApi.metaSet).not.toHaveBeenCalled();
        expect(datasetApi.update).not.toHaveBeenCalled();
        expect(datasetApi.metaUnset).not.toHaveBeenCalled();
        expect(notify.error).not.toHaveBeenCalled();
        expect(wrapper.vm.dsDialogOpen).toBe(true);
        expect(wrapper.vm.datasets[0]).toMatchObject({ slug: 'ds', editing: false });
    });

    it('writes the cover chosen in the dialog after the other settings, and the row shows it at a new address', async () => {
        pendingLocations();
        await render();
        for (const fn of Object.values(datasetApi)) fn.mockClear();
        datasetApi.list.mockResolvedValueOnce([{ path: 'cover.webp' }]);
        wrapper.vm.handleEdit(wrapper.vm.datasets[0]);
        expect(wrapper.vm.dsDialogDataset).toBe(datasetApi);
        const file = new File(['x'], 'roof.jpg', { type: 'image/jpeg' });

        await wrapper.vm.saveDataset({ name: 'Roof', visibility: 0, tagline: '', slug: 'ds', changeSlug: false, cover: { file } });
        await flushPromises();

        expect(datasetApi.uploadObj).toHaveBeenCalledWith('thumbnail.jpg', file, { overwrite: true });
        expect(datasetApi.deleteObjs).toHaveBeenCalledWith(['cover.webp']);
        expect(datasetApi.metaUnset.mock.invocationCallOrder[0]).toBeLessThan(datasetApi.uploadObj.mock.invocationCallOrder[0]);
        const row = wrapper.vm.datasets[0];
        expect(row.hasThumbnail).toBe(true);
        expect(wrapper.vm.getDatasetThumbUrl(row)).toBe(`/thumb?size=150&v=${row.thumbVersion}`);
    });

    it('replaces a cover of the same type in place for a user without delete access, and sends no delete', async () => {
        pendingLocations();
        await render(undefined, 1);
        for (const fn of Object.values(datasetApi)) fn.mockClear();
        datasetApi.list.mockResolvedValueOnce([{ path: 'cover.jpg' }]);
        wrapper.vm.handleEdit(wrapper.vm.datasets[0]);
        const file = new File(['x'], 'roof.jpg', { type: 'image/jpeg' });

        await wrapper.vm.saveDataset({ name: 'Roof', visibility: 0, tagline: '', slug: 'ds', changeSlug: false, cover: { file } });

        expect(datasetApi.uploadObj).toHaveBeenCalledWith('cover.jpg', file, { overwrite: true });
        expect(datasetApi.deleteObjs).not.toHaveBeenCalled();
    });

    it('says in the dialog, before writing the cover, that a user without delete access cannot replace it by another type or remove it', async () => {
        pendingLocations();
        await render(undefined, 1);
        for (const fn of Object.values(datasetApi)) fn.mockClear();
        datasetApi.list.mockResolvedValue([{ path: 'cover.webp' }]);
        wrapper.vm.handleEdit(wrapper.vm.datasets[0]);
        const png = new File(['x'], 'roof.png', { type: 'image/png' });

        await expect(wrapper.vm.saveDataset({ name: 'Roof', visibility: 0, tagline: '', slug: 'ds', changeSlug: false, cover: { file: png } }))
            .rejects.toThrow(/^The other settings are saved, the thumbnail is not: The thumbnail is cover\.webp: an image of another type/);
        await expect(wrapper.vm.saveDataset({ name: 'Roof', visibility: 0, tagline: '', slug: 'ds', changeSlug: false, cover: { remove: true } }))
            .rejects.toThrow('The other settings are saved, the thumbnail is not: Removing the thumbnail deletes its file, which needs delete access to the dataset.');
        expect(datasetApi.uploadObj).not.toHaveBeenCalled();
        expect(datasetApi.deleteObjs).not.toHaveBeenCalled();
    });

    it('a cover that cannot be written is said in the dialog, with the other settings saved', async () => {
        pendingLocations();
        await render();
        for (const fn of Object.values(datasetApi)) fn.mockClear();
        datasetApi.uploadObj.mockRejectedValueOnce(Object.assign(new Error('Storage quota exceeded'), { status: 409 }));
        wrapper.vm.handleEdit(wrapper.vm.datasets[0]);

        const saving = wrapper.vm.saveDataset({ name: 'Roof', visibility: 0, tagline: '', slug: 'ds', changeSlug: false,
            cover: { file: new File(['x'], 'roof.png', { type: 'image/png' }) } });

        // No status: the dialog shows it as its own message, not at the slug (where a 409 goes)
        await expect(saving).rejects.toThrow(new Error('The other settings are saved, the thumbnail is not: Storage quota exceeded'));
        expect(datasetApi.metaSet).toHaveBeenCalledWith('name', 'Roof');
        expect(wrapper.vm.datasets[0]).toMatchObject({ name: 'Roof', editing: false });
    });

    it('sends nothing of the cover when the dialog did not change it', async () => {
        pendingLocations();
        await render();
        for (const fn of Object.values(datasetApi)) fn.mockClear();
        wrapper.vm.handleEdit(wrapper.vm.datasets[0]);
        await wrapper.vm.saveDataset({ name: 'Roof', visibility: 0, tagline: '', slug: 'ds', changeSlug: false, cover: null });
        expect(datasetApi.list).not.toHaveBeenCalled();
        expect(datasetApi.uploadObj).not.toHaveBeenCalled();
    });

    it('creates a dataset in the dialog, and throws a refusal of the Registry with the temporary row gone', async () => {
        pendingLocations();
        await render();
        const createDataset = vi.fn(() => Promise.reject(Object.assign(new Error('Dataset with this slug already exists'),
            { status: 400, errors: { slug: ['Dataset with this slug already exists'] } })));
        wrapper.vm.org.createDataset = createDataset;
        const notify = wrapper.vm.$notify;
        notify.error.mockClear();
        wrapper.vm.newDataset();
        const before = wrapper.vm.datasets.map(d => d.slug);

        await expect(wrapper.vm.saveDataset({ name: 'Survey', visibility: 0, tagline: '', slug: 'survey', openAfterCreate: false }))
            .rejects.toMatchObject({ errors: { slug: ['Dataset with this slug already exists'] } });

        expect(createDataset).toHaveBeenCalledExactlyOnceWith('survey', 'Survey', 0, '');
        expect(wrapper.vm.datasets.map(d => d.slug)).toEqual(before);
        expect(notify.error).not.toHaveBeenCalled();
        expect(wrapper.vm.dsDialogOpen).toBe(true);

        createDataset.mockResolvedValueOnce({ slug: 'survey' });
        await wrapper.vm.saveDataset({ name: 'Survey', visibility: 0, tagline: '', slug: 'survey', openAfterCreate: false });
        expect(notify.success).toHaveBeenCalledWith('Dataset created successfully', { summary: 'Dataset Created' });
    });

    it('stores the view with the other table settings, which reach the account whole', async () => {
        pendingLocations();
        await render();
        wrapper.vm.view = 'map';
        await flushPromises();
        // No page size was chosen: none is stored
        expect(stored()).toEqual({ sortColumn: 'name', sortDirection: 'asc', itemsPerPage: null, pageSizeChosen: false, view: 'map' });
    });

    it('follows a change of the view made elsewhere, and stores nothing back', async () => {
        pendingLocations();
        await render();
        localStorage.clear();
        applyAccountValue(PREF.DATASET_TABLE, { sortColumn: 'name', sortDirection: 'asc', itemsPerPage: 10, view: 'map' });
        await flushPromises();
        expect(wrapper.vm.view).toBe('map');
        expect(locations).toHaveBeenCalledTimes(1);
    });
});

describe('DatasetsPage edit dialog (DatasetDialog)', () => {
    let dialog;
    let save;
    afterEach(() => {
        dialog?.unmount();
        dialog = null;
        document.body.innerHTML = '';
    });

    const WindowStub = {
        props: ['busy', 'confirmLabel'],
        emits: ['confirm', 'close'],
        template: '<div :data-busy="busy"><slot /><button type="button" data-confirm :disabled="busy" @click="$emit(\'confirm\')">{{ confirmLabel }}</button></div>'
    };

    async function open(props) {
        const { default: DatasetDialog } = await import('./DatasetDialog.vue');
        save = vi.fn().mockResolvedValue(undefined);
        dialog = mount(DatasetDialog, {
            props: { orgSlug: 'org', forbiddenSlugs: ['taken'], save, ...props },
            attachTo: document.body,
            global: { plugins: [PrimeVue], stubs: { Window: WindowStub } }
        });
        await flushPromises();
    }
    const edit = () => open({ mode: 'edit', model: { slug: 'survey-2026', name: 'Survey 2026', visibility: 0, tagline: '' } });
    const type = async (selector, value) => { await dialog.find(selector).setValue(value); await flushPromises(); };
    const confirm = async () => { await dialog.find('[data-confirm]').trigger('click'); await flushPromises(); };
    const sent = () => save.mock.calls.at(-1)[0];

    it('keeps the slug on a name edit: no slug field until Change URL is ticked', async () => {
        await edit();
        expect(dialog.find('#dataset-dialog-slug').exists()).toBe(false);
        await type('#dataset-dialog-dataset-name', 'Roof 2026');
        await confirm();
        expect(sent()).toEqual(expect.objectContaining({ name: 'Roof 2026', slug: 'survey-2026', changeSlug: false }));
        expect(dialog.emitted('close')).toEqual([['save']]);
    });

    it('warns that the old links stop working, and checks the new slug with the Registry rule at submit', async () => {
        await edit();
        await dialog.find('#dataset-dialog-change-slug').setValue(true);
        await flushPromises();
        expect(dialog.text()).toContain('Links to /r/org/survey-2026 will stop working');
        await type('#dataset-dialog-slug', 'Roof 2026');
        expect(dialog.find('#dataset-dialog-slug-error').text()).toBe("Dataset slug is invalid: it has 2 to 128 characters (lowercase letters, digits, '_' and '-'), starts with a letter or digit and has no '--'");
        // Save stays enabled; a submit sends nothing while a field is invalid
        expect(dialog.find('[data-confirm]').attributes('disabled')).toBeUndefined();
        await confirm();
        expect(save).not.toHaveBeenCalled();
        await type('#dataset-dialog-slug', 'taken');
        expect(dialog.find('#dataset-dialog-slug-error').text()).toBe('A dataset with this slug already exists in this organization.');
        await confirm();
        expect(save).not.toHaveBeenCalled();
        await type('#dataset-dialog-slug', 'roof-2026');
        await confirm();
        expect(sent()).toEqual(expect.objectContaining({ slug: 'roof-2026', changeSlug: true }));
    });

    // A new dataset has its slug field: a name with no Latin letter or digit needs a slug the user enters
    it('shows the Latin letter rule at the name field of a new dataset; a slug the user enters answers it', async () => {
        await open({ mode: 'new' });
        await type('#dataset-dialog-dataset-name', 'Москва');
        expect(dialog.find('#dataset-dialog-name-error').text()).toBe('Use at least one Latin letter (a–z) or digit in the name, or enter a slug');
        // The slug is not proposed for a name that has no Latin letter or digit
        expect(dialog.find('#dataset-dialog-new-slug').element.value).toBe('');
        await confirm();
        expect(save).not.toHaveBeenCalled();
        await type('#dataset-dialog-new-slug', 'moskva');
        expect(dialog.find('#dataset-dialog-name-error').exists()).toBe(false);
        await confirm();
        expect(sent()).toEqual(expect.objectContaining({ name: 'Москва', slug: 'moskva' }));
        expect(dialog.emitted('close')).toEqual([['create']]);
    });

    // The dataset keeps its slug, so an edit is never refused for a name with no Latin letter or digit
    it('does not refuse a name with no Latin letter or digit on an edit, with or without Change URL', async () => {
        await edit();
        await type('#dataset-dialog-dataset-name', 'Москва');
        expect(dialog.find('#dataset-dialog-name-error').exists()).toBe(false);
        await confirm();
        expect(sent()).toEqual(expect.objectContaining({ name: 'Москва', slug: 'survey-2026', changeSlug: false }));
        dialog.unmount();

        save.mockClear();
        await edit();
        await type('#dataset-dialog-dataset-name', 'Москва');
        await dialog.find('#dataset-dialog-change-slug').setValue(true);
        await flushPromises();
        expect(dialog.find('#dataset-dialog-name-error').exists()).toBe(false);
        await type('#dataset-dialog-slug', 'moskva');
        await confirm();
        expect(sent()).toEqual(expect.objectContaining({ name: 'Москва', slug: 'moskva', changeSlug: true }));
    });

    // The slug is made from the name with the accents transliterated, and the user edits it
    it('shows the slug a new dataset gets from its name, transliterated, and lets the user edit it', async () => {
        await open({ mode: 'new' });
        const slug = () => dialog.find('#dataset-dialog-new-slug').element.value;
        await type('#dataset-dialog-dataset-name', 'Ørsted Café Ü');
        expect(slug()).toBe('orsted-cafe-u');
        await type('#dataset-dialog-dataset-name', 'a');
        expect(slug()).toBe('a0');
        await type('#dataset-dialog-dataset-name', 'Survey Team');
        expect(slug()).toBe('survey-team');

        // Edited by the user: it no longer follows the name
        await type('#dataset-dialog-new-slug', 'my-survey');
        await type('#dataset-dialog-dataset-name', 'Another name');
        expect(slug()).toBe('my-survey');
        await confirm();
        expect(sent()).toEqual(expect.objectContaining({ name: 'Another name', slug: 'my-survey' }));
    });

    it('lets the slug follow the name again once the user empties it', async () => {
        await open({ mode: 'new' });
        await type('#dataset-dialog-dataset-name', 'Roof Team');
        await type('#dataset-dialog-new-slug', 'my-roof');
        await type('#dataset-dialog-new-slug', '');
        await type('#dataset-dialog-dataset-name', 'Roof Team 2');
        expect(dialog.find('#dataset-dialog-new-slug').element.value).toBe('roof-team-2');
    });

    it('checks the slug of a new dataset with the Registry rule, and against the slugs that exist, at the slug field', async () => {
        await open({ mode: 'new' });
        await type('#dataset-dialog-dataset-name', 'Survey Team');
        await type('#dataset-dialog-new-slug', 'Bad Slug');
        expect(dialog.find('#dataset-dialog-new-slug-error').text()).toContain('Dataset slug is invalid');
        await type('#dataset-dialog-new-slug', 'taken');
        expect(dialog.find('#dataset-dialog-new-slug-error').text()).toBe('A dataset with this slug already exists in this organization.');
        await confirm();
        expect(save).not.toHaveBeenCalled();
        expect(dialog.find('#dataset-dialog-new-slug').attributes('aria-invalid')).toBe('true');
        expect(document.activeElement).toBe(dialog.find('#dataset-dialog-new-slug').element);
        await type('#dataset-dialog-new-slug', 'survey-team');
        await confirm();
        expect(save).toHaveBeenCalledTimes(1);
    });

    // Create stays enabled; an empty form shows its errors at the fields and sends nothing
    it('keeps Create enabled and shows the errors of an empty form at the fields on submit', async () => {
        await open({ mode: 'new' });
        expect(dialog.find('[data-confirm]').attributes('disabled')).toBeUndefined();
        expect(dialog.find('#dataset-dialog-name-error').exists()).toBe(false);
        await confirm();
        expect(save).not.toHaveBeenCalled();
        expect(dialog.find('#dataset-dialog-name-error').text()).toBe('Enter a name');
        expect(dialog.find('#dataset-dialog-dataset-name').attributes('aria-invalid')).toBe('true');
        expect(document.activeElement).toBe(dialog.find('#dataset-dialog-dataset-name').element);
    });

    // A duplicate the Registry finds shows at the slug field, the dialog stays open with the typed values
    it('shows a refusal of the Registry at the field it names, or a 409 at the slug field, and stays open', async () => {
        await open({ mode: 'new', forbiddenSlugs: [] });
        await type('#dataset-dialog-dataset-name', 'Survey');
        await type('#dataset-dialog-tagline', 'Typed tagline');
        save.mockRejectedValueOnce(new ApiError('Dataset with this slug already exists', 400, { errors: { slug: ['Dataset with this slug already exists'] } }));
        await confirm();
        expect(save).toHaveBeenCalledTimes(1);
        expect(dialog.find('#dataset-dialog-new-slug-error').text()).toBe('Dataset with this slug already exists');
        expect(dialog.find('#dataset-dialog-dataset-name').element.value).toBe('Survey');
        expect(dialog.find('#dataset-dialog-tagline').element.value).toBe('Typed tagline');
        expect(dialog.emitted('close')).toBeUndefined();

        save.mockRejectedValueOnce(new ApiError('Conflict', 409));
        await type('#dataset-dialog-new-slug', 'survey-2');
        await confirm();
        expect(dialog.find('#dataset-dialog-new-slug-error').text()).toBe('Conflict');
        expect(dialog.find('.form-error').exists()).toBe(false);

        save.mockRejectedValueOnce(new ApiError('Internal server error', 500));
        await type('#dataset-dialog-new-slug', 'survey-3');
        await confirm();
        expect(dialog.find('.form-error').text()).toBe('Internal server error');
        expect(dialog.emitted('close')).toBeUndefined();
    });

    // The Registry's limit of a name, with a counter like the tagline's
    it('limits the name to the 256 characters of the Registry, with a counter', async () => {
        await open({ mode: 'new' });
        const name = dialog.find('#dataset-dialog-dataset-name');
        expect(name.attributes('maxlength')).toBe('256');
        expect(dialog.find('#dataset-dialog-name-count').text()).toBe('0/256');
        await type('#dataset-dialog-dataset-name', 'x'.repeat(190));
        expect(dialog.find('#dataset-dialog-name-count').text()).toBe('190/256');
        expect(dialog.find('#dataset-dialog-new-slug').element.value).toBe('x'.repeat(128));
    });
});

// A Public organization of another user is readable: its permissions, not an empty list, decide the create actions
describe('DatasetsPage create actions', () => {
    let wrapper;
    beforeEach(() => {
        globalThis.HubOptions = {};
        _resetPrefListenersForTests();
        localStorage.clear();
    });
    afterEach(() => {
        wrapper?.unmount();
        wrapper = null;
        reg.isLoggedIn = () => true;
        _resetPrefListenersForTests();
    });

    async function renderEmpty(permissions) {
        reg.Organization = vi.fn(() => ({
            info: () => Promise.resolve({ name: 'Org', slug: 'org', isPublic: true, ...(permissions ? { permissions } : {}) }),
            datasetsPage: () => Promise.resolve({ items: [], total: 0 }),
            datasetLocations: vi.fn(() => Promise.resolve([])),
            datasets: () => Promise.resolve([])
        }));
        wrapper = mount(DatasetsPage, {
            global: {
                plugins: [PrimeVue],
                components: { RouterLink: RouterLinkStub },
                mocks: { $route: { params: { org: 'org' } }, $router: { push: vi.fn() }, $notify: { success: vi.fn(), error: vi.fn() } },
                stubs: {
                    DatasetDialog: true, ImportDatasetDialog: true, OrganizationDialog: true, OrganizationMembersDialog: true, MessageDialog: true,
                    DialogHost: true, Paginator: true, DatasetLocationsMap: true
                }
            }
        });
        await flushPromises();
    }
    const emptyActions = () => wrapper.findAll('.empty-state-actions button').map(b => b.text());
    const createActions = () => wrapper.findAll('button').map(b => b.attributes('title') || b.text())
        .filter(t => t === 'Import Dataset' || t === 'Create Dataset');

    it('shows no create or import action in a read-only Public organization without datasets', async () => {
        await renderEmpty({ canRead: true, canWrite: false, canDelete: false, canManageMembers: false });
        expect(wrapper.vm.canCreateDataset).toBe(false);
        expect(createActions()).toEqual([]);
        expect(emptyActions()).toEqual([]);
        expect(wrapper.find('.empty-state h3').text()).toBe('No datasets found');
    });

    it('shows them in an empty organization the user may write', async () => {
        await renderEmpty({ canRead: true, canWrite: true, canDelete: false, canManageMembers: false, isMember: true });
        expect(createActions()).toEqual(['Import Dataset', 'Create Dataset']);
        // The empty state has the buttons that fill the organization, and the table is not drawn
        expect(emptyActions()).toEqual(['Create dataset', 'Import', 'Upload']);
        expect(wrapper.find('.p-datatable').exists()).toBe(false);
        expect(wrapper.find('.empty-state h3').text()).toBe('No datasets found');

        // The buttons do what the header's do, and Upload opens the upload page
        await wrapper.findAll('.empty-state-actions button')[1].trigger('click');
        expect(wrapper.vm.importDialogOpen).toBe(true);
        await wrapper.findAll('.empty-state-actions button')[2].trigger('click');
        expect(wrapper.vm.$router.push).toHaveBeenCalledWith({ name: 'Upload' });
    });

    it('names the query of a search without a match, with a Clear search button that empties the search', async () => {
        await renderEmpty({ canRead: true, canWrite: true, canDelete: false, canManageMembers: false, isMember: true });
        await wrapper.find('input[aria-label="Search datasets"]').setValue('nomatchxyz');
        expect(wrapper.find('.empty-state h3').text()).toBe('No datasets match "nomatchxyz"');
        // A search that found nothing is not an empty organization: no Create, Import or Upload beside it
        expect(emptyActions()).toEqual([]);
        expect(wrapper.find('.p-datatable').exists()).toBe(false);

        await wrapper.find('.empty-state button').trigger('click');
        expect(wrapper.vm.searchQuery).toBe('');
        expect(wrapper.find('.empty-state h3').text()).toBe('No datasets found');
        expect(emptyActions()).toEqual(['Create dataset', 'Import', 'Upload']);
    });

    it('shows none to an anonymous visitor of an empty Public organization (the Registry sends them no permissions)', async () => {
        reg.isLoggedIn = () => false;
        await renderEmpty(null);
        expect(wrapper.vm.canCreateDataset).toBe(false);
        expect(createActions()).toEqual([]);
        expect(emptyActions()).toEqual([]);
        expect(wrapper.find('.empty-state h3').text()).toBe('No datasets found');
    });

    it('offers none in an empty organization of an older Registry that sends no permissions', async () => {
        await renderEmpty(null);
        expect(wrapper.vm.canCreateDataset).toBe(false);
        expect(createActions()).toEqual([]);
    });

    it('offers none before the organization loaded', () => {
        expect(DatasetsPage.computed.canCreateDataset.call({ orgInfo: null, datasets: [] })).toBe(false);
        expect(DatasetsPage.computed.canCreateDataset.call({ orgInfo: null, datasets: [{ permissions: { canWrite: true } }] })).toBe(false);
    });
});

// An organization that did not load shows its page state, not a broken page
describe('DatasetsPage page states', () => {
    let wrapper;
    let push;
    beforeEach(() => {
        globalThis.HubOptions = {};
        _resetPrefListenersForTests();
        localStorage.clear();
    });
    afterEach(() => {
        wrapper?.unmount();
        wrapper = null;
        reg.isLoggedIn = () => true;
        _resetPrefListenersForTests();
    });

    const renderRefused = status => renderWith(() => Promise.reject(new ApiError('refused', status)));
    async function renderWith(info) {
        const { RouterLinkStub } = await import('@vue/test-utils');
        const datasetsPage = vi.fn(() => Promise.resolve({ items: [], total: 0 }));
        reg.Organization = vi.fn(() => ({ info, datasetsPage }));
        push = vi.fn(() => Promise.resolve());
        wrapper = mount(DatasetsPage, {
            global: {
                plugins: [PrimeVue],
                mocks: { $route: { params: { org: 'admin' } }, $router: { push }, $notify: { success: vi.fn(), error: vi.fn() } },
                stubs: {
                    RouterLink: RouterLinkStub, DatasetDialog: true, ImportDatasetDialog: true, OrganizationDialog: true,
                    OrganizationMembersDialog: true, MessageDialog: true, DialogHost: true, Paginator: true, DatasetLocationsMap: true
                }
            }
        });
        await flushPromises();
        return { datasetsPage };
    }
    const shownActions = () => wrapper.findAll('button').map(b => b.attributes('title') || b.text())
        .filter(t => /Import|Create|Members/.test(t));

    it('a 403 shows "You do not have access to this organization", with no header, table, Create or Import', async () => {
        const { datasetsPage } = await renderRefused(403);
        expect(wrapper.find('h1').text()).toBe('You do not have access to this organization');
        expect(wrapper.findAll('h1')).toHaveLength(1);
        expect(wrapper.text()).toContain('"admin" is private.');
        expect(wrapper.find('.org-header').exists()).toBe(false);
        expect(wrapper.find('.ds-table').exists()).toBe(false);
        expect(shownActions()).toEqual([]);
        expect(wrapper.vm.canCreateDataset).toBe(false);
        expect(datasetsPage).not.toHaveBeenCalled();
        expect(wrapper.text()).toContain('Sign in as another user');
    });

    it('a 404 shows "Organization not found" naming the slug, and does not redirect', async () => {
        await renderRefused(404);
        expect(wrapper.find('h1').text()).toBe('Organization not found');
        expect(wrapper.text()).toContain('"admin" does not exist.');
        expect(wrapper.findAllComponents({ name: 'RouterLinkStub' }).map(l => l.props('to'))).toContainEqual({ name: 'Organizations' });
        expect(push).not.toHaveBeenCalled();
        expect(shownActions()).toEqual([]);
    });

    it.each([
        ['another customer', 'b', 0],
        ['the customer', 'a', 1]
    ])('on the site of a customer, lists the datasets of an organization of %s %#', async (_label, brandId, lists) => {
        const value = vi.spyOn(reg.features, 'value').mockImplementation(name => (name === 'site' ? { id: 'a' } : undefined));
        const { datasetsPage } = await renderWith(() => Promise.resolve({ name: 'Org', slug: 'admin', permissions: {}, brandId }));
        expect(datasetsPage).toHaveBeenCalledTimes(lists);
        expect(wrapper.findAll('.resource-state h1').map(title => title.text())).toEqual(lists ? [] : ['Organization not found']);
        value.mockRestore();
    });

    it('a 401 to a visitor without a session shows the sign-in state', async () => {
        reg.isLoggedIn = () => false;
        await renderRefused(401);
        expect(wrapper.find('h1').text()).toBe('Sign in to open this organization');
        const signIn = wrapper.findAllComponents({ name: 'RouterLinkStub' }).find(l => l.text().includes('Sign in'));
        expect(signIn.props('to')).toMatchObject({ name: 'Login' });
        expect(push).not.toHaveBeenCalled();
    });

    it('another failure keeps the page with its message', async () => {
        await renderRefused(500);
        expect(wrapper.find('.resource-state').exists()).toBe(false);
        expect(wrapper.vm.error).toBe('refused');
    });
});

describe('DatasetsPage keyboard', () => {
    let wrapper;
    beforeEach(() => {
        globalThis.HubOptions = {};
        _resetPrefListenersForTests();
        localStorage.clear();
    });
    afterEach(() => {
        wrapper?.unmount();
        wrapper = null;
        document.body.innerHTML = '';
        _resetPrefListenersForTests();
    });

    async function render(permissions = { canRead: true, canWrite: true }) {
        const { createRouter, createMemoryHistory } = await import('vue-router');
        const router = createRouter({
            history: createMemoryHistory(),
            routes: [
                { path: '/r/:org', name: 'Datasets', component: { render: () => null } },
                { path: '/r/:org/:ds', name: 'ViewDataset', component: { render: () => null } }
            ]
        });
        await router.push('/r/org');
        reg.Organization = vi.fn(() => ({
            info: () => Promise.resolve({ name: 'Org', slug: 'org', permissions: { canRead: true, canWrite: true } }),
            datasetsPage: () => Promise.resolve({ items: [serverDataset({ slug: 'site', permissions })], total: 1 }),
            datasets: () => Promise.resolve([])
        }));
        wrapper = mount(DatasetsPage, {
            attachTo: document.body,
            global: {
                plugins: [PrimeVue, router],
                // The menu's transition runs, so that it reports when it is shown
                stubs: {
                    transition: false, DatasetDialog: true, ImportDatasetDialog: true, OrganizationDialog: true, OrganizationMembersDialog: true,
                    MessageDialog: true, DialogHost: true, EmptyState: true, Paginator: true
                }
            }
        });
        await flushPromises();
        return router;
    }
    const menu = () => document.querySelector('[role="menubar"]');
    const settle = async () => {
        await flushPromises();
        await new Promise(resolve => setTimeout(resolve, 20));
        await flushPromises();
    };

    it('renders the dataset name as a link to the dataset, which Enter opens', async () => {
        await render();
        const link = wrapper.find('a.ds-name');
        expect(link.attributes('href')).toBe('/r/org/site');
        expect(link.classes()).toContain('stretched-link');
    });

    it('opens the dataset once on a click of the name: the link, not the row too', async () => {
        const router = await render();
        const push = vi.spyOn(router, 'push');
        await wrapper.find('a.ds-name').trigger('click');
        await flushPromises();
        expect(push).toHaveBeenCalledTimes(1);
        expect(router.currentRoute.value.name).toBe('ViewDataset');
    });

    it('offers each row action once in the Actions column: Edit and Delete, with no menu button that repeats them', async () => {
        await render({ canRead: true, canWrite: true, canDelete: true });
        const cells = wrapper.findAll('tbody tr td');
        const actions = cells[cells.length - 1].findAll('button');
        expect(actions.map(b => b.attributes('aria-label'))).toEqual(['Edit dataset', 'Delete dataset']);
        expect(wrapper.find('button[aria-haspopup="menu"]').exists()).toBe(false);
    });

    it('opens the row menu with Shift+F10 or the Menu key on the name', async () => {
        for (const key of [{ key: 'F10', shiftKey: true }, { key: 'ContextMenu' }]) {
            await render();
            await wrapper.find('a.ds-name').trigger('keydown', key);
            await settle();
            expect(menu()).not.toBeNull();
            expect(wrapper.vm.contextMenuDataset.slug).toBe('site');
            wrapper.unmount();
            wrapper = null;
            document.body.innerHTML = '';
        }
    });
});

describe('DatasetsPage, an import that failed', () => {
    const { handleImportClose } = DatasetsPage.methods;

    it('drops the placeholder row of the dataset the rollback deletes; the toast with the reason is the app\'s (importNotices)', () => {
        const vm = {
            importDialogOpen: true,
            datasets: [{ slug: 'imp', isTemporary: true }, { slug: 'other' }],
            reloadDatasets: vi.fn(),
            $notify: { error: vi.fn(), success: vi.fn(), info: vi.fn() }
        };
        handleImportClose.call(vm, 'done', { slug: 'imp', success: false, error: 'The file is not a ZIP, TAR, 7z or RAR archive' });
        expect(vm.datasets.map(d => d.slug)).toEqual(['other']);
        expect(vm.importDialogOpen).toBe(false);
        // One toast for an import that ends: libs/tasks/importNotices says it, so the page does not say it twice
        expect(vm.$notify.error).not.toHaveBeenCalled();
        expect(vm.$notify.success).not.toHaveBeenCalled();
    });

    it('keeps the import tracked when the dialog is closed with Run in background, and says it continues', () => {
        const vm = {
            importDialogOpen: true,
            datasets: [],
            reloadDatasets: vi.fn(),
            $notify: { error: vi.fn(), success: vi.fn(), info: vi.fn() }
        };
        handleImportClose.call(vm, 'background', { slug: 'imp' });
        expect(vm.importDialogOpen).toBe(false);
        expect(vm.$notify.info).toHaveBeenCalledWith('Import of "imp" continues in the background', expect.objectContaining({ summary: 'Import running' }));
    });
});

// What the header and the rows offer at each level of the user: Edit organization and Delete organization are for an
// Admin, the datasets are created by a Read/Write member and deleted by a Read/Write/Delete one
describe('DatasetsPage at each level of the user', () => {
    let wrapper;
    beforeEach(() => {
        globalThis.HubOptions = {};
        _resetPrefListenersForTests();
        localStorage.clear();
    });
    afterEach(() => {
        wrapper?.unmount();
        wrapper = null;
        reg.features.get = () => false;
        _resetPrefListenersForTests();
    });

    const LEVELS = [[0, 'Read Only', 'Viewer'], [1, 'Read/Write', 'Editor'], [2, 'Read/Write/Delete', 'Editor+'], [3, 'Admin', 'Admin']];

    // The booleans the Registry sends for an organization of a member of `level`, canAdmin included
    const orgPermissions = level => ({ ...permissionsOfLevel(level), canManageMembers: level >= 3 });
    // The booleans it sends for a dataset: read, write and delete
    const datasetPermissions = level => {
        const { canRead, canWrite, canDelete } = permissionsOfLevel(level);
        return { canRead, canWrite, canDelete };
    };

    async function render(level, { permissions = orgPermissions(level) } = {}) {
        reg.features.get = () => true;
        reg.Organization = vi.fn(() => ({
            info: () => Promise.resolve({ name: 'Org', slug: 'org', owner: 'zed', permissions }),
            datasetsPage: () => Promise.resolve({ items: [serverDataset({ slug: 'one', permissions: datasetPermissions(level) })], total: 1 }),
            datasetLocations: vi.fn(() => Promise.resolve([])),
            datasets: () => Promise.resolve([])
        }));
        wrapper = mount(DatasetsPage, {
            global: {
                plugins: [PrimeVue],
                components: { RouterLink: RouterLinkStub },
                mocks: { $route: { params: { org: 'org' } }, $router: { push: vi.fn() }, $notify: { success: vi.fn(), error: vi.fn() } },
                stubs: { DatasetDialog: true, ImportDatasetDialog: true, OrganizationDialog: true, OrganizationMembersDialog: true, MessageDialog: true, DialogHost: true, Paginator: true, DatasetLocationsMap: true }
            }
        });
        await flushPromises();
    }
    const has = label => wrapper.find(`button[aria-label="${label}"]`).exists();

    describe.each(LEVELS)('at level %s (%s)', (level, name, role) => {
        it('has Edit Organization and Members exactly when Edit organization and Manage members allow them', async () => {
            await render(level);
            expect(has('Edit Organization'), name).toBe(can('organization.edit', permissionsOfLevel(level)));
            expect(has('Manage members'), name).toBe(can('organization.manageMembers', permissionsOfLevel(level)));
            expect(has('Edit Organization')).toBe(level === 3);
        });

        it('has Create and Import for a member who may create datasets', async () => {
            await render(level);
            expect(has('Import dataset')).toBe(can('dataset.create', permissionsOfLevel(level)));
            expect(has('Import dataset')).toBe(level >= 1);
        });

        it('tags the user with the role of the level', async () => {
            await render(level);
            expect(wrapper.find('.org-tags').text()).toContain(role);
        });

        it('has Edit and Delete on the row exactly when the dataset allows them', async () => {
            await render(level);
            expect(has('Edit dataset'), name).toBe(can('dataset.edit', datasetPermissions(level)));
            expect(has('Delete dataset'), name).toBe(can('dataset.delete', datasetPermissions(level)));
            expect(has('Delete dataset')).toBe(level >= 2);
        });
    });

    // An older Registry sends canManageMembers and no canAdmin: the Admin rule follows it
    it('takes canManageMembers for the admin capability when the organization has no canAdmin', async () => {
        await render(3, { permissions: { canRead: true, canWrite: true, canDelete: true, canManageMembers: true, isMember: true } });
        expect(has('Edit Organization')).toBe(true);
        expect(wrapper.find('.org-tags').text()).toContain('Admin');
        wrapper.unmount();
        await render(2, { permissions: { canRead: true, canWrite: true, canDelete: true, canManageMembers: false, isMember: true } });
        expect(has('Edit Organization')).toBe(false);
        expect(wrapper.find('.org-tags').text()).toContain('Editor+');
    });
});
