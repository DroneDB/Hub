// @ts-check
/**
 * useClipExport - the export of the clipped points of a point cloud, as one heavy task of the viewer: the targets this
 * server and this user can use, the submit (the clip boxes and the clip method are read from the viewer at the moment of the
 * submit), the task with its state for HeavyTaskStatus, and what happens when it ends. The rules are in libs/potree/clipExport.
 *
 *   const clipExport = useClipExport({ dataset: () => dataset.value, entry: () => entry.value, permissions: () => permissions.value,
 *                                      viewer: () => potreeViewer.value, srs: () => copcWkt.value, dialogs });
 *   const refusal = await clipExport.submit({ target, keep, name, output, overwrite });   // null once the Registry accepted it
 *
 * The task belongs to the viewer, not to the dialog that asks for it: the dialog closes when the Registry accepts the submit
 * and the export goes on under the toolbar. A task that succeeds leaves the status and says so in a message (a download
 * also starts: a link the browser follows, so that a file larger than the memory of the tab is saved); one that is cancelled
 * leaves it; one that failed stays, with its reason, until `dismiss` or the next export.
 */
import { ref, computed } from 'vue';
import { useHeavyTask } from '@/composables/useHeavyTask';
import { useHeavyTaskCancel } from '@/composables/useHeavyTaskCancel';
import taskMonitor from '@/libs/tasks/taskMonitor';
import { taskToolOffered } from '@/libs/tasks/taskTools';
import { can } from '@/libs/datasetPermissions';
import { notify } from '@/libs/notify';
import { startFileDownload } from '@/libs/download';
import { clipBoxesOf, clipBoxParams, clipMatchOf } from '@/libs/potree/potreeTools';
import {
    ClipTarget, DONE_SUMMARY, KEEP_PAGE_OPEN, availableClipTargets, clipCrsOf, clipFileNote, clipRequest, clipDoneText,
    clipExportRefusal
} from '@/libs/potree/clipExport';
import { formMessageOf } from '@/libs/forms/serverErrors';
import { useDatasetSessionStore } from '@/stores/datasetSession';

/**
 * @param {object} options
 * @param {() => any} options.dataset  the ddb Dataset
 * @param {() => any} options.entry  the point cloud (its `path` is the source)
 * @param {() => any} options.permissions  those of the dataset (libs/datasetPermissions)
 * @param {() => any} options.viewer  the Potree viewer, null until its point cloud is loaded
 * @param {() => string | null | undefined} options.srs  the WKT of the COPC the viewer reads, when it has one
 * @param {{ open: Function }} options.dialogs  from useDialogs(): where the question of Cancel is shown
 */
export function useClipExport({ dataset, entry, permissions, viewer, srs, dialogs }) {
    const { runHeavyTask, heavyTasks } = useHeavyTask();
    const { cancelHeavyTask, cancelling } = useHeavyTaskCancel(dataset, dialogs);

    const sourcePath = () => /** @type {string} */ (entry()?.path ?? '');
    const session = useDatasetSessionStore();
    // A share link that hides the download buttons leaves no download target, so a visitor has no Export at all
    const targets = computed(() => availableClipTargets({ offered: taskToolOffered, canUpload: can('entry.upload', permissions()) })
        .filter(target => !(session.hideDownloads && target === ClipTarget.DOWNLOAD)));
    const fileNote = computed(() => clipFileNote(clipCrsOf(entry(), srs())));

    /** The task is queued or runs (a submit that has not been answered yet too) */
    const running = ref(false);
    const taskId = ref(/** @type {string | null} */ (null));
    const task = computed(() => (taskId.value ? heavyTasks.value[taskId.value] ?? null : null));
    /** The reason of a refusal that has no task, or of a failure the poll could not read */
    const error = ref('');
    const runTarget = ref('');
    /** Whether the user reads the tasks of the dataset: null until the Registry has said */
    const mayRead = ref(/** @type {boolean | null} */ (null));

    // The download is the result of the task and is lost for a user who cannot open the Tasks page, who must wait here
    const keepOpenNote = computed(() => (runTarget.value === ClipTarget.DOWNLOAD && running.value && mayRead.value === false ? KEEP_PAGE_OPEN : ''));

    /** @param {string} target @param {{ name: string, output: string }} file @param {any} result */
    function succeeded(target, file, result) {
        taskId.value = null;
        running.value = false;
        if (target === ClipTarget.DOWNLOAD) startFileDownload(dataset().taskResultUrl(result.taskId), file.name);
        notify.success(clipDoneText(target, file), { summary: DONE_SUMMARY });
    }

    /** The end of a task the Registry accepted. @param {any} e */
    function failed(e) {
        running.value = false;
        if (!e?.task) {
            // The poll of the task failed: the status says so
            error.value = formMessageOf(e);
            return;
        }
        // A task that was cancelled leaves the status; one that failed, or whose dataset went, keeps its reason there
        if (e.task.state !== 'Failed' && !e.task.datasetGone) taskId.value = null;
    }

    /**
     * Submits the export of the clip boxes the viewer has now. Resolves when the Registry has accepted it (null: the dialog
     * closes, the status follows the task) or has refused it (the error, for the dialog to show with what the user typed).
     * @param {object} options
     * @param {string} options.target  a ClipTarget
     * @param {string} options.keep  a ClipKeep
     * @param {string} options.name  the file name (completeClipName)
     * @param {string} [options.output]  the dataset path of the file, for the dataset target
     * @param {boolean} [options.overwrite]  replace a file that is there, for the dataset target
     * @returns {Promise<any>}
     */
    function submit({ target, keep, name, output = name, overwrite = false }) {
        // Busy before the first await: a second click finds it set
        if (running.value) return Promise.resolve(new Error(clipExportRefusal({ placing: false, running: true, polygons: 0 })));
        const potree = viewer();
        running.value = true;
        error.value = '';
        taskId.value = null;
        runTarget.value = target;
        mayRead.value = null;
        const request = clipRequest({
            target, sourcePath: sourcePath(), keep, name, output, overwrite,
            match: clipMatchOf(potree), boxes: clipBoxesOf(potree?.scene).map(clipBoxParams)
        });
        const d = dataset();
        taskMonitor.listReadable(d).then(ok => { mayRead.value = ok; });
        return new Promise(resolve => {
            let accepted = false;
            runHeavyTask(d, request.toolId, {
                path: request.path,
                params: request.params,
                // No force: a second submit of the same export gets the running task
                notify: false,
                onSubmitted: submitted => {
                    accepted = true;
                    taskId.value = submitted.taskId;
                    resolve(null);
                }
            }).then(
                result => succeeded(target, { name, output }, result),
                e => {
                    if (accepted) {
                        failed(e);
                    } else {
                        // Refused: the dialog shows why, the status has nothing to say
                        running.value = false;
                        resolve(e);
                    }
                }
            );
        });
    }

    /** Forgets the task that failed and its reason. */
    function dismiss() {
        taskId.value = null;
        error.value = '';
    }

    return {
        dataset, sourcePath, targets, fileNote, task, error, running, cancelling, keepOpenNote, submit, dismiss,
        /** @param {any} entryOfTask  a live entry of useHeavyTask */
        cancel: entryOfTask => cancelHeavyTask(entryOfTask, 'Export clipped points')
    };
}
