/**
 * Build Manager - delegates to taskMonitor for unified polling.
 *
 * It holds the Hangfire jobs of the builds of a dataset: how far a build is and why it failed.
 * Whether a build's output exists is not a job state: that is the artifacts the entry lists
 * (libs/build/entryBuild.js).
 *
 * Used by DetailPanel, EntryThumbnail, buildHelpers, fileAvailabilityChecker,
 * contextMenuItems, FileAvailabilityDialog, useDatasetActions and useDatasetListing.
 */

import { shallowReactive } from 'vue';
import taskMonitor from '@/libs/tasks/taskMonitor';
import { datasetKey, isActiveState, isTerminalState, isWaitingBackgroundTask, latestTaskByPath } from '@/libs/tasks/taskStates';
import { nextReadMark } from '@/libs/ddb/readOrder';
import { isBuilt } from '@/libs/build/entryBuild';
import { describeEntryPendingBuild, entryAwaitsFiles } from '@/libs/build/pendingBuild';
import { isBuildableType } from '@/libs/entryTypeCapabilities';

// Build job states according to Hangfire / JobIndex states (progress and failures, not availability)
const BUILD_STATES = {
    AWAITING: 'Awaiting',
    CREATED: 'Created',
    DELETED: 'Deleted',
    ENQUEUED: 'Enqueued',
    FAILED: 'Failed',
    PROCESSING: 'Processing',
    SCHEDULED: 'Scheduled',
    SUCCEEDED: 'Succeeded'
};


class BuildManager {
    constructor() {
        // datasetKey -> Map<filePath, TaskSummaryDto>: the newest build task of each file. Reactive,
        // and each change replaces a dataset's map, so a view that reads a build state renders again
        this._buildByPath = shallowReactive(new Map());
        this.eventListeners = {};
        this.datasets = new Map();
        this._acquired = new Set(); // datasetKeys holding a taskMonitor reference
        this._registrations = new Map(); // datasetKey -> how many views follow it (registerDataset)
        this._listed = new Set(); // datasetKeys whose build states come from a fetched task list
        // datasetKey -> Map<taskId, mark>: the moment the page saw each build task end (libs/ddb/readOrder), so a build
        // status listed before that end does not stand over it (libs/build/entryBuild)
        this._endMarks = new Map();
    }

    /* ---- event system ---- */

    // The listeners of each event are a Set: every tile of a large folder adds one and takes it away again, so
    // `off` must not scan the others
    on(event, callback) {
        if (!this.eventListeners[event]) this.eventListeners[event] = new Set();
        this.eventListeners[event].add(callback);
    }
    off(event, callback) {
        this.eventListeners[event]?.delete(callback);
    }
    emit(event, data) {
        // A copy: a listener may remove itself (or another) while the event is told
        for (const cb of [...(this.eventListeners[event] ?? [])]) {
            try { cb(data); } catch (e) { console.error('Event listener error:', e); }
        }
    }

    /* ---- dataset key (libs/tasks/taskStates) ---- */

    getDatasetKey(dataset) {
        return datasetKey(dataset);
    }

    /* ---- dataset registration & initialisation ---- */

    /**
     * Follow the builds of a dataset. Counted: the dataset page, a viewer and a tile can each follow the same dataset,
     * and it stops being followed when the last of them lets go (unregisterDataset).
     */
    registerDataset(dataset) {
        const key = this.getDatasetKey(dataset);
        const count = this._registrations.get(key) ?? 0;
        this._registrations.set(key, count + 1);
        // A later reference follows what the first one set up
        if (count > 0) return;
        this.datasets.set(key, dataset);
        // Subscribe once; check against all registered datasets, not just the first one. Any change
        // of the task list counts: a state change, a new task, a task deleted
        if (!this._boundOnTasksUpdated) {
            this._boundOnTasksUpdated = ({ dataset: changed }) => {
                if (changed && this.datasets.has(this.getDatasetKey(changed))) this._sync(changed);
            };
            taskMonitor.on('tasksUpdated', this._boundOnTasksUpdated);
        }
        if (!this._boundOnTasksListed) {
            this._boundOnTasksListed = ({ dataset: listed, request }) => {
                if (listed && this.datasets.has(this.getDatasetKey(listed))) this._settleListed(listed, request);
            };
            taskMonitor.on('tasksListed', this._boundOnTasksListed);
        }
        // Start the unified poller for this dataset (once per dataset, released on unregister)
        if (!this._acquired.has(key)) {
            this._acquired.add(key);
            taskMonitor.acquire(dataset);
        }
        this._sync(dataset);
    }

    /** Let go of the dataset: the last reference drops its monitor reference and its cached build state. */
    unregisterDataset(dataset) {
        const key = this.getDatasetKey(dataset);
        const count = this._registrations.get(key) ?? 0;
        if (count > 1) {
            this._registrations.set(key, count - 1);
            return;
        }
        this._registrations.delete(key);
        if (this._acquired.delete(key)) taskMonitor.release(dataset);
        this.datasets.delete(key);
        this._buildByPath.delete(key);
        this._listed.delete(key);
        this._endMarks.delete(key);
    }

    /**
     * Sync _buildByPath from the taskMonitor store: the newest build task of each file, and emit
     * 'buildStateChanged' for each file whose shown build changed (another task, another state, or
     * none). The first fetched list of a dataset only loads: nothing changed for the page yet.
     * Before that fetch the list is empty, so comparing against it would report every past
     * build as if it had just ended.
     */
    _sync(dataset) {
        const key = this.getDatasetKey(dataset);
        const prev = this._buildByPath.get(key);
        const updated = latestTaskByPath(taskMonitor.getTasks(dataset).filter(t => t.toolId === 'build'));

        // A background rebuild that waits for its turn is no build of the file (the entry is usable); it is the
        // newest task, so an older failed one does not show in its place
        for (const [path, task] of updated) if (isWaitingBackgroundTask(task)) updated.delete(path);

        // A build just started (startBuild) stays shown until the list has its task: a task of the
        // file that was not listed when it started, or one that is still running (a build already
        // in progress that the server reused). It stops being shown once a list asked for after the server
        // accepted the build (`settled`) has no task of it: some builds queue no job (a file the server
        // takes without processing), and an "Enqueued" that no task will end would keep Build and Copy to another dataset off.
        for (const [path, held] of prev ?? []) {
            if (!held.knownTaskIds || held.settled) continue;
            const listed = updated.get(path);
            if (!listed || (held.knownTaskIds.has(listed.taskId) && !isActiveState(listed.state))) updated.set(path, held);
        }
        // The ends seen now are marked before any view reads the new map or hears of them (a view reads the file again
        // when its build ends: that listing is asked for after the end, so it is newer)
        if (taskMonitor.isLoaded(dataset) && this._listed.has(key)) this._markEnds(key, prev, updated);
        this._buildByPath.set(key, updated);
        if (!taskMonitor.isLoaded(dataset)) return;
        if (!this._listed.has(key)) {
            this._listed.add(key);
            return;
        }

        for (const path of new Set([...prev.keys(), ...updated.keys()])) {
            const before = prev.get(path);
            const after = updated.get(path);
            if (before?.taskId === after?.taskId && before?.state === after?.state) continue;
            // A build that queued no job going away is no build that ended: the file shows what it showed before
            if (before?.knownTaskIds && (!after || before.knownTaskIds.has(after.taskId))) continue;
            this.emit('buildStateChanged', {
                dataset,
                filePath: path,
                previousState: before?.state ?? null,
                newState: after?.state ?? null,
                // The task that started the build (a photogrammetry run), to report builds that end together once
                parentJobId: after?.parentJobId ?? null,
                buildInfo: after ? this._jobOf(key, after) : null,
            });
        }
    }

    /**
     * Marks the build tasks that are seen to end now: a task in a terminal state that the previous list did not have in
     * that state. The tasks that had ended when the first list came are not marked: when they ended is not known.
     */
    _markEnds(key, prev, updated) {
        let marks = this._endMarks.get(key);
        for (const [path, task] of updated) {
            if (!task.taskId || !isTerminalState(task.state) || marks?.has(task.taskId)) continue;
            const before = prev?.get(path);
            if (before?.taskId === task.taskId && before.state === task.state) continue;
            if (!marks) this._endMarks.set(key, marks = new Map());
            marks.set(task.taskId, nextReadMark());
        }
    }

    /** The build job of a task as the views read it: { path, currentState }, with `endedMark` for an end the page saw. */
    _jobOf(key, task) {
        const job = { path: task.path, currentState: task.state };
        const ended = task.taskId ? this._endMarks.get(key)?.get(task.taskId) : undefined;
        if (ended !== undefined) job.endedMark = ended;
        return job;
    }

    /* ---- build state queries (consume _buildByPath) ---- */

    hasActiveBuild(dataset, filePath) {
        const key = this.getDatasetKey(dataset);
        const cache = this._buildByPath.get(key);
        if (!cache || !cache.has(filePath)) return false;
        return isActiveState(cache.get(filePath).state);
    }

    /**
     * Get build info for a file. Returns { path, currentState }, and `endedMark` (libs/ddb/readOrder) for a build the
     * page saw end.
     */
    getBuildState(dataset, filePath) {
        const key = this.getDatasetKey(dataset);
        const cache = this._buildByPath.get(key);
        if (!cache || !cache.has(filePath)) return null;
        return this._jobOf(key, cache.get(filePath));
    }

    /**
     * How far the shown build of a file is (0-100), or null when it reports none (not running, or just started and not
     * listed yet). Reactive like getBuildState.
     */
    getBuildProgress(dataset, filePath) {
        const task = this._buildByPath.get(this.getDatasetKey(dataset))?.get(filePath);
        return typeof task?.progressPercent === 'number' ? task.progressPercent : null;
    }

    /* ---- start/force build ---- */

    async startBuild(dataset, filePath, force = false) {
        try {
            const entry = await dataset.listOne(filePath);
            if (!isBuildableType(entry.type)) {
                throw new Error(`File type ${entry.type} is not buildable`);
            }
            if (this.hasActiveBuild(dataset, filePath) && !force) {
                throw new Error(`Build already in progress for ${filePath}`);
            }
            // The server defers the build again and only adds a task: the build starts by itself when the files arrive
            if (entryAwaitsFiles(entry)) {
                throw new Error(describeEntryPendingBuild(entry).text);
            }
            await dataset.build(filePath, force);

            // Shown as enqueued until the list has the new task (see _sync); a new map, so the
            // views that read the old one render again
            const key = this.getDatasetKey(dataset);
            const knownTaskIds = new Set(taskMonitor.getTasks(dataset)
                .filter(t => t.toolId === 'build' && t.path === filePath).map(t => t.taskId));
            // The requests asked for before the server accepted the build: a list that answers one of them may not
            // have its task yet. The first list shown that answers a later request decides (see _settleListed),
            // whichever request it answers: the refresh below can fail, or a later poll can answer first
            const listedAfter = taskMonitor.listRequests(dataset);
            const next = new Map(this._buildByPath.get(key) ?? []);
            next.set(filePath, { path: filePath, state: BUILD_STATES.ENQUEUED, knownTaskIds, listedAfter });
            this._buildByPath.set(key, next);
            const placeholder = next.get(filePath);

            // Trigger immediate refresh so the new build task shows up. A dataset the monitor does not follow gets
            // no list: its build is dropped once the refresh is over, as no task will replace it
            const refreshed = Promise.resolve(taskMonitor.forceRefresh(dataset));
            if (listedAfter === null) refreshed.then(() => this._settle(dataset, filePath, placeholder));
            this.emit('buildStarted', { dataset, filePath, force });
            return true;
        } catch (error) {
            this.emit('buildError', { dataset, filePath, error: error.message });
            throw error;
        }
    }

    /**
     * The list asked for after a build was accepted has answered: a build shown from `startBuild` that no task of
     * the list replaced is dropped (unless a newer build of the file replaced it meanwhile).
     */
    _settle(dataset, filePath, placeholder) {
        const key = this.getDatasetKey(dataset);
        if (this._buildByPath.get(key)?.get(filePath) !== placeholder) return;
        placeholder.settled = true;
        this._sync(dataset);
    }

    /**
     * The task monitor shows the list that answered request `request`: the builds shown from `startBuild` before
     * that request was asked for are settled (_settle), as the list is one asked for after the server accepted them.
     */
    _settleListed(dataset, request) {
        const held = this._buildByPath.get(this.getDatasetKey(dataset));
        let settled = false;
        for (const placeholder of held?.values() ?? []) {
            if (!placeholder.knownTaskIds || placeholder.settled || placeholder.listedAfter == null || request <= placeholder.listedAfter) continue;
            placeholder.settled = true;
            settled = true;
        }
        if (settled) this._sync(dataset);
    }

    /* ---- load builds (delegates to taskMonitor) ---- */

    async loadBuilds(dataset) {
        const key = this.getDatasetKey(dataset);
        this.datasets.set(key, dataset);
        await taskMonitor.forceRefresh(dataset);
        this._sync(dataset);
        return taskMonitor.getTasks(dataset)
            .filter(t => t.toolId === 'build' && !isWaitingBackgroundTask(t))
            .map(t => ({ path: t.path, currentState: t.state }));
    }

    // A task was just started: refresh now
    startPolling(dataset)  { taskMonitor.forceRefresh(dataset); }

    /* ---- file-added callbacks ---- */

    async startPollingForNewFiles(dataset, fileEntries = []) {
        const buildableFiles = fileEntries.filter(e => e && isBuildableType(e.type));
        if (buildableFiles.length > 0) {
            taskMonitor.onFilesAdded(dataset);
            this.emit('newBuildableFilesDetected', {
                dataset,
                filePaths: buildableFiles.map(e => e.path),
            });
        }
    }

    /** Whether any of the entries (as just listed) is buildable and has no complete build. */
    hasNewBuildableFiles(dataset, fileEntries = []) {
        return fileEntries.some(entry => entry && isBuildableType(entry.type) && !isBuilt(entry));
    }

    async onFilesAdded(dataset, fileEntries) {
        if (!fileEntries || fileEntries.length === 0) return;
        if (this.hasNewBuildableFiles(dataset, fileEntries)) {
            await this.startPollingForNewFiles(dataset, fileEntries);
        }
    }

    /* ---- cleanup ---- */

    cleanup() {
        // Every reference goes, whoever still holds one
        this._registrations.clear();
        for (const ds of Array.from(this.datasets.values())) this.unregisterDataset(ds);
        taskMonitor.off('tasksUpdated', this._boundOnTasksUpdated);
        this._boundOnTasksUpdated = null;
        taskMonitor.off('tasksListed', this._boundOnTasksListed);
        this._boundOnTasksListed = null;
        this._buildByPath.clear();
        this.datasets.clear();
        this._acquired.clear();
        this._registrations.clear();
        this._listed.clear();
        this._endMarks.clear();
        this.eventListeners = {};
    }
}

export { BUILD_STATES };
export default new BuildManager();