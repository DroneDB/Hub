import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import { mount } from '@vue/test-utils';
import ddb from 'ddb';
import { ApiError, loadErrorKind, LoadErrorKind } from '@/libs/ddb/apiError';
import { b64encode } from '@/libs/base64';
import { can, permissionsOfLevel, NO_PERMISSIONS } from '@/libs/datasetPermissions';
import { bindLinkRouter } from '@/libs/shareLinks/linkSession';
import { rememberToken } from '@/libs/shareLinks/tokenMemory';

const route = { params: {} };
const dataset = { org: 'o', ds: 'd', listOne: vi.fn(), info: vi.fn(), remoteUri: vi.fn(path => `ddb://o/d/${path}`) };
const setSelectedFiles = vi.fn();
// The session's root entry, as the store keeps it
const session = {
    rootEntry: null, wait: null, setSelectedFiles,
    setRootEntry: vi.fn(entry => { session.rootEntry = entry; }),
    waitForRoot: page => { session.wait = page; },
    endRootWait: page => { if (session.wait === page) session.wait = null; }
};
const setTitle = vi.fn();
// The brand of the custom subdomain the page is on, null on the main address
let site = null;
const organization = vi.fn(() => ({ Dataset: () => dataset }));

vi.mock('vue-router', async importOriginal => ({ ...(await importOriginal()), useRoute: () => route }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: { Organization: (...args) => organization(...args), features: { value: name => (name === 'site' ? site : null) } } }));
vi.mock('@/libs/utils', () => ({ setTitle: (...args) => setTitle(...args) }));
vi.mock('@/stores/datasetSession', () => ({ useDatasetSessionStore: () => session }));

const { useViewerEntry } = await import('./useViewerEntry');
const { pageAnswer } = await import('@/libs/branding/pageBrand');

const entryOf = path => ({ path, type: ddb.entry.type.GEORASTER, hash: `h-${path}` });
const rootWith = permissions => [{ path: '', properties: { permissions } }];

beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    session.rootEntry = null;
    session.wait = null;
    pageAnswer.value = null;
    site = null;
    route.params = { org: 'o', ds: 'd', encodedPath: b64encode('f/a.tif') };
    dataset.listOne.mockImplementation(async path => entryOf(path));
    dataset.info.mockResolvedValue(rootWith({ canRead: true, canWrite: true, canDelete: false }));
});

describe('useViewerEntry from the route', () => {
    it('loads the file the route names, with the permissions, the selection and the title', async () => {
        const v = useViewerEntry({ title: 'Map' });
        expect(await v.entryLoaded).toBe(true);
        expect(dataset.listOne).toHaveBeenCalledWith('f/a.tif');
        expect(v.entry.value).toEqual(entryOf('f/a.tif'));
        expect(v.ddbURI.value).toBe('ddb://o/d/f/a.tif');
        expect(v.permissions.value).toEqual({ canRead: true, canWrite: true, canDelete: false, canAdmin: false, isMember: false });
        expect(setSelectedFiles).toHaveBeenCalledWith([{ path: 'ddb://o/d/f/a.tif' }]);
        expect(setTitle).toHaveBeenCalledWith('a.tif - Map');
        expect(v.loading.value).toBe(false);
    });

    it.each([
        [0, 'Read Only'],
        [1, 'Read/Write'],
        [2, 'Read/Write/Delete'],
        [3, 'Admin']
    ])('gives the permissions of level %i (%s), as `can()` reads them', async level => {
        const granted = permissionsOfLevel(level);
        dataset.info.mockResolvedValue(rootWith({ canRead: granted.canRead, canWrite: granted.canWrite, canDelete: granted.canDelete }));
        const v = useViewerEntry({ title: 'Map' });
        await v.entryLoaded;
        // Edit is a write, Delete needs the third level
        expect([can('entry.edit', v.permissions.value), can('entry.delete', v.permissions.value)]).toEqual([level >= 1, level >= 2]);
    });

    it('grants nothing when the permissions cannot be read', async () => {
        dataset.info.mockRejectedValue(new Error('no info'));
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const v = useViewerEntry({ title: 'Map' });
        await v.entryLoaded;
        expect(v.permissions.value).toEqual(NO_PERMISSIONS);
    });

    it('puts the root entry of the dataset in the session, for the name in the breadcrumb, and takes it out when the viewer goes', async () => {
        const root = { path: '', properties: { meta: { name: { data: 'Bulk dataset 26' } }, permissions: { canRead: true } } };
        dataset.info.mockResolvedValue([root]);
        let v;
        const wrapper = mount(defineComponent({ setup() { v = useViewerEntry({ title: 'Map' }); return () => h('div'); } }));
        expect(await v.entryLoaded).toBe(true);
        expect(session.rootEntry).toBe(root);
        wrapper.unmount();
        expect(session.rootEntry).toBeNull();
    });

    it('says the brand the root entry carries, reading it also when it gives up before; a passing failure keeps what was said', async () => {
        const brand = { id: 'b1', name: 'Acme' };
        const said = () => pageAnswer.value?.brand;
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        // A visitor
        dataset.registry = { isLoggedIn: () => false, invalidateCache: () => {} };
        onTestFinished(() => { delete dataset.registry; });
        dataset.info.mockResolvedValue([{ path: '', properties: { brand, permissions: { canRead: true } } }]);
        // A file that is not there: the page stops before the root entry, and reads it to know whose dataset this is
        dataset.listOne.mockRejectedValue(new Error('No such file'));
        await useViewerEntry({ title: 'Map' }).entryLoaded;
        await vi.waitFor(() => expect(pageAnswer.value).toEqual({ scope: 'o/d', brand, signedInToo: false }));

        // A passing failure (busy, an error of the server, no network) keeps what was said, and where nothing was it says
        // that the brand is not known
        dataset.listOne.mockImplementation(async path => entryOf(path));
        for (const status of [409, 500, 0]) {
            dataset.info.mockRejectedValue(new ApiError('Not now', status));
            pageAnswer.value = { scope: 'o/d', brand, signedInToo: false };
            await useViewerEntry({ title: 'Map' }).entryLoaded;
            expect(said()).toBe(brand);
            pageAnswer.value = null;
            await useViewerEntry({ title: 'Map' }).entryLoaded;
            expect(pageAnswer.value).toEqual({ scope: 'o/d', brand: null, signedInToo: false, failed: true });
        }

        // A refusal takes it away: whoever may not read the dataset sees no brand of it
        pageAnswer.value = { scope: 'o/d', brand, signedInToo: false };
        dataset.info.mockRejectedValue(new ApiError('Forbidden', 403));
        await useViewerEntry({ title: 'Map' }).entryLoaded;
        expect(said()).toBeNull();
        expect(pageAnswer.value.failed).toBeUndefined();
    });

    it.each([
        ['another customer', { id: 'b' }, false],
        ['no customer', undefined, false],
        ['the customer', { id: 'a' }, true]
    ])('on the site of a customer, opens a file of a dataset of %s: the root entry decides', async (_label, brand, opens) => {
        site = { id: 'a' };
        dataset.info.mockResolvedValue([{ path: '', properties: { brand, permissions: { canRead: true } } }]);
        const v = useViewerEntry({ title: 'Map' });
        expect(await v.entryLoaded).toBe(opens);
        expect([v.entry.value !== null, session.rootEntry !== null]).toEqual([opens, opens]);
        expect(loadErrorKind(v.loadError.value)).toBe(opens ? null : LoadErrorKind.NOT_FOUND);
    });

    it.each([409, 500, 0])('on the site of a customer, opens no file when the root entry fails with %i', async status => {
        site = { id: 'a' };
        dataset.info.mockRejectedValue(new ApiError('Not now', status));
        const v = useViewerEntry({ title: 'Map' });
        expect(await v.entryLoaded).toBe(false);
        expect([v.entry.value, v.loading.value, v.error.value]).toEqual([null, false, 'Not now']);
        expect(dataset.listOne).not.toHaveBeenCalled();
    });

    it('does not put a root entry in the session when the dataset answers after the viewer went', async () => {
        let answer;
        dataset.info.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
        let v;
        const wrapper = mount(defineComponent({ setup() { v = useViewerEntry({ title: 'Map' }); return () => h('div'); } }));
        await vi.waitFor(() => expect(dataset.info).toHaveBeenCalled());
        wrapper.unmount();

        answer([{ path: '', properties: { meta: { name: { data: 'Late' } }, permissions: { canRead: true } } }]);
        await v.entryLoaded;

        expect(session.setRootEntry).not.toHaveBeenCalled();
        expect(session.rootEntry).toBeNull();
    });

    it('sets neither the selection nor the title when the viewer was left while its file loaded', async () => {
        let answer;
        dataset.info.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
        let v;
        const wrapper = mount(defineComponent({ setup() { v = useViewerEntry({ title: 'Map' }); return () => h('div'); } }));
        await vi.waitFor(() => expect(dataset.info).toHaveBeenCalled());
        wrapper.unmount();

        answer(rootWith({ canRead: true }));
        await v.entryLoaded;

        expect(setSelectedFiles).not.toHaveBeenCalled();
        expect(setTitle).not.toHaveBeenCalled();
    });

    it('leaves a root entry of another page alone when the viewer goes', async () => {
        let v;
        const wrapper = mount(defineComponent({ setup() { v = useViewerEntry({ title: 'Map' }); return () => h('div'); } }));
        await v.entryLoaded;
        const other = { path: 'other' };
        session.rootEntry = other;
        wrapper.unmount();
        expect(session.rootEntry).toBe(other);
    });

    it('reports a route without a file as a link that is not valid', async () => {
        route.params = { org: 'o', ds: 'd' };
        const v = useViewerEntry({ title: 'Map' });
        expect(await v.entryLoaded).toBe(false);
        expect(v.error.value).toBe('This link is not valid: the file path in the address cannot be read.');
        expect(loadErrorKind(v.loadError.value)).toBe(LoadErrorKind.INVALID_LINK);
    });

    it('reports a file path that cannot be decoded as a link that is not valid, without a request', async () => {
        route.params = { org: 'o', ds: 'd', encodedPath: '%%%garbage' };
        const v = useViewerEntry({ title: 'Map' });
        expect(await v.entryLoaded).toBe(false);
        expect(v.error.value).toBe('This link is not valid: the file path in the address cannot be read.');
        expect(loadErrorKind(v.loadError.value)).toBe(LoadErrorKind.INVALID_LINK);
        expect(dataset.listOne).not.toHaveBeenCalled();
    });

    it('loads the dataset root, named as the dataset and with no file selected, for a viewer that shows folders; for another one the link is not valid', async () => {
        route.params = { org: 'o', ds: 'd', encodedPath: b64encode('/') };
        dataset.info.mockResolvedValue([{ path: '', properties: { meta: { name: { data: 'Quarry' } }, permissions: { canRead: true, canWrite: true } } }]);
        const folders = useViewerEntry({ title: '3D Viewer', acceptsRoot: true });
        expect(await folders.entryLoaded).toBe(true);
        expect(folders.entry.value).toEqual({ path: '', type: ddb.entry.type.DIRECTORY, label: 'Quarry' });
        expect(folders.permissions.value.canWrite).toBe(true);
        expect(dataset.listOne).not.toHaveBeenCalled();
        expect(setSelectedFiles).toHaveBeenCalledWith([]);
        expect(setTitle).toHaveBeenCalledWith('Quarry - 3D Viewer');

        const files = useViewerEntry({ title: 'Map' });
        expect(await files.entryLoaded).toBe(false);
        expect(loadErrorKind(files.loadError.value)).toBe(LoadErrorKind.INVALID_LINK);
    });

    it('a viewer that shows folders still reports an address that names nothing, and the root of a dataset that is not there', async () => {
        route.params = { org: 'o', ds: 'd', encodedPath: '%%%garbage' };
        const cut = useViewerEntry({ title: '3D Viewer', acceptsRoot: true });
        expect(await cut.entryLoaded).toBe(false);
        expect(loadErrorKind(cut.loadError.value)).toBe(LoadErrorKind.INVALID_LINK);

        route.params = { org: 'o', ds: 'd', encodedPath: b64encode('/') };
        dataset.info.mockRejectedValue(new ApiError('nf', 404));
        const gone = useViewerEntry({ title: '3D Viewer', acceptsRoot: true });
        expect(await gone.entryLoaded).toBe(false);
        expect(loadErrorKind(gone.loadError.value)).toBe(LoadErrorKind.NOT_FOUND);
    });

    it('reports a file that is not in the dataset as an error, of the not found state', async () => {
        dataset.listOne.mockRejectedValue(new Error('Cannot find: f/a.tif.'));
        const v = useViewerEntry({ title: 'Map' });
        expect(await v.entryLoaded).toBe(false);
        expect(v.error.value).toBe('Cannot find: f/a.tif.');
        expect(loadErrorKind(v.loadError.value)).toBe(LoadErrorKind.NOT_FOUND);
        expect(v.entry.value).toBeNull();
    });

    it.each([[401, 'sign-in'], [403, 'no-access'], [404, 'not-found']])('keeps the error of a %i for its page state', async (status, kind) => {
        dataset.listOne.mockRejectedValue(new ApiError('refused', status));
        const v = useViewerEntry({ title: 'Map' });
        expect(await v.entryLoaded).toBe(false);
        expect(loadErrorKind(v.loadError.value)).toBe(kind);
    });

    it('has no load error for a file that loaded', async () => {
        const v = useViewerEntry({ title: 'Map' });
        expect(await v.entryLoaded).toBe(true);
        expect(v.loadError.value).toBeNull();
    });

    it('rejects a file of another type', async () => {
        const v = useViewerEntry({ types: [ddb.entry.type.MODEL], typeLabel: 'a 3D model', title: 'Model' });
        expect(await v.entryLoaded).toBe(false);
        expect(v.error.value).toBe('f/a.tif cannot be opened as a 3D model');
    });

    it('rejects a file its accepts test refuses, with the same message', async () => {
        const accepts = vi.fn(() => false);
        const v = useViewerEntry({ accepts, typeLabel: 'a map', title: 'Map' });
        expect(await v.entryLoaded).toBe(false);
        expect(accepts).toHaveBeenCalledWith(entryOf('f/a.tif'));
        expect(v.error.value).toBe('f/a.tif cannot be opened as a map');
        expect(v.entry.value).toBeNull();
    });
});

describe('useViewerEntry with a path of its own', () => {
    it.each([
        ['a string', () => 'x/b.tif'],
        ['a getter', () => () => 'x/b.tif'],
        ['an async getter', () => async () => 'x/b.tif'],
        ['a ref', () => ref('x/b.tif')],
        ['a promise', () => Promise.resolve('x/b.tif')]
    ])('loads the file of %s, not the one of the route', async (_, make) => {
        const v = useViewerEntry({ path: make(), title: 'Map' });
        expect(await v.entryLoaded).toBe(true);
        expect(dataset.listOne).toHaveBeenCalledWith('x/b.tif');
        expect(v.entry.value.path).toBe('x/b.tif');
    });

    it('works on a route that names no file', async () => {
        route.params = { org: 'o', ds: 'd', uid: 'v_1' };
        const v = useViewerEntry({ path: () => 'x/b.tif', title: 'Map' });
        expect(await v.entryLoaded).toBe(true);
        expect(v.error.value).toBe('');
    });

    it('makes no request and sets no error when the path turns out to be empty', async () => {
        const v = useViewerEntry({ path: () => Promise.resolve(null), title: null });
        expect(await v.entryLoaded).toBe(false);
        expect(v.error.value).toBe('');
        expect(v.loading.value).toBe(false);
        expect(dataset.listOne).not.toHaveBeenCalled();
        expect(dataset.info).not.toHaveBeenCalled();
    });

    it('reports a path that fails to resolve as the error', async () => {
        const v = useViewerEntry({ path: () => Promise.reject(new Error('no list')), title: null });
        expect(await v.entryLoaded).toBe(false);
        expect(v.error.value).toBe('no list');
    });
});

describe('useViewerEntry allowMissing', () => {
    it('loads a missing file as no entry, with the permissions and without a selection or title', async () => {
        dataset.listOne.mockRejectedValue(new Error('Cannot find: f/a.tif.'));
        const v = useViewerEntry({ allowMissing: true, title: 'Map' });
        expect(await v.entryLoaded).toBe(true);
        expect(v.error.value).toBe('');
        expect(v.entry.value).toBeNull();
        expect(v.dataset.value).toBe(dataset);
        expect(v.permissions.value.canWrite).toBe(true);
        expect(setSelectedFiles).not.toHaveBeenCalled();
        expect(setTitle).not.toHaveBeenCalled();
    });

    it('treats a 404 as missing too', async () => {
        dataset.listOne.mockRejectedValue(new ApiError('nf', 404));
        const v = useViewerEntry({ allowMissing: true, title: 'Map' });
        expect(await v.entryLoaded).toBe(true);
        expect(v.entry.value).toBeNull();
    });

    it('still reports a failure that does not say the file is missing', async () => {
        dataset.listOne.mockRejectedValue(new ApiError('Network error', 0));
        const v = useViewerEntry({ allowMissing: true, title: 'Map' });
        expect(await v.entryLoaded).toBe(false);
        expect(v.error.value).toBe('Network error');
    });

    it('does not apply to a viewer that does not ask for it', async () => {
        dataset.listOne.mockRejectedValue(new ApiError('nf', 404));
        const v = useViewerEntry({ title: 'Map' });
        expect(await v.entryLoaded).toBe(false);
        expect(v.error.value).toBe('nf');
    });
});

describe('useViewerEntry title', () => {
    it('leaves the page title alone with title null', async () => {
        const v = useViewerEntry({ title: null });
        expect(await v.entryLoaded).toBe(true);
        expect(v.entry.value.path).toBe('f/a.tif');
        expect(setTitle).not.toHaveBeenCalled();
    });
});

describe('useViewerEntry of a dataset with a remembered share link', () => {
    let router;
    beforeEach(() => {
        router = { currentRoute: { value: { name: 'MapViewer' } }, replace: vi.fn(async () => undefined), afterEach: () => () => {} };
        bindLinkRouter(router);
        rememberToken({ org: 'o', ds: 'd' }, 'tok');
        window.history.replaceState(null, '', '/r/o/d/view/x/map');
    });

    it('goes to the link when the root entry is refused (a renamed dataset too), with no page state and no other request', async () => {
        dataset.info.mockRejectedValue(new ApiError('Not found', 404));
        const v = useViewerEntry({ title: 'Map' });
        expect(await v.entryLoaded).toBe(false);
        expect(router.replace).toHaveBeenCalledWith('/s/tok/view/x/map');
        expect([v.loadError.value, v.error.value, v.loading.value]).toEqual([null, '', true]);
        expect(dataset.listOne).not.toHaveBeenCalled();
    });

    it('reads the root entry once, then loads the file', async () => {
        const v = useViewerEntry({ title: 'Map' });
        expect(await v.entryLoaded).toBe(true);
        expect(dataset.info).toHaveBeenCalledOnce();
        expect(dataset.info.mock.invocationCallOrder[0]).toBeLessThan(dataset.listOne.mock.invocationCallOrder[0]);
    });

    it('has the root entry in the session before it asks for the file, so a file that does not come leaves no wait', async () => {
        dataset.listOne.mockImplementation(async () => {
            expect(session.rootEntry).not.toBeNull();
            throw new ApiError('No answer', 0);
        });
        const v = useViewerEntry({ title: 'Map' });
        expect(session.wait).not.toBeNull();
        expect(await v.entryLoaded).toBe(false);
        expect(v.error.value).toBe('No answer');
        expect(session.wait).toBeNull();
    });
});
