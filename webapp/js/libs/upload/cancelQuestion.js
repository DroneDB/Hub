// @ts-check
/**
 * The question that asks before an upload is stopped: what is lost depends on the page. /upload rolls
 * its batch back (the dataset it made and the files sent are deleted); the dataset page keeps the files already sent.
 * The answer goes to `useConfirm`, then `useUploadQueue.cancel({ confirm })`, which holds the queue while the question is
 * open and gives the confirm the number of files that stay (`staying`: the done ones and those in flight, which finish).
 * Between "Stop upload" and the end, the queue waits for the files being sent, possibly for minutes: the three places
 * show the same "Stopping…" state (uploadStopping), whose Stop now aborts those files (a cancel of a stopping queue).
 * After the stop the notice says how many files were uploaded: one text for the three places that cancel an upload.
 */
import { countOf, pluralize } from '@/libs/format';
import { notify } from '@/libs/notify';

/**
 * @param {{ sent: number, discardsBatch: boolean }} what  `sent`: the files that stay once the upload stops (the queue's
 *   `staying`: sent and being sent); `discardsBatch`: Cancel deletes the
 *   dataset of the batch and its files (/upload), else they stay (the dataset page)
 * @returns {{ title: string, message: string, confirmText: string, cancelText: string, danger: boolean }}
 */
export function cancelUploadQuestion({ sent, discardsBatch }) {
    const files = countOf(sent, 'file');
    let message;
    if (discardsBatch)
        message = sent > 0
            ? `Stop the upload? The dataset and the ${files} already sent are deleted.`
            : 'Stop the upload? The dataset is deleted.';
    else
        message = sent > 0
            ? `Stop the upload? The ${files} already sent ${pluralize(sent, 'stays', 'stay')} in the dataset.`
            : 'Stop the upload? No file has been added to the dataset yet.';

    return { title: 'Cancel upload', message, confirmText: 'Stop upload', cancelText: 'Keep uploading', danger: true };
}

/**
 * What the notice after "Stop upload" says: the files that were uploaded, and what became of them.
 * @param {{ uploaded: number, discardsBatch: boolean }} what  `uploaded`: the files added to the dataset when the queue
 *   stopped; `discardsBatch`: they were deleted with the dataset of the batch (/upload)
 * @returns {{ summary: string, message: string }}
 */
export function uploadStoppedNotice({ uploaded, discardsBatch }) {
    const files = countOf(uploaded, 'file');
    let message;
    if (discardsBatch)
        message = uploaded > 0
            ? `The upload was stopped: the dataset and the ${files} uploaded were deleted.`
            : 'The upload was stopped: the dataset was deleted.';
    else
        message = uploaded > 0 ? `The upload was stopped: ${files} uploaded.` : 'The upload was stopped: no file was uploaded.';
    return { summary: 'Upload cancelled', message };
}

/**
 * Tells the user how many files were uploaded when they stopped the upload.
 * @param {{ uploaded: number, discardsBatch: boolean }} what
 */
export function noticeUploadStopped(what) {
    const { summary, message } = uploadStoppedNotice(what);
    notify.info(message, { summary, life: 'normal' });
}

/**
 * @typedef {object} UploadStopping  what the upload dialog, the header's upload list and /upload show while an upload stops
 * @property {string} label  the state, in a word
 * @property {string} message  what it waits for
 * @property {string} stopNowLabel  the control that replaces Cancel: it aborts the files being sent
 * @property {string} stopNowTitle  its tooltip
 */

/**
 * The "Stopping…" state of an upload whose user answered Stop upload: the queue waits for the files being sent to finish
 * (they are added whole or not at all), then stops and the notice says how many files were uploaded. Null when the
 * queue is not stopping.
 * @param {{ stopping?: boolean, counts?: { uploading: number, processing: number } } | null | undefined} snapshot  the
 *   queue's snapshot (uploadScheduler)
 * @returns {UploadStopping | null}
 */
export function uploadStopping(snapshot) {
    if (snapshot?.stopping !== true) return null;
    const sending = (snapshot.counts?.uploading ?? 0) + (snapshot.counts?.processing ?? 0);
    return {
        label: 'Stopping…',
        message: sending > 0
            ? `The upload is stopping: it waits for the ${countOf(sending, 'file')} being sent to finish.`
            : 'The upload is stopping.',
        stopNowLabel: 'Stop now',
        stopNowTitle: 'Abort the files being sent now instead of waiting for them'
    };
}
