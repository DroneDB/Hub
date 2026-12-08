// @ts-check
/**
 * importNotices - the toast that tells an import has ended. An import outlives the dialog
 * that started it ("Run in background") and the page that showed it, so the notice is not a component's: it listens to
 * the 'importEnded' event of libs/tasks/taskMonitor, whose store is in the scope of the app (main.js starts it once).
 *
 *   - Succeeded: "Import complete", with an "Open dataset" action;
 *   - Failed: "Import failed" with the error of the task, and the "Open dataset" action only while the dataset
 *     is still there: a failed or cancelled import deletes the dataset that it created, so there is nothing to open;
 *   - cancelled: "Import cancelled".
 * The import of a file from a URL (the dialog "Import from URL") has its own toast the same way: its dialog can be closed
 * while the file downloads, and the task is tracked by the store until it ends (URL_IMPORT_KIND).
 */
import taskMonitor, { URL_IMPORT_KIND } from './taskMonitor';
import { taskTarget } from './taskFormat';
import { notify } from '@/libs/notify';
import { FAILED_WITHOUT_MESSAGE } from './heavyTaskStatus';
import { DATASET_GONE_MESSAGE } from '@/composables/useHeavyTask';

/**
 * @typedef {object} ImportEnd
 * @property {{ org: string, ds: string }} dataset  the dataset of the import
 * @property {{ state?: string, error?: string | null, targetLabel?: string | null, path?: string | null } | null} task  the task as last listed, or null
 * @property {boolean} gone  the dataset was deleted (the rollback of a cancelled or failed import)
 */

/**
 * The toast of an import that ended.
 * @param {ImportEnd} end
 * @param {(dataset: { org: string, ds: string }) => void} open  goes to the dataset page
 */
export function noticeImportEnded({ dataset, task, gone }, open) {
    const slug = dataset.ds;
    const action = { label: 'Open dataset', run: () => open(dataset) };
    const state = task?.state;
    if (state === 'Succeeded') {
        notify.success(`Dataset "${slug}" imported successfully`, { summary: 'Import complete', life: 'long', ...(gone ? {} : { action }) });
    } else if (state === 'Failed' || !task || state === 'Processing' || state === 'Enqueued') {
        // A task that is not terminal in the last list, and whose dataset is gone, did not finish either
        const reason = task?.error || (gone ? DATASET_GONE_MESSAGE : FAILED_WITHOUT_MESSAGE);
        notify.error(`${slug}: ${reason}`, { summary: 'Import failed', life: 'long', ...(gone ? {} : { action }) });
    } else {
        notify.info(`Import of "${slug}" was cancelled`, { summary: 'Import cancelled', life: 'normal' });
    }
}

/**
 * The toast of a file imported from a URL, whose dialog was closed, when its task ended: a failed import says why.
 * @param {ImportEnd} end
 */
export function noticeUrlImportEnded({ task, gone }) {
    const name = (task && taskTarget(task)) || 'The file';
    const state = task?.state;
    if (state === 'Succeeded') {
        notify.success(`${name} imported`, { summary: 'Import complete', life: 'long' });
    } else if (state === 'Failed' || !task || state === 'Processing' || state === 'Enqueued') {
        // A task that is not terminal in the last list, and whose dataset is gone, did not finish either
        const reason = task?.error || (gone ? DATASET_GONE_MESSAGE : FAILED_WITHOUT_MESSAGE);
        notify.error(`${name}: ${reason}`, { summary: 'Import failed', life: 'long' });
    } else {
        notify.info(`Import of ${name} was cancelled`, { summary: 'Import cancelled', life: 'normal' });
    }
}

/**
 * Starts the notices for the life of the page.
 * @param {(dataset: { org: string, ds: string }) => void} open  goes to the dataset page
 * @param {{ on: Function, off: Function }} [monitor]
 * @returns {() => void}  stops them
 */
export function startImportNotices(open, monitor = taskMonitor) {
    /** @param {ImportEnd} end */
    const onEnded = end => noticeImportEnded(end, open);
    /** @param {ImportEnd & { kind?: string | null }} end */
    const onBusyEnded = end => { if (end.kind === URL_IMPORT_KIND) noticeUrlImportEnded(end); };
    monitor.on('importEnded', onEnded);
    monitor.on('busyEnded', onBusyEnded);
    return () => {
        monitor.off('importEnded', onEnded);
        monitor.off('busyEnded', onBusyEnded);
    };
}

