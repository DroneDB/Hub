/**
 * UploadPage: a form for the organization, the name and the visibility (Private by
 * default) before the upload starts; Cancel, and leaving the page, roll the share batch back so that no half-filled
 * dataset stays; after the commit the router opens the dataset.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { ApiError } from '@/libs/ddb/apiError';

const mocks = vi.hoisted(() => ({
    reg: {
        url: 'http://reg.test',
        getUsername: vi.fn(() => 'alice'),
        getAuthToken: vi.fn(() => 'jwt'),
        orgs: { getOrganizations: vi.fn() },
        share: {
            init: vi.fn(),
            uploadUrl: vi.fn(token => `http://reg.test/share/upload/${token}`),
            infoUrl: vi.fn(token => `http://reg.test/share/info/${token}`),
            commit: vi.fn(),
            rollback: vi.fn()
        }
    },
    notify: { success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    dropped: { files: [] },
    // The requests never end: the file stays in flight until the page cancels it
    send: vi.fn(() => new Promise(() => {}))
}));

vi.mock('@/libs/api/sharedRegistry', () => ({ default: mocks.reg }));
vi.mock('@/libs/notify', () => ({ notify: mocks.notify }));
vi.mock('@/libs/dragDropUtils', () => ({ getFilesFromDrop: vi.fn(async () => mocks.dropped.files) }));
vi.mock('@/libs/upload/uploadRequests', () => ({ createUploadRequests: vi.fn(() => ({ send: mocks.send })) }));

const { default: UploadPage } = await import('./UploadPage.vue');

const org = (slug, name, canWrite) => ({ org: { slug, name, permissions: { canWrite, isMember: true } } });
const file = (name, size = 10, extra = {}) => Object.assign(new File(['x'.repeat(size)], name), extra);

let wrapper;
let router;

function mountPage() {
    router = { push: vi.fn() };
    wrapper = mount(UploadPage, { global: { plugins: [PrimeVue], mocks: { $router: router } } });
    return wrapper;
}

async function drop(files) {
    mocks.dropped.files = files;
    await wrapper.find('.droparea').trigger('drop');
    await flushPromises();
}

beforeEach(() => {
    vi.clearAllMocks();
    mocks.send.mockImplementation(() => new Promise(() => {}));
    mocks.reg.orgs.getOrganizations.mockResolvedValue([
        org('alice', 'alice', true), org('survey-team', 'Survey Team', false), org('drone-lab', 'Drone Lab', true)
    ]);
    mocks.reg.share.init.mockResolvedValue({ token: 'tok-1' });
    mocks.reg.share.rollback.mockResolvedValue(true);
    mocks.reg.share.commit.mockResolvedValue({ url: '/r/alice/brighton', tag: { organizationSlug: 'alice', datasetSlug: 'brighton' } });
});

afterEach(() => {
    wrapper?.unmount();
    document.body.innerHTML = '';
});

async function started(files = [file('DJI_0025.JPG')]) {
    mountPage();
    await flushPromises();
    await drop(files);
    await wrapper.find('form').trigger('submit');
    await flushPromises();
}

describe('UploadPage form', () => {
    it('lists only the organizations the user may write, and starts on the personal one', async () => {
        mountPage();
        await flushPromises();

        // The Public organization that the user can only read (Survey Team) is not a destination
        expect(wrapper.vm.organizations.map(org => org.slug)).toEqual(['alice', 'drone-lab']);
        expect(wrapper.vm.orgSlug).toBe('alice');
    });

    it('shows the logo of the chosen organization in the picker', async () => {
        mocks.reg.orgs.getOrganizations.mockResolvedValue([
            { org: { slug: 'alice', name: 'alice', permissions: { canWrite: true, isMember: true }, logoUrl: '/orgs/alice/logo?v=1' } },
            org('drone-lab', 'Drone Lab', true)
        ]);
        mountPage();
        await flushPromises();
        const box = wrapper.find('#upload-org').element.closest('.p-select');
        expect(box.querySelector('.p-select-label img').getAttribute('src')).toBe('/orgs/alice/logo?v=1');
        expect(box.querySelector('.p-select-label').textContent).toContain('alice');
    });

    it('says so when the user may write no organization', async () => {
        mocks.reg.orgs.getOrganizations.mockResolvedValue([org('survey-team', 'Survey Team', false)]);
        mountPage();
        await flushPromises();

        expect(wrapper.text()).toContain('you have no organization where you can add datasets');
        expect(wrapper.find('button[type="submit"]').attributes('disabled')).toBeDefined();
    });

    it('starts as Private and offers Private, Unlisted and Public', async () => {
        mountPage();
        await flushPromises();

        expect(wrapper.vm.visibility).toBe(0);
        expect(wrapper.vm.visibilityOptions.map(o => o.label)).toEqual(['Private', 'Unlisted', 'Public']);
    });

    it('toggles the class of the drop zone on dragenter and dragleave', async () => {
        mountPage();
        await flushPromises();
        const zone = wrapper.find('.droparea');
        expect(zone.classes()).not.toContain('dragging');

        await zone.trigger('dragenter');
        expect(zone.classes()).toContain('dragging');

        await zone.trigger('dragleave');
        expect(zone.classes()).not.toContain('dragging');
    });

    it('keeps the highlight while the drag moves across children (enter, enter, leave)', async () => {
        mountPage();
        await flushPromises();
        const zone = wrapper.find('.droparea');

        await zone.trigger('dragenter');
        await zone.trigger('dragenter');
        await zone.trigger('dragleave');
        expect(zone.classes()).toContain('dragging');

        await zone.trigger('dragleave');
        expect(zone.classes()).not.toContain('dragging');
    });

    it('names the dataset after the first file, or the folder that holds it, until the user types a name', async () => {
        mountPage();
        await flushPromises();

        await drop([file('DJI_0025.JPG')]);
        expect(wrapper.find('#upload-dataset-name').element.value).toBe('DJI_0025');

        await wrapper.find('button[type="button"][class*="p-button-link"]').trigger('click');
        await drop([file('a.jpg', 10, { fullPath: 'Brighton Beach/day 1/a.jpg' })]);
        expect(wrapper.find('#upload-dataset-name').element.value).toBe('Brighton Beach');

        await wrapper.find('#upload-dataset-name').setValue('My survey');
        await wrapper.find('button[type="button"][class*="p-button-link"]').trigger('click');
        await drop([file('other.jpg')]);
        expect(wrapper.find('#upload-dataset-name').element.value).toBe('My survey');
    });

    it('does not start without a file', async () => {
        mountPage();
        await flushPromises();

        await wrapper.find('form').trigger('submit');

        expect(mocks.reg.share.init).not.toHaveBeenCalled();
    });
});

describe('UploadPage init', () => {
    it('sends the organization, the name and the visibility (Private by default) to share.init', async () => {
        await started([file('DJI_0025.JPG')]);

        expect(mocks.reg.share.init).toHaveBeenCalledTimes(1);
        expect(mocks.reg.share.init).toHaveBeenCalledWith({ orgSlug: 'alice', datasetName: 'DJI_0025', visibility: 0 });
    });

    it('sends what the user chose', async () => {
        mountPage();
        await flushPromises();
        await drop([file('a.txt')]);
        await wrapper.find('#upload-dataset-name').setValue('  Roof survey  ');
        wrapper.vm.orgSlug = 'drone-lab';
        wrapper.vm.visibility = 2;
        await wrapper.find('form').trigger('submit');
        await flushPromises();

        expect(mocks.reg.share.init).toHaveBeenCalledWith({ orgSlug: 'drone-lab', datasetName: 'Roof survey', visibility: 2 });
    });

    it('sends each file to the batch with its path (the structure of a dropped folder is kept)', async () => {
        await started([file('a.jpg', 10, { fullPath: 'Field/a.jpg' }), file('b.txt')]);

        expect(mocks.send).toHaveBeenCalled();
        const job = mocks.send.mock.calls[0][0];
        expect(job.items[0].path).toBe('Field/a.jpg');
    });

    it('shows a refused name at the Dataset name field, from errors.datasetName, not as a message', async () => {
        mocks.reg.share.init.mockRejectedValue(new ApiError('One or more validation errors occurred.', 400,
            { errors: { datasetName: ['Use at least one Latin letter (a–z) or digit'] } }));
        await started([file('a.jpg')]);

        const error = wrapper.find('#upload-dataset-name-error');
        expect(error.text()).toBe('Use at least one Latin letter (a–z) or digit');
        expect(wrapper.find('#upload-dataset-name').attributes('aria-describedby')).toBe('upload-dataset-name-error');
        expect(wrapper.find('.error-msg').exists()).toBe(false);
        expect(mocks.notify.error).not.toHaveBeenCalled();
        // Still the form: nothing started
        expect(wrapper.find('form').exists()).toBe(true);
        expect(mocks.send).not.toHaveBeenCalled();
    });

    it('checks the Latin letter rule before the request', async () => {
        mountPage();
        await flushPromises();
        await drop([file('a.jpg')]);
        await wrapper.find('#upload-dataset-name').setValue('!!!');
        await wrapper.find('form').trigger('submit');
        await flushPromises();

        expect(wrapper.find('#upload-dataset-name-error').text()).toBe('Use at least one Latin letter (a–z) or digit');
        expect(mocks.reg.share.init).not.toHaveBeenCalled();
    });

    it('shows another failure as a message', async () => {
        mocks.reg.share.init.mockRejectedValue(new ApiError('Server Error', 500));
        await started([file('a.jpg')]);

        expect(wrapper.find('.error-msg').text()).toContain('Cannot initialize upload: Server Error');
    });
});

// The question of Cancel is a dialog of the page: its buttons are in the document
const question = () => document.querySelector('#confirmDialog');
async function answer(button) {
    question().querySelector(button).click();
    await flushPromises();
}
async function clickCancel() {
    await wrapper.find('button[class*="p-button-danger"]').trigger('click');
    await flushPromises();
}

describe('UploadPage cancel', () => {
    // The requests of the files in flight end when the test says so: "Stop upload" waits for them, they are not aborted
    let open;
    beforeEach(() => {
        open = [];
        mocks.send.mockImplementation(job => new Promise(resolve => {
            open.push(() => resolve(job.items.map(item => ({ id: item.id, ok: true, entry: { path: item.path } }))));
        }));
    });
    async function stopUpload() {
        await answer('[data-confirm]');
        open.splice(0).forEach(end => end());
        await flushPromises();
    }

    it('rolls the batch back with its token, then says how many files were uploaded and deleted, and shows the form again', async () => {
        await started();
        expect(wrapper.find('form').exists()).toBe(false);

        await clickCancel();
        await stopUpload();

        expect(mocks.reg.share.rollback).toHaveBeenCalledTimes(1);
        expect(mocks.reg.share.rollback).toHaveBeenCalledWith('tok-1');
        expect(mocks.notify.info).toHaveBeenCalledWith('The upload was stopped: the dataset and the 1 file uploaded were deleted.',
            expect.objectContaining({ summary: 'Upload cancelled' }));
        expect(mocks.reg.share.commit).not.toHaveBeenCalled();
        expect(wrapper.vm.uploadToken).toBeNull();
        expect(wrapper.find('form').exists()).toBe(true);
    });

    it('shows that it is stopping while the file in flight finishes, and Stop now aborts it: the batch is rolled back once, with one notice', async () => {
        const aborted = [];
        mocks.send.mockImplementation((job, hooks) => new Promise(resolve => {
            hooks?.signal?.addEventListener('abort', () => { aborted.push(job.items[0].path); resolve([]); });
        }));
        await started();
        expect(wrapper.find('[data-upload-stopping]').exists()).toBe(false);

        await clickCancel();
        await answer('[data-confirm]');

        const stopping = wrapper.find('[data-upload-stopping]');
        expect(stopping.isVisible()).toBe(true);
        expect(stopping.text()).toBe('Stopping… The upload is stopping: it waits for the 1 file being sent to finish.');
        // Cancel became Stop now, which works while the batch is being cancelled
        const stopNow = wrapper.find('[data-stop-now]');
        expect(stopNow.text()).toBe('Stop now');
        expect(stopNow.attributes('disabled')).toBeUndefined();
        expect(wrapper.findAll('button').some(b => b.text() === 'Cancel')).toBe(false);
        expect(mocks.reg.share.rollback).not.toHaveBeenCalled();

        await stopNow.trigger('click');
        await flushPromises();

        expect(aborted).toEqual(['DJI_0025.JPG']);
        expect(question()).toBeNull();
        expect(mocks.reg.share.rollback).toHaveBeenCalledTimes(1);
        expect(mocks.notify.info).toHaveBeenCalledTimes(1);
        expect(mocks.notify.info).toHaveBeenCalledWith('The upload was stopped: the dataset was deleted.', expect.objectContaining({ summary: 'Upload cancelled' }));
        expect(wrapper.find('form').exists()).toBe(true);
    });

    it('says so when the Registry could not discard the batch (it removes it after 24 hours)', async () => {
        mocks.reg.share.rollback.mockRejectedValue(new ApiError('Server Error', 500));
        await started();

        await clickCancel();
        await stopUpload();

        expect(mocks.notify.info).not.toHaveBeenCalled();
        expect(mocks.notify.warn).toHaveBeenCalledWith(expect.stringContaining('24 hours'), { summary: 'Upload cancelled' });
        expect(wrapper.find('form').exists()).toBe(true);
    });

    it('asks before it cancels, and says that nothing is kept: the dataset and the files sent or in flight are deleted', async () => {
        // The three files go in one request, in flight while the question is open: they finish, and are deleted
        await started([file('a.txt'), file('b.txt'), file('c.txt')]);

        await clickCancel();

        expect(question().textContent).toContain('Stop the upload? The dataset and the 3 files already sent are deleted.');
        // Nothing happened yet
        expect(mocks.reg.share.rollback).not.toHaveBeenCalled();
        expect(wrapper.vm.uploadToken).toBe('tok-1');
    });

    it('"Keep uploading" leaves the batch and its upload as they are', async () => {
        await started();

        await clickCancel();
        await answer('[data-cancel]');

        expect(mocks.reg.share.rollback).not.toHaveBeenCalled();
        expect(mocks.notify.info).not.toHaveBeenCalled();
        expect(wrapper.vm.uploadToken).toBe('tok-1');
        expect(wrapper.vm.cancelling).toBe(false);
        expect(question()).toBeNull();
        // It can be asked again
        await clickCancel();
        expect(question()).not.toBeNull();
    });

    it('does not roll back a batch that began its commit while the question was open', async () => {
        await started();

        await clickCancel();
        wrapper.vm.committing = true;
        await answer('[data-confirm]');

        expect(mocks.reg.share.rollback).not.toHaveBeenCalled();
        expect(wrapper.vm.uploadToken).toBe('tok-1');
        // The answer says that the Stop came too late
        expect(mocks.notify.info).toHaveBeenCalledWith('The upload had finished; nothing was cancelled');
        expect(mocks.notify.info).toHaveBeenCalledTimes(1);
    });

    it('says that nothing was cancelled when the commit ended while the question was open', async () => {
        await started();

        await clickCancel();
        wrapper.vm.committed = true;
        await answer('[data-confirm]');

        expect(mocks.reg.share.rollback).not.toHaveBeenCalled();
        expect(mocks.notify.info).toHaveBeenCalledTimes(1);
        expect(mocks.notify.info).toHaveBeenCalledWith('The upload had finished; nothing was cancelled');
    });

    it('rolls the batch back when the page is left while an upload runs', async () => {
        await started();

        wrapper.unmount();
        await flushPromises();

        expect(mocks.reg.share.rollback).toHaveBeenCalledWith('tok-1');
        wrapper = null;
    });

    it('rolls back the batch, and sends nothing, when the page is left while share.init is in flight', async () => {
        let resolveInit;
        mocks.reg.share.init.mockReturnValue(new Promise(resolve => { resolveInit = resolve; }));
        mountPage();
        await flushPromises();
        await drop([file('DJI_0025.JPG')]);
        await wrapper.find('form').trigger('submit');
        await flushPromises();
        expect(mocks.reg.share.init).toHaveBeenCalledTimes(1);

        wrapper.unmount();
        await flushPromises();
        expect(mocks.reg.share.rollback).not.toHaveBeenCalled();

        resolveInit({ token: 'tok-late' });
        await flushPromises();

        expect(mocks.reg.share.rollback).toHaveBeenCalledTimes(1);
        expect(mocks.reg.share.rollback).toHaveBeenCalledWith('tok-late');
        expect(mocks.send).not.toHaveBeenCalled();
        wrapper = null;
    });

    it('does not call the Registry when the page is left before an upload started', async () => {
        mountPage();
        await flushPromises();

        wrapper.unmount();
        await flushPromises();

        expect(mocks.reg.share.rollback).not.toHaveBeenCalled();
        wrapper = null;
    });

    it('does not roll back a batch whose commit is in flight', async () => {
        await started();
        wrapper.vm.committing = true;

        wrapper.unmount();
        await flushPromises();

        expect(mocks.reg.share.rollback).not.toHaveBeenCalled();
        wrapper = null;
    });
});

describe('UploadPage progress', () => {
    const view = () => wrapper.findComponent({ name: 'UploadQueueView' });

    it('lists every file of the batch with its status, in the "All" filter', async () => {
        await started([file('a.txt', 10), file('sub/b.txt', 20, { fullPath: 'sub/b.txt' }), file('c.txt', 30)]);

        expect(view().props('filter')).toBe('all');
        expect(view().props('rows').map(r => [r.name, r.status])).toEqual([
            ['a.txt', 'uploading'], ['sub/b.txt', 'uploading'], ['c.txt', 'uploading']
        ]);
    });

    it('shows "x of y files" and a whole-number percentage of the bytes sent', async () => {
        await started([file('a.txt', 10), file('b.txt', 10), file('c.txt', 10)]);
        const state = wrapper.vm.queue.state.value;
        wrapper.vm.queue.state.value = { ...state, bytesSent: 12.3456, totalBytes: 30, counts: { ...state.counts, done: 1 } };
        await flushPromises();

        const footer = view().text();
        expect(footer).toContain('1 of 3 files');
        expect(footer).toContain('41%');
        expect(footer).not.toMatch(/\d\.\d+%/);
    });

    it('says "1 of 1 file" for a single file', async () => {
        await started([file('only.txt', 10)]);
        const state = wrapper.vm.queue.state.value;
        wrapper.vm.queue.state.value = { ...state, counts: { ...state.counts, done: 0 } };
        await flushPromises();

        expect(view().text()).toContain('0 of 1 file');
    });

    it('opens the Errors filter when a file failed, and Retry failed goes back to all', async () => {
        await started();

        await wrapper.vm.onIdle({ items: [{ status: 'error', name: 'a.jpg', errorMessage: 'boom' }] });
        await flushPromises();
        expect(view().props('filter')).toBe('error');

        wrapper.vm.retryFailed();
        await flushPromises();
        expect(view().props('filter')).toBe('all');
    });
});

describe('UploadPage commit', () => {
    it('opens the dataset with the router (not location.href) and says so', async () => {
        await started();
        const hrefBefore = location.href;

        await wrapper.vm.onIdle({ items: [{ status: 'done', name: 'DJI_0025.JPG' }] });
        await flushPromises();

        expect(mocks.reg.share.commit).toHaveBeenCalledWith('tok-1');
        expect(router.push).toHaveBeenCalledWith({ path: '/r/alice/brighton' });
        expect(mocks.notify.success).toHaveBeenCalledTimes(1);
        expect(mocks.notify.success.mock.calls[0][1]).toEqual({ summary: 'Upload complete' });
        expect(location.href).toBe(hrefBefore);
    });

    it('does not commit while a cancel is rolling the batch back', async () => {
        await started();
        wrapper.vm.cancelling = true;

        await wrapper.vm.onIdle({ items: [{ status: 'done', name: 'a' }] });

        expect(mocks.reg.share.commit).not.toHaveBeenCalled();
    });

    it('does not commit by itself when a file failed: it shows why, and the failed file in the Errors filter', async () => {
        await started();

        await wrapper.vm.onIdle({ items: [{ status: 'error', name: 'a.jpg', errorMessage: 'boom' }] });
        await flushPromises();

        expect(mocks.reg.share.commit).not.toHaveBeenCalled();
        expect(wrapper.find('.error-msg').text()).toContain('Failed to upload a.jpg: boom');
    });
});

// A real queue over a server that answers per file
const buttonOf = label => wrapper.findAll('button').find(b => b.text().includes(label));
// Started, with the answers of the server rendered
async function run(files) {
    await started(files);
    await flushPromises();
}
const answers = refused => mocks.send.mockImplementation(async job => job.items.map(i => (refused.includes(i.path)
    ? { id: i.id, ok: false, status: 400, error: 'Extension .py is not allowed', noRetry: true }
    : { id: i.id, ok: true, entry: { path: i.path } })));

describe('UploadPage with a file the Registry refuses for good (blocked extension)', () => {
    beforeEach(() => { answers(['run.py']); });

    it('offers to finish without the failed file, and no "Retry failed" that would send nothing', async () => {
        await run([file('a.jpg'), file('b.jpg'), file('run.py')]);

        expect(mocks.reg.share.commit).not.toHaveBeenCalled();
        expect(buttonOf('Finish without the 1 failed file')).toBeDefined();
        expect(buttonOf('Retry failed')).toBeUndefined();
        expect(buttonOf('Cancel')).toBeDefined();
    });

    it('finishing commits the batch with the files that went through and rolls nothing back', async () => {
        await run([file('a.jpg'), file('b.jpg'), file('run.py')]);

        await buttonOf('Finish without the 1 failed file').trigger('click');
        await flushPromises();
        // Asks first, and says what the dataset gets
        expect(question().textContent).toContain('The 2 files uploaded are added to the dataset. The 1 failed file is left out.');
        expect(mocks.reg.share.commit).not.toHaveBeenCalled();
        await answer('[data-confirm]');

        expect(mocks.reg.share.commit).toHaveBeenCalledTimes(1);
        expect(mocks.reg.share.commit).toHaveBeenCalledWith('tok-1');
        expect(mocks.reg.share.rollback).not.toHaveBeenCalled();
        expect(router.push).toHaveBeenCalledWith({ path: '/r/alice/brighton' });
        // The notice counts what the dataset got, not what was dropped
        expect(mocks.notify.success.mock.calls[0][0]).toContain('2 files uploaded');
    });

    it('"Keep the upload open" commits nothing', async () => {
        await run([file('a.jpg'), file('run.py')]);

        await buttonOf('Finish without the 1 failed file').trigger('click');
        await flushPromises();
        await answer('[data-cancel]');

        expect(mocks.reg.share.commit).not.toHaveBeenCalled();
        expect(buttonOf('Finish without the 1 failed file')).toBeDefined();
    });

    it('offers no finish when no file went through: only Cancel, which discards the batch', async () => {
        await run([file('run.py')]);

        expect(buttonOf('Finish without')).toBeUndefined();
        expect(buttonOf('Cancel')).toBeDefined();
    });

    it('offers "Retry failed" for a failure that can be sent again, next to the finish', async () => {
        mocks.send.mockImplementation(async job => job.items.map(i => (i.path === 'b.jpg'
            ? { id: i.id, ok: false, status: 400, error: 'Bad request' }
            : { id: i.id, ok: true, entry: { path: i.path } })));
        await run([file('a.jpg'), file('b.jpg')]);

        expect(buttonOf('Retry failed')).toBeDefined();
        expect(buttonOf('Finish without the 1 failed file')).toBeDefined();
    });
});

describe('UploadPage when the commit fails', () => {
    beforeEach(() => { answers([]); });

    it('shows why and offers Try again, which commits the same batch again', async () => {
        mocks.reg.share.commit.mockRejectedValueOnce(new ApiError('Gateway timeout', 504));
        await run([file('a.jpg')]);

        expect(wrapper.find('.error-msg').text()).toContain('Gateway timeout');
        expect(buttonOf('Try again')).toBeDefined();
        expect(mocks.reg.share.rollback).not.toHaveBeenCalled();

        await buttonOf('Try again').trigger('click');
        await flushPromises();

        expect(mocks.reg.share.commit).toHaveBeenCalledTimes(2);
        expect(mocks.reg.share.commit).toHaveBeenLastCalledWith('tok-1');
        expect(router.push).toHaveBeenCalledWith({ path: '/r/alice/brighton' });
        expect(mocks.reg.share.rollback).not.toHaveBeenCalled();
    });

    it('does not commit again by itself, and leaving the page does not roll back a commit whose outcome is unknown', async () => {
        mocks.reg.share.commit.mockRejectedValue(new ApiError('Gateway timeout', 504));
        await run([file('a.jpg')]);
        expect(mocks.reg.share.commit).toHaveBeenCalledTimes(1);

        // The queue reports idle again (a retry, a snapshot): no second commit
        await wrapper.vm.onIdle(wrapper.vm.queue.state.value);
        expect(mocks.reg.share.commit).toHaveBeenCalledTimes(1);

        wrapper.unmount();
        await flushPromises();

        expect(mocks.reg.share.rollback).not.toHaveBeenCalled();
        wrapper = null;
    });

    it('offers no Try again while failed files are sent again, and asks again before finishing without a file that failed again', async () => {
        let attempts = 0;
        let again;
        mocks.send.mockImplementation(job => {
            const failed = { id: job.items[0].id, ok: false, status: 400, error: 'Bad request' };
            if (job.items[0].path !== 'b.jpg') return Promise.resolve(job.items.map(i => ({ id: i.id, ok: true, entry: { path: i.path } })));
            attempts++;
            return attempts === 1 ? Promise.resolve([failed]) : new Promise(resolve => { again = () => resolve([failed]); });
        });
        mocks.reg.share.commit.mockRejectedValueOnce(new ApiError('Gateway timeout', 504));
        await run([file('a.jpg'), file('b.jpg')]);
        await buttonOf('Finish without the 1 failed file').trigger('click');
        await flushPromises();
        await answer('[data-confirm]');
        expect(mocks.reg.share.commit).toHaveBeenCalledTimes(1);
        expect(buttonOf('Try again')).toBeDefined();

        // b.jpg is sent again: committing now would leave it out while it is on its way
        await buttonOf('Retry failed').trigger('click');
        await flushPromises();
        expect(buttonOf('Try again')).toBeUndefined();

        // It fails again: nothing is committed by itself, and finishing without it asks again
        again();
        await flushPromises();
        expect(mocks.reg.share.commit).toHaveBeenCalledTimes(1);
        expect(buttonOf('Try again')).toBeUndefined();
        await buttonOf('Finish without the 1 failed file').trigger('click');
        await flushPromises();
        expect(question().textContent).toContain('The 1 failed file is left out.');
        await answer('[data-confirm]');
        expect(mocks.reg.share.commit).toHaveBeenCalledTimes(2);
    });

    it('commits by itself when the files sent again after a failed commit all go through', async () => {
        let attempts = 0;
        mocks.send.mockImplementation(async job => job.items.map(i => (i.path === 'b.jpg' && ++attempts === 1
            ? { id: i.id, ok: false, status: 400, error: 'Bad request' }
            : { id: i.id, ok: true, entry: { path: i.path } })));
        mocks.reg.share.commit.mockRejectedValueOnce(new ApiError('Gateway timeout', 504));
        await run([file('a.jpg'), file('b.jpg')]);
        await buttonOf('Finish without the 1 failed file').trigger('click');
        await flushPromises();
        await answer('[data-confirm]');

        await buttonOf('Retry failed').trigger('click');
        await flushPromises();

        expect(mocks.reg.share.commit).toHaveBeenCalledTimes(2);
        expect(router.push).toHaveBeenCalledWith({ path: '/r/alice/brighton' });
    });
});
