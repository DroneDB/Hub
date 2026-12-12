import { describe, it, expect, vi } from 'vitest';
import { cancelUploadQuestion, uploadStoppedNotice, noticeUploadStopped, uploadStopping } from './cancelQuestion';

const toasts = vi.hoisted(() => []);
vi.mock('@/libs/notify', () => ({ notify: { info: (...args) => toasts.push(args) } }));

describe('cancelUploadQuestion', () => {
    it('/upload says that nothing is kept: the dataset and the files sent are deleted', () => {
        expect(cancelUploadQuestion({ sent: 2, discardsBatch: true }).message)
            .toBe('Stop the upload? The dataset and the 2 files already sent are deleted.');
        expect(cancelUploadQuestion({ sent: 1, discardsBatch: true }).message)
            .toBe('Stop the upload? The dataset and the 1 file already sent are deleted.');
        expect(cancelUploadQuestion({ sent: 0, discardsBatch: true }).message).toBe('Stop the upload? The dataset is deleted.');
    });

    it('the dataset page says that the files sent stay', () => {
        expect(cancelUploadQuestion({ sent: 3, discardsBatch: false }).message)
            .toBe('Stop the upload? The 3 files already sent stay in the dataset.');
        expect(cancelUploadQuestion({ sent: 1, discardsBatch: false }).message)
            .toBe('Stop the upload? The 1 file already sent stays in the dataset.');
        expect(cancelUploadQuestion({ sent: 0, discardsBatch: false }).message)
            .toBe('Stop the upload? No file has been added to the dataset yet.');
    });

    it('is a destructive confirmation with a button for each answer', () => {
        expect(cancelUploadQuestion({ sent: 1, discardsBatch: true })).toMatchObject({
            danger: true, confirmText: 'Stop upload', cancelText: 'Keep uploading'
        });
    });
});

describe('the notice after Stop upload', () => {
    it('says how many files were uploaded: they stay in the dataset', () => {
        expect(uploadStoppedNotice({ uploaded: 45, discardsBatch: false }))
            .toEqual({ summary: 'Upload cancelled', message: 'The upload was stopped: 45 files uploaded.' });
        expect(uploadStoppedNotice({ uploaded: 1, discardsBatch: false }).message).toBe('The upload was stopped: 1 file uploaded.');
        expect(uploadStoppedNotice({ uploaded: 0, discardsBatch: false }).message).toBe('The upload was stopped: no file was uploaded.');
    });

    it('/upload says that the files uploaded were deleted with the dataset', () => {
        expect(uploadStoppedNotice({ uploaded: 2, discardsBatch: true }).message)
            .toBe('The upload was stopped: the dataset and the 2 files uploaded were deleted.');
        expect(uploadStoppedNotice({ uploaded: 0, discardsBatch: true }).message).toBe('The upload was stopped: the dataset was deleted.');
    });

    it('is shown as an information, the one text of the three places that cancel an upload', () => {
        noticeUploadStopped({ uploaded: 3, discardsBatch: false });
        expect(toasts).toEqual([['The upload was stopped: 3 files uploaded.', { summary: 'Upload cancelled', life: 'normal' }]]);
    });
});

describe('uploadStopping', () => {
    const counts = (uploading, processing) => ({ total: 9, pending: 3, uploading, processing, done: 2, error: 0 });

    it('is nothing while the queue is not stopping', () => {
        expect(uploadStopping(null)).toBeNull();
        expect(uploadStopping({ stopping: false, held: true, counts: counts(2, 0) })).toBeNull();
    });

    it('says the upload stops and waits for the files being sent: those uploading and those the server is adding', () => {
        expect(uploadStopping({ stopping: true, counts: counts(2, 1) })).toEqual({
            label: 'Stopping…',
            message: 'The upload is stopping: it waits for the 3 files being sent to finish.',
            stopNowLabel: 'Stop now',
            stopNowTitle: 'Abort the files being sent now instead of waiting for them'
        });
        expect(uploadStopping({ stopping: true, counts: counts(0, 1) }).message)
            .toBe('The upload is stopping: it waits for the 1 file being sent to finish.');
        expect(uploadStopping({ stopping: true, counts: counts(0, 0) }).message).toBe('The upload is stopping.');
    });
});
