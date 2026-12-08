import { describe, it, expect, vi } from 'vitest';
import { cancelUploadQuestion, uploadStoppedNotice, noticeUploadStopped } from './cancelQuestion';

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
