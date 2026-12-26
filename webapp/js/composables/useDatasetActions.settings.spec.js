/**
 * The Settings window of the dataset page and what it asks of the page: a README that
 * the window creates opens in the text editor of the page, not in a new browser tab; the README of the dataset opens from
 * the window in its viewer or in the editor; a new URL slug takes the page to it; the cover is announced with its file name
 * and joins the list.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ref } from 'vue';

const h_ = vi.hoisted(() => ({ candidates: ['thumbnail.webp', 'cover.jpg'], uploads: [] }));
const notify = { success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
vi.mock('@/composables/useNotify', () => ({ useNotify: () => notify }));
vi.mock('@/libs/api/sharedRegistry', () => ({
    default: { features: { value: () => h_.candidates, get: () => false }, isLoggedIn: () => true }
}));
vi.mock('@/stores/uploads', () => ({ useUploadsStore: () => ({ uploads: h_.uploads }) }));
vi.mock('@/features/dataset/dialogs/SettingsDialog.vue', () => ({ default: { name: 'SettingsDialog' } }));
vi.mock('@/features/dataset/ShareEmbed.vue', () => ({ default: {} }));

const { useDatasetActions } = await import('./useDatasetActions');
const { permissionsOfLevel } = await import('@/libs/datasetPermissions');

const README = { path: 'README.md', type: 8, size: 1 };
let dialogs, listing, openItem, rootChanged, dataset, busy;

function setup(extra = {}, level = 1) {
    const settingsDialog = { close: vi.fn() };
    dialogs = { open: vi.fn(component => (component.name === 'SettingsDialog' ? settingsDialog : Promise.resolve('confirm'))) };
    listing = { uploaded: vi.fn(), addEntry: vi.fn().mockResolvedValue(), removed: vi.fn(), files: ref([]), currentPath: ref('sub') };
    openItem = vi.fn();
    rootChanged = vi.fn();
    busy = ref(false);
    dataset = {
        org: 'acme', ds: 'site', remoteUri: p => `ddb://h/acme/site/${p}`, listOne: vi.fn().mockResolvedValue(README),
        list: vi.fn().mockResolvedValue([]), deleteObjs: vi.fn().mockResolvedValue({}), uploadObj: vi.fn().mockResolvedValue({}),
        getShareLinks: vi.fn().mockResolvedValue([]),
        thumbUrl: () => '/thumb', registry: { fetchRaw: vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['x'], { type: 'image/webp' }) }) },
        ...extra
    };
    const actions = useDatasetActions({ dataset, listing, dialogs, busy, permissions: ref(permissionsOfLevel(level)), route: { org: 'acme', ds: 'site' }, openItem, refresh: vi.fn(), rootChanged });
    actions.settings();
    const props = dialogs.open.mock.calls[0][1];
    return { actions, settingsDialog, props: typeof props === 'function' ? props() : props };
}

/** The call that opened the text editor (a lazy component: told by its props) */
const editorCall = () => dialogs.open.mock.calls.find(call => call[1] && typeof call[1] === 'object' && call[1].entry && 'readonly' in call[1]);

beforeEach(() => { vi.clearAllMocks(); h_.uploads = []; });
afterEach(() => vi.unstubAllGlobals());

describe('The Settings window of the page', () => {
    it('gets the permissions of the dataset, which decide whether it can be edited', () => {
        const { props } = setup();
        expect(props.permissions).toEqual(permissionsOfLevel(1));
    });
});

describe('Add Readme from the Settings window', () => {
    it('opens README.md in the text editor of the page, from a subfolder too, and never in a new tab', () => {
        const open = vi.fn();
        vi.stubGlobal('open', open);
        const { settingsDialog, props } = setup();

        props.onAddMarkdown('README.md', README);

        expect(listing.uploaded).toHaveBeenCalledWith([README]);
        expect(settingsDialog.close).toHaveBeenCalled();
        const editor = editorCall();
        expect(editor[1]).toMatchObject({ entry: README, readonly: false });
        expect(openItem).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
    });
});

describe('the README of the dataset from the Settings window', () => {
    it('Open shows the file in its viewer, as a double click does', async () => {
        const { settingsDialog, props } = setup();

        await props.onOpenReadme('README.md');

        expect(dataset.listOne).toHaveBeenCalledWith('README.md');
        expect(settingsDialog.close).toHaveBeenCalled();
        expect(openItem).toHaveBeenCalledWith({ label: 'README.md', entry: README, path: 'ddb://h/acme/site/README.md' });
    });

    it('Edit opens the text editor on the file', async () => {
        const { props } = setup();

        await props.onEditReadme('README.md');

        const editor = editorCall();
        expect(editor[1].entry).toBe(README);
        expect(openItem).not.toHaveBeenCalled();
    });

    it('says when the file cannot be found, and keeps the window', async () => {
        const { settingsDialog, props } = setup();
        dataset.listOne.mockRejectedValue(new Error('gone'));

        await props.onEditReadme('README.md');

        expect(settingsDialog.close).not.toHaveBeenCalled();
        expect(dialogs.open.mock.calls.at(-1)[1]).toMatchObject({ title: 'Readme', message: 'gone' });
    });

    it('a saved setting makes the page read the dataset again', () => {
        const { props } = setup();
        props.onChanged();
        expect(rootChanged).toHaveBeenCalledTimes(1);
    });

    it('a new slug takes the page to the new address, at the folder that is on show', () => {
        const location = { href: '' };
        vi.stubGlobal('location', location);
        const { props } = setup();

        props.onSlugRenamed('new-site');

        expect(location.href).toBe('/r/acme/new-site/files/sub');
        expect(busy.value).toBe(true);
    });

    it('a new slug takes the page to the root of the new address when the root is on show', () => {
        const location = { href: '' };
        vi.stubGlobal('location', location);
        const { props } = setup();
        listing.currentPath.value = '';

        props.onSlugRenamed('new-site');

        expect(location.href).toBe('/r/acme/new-site');
    });

    it('a new slug keeps a folder whose name needs encoding', () => {
        const location = { href: '' };
        vi.stubGlobal('location', location);
        const { props } = setup();
        listing.currentPath.value = 'a#b/c?d/100%';

        props.onSlugRenamed('new-site');

        expect(location.href).toBe('/r/acme/new-site/files/a%23b/c%3Fd/100%25');
    });
});

describe('a new visibility, asked on Save in the Settings window', () => {
    it('asks the question of the header: the dataset, the old and the new visibility, and what it means', async () => {
        const { props } = setup();
        dialogs.open.mockClear();
        const answer = props.confirmVisibilityChange('Brighton', 1, 2);
        // The share links are read first
        await vi.waitFor(() => expect(dialogs.open).toHaveBeenCalled());
        const question = dialogs.open.mock.calls.at(-1)[1];
        expect(question.title).toBe('Make the dataset Public?');
        expect(question.message).toContain('<strong>Brighton</strong> from Unlisted to Public.');
        expect(question.confirmText).toBe('Make Public');
        expect(await answer).toBe(true);
    });
});

describe('a new URL slug, asked on Save in the Settings window', () => {
    const upload = (ds, left, org = 'acme') => ({ key: `${org}/${ds}`, org, ds, left });

    it('always asks, naming the old and the new address, and goes on when the user agrees', async () => {
        const { props } = setup();
        dialogs.open.mockClear();

        expect(await props.confirmSlugChange('site', 'pier')).toBe(true);

        const question = dialogs.open.mock.calls.at(-1)[1];
        expect(question.title).toBe('Change URL');
        expect(question.message).toBe('<p>The dataset moves from <code>/r/acme/site</code> to <code>/r/acme/pier</code>.</p>'
            + '<p>Links to the old address will stop working.</p>');
        expect(question.warningMessage).toBeUndefined();
        expect(question.confirmText).toBe('Change URL and save');
        expect(question.confirmButtonClass).toBe('danger');
    });

    it('says that the uploads of this dataset stop, counting only theirs', async () => {
        h_.uploads = [upload('site', 2), upload('site', 1), upload('other', 5), upload('site', 4, 'another-org')];
        const { props } = setup();

        expect(await props.confirmSlugChange('site', 'pier')).toBe(true);

        const question = dialogs.open.mock.calls.at(-1)[1];
        expect(question.warningTitle).toBe('3 files of this dataset are still uploading');
        expect(question.warningMessage).toBe('Changing the URL stops the upload: the files that are not yet in the dataset will not be added.');
        expect(question.confirmText).toBe('Stop uploads and change URL');
    });

    it('does not rename when the user declines', async () => {
        const { props } = setup();
        dialogs.open.mockImplementation(() => Promise.resolve('cancel'));

        expect(await props.confirmSlugChange('site', 'pier')).toBe(false);
    });
});

describe('closing the Settings window with changes that are not saved', () => {
    it('asks, with Keep editing as the safe answer, and discards on Discard', async () => {
        const { props } = setup();
        dialogs.open.mockClear();

        expect(await props.confirmDiscard()).toBe(true);

        const question = dialogs.open.mock.calls.at(-1)[1];
        expect(question).toMatchObject({ title: 'Unsaved changes', confirmText: 'Discard', cancelText: 'Keep editing', confirmButtonClass: 'danger' });
    });

    it('keeps the changes when the user says no', async () => {
        const { props } = setup();
        dialogs.open.mockImplementation(() => Promise.resolve('cancel'));

        expect(await props.confirmDiscard()).toBe(false);
    });
});

describe('Set as Dataset Thumbnail', () => {
    it('names the file in the toast, and the file joins the list', async () => {
        const { actions } = setup();

        await actions.setAsCover({ entry: { path: 'odm_orthophoto.tif' } });

        expect(dataset.uploadObj).toHaveBeenCalledWith('thumbnail.webp', expect.any(File), { overwrite: true });
        expect(listing.addEntry).toHaveBeenCalledWith('thumbnail.webp');
        expect(notify.success).toHaveBeenCalledWith('Saved as thumbnail.webp in the dataset root', { summary: 'Cover Set' });
        expect(rootChanged).toHaveBeenCalled();
    });

    it('a cover that is replaced leaves the list and the tree: the new one is written over its own name, the others are deleted after it', async () => {
        const { actions } = setup({}, 2);
        dataset.list.mockResolvedValue([{ path: 'thumbnail.webp' }, { path: 'cover.jpg' }, { path: 'other.jpg' }]);

        await actions.setAsCover({ entry: { path: 'odm_orthophoto.tif' } });

        expect(dataset.uploadObj).toHaveBeenCalledWith('thumbnail.webp', expect.any(File), { overwrite: true });
        expect(dataset.deleteObjs).toHaveBeenCalledWith(['cover.jpg']);
        expect(dataset.uploadObj.mock.invocationCallOrder[0]).toBeLessThan(dataset.deleteObjs.mock.invocationCallOrder[0]);
        expect(listing.removed).toHaveBeenCalledWith(['cover.jpg']);
        expect(listing.addEntry).toHaveBeenCalledWith('thumbnail.webp');
    });
});

describe('Set as Dataset Thumbnail without delete access', () => {
    it('replaces the cover in place, deleting nothing, at Read/Write', async () => {
        const { actions } = setup({}, 1);
        dataset.list.mockResolvedValue([{ path: 'thumbnail.webp' }]);

        await actions.setAsCover({ entry: { path: 'odm_orthophoto.tif' } });

        expect(dataset.uploadObj).toHaveBeenCalledWith('thumbnail.webp', expect.any(File), { overwrite: true });
        expect(dataset.deleteObjs).not.toHaveBeenCalled();
        expect(listing.addEntry).toHaveBeenCalledWith('thumbnail.webp');
    });

    it('says why, before it asks or changes anything, when the cover has another type and the user may not delete', async () => {
        const { actions } = setup({}, 1);
        dataset.list.mockResolvedValue([{ path: 'cover.jpg' }]);

        await actions.setAsCover({ entry: { path: 'odm_orthophoto.tif' } });

        expect(notify.warn).toHaveBeenCalledWith(expect.stringMatching(/cover\.jpg: an image of another type.*delete access/), { summary: 'Set as Dataset Cover' });
        expect(dataset.uploadObj).not.toHaveBeenCalled();
        expect(dataset.deleteObjs).not.toHaveBeenCalled();
        // Only the Settings window of the dialogs mock was opened: no question was asked
        expect(dialogs.open.mock.calls.filter(c => c[0] && c[0].name !== 'SettingsDialog')).toEqual([]);
    });
});

describe('The text editor opens read-only without the right to edit', () => {
    it.each([[0, true], [1, false], [2, false], [3, false]])('at level %i read-only is %s', (level, readonly) => {
        const { actions } = setup({}, level);
        actions.editText({ path: 'notes.txt', type: 8, size: 1 });
        expect(editorCall()[1].readonly).toBe(readonly);
    });
});

describe('The thumbnail buttons of the Settings window', () => {
    it('a cover written joins the list, the cover files it replaced leave it', async () => {
        const { props } = setup();

        props.onFileSaved('thumbnail.jpg');
        props.onFilesRemoved(['cover.webp']);

        expect(listing.addEntry).toHaveBeenCalledWith('thumbnail.jpg');
        expect(listing.removed).toHaveBeenCalledWith(['cover.webp']);
    });
});

describe('Rescan from the Settings window', () => {
    it('submits the rescan task, has the store of the app follow it so the page turns busy, and says when the page opens again', async () => {
        const { default: taskMonitor } = await import('@/libs/tasks/taskMonitor');
        const track = vi.spyOn(taskMonitor, 'trackBusy').mockImplementation(() => {});
        const submitTask = vi.fn().mockResolvedValue({ taskId: 'r1' });
        const { settingsDialog, props } = setup({ submitTask });

        await props.onRescanRequested();

        expect(settingsDialog.close).toHaveBeenCalled();
        expect(submitTask).toHaveBeenCalledWith('rescan-index', { params: { stopOnError: false }, force: true });
        expect(track).toHaveBeenCalledWith(dataset, 'r1', 'rescanning');
        expect(notify.info).toHaveBeenCalledWith('The dataset opens again when the rescan ends.', expect.objectContaining({ summary: 'Rescan Started' }));
        track.mockRestore();
    });
});
