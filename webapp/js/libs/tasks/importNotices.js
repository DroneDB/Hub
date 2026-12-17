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
 * One notice per task: the store can tell the end of a task more than once (the event stream told it ended while the
 * cancel was on its way, and the cancel follows it again; a page tracks it again from what the Registry still says), and
 * this is the one place that turns those ends into toasts, so it keeps the tasks it told (keyed by dataset and task id).
 */
import taskMonitor, { URL_IMPORT_KIND, datasetKey } from './taskMonitor';
import { taskTarget } from './taskFormat';
import { notify } from '@/libs/notify';
import { FAILED_WITHOUT_MESSAGE } from './heavyTaskStatus';
import { DATASET_GONE_MESSAGE } from '@/composables/useHeavyTask';
import { isTerminalState } from './taskStates';

/**
 * @typedef {object} ImportEnd
 * @property {{ org: string, ds: string, baseApi?: string }} dataset  the dataset of the import
 * @property {string | null} [taskId]  the id of the task that ended
 * @property {{ taskId?: string, state?: string, error?: string | null, targetLabel?: string | null, path?: string | null } | null} task  the task as last listed, or null
 * @property {boolean} gone  the dataset was deleted (the rollback of a cancelled or failed import)
 */

/**
 * How an import that the store says has ended ended, from its task as last listed: 'cancelled' only for a task that ended
 * deleted (the cancel of a user); a task that failed, that is gone, or that the last list still showed in any state that
 * is not an end (Waiting, Created, Processing, a state this Hub does not know...: its dataset went or the task was
 * removed before it finished) did not finish: 'failed'.
 * @param {ImportEnd['task']} task
 * @returns {'succeeded' | 'failed' | 'cancelled'}
 */
export function importOutcome(task) {
    const state = task?.state ?? '';
    if (state === 'Succeeded') return 'succeeded';
    if (!task || state === 'Failed' || !isTerminalState(state)) return 'failed';
    return 'cancelled';
}

/**
 * Why an import failed: the error of its task, else that its dataset was deleted, else the generic text.
 * @param {ImportEnd['task']} task
 * @param {boolean} gone
 */
const failureReason = (task, gone) => task?.error || (gone ? DATASET_GONE_MESSAGE : FAILED_WITHOUT_MESSAGE);

/**
 * The toast of an import that ended.
 * @param {ImportEnd} end
 * @param {(dataset: { org: string, ds: string }) => void} open  goes to the dataset page
 */
export function noticeImportEnded({ dataset, task, gone }, open) {
    const slug = dataset.ds;
    const action = { label: 'Open dataset', run: () => open(dataset) };
    const outcome = importOutcome(task);
    if (outcome === 'succeeded') {
        notify.success(`Dataset "${slug}" imported successfully`, { summary: 'Import complete', life: 'long', ...(gone ? {} : { action }) });
    } else if (outcome === 'failed') {
        notify.error(`${slug}: ${failureReason(task, gone)}`, { summary: 'Import failed', life: 'long', ...(gone ? {} : { action }) });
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
    const outcome = importOutcome(task);
    if (outcome === 'succeeded') {
        notify.success(`${name} imported`, { summary: 'Import complete', life: 'long' });
    } else if (outcome === 'failed') {
        notify.error(`${name}: ${failureReason(task, gone)}`, { summary: 'Import failed', life: 'long' });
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
    // The tasks whose end was told. Only imports reach it (a few a session): kept for the life of the page
    /** @type {Set<string>} */
    const told = new Set();
    /** Whether the end of this task is told now: false for a task told already. @param {ImportEnd} end */
    const firstEnd = end => {
        const taskId = end.taskId ?? end.task?.taskId;
        if (!taskId) return true;
        const key = `${datasetKey(end.dataset)}|${taskId}`;
        if (told.has(key)) return false;
        told.add(key);
        return true;
    };
    /** @param {ImportEnd} end */
    const onEnded = end => { if (firstEnd(end)) noticeImportEnded(end, open); };
    /** @param {ImportEnd & { kind?: string | null }} end */
    const onBusyEnded = end => { if (end.kind === URL_IMPORT_KIND && firstEnd(end)) noticeUrlImportEnded(end); };
    monitor.on('importEnded', onEnded);
    monitor.on('busyEnded', onBusyEnded);
    return () => {
        monitor.off('importEnded', onEnded);
        monitor.off('busyEnded', onBusyEnded);
    };
}

