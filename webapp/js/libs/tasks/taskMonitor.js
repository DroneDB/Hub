/**
 * taskMonitor - Unified per-dataset task polling and in-memory store.
 * A single reactive source of truth for all task consumers
 * (buildManager, TaskHistory, useHeavyTask).
 *
 * Refresh schedule (see pollingPolicy):
 *   - the server pushes a "tasks changed" event (server-sent events) and the list is
 *     fetched then; polling is only a 2-minute safety net while the stream is up;
 *   - otherwise 2.5 s while any task is active, 15 s doubling up to 2 minutes when idle;
 *   - nothing while the page is hidden, one refresh when it shows again;
 *   - the list GET is conditional (ETag): an unchanged list costs a 304.
 * The event stream is closed while an upload runs (it would hold one of the browser's
 * HTTP/1.1 connections; files added during an upload trigger refreshes anyway).
 * A stream is open only for a dataset that a consumer shows (acquire): the datasets that are only followed in the
 * background (trackBusy, a cancelled import) poll, because every stream holds one of the six HTTP/1.1 connections of
 * the page and a few busy datasets would leave none for the page itself.
 *
 * Events:
 *   'tasksUpdated' - the store snapshot changed: a task was added or deleted, or changed state or
 *                    progress (buildManager derives the build state of each file from it). The
 *                    first fetch of a dataset always fires it, even for an empty list.
 *   'datasetGone'  - the server answered 404 to the task list: the dataset is not there any more (an
 *                    import that was cancelled or failed has rolled back and deleted it). Fires once, with { dataset, error }, and the dataset is not polled again.
 *                    The Hub never deletes the dataset: the page shows the not-found state.
 *   'busyEnded'    - a tracked task that keeps its dataset busy (see "Busy datasets" below) ended:
 *                    { dataset, taskId, task, gone, kind }, with the task as last listed (Succeeded or Failed), or `gone: true`
 *                    when its dataset was deleted (the rollback of a cancelled or failed import, or a delete while it ran;
 *                    the task is the last one seen, or null), and `kind` the busy kind of the task ('importing', 'rescanning').
 *                    A task that does not keep its dataset busy can be tracked too (an import of a file from a URL, kind
 *                    URL_IMPORT_KIND): its end is told the same way.
 *   'importEnded'  - the same, for an import only: { dataset, taskId, task, gone } (the notices of libs/tasks/importNotices).
 *                    A task can be told ended more than once (a page tracks it again from what the Registry still says,
 *                    the cancel follows a task whose end the event stream told first): a reader that must act once per
 *                    task keys on `taskId`.
 * A gone dataset ends its tasks for every reader: isGone() says so, hasActiveTasks() is false, and
 * useHeavyTask rejects a task that it still saw running ("The dataset was deleted."). The last list
 * stays readable (getTasks, getTask), frozen.
 *
 * Busy datasets: while an import or a rescan of the index runs (BUSY_TOOLS), the Registry refuses every request on the
 * dataset but its delete and its tasks. Such a task outlives the dialog that started it and the page that showed it, so
 * it is tracked here, in the scope of the app, not by a component: trackBusy(dataset, taskId, kind) keeps the dataset's
 * monitor acquired until that task ends (then 'busyEnded', and the reference is released); getBusy(dataset) is what the
 * store says the dataset is busy with ({ kind, taskId, progress }, as the dataset list of the Registry gives it), for the
 * row and the page that show "Importing… 40 %"; forgetBusy(dataset) lets the tracks go without telling (the user deleted
 * the dataset: nothing ended on its own); followCancelled(dataset, task) records a cancel of the user, and follows the
 * dataset of a cancelled import until the Registry has deleted it.
 *
 * Who reads the tasks: the Registry gives the task list of a dataset, its event stream and the tasks of other users to the
 * members of its organization only (a visitor gets 401, a signed-in user who is not a member 403). The check the app
 * installs (setAccessCheck, libs/tasks/taskAccess) says whether the user may, once per followed dataset and before its
 * first list: a dataset whose tasks the user may not read is followed with no request, and its store is loaded and empty;
 * a list the Registry refuses all the same (401, 403) ends the same way, without an error in the console and without
 * asking again. listReadable(dataset) tells the readers (the Tasks tab, a dialog that follows the task it started, which it
 * reads by its id then).
 */
import { nextPollDelay } from './pollingPolicy';
import { openEventStream } from '@/libs/sse';
import emitter from '@/libs/eventBus';
import { UPLOAD_ACTIVITY_EVENT } from '@/libs/upload/uploadEvents';
import { datasetKey, isActiveState, isTerminalState } from './taskStates';
import { isNotFound, isForbidden, isUnauthorized } from '@/libs/ddb/apiError';
import { createOutageLog } from '@/libs/outageLog';

const TAKE        = 200;
// After the event stream fails, polling alone for this long before trying it again
const STREAM_RETRY_MS = 60000;

const isHidden = () => typeof document !== 'undefined' && document.hidden === true;
let uploading = false;
// A poll that gets no answer is tried again on its schedule: an outage of the server is logged once however many datasets
// are followed, when it starts and when the server answers again, not with an error and its stack on every poll
const outage = createOutageLog('taskMonitor');

// ----- per-dataset store helper -----

// Stable identity of a dataset for store keys and event matching (libs/tasks/taskStates)
export { datasetKey };

/** The tool of the import task, as the Registry names it (HeavyToolIds.ImportDataset). */
export const IMPORT_TOOL_ID = 'import-dataset';

/** The tool of the rescan of a dataset's index (HeavyToolIds.RescanIndex). */
export const RESCAN_TOOL_ID = 'rescan-index';

/** The tool that rescans the entries selected in the explorer (HeavyToolIds.RescanEntries). It does not keep the dataset busy. */
export const RESCAN_ENTRIES_TOOL_ID = 'rescan-entries';

/**
 * The tools whose task keeps its dataset busy, by tool id, with what the dataset is busy with (the `kind` of the busy
 * state that the Registry gives in its dataset list and in its 409 answers).
 */
export const BUSY_TOOLS = Object.freeze({ [IMPORT_TOOL_ID]: 'importing', [RESCAN_TOOL_ID]: 'rescanning' });

/**
 * The tool whose task keeps a dataset busy with `kind`, or null for a kind this Hub does not know.
 * @param {string | null | undefined} kind
 * @returns {string | null}
 */
export function toolOfBusy(kind) {
    return Object.keys(BUSY_TOOLS).find(toolId => BUSY_TOOLS[toolId] === kind) ?? null;
}

/**
 * The kind of a tracked import of a file from a URL (the tool `import-file`). It does not keep its dataset busy, so
 * it is not in BUSY_TOOLS and getBusy never lists it: it is tracked only so that its end reaches whoever started it
 * after the dialog that ran it was closed ('busyEnded' with this kind, see libs/tasks/importNotices).
 */
export const URL_IMPORT_KIND = 'importing-url';

/** The busy kind of an import */
const IMPORTING = BUSY_TOOLS[IMPORT_TOOL_ID];

/**
 * The busy kind of a dataset whose import the user cancelled: the Registry deletes the dataset that the import created,
 * and the store follows it until its task list answers 404 (see followCancelled).
 */
export const BUSY_DELETING = 'deleting';

/**
 * What a task keeps its dataset busy with, in the form of the Registry's busy state, or null for a task that does not
 * (another tool, or one that ended).
 * @param {{ taskId: string, toolId?: string, state?: string, progressPercent?: number | null } | null | undefined} task
 * @returns {{ kind: string, taskId: string, progress: number | null } | null}
 */
export function busyOfTask(task) {
    const kind = task ? BUSY_TOOLS[task.toolId] : undefined;
    if (!kind || !isActiveState(task.state)) return null;
    return { kind, taskId: task.taskId, progress: task.progressPercent ?? null };
}

// Whether the user may read the task list of a dataset (setAccessCheck): (dataset) => boolean | Promise<boolean>, or null
// when the app installed none (every list is read)
/** @type {((dataset: any) => boolean | Promise<boolean>) | null} */
let accessCheck = null;

const stores = new Map(); // datasetKey -> { tasks: Map, loaded, gone, timerId, dataset, refs, _started }

function getStore(dataset) {
    const k = datasetKey(dataset);
    let ent = stores.get(k);
    if (!ent) {
        ent = {
            // loaded: the server returned the list at least once. Until then `tasks` is empty
            // because nothing was fetched, not because the dataset has no tasks
            tasks: new Map(), loaded: false, timerId: null, dataset, refs: 0, watchers: 0, _started: false, _lastSig: null,
            // fetches: the sequence of the task-list requests, applied: the newest one whose answer was applied
            fetches: 0, applied: 0,
            idleStreak: 0, stream: null, streamUp: false, streamFailedAt: 0,
            // gone: the task list answered 404, the dataset was deleted (see 'datasetGone')
            gone: false,
            // readable: whether the user may read the task list (null until the access check answered), access: that
            // answer on its way; refused: the list is not read (the check said no, or the Registry refused it)
            readable: accessCheck ? null : true, access: null, refused: false
        };
        stores.set(k, ent);
    }
    return ent;
}

// Read-only lookup: never resurrects a released dataset, so a consumer can't mistake
// a frozen snapshot for live data and wait forever on a state that will never change.
function peekStore(dataset) {
    return stores.get(datasetKey(dataset));
}

function hasActive(ent) {
    // A deleted dataset runs nothing any more, whatever its last list said; a list that is not read shows nothing running
    if (ent.gone || ent.refused) return false;
    for (const t of ent.tasks.values()) {
        if (isActiveState(t.state)) return true;
    }
    return false;
}

// Cheap snapshot signature: which task carries which state/progress/phase/error, and the files a
// succeeded build waits for (they arrive without a change of the task's state), what the row offers
// (`actions`), whether a node keeps it queued, who cancelled it and the label of its target.
// Lets us tell (in O(n) string compare) whether a fetch actually changed anything.
function computeSignature(ent) {
    return Array.from(ent.tasks.values())
        .sort((a, b) => String(a.taskId).localeCompare(String(b.taskId)))
        .map(t => `${t.taskId}:${t.state}:${t.progressPercent ?? ''}:${t.phaseMessage ?? ''}:${t.errorType ?? ''}:` +
            `${t.waitingForFiles ? (t.missingFiles ?? []).join(',') : '-'}:` +
            `${(t.actions ?? []).join(',')}:${t.waitingForNode ? 1 : 0}:${t.cancelledBy ?? ''}:${t.targetLabel ?? ''}`)
        .join('|');
}

// ----- busy datasets -----

// datasetKey -> { dataset, kinds: Map<taskId, busy kind or null>, last: Map<taskId, last listed summary>,
//                cancelled: Set<taskId> the user cancelled }
const busyTracks = new Map();

// acquire/release option of the references that follow a dataset without showing it: they never open its stream
const BACKGROUND = Object.freeze({ background: true });

// datasetKey -> { dataset, taskId }: the datasets of the imports the user cancelled, followed until they are gone
const removals = new Map();

// The dataset of a cancelled import is gone: the store lets it go
function endRemoval(ent) {
    const key = datasetKey(ent.dataset);
    if (!removals.delete(key)) return;
    TaskMonitor.release(ent.dataset, BACKGROUND);
}

// datasetKey|taskId of the tracked tasks being asked for by id
const lookingUp = new Set();

// The tracked task ended: told once, and let go with the reference trackBusy took when it was the last one
function endBusy(ent, track, taskId, task, gone) {
    const kind = track.kinds.get(taskId) || BUSY_TOOLS[task?.toolId] || null;
    // A task the user cancelled ended cancelled, also when its dataset went before its list said so
    if (track.cancelled.delete(taskId) && !(task && isTerminalState(task.state))) {
        task = { taskId, toolId: task?.toolId ?? toolOfBusy(kind), ...task, state: 'Deleted' };
    }
    track.kinds.delete(taskId);
    track.last.delete(taskId);
    emit('busyEnded', { dataset: ent.dataset, taskId, task, gone, kind });
    if (kind === IMPORTING) emit('importEnded', { dataset: ent.dataset, taskId, task, gone });
    if (track.kinds.size === 0) {
        busyTracks.delete(datasetKey(ent.dataset));
        TaskMonitor.release(ent.dataset, BACKGROUND);
    }
}

// The tracked tasks of a dataset that ended (their task is terminal, or the dataset is gone) are told once, and let go.
// A tracked task the list does not have (the list holds the newest TAKE tasks: many builds push it out) is asked for
// by id, so it is not followed for ever
function settleBusy(ent, gone = false) {
    const track = busyTracks.get(datasetKey(ent.dataset));
    if (!track) return;
    for (const taskId of [...track.kinds.keys()]) {
        const task = ent.tasks.get(taskId) ?? null;
        if (task) track.last.set(taskId, task);
        if (gone || (task && isTerminalState(task.state))) endBusy(ent, track, taskId, task ?? track.last.get(taskId) ?? null, gone);
        else if (!task) lookUpBusy(ent, taskId);
    }
}

// The tracked task `taskId` that the list left out, as GET /tasks/{id} says: ended when it is terminal or not found
async function lookUpBusy(ent, taskId) {
    const ds = ent.dataset;
    const id = `${datasetKey(ds)}|${taskId}`;
    if (lookingUp.has(id) || typeof ds.getTask !== 'function') return;
    lookingUp.add(id);
    let status = null;
    try {
        status = await ds.getTask(taskId);
    } catch (err) {
        // Not reachable now (offline, a server error): the next poll asks again
        if (!isNotFound(err)) return;
    } finally {
        lookingUp.delete(id);
    }
    const track = busyTracks.get(datasetKey(ds));
    if (!track?.kinds.has(taskId) || ent.gone) return;
    const last = track.last.get(taskId) ?? null;
    if (!status) {
        // The task is not found any more (removed): it ended as it was last seen
        endBusy(ent, track, taskId, last, false);
        return;
    }
    const task = { ...last, ...status };
    track.last.set(taskId, task);
    if (isTerminalState(task.state)) endBusy(ent, track, taskId, task, false);
}

// ----- who reads the list -----

/**
 * Whether the user may read the task list of the dataset of `ent`: the access check, asked once per store. A check that
 * fails (the list of the organizations could not be read) answers null: the list is not asked for, and the next poll asks
 * the check again, so no request goes to a list the user may not read. A store whose list may be read opens its event
 * stream once it knows.
 * @returns {Promise<boolean | null>}
 */
function readable(ent) {
    if (ent.refused) return Promise.resolve(false);
    if (ent.readable !== null) return Promise.resolve(ent.readable);
    ent.access ??= Promise.resolve()
        .then(() => accessCheck(ent.dataset))
        .then(ok => ok === true, () => null)
        .then(ok => {
            if (ok === null) {
                ent.access = null;
                return null;
            }
            if (ent.readable === null) ent.readable = ok;
            if (ent.readable) _updateStream(ent);
            return ent.readable;
        });
    return ent.access;
}

// The list of the dataset is not read: the store is loaded and empty, follows nothing more, and says so once
function refuse(ent) {
    if (ent.refused) return;
    ent.refused = true;
    ent.readable = false;
    ent.loaded = true;
    ent.tasks.clear();
    _clearTimer(ent);
    _closeStream(ent);
    emit('tasksUpdated', { dataset: ent.dataset });
}

// ----- core operations -----

async function _fetch(ent) {
    const ds = ent.dataset;
    if (ent.gone || ent.refused) return;
    if (ent.readable !== true) {
        const ok = await readable(ent);
        if (stores.get(datasetKey(ds)) !== ent || ok === null) return;
        if (!ok) {
            refuse(ent);
            return;
        }
    }
    const seq = ++ent.fetches;
    try {
        const arr = await ds.getTasks({ take: TAKE }) || [];
        outage.answered();
        // The store was released while the list was on its way, or a later request has answered already: this
        // answer is older than what the store shows, and applying it would bring back a state that is over
        if (stores.get(datasetKey(ds)) !== ent || seq < ent.applied) return;
        ent.applied = seq;

        ent.tasks.clear();
        for (const t of arr) ent.tasks.set(t.taskId, t);
        ent.loaded = true;
        settleBusy(ent);

        // Notify generic listeners (e.g. the Tasks tab) when the snapshot changed.
        const sig = computeSignature(ent);
        if (sig !== ent._lastSig) {
            ent._lastSig = sig;
            ent.idleStreak = 0;
            emit('tasksUpdated', { dataset: ds });
        } else {
            ent.idleStreak++;
        }
        // Every list shown, changed or not, with the number of its request (see listRequests): a reader that waits
        // for a list asked for after some moment knows it from this one
        emit('tasksListed', { dataset: ds, request: seq });
    } catch (err) {
        if (stores.get(datasetKey(ds)) !== ent) return;
        // No answer (the server cannot be reached): the next poll asks again, and the outage is logged once
        if (outage.failed(err)) return;
        outage.answered();
        // The Registry does not give this user the list (not a member of the organization, or no longer signed in)
        if (isForbidden(err) || isUnauthorized(err)) {
            refuse(ent);
            return;
        }
        if (isNotFound(err)) {
            // The dataset was deleted (a rolled back import): nothing left to poll
            if (!ent.gone) {
                ent.gone = true;
                _clearTimer(ent);
                _closeStream(ent);
                emit('datasetGone', { dataset: ds, error: err });
                settleBusy(ent, true);
                endRemoval(ent);
            }
            return;
        }
        console.error('taskMonitor: fetch failed', err);
    }
}

// ----- polling timer -----

function _scheduleTick(ent) {
    _clearTimer(ent);
    if (!ent._started || ent.gone || ent.refused) return;
    _updateStream(ent);
    const delay = nextPollDelay({
        // The dataset of a cancelled import is about to go: followed at the pace of a running task
        hidden: isHidden(), active: hasActive(ent) || removals.has(datasetKey(ent.dataset)), idleStreak: ent.idleStreak, pushed: ent.streamUp
    });
    if (delay == null) return; // hidden: visibilitychange refreshes and reschedules
    // Await the fetch before rescheduling to avoid overlapping/out-of-order requests
    ent.timerId = setTimeout(async () => { await _fetch(ent); _scheduleTick(ent); }, delay);
}

// Activity (a new build, files added, a user refresh) brings the fast cadence back
function _wake(ent) {
    ent.idleStreak = 0;
    _scheduleTick(ent);
}

// ----- change notifications (server-sent events) -----

function _streamWanted(ent) {
    return ent._started && ent.readable === true && !ent.refused && ent.watchers > 0 && !isHidden() && !uploading &&
        ent.dataset?.registry && ent.dataset?.baseApi &&
        typeof globalThis.ReadableStream !== 'undefined' &&
        Date.now() - ent.streamFailedAt > STREAM_RETRY_MS;
}

function _updateStream(ent) {
    if (!_streamWanted(ent)) {
        _closeStream(ent);
        return;
    }
    if (ent.stream) return;

    const controller = new AbortController();
    ent.stream = controller;
    const registry = ent.dataset.registry;
    openEventStream({
        url: `${registry.url}${ent.dataset.baseApi}/tasks/events`,
        headers: registry.authHeaders ? registry.authHeaders() : {},
        signal: controller.signal,
        onOpen: () => {
            if (ent.stream !== controller) return;
            ent.streamUp = true;
            _scheduleTick(ent);
        },
        onEvent: e => {
            if (e.type === 'tasks') _fetch(ent).then(() => _scheduleTick(ent));
        },
        onClose: () => {
            if (ent.stream !== controller) return;
            ent.stream = null;
            ent.streamUp = false;
            ent.streamFailedAt = Date.now();
            _scheduleTick(ent);
        }
    });
}

function _closeStream(ent) {
    if (!ent.stream) return;
    const controller = ent.stream;
    ent.stream = null;
    ent.streamUp = false;
    controller.abort();
}

// ----- sign-out -----

// registry -> its 'logout' listener. The busy datasets that are followed in the background are the signed-in user's: after
// a sign-out nothing is shown for them, and polling them goes on anonymously (a 401 or 404 a round)
const logoutHooks = new WeakMap();

function hookLogout(dataset) {
    const registry = dataset?.registry;
    if (!registry || typeof registry.addEventListener !== 'function' || logoutHooks.has(registry)) return;
    const onLogout = () => {
        for (const track of [...busyTracks.values()]) if (track.dataset?.registry === registry) TaskMonitor.forgetBusy(track.dataset);
        for (const removal of [...removals.values()]) if (removal.dataset?.registry === registry) TaskMonitor.forgetBusy(removal.dataset);
    };
    logoutHooks.set(registry, onLogout);
    // lifetime: app (the client of a Registry lives as long as the page)
    registry.addEventListener('logout', onLogout);
}

// ----- page visibility and uploads -----

function onVisibilityChange() {
    for (const ent of stores.values()) {
        if (!ent._started) continue;
        if (isHidden()) {
            _clearTimer(ent);
            _closeStream(ent);
        } else {
            // Shown again: one refresh, then the normal schedule
            _fetch(ent).then(() => _wake(ent));
        }
    }
}

function onUploadActivity({ active }) {
    uploading = active;
    for (const ent of stores.values()) if (ent._started) _scheduleTick(ent);
}

let hooked = false;
function hookPage() {
    if (hooked) return;
    hooked = true;
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
    emitter.on(UPLOAD_ACTIVITY_EVENT, onUploadActivity);
}

function unhookPage() {
    if (!hooked || stores.size > 0) return;
    hooked = false;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
    emitter.off(UPLOAD_ACTIVITY_EVENT, onUploadActivity);
}

function _clearTimer(ent) {
    if (ent.timerId != null) {
        clearTimeout(ent.timerId);
        ent.timerId = null;
    }
}

// ----- event system -----

function emit(event, data) {
    const fn = TaskMonitor._listeners?.[event];
    if (!fn) return;
    for (const handler of fn) {
        try { handler(data); }
        catch { /* ignore */ }
    }
}

// ----- public API -----

const TaskMonitor = {
    /**
     * Take a reference on this dataset's monitor, starting it if idle.
     * Ref-counted so consumers that outlive the dataset screen (e.g. a bulk download
     * tracked from the persistent Header) keep receiving fresh data until they finish.
     * `background`: the reference only follows the dataset (a busy row, a cancelled import): it keeps the polling
     * going and never opens the event stream. Pass the same option to release().
     * @param {any} dataset
     * @param {{ background?: boolean }} [options]
     */
    acquire(dataset, { background = false } = {}) {
        const ent = getStore(dataset);
        ent.refs++;
        if (!background) ent.watchers++;
        ent.dataset = dataset;
        hookLogout(dataset);
        if (ent._started) {
            // The first consumer that shows a dataset that was only followed opens its stream
            if (!background && ent.watchers === 1) _scheduleTick(ent);
            return;
        }
        ent._started = true;
        hookPage();
        if (!isHidden()) _fetch(ent);
        _scheduleTick(ent);
    },

    /**
     * Drop a reference (with the option it was taken with); the last one stops polling and discards the snapshot.
     * @param {any} dataset
     * @param {{ background?: boolean }} [options]
     */
    release(dataset, { background = false } = {}) {
        const ent = peekStore(dataset);
        if (!ent) return;
        ent.refs = Math.max(0, ent.refs - 1);
        if (!background) ent.watchers = Math.max(0, ent.watchers - 1);
        if (ent.refs > 0) {
            // The last consumer that showed it has gone: only followed now, so its stream closes
            if (!background && ent.watchers === 0) _scheduleTick(ent);
            return;
        }
        ent._started = false;
        _clearTimer(ent);
        _closeStream(ent);
        stores.delete(datasetKey(dataset));
        unhookPage();
    },

    /** Trigger an immediate refresh (e.g. user hit Refresh, tab activated). Returns the in-flight fetch promise so callers can await freshness. */
    forceRefresh(dataset) {
        // A released store stays released: nobody reads it, and a refresh would bring back a store that nothing frees
        const ent = peekStore(dataset);
        if (!ent) return Promise.resolve();
        return _fetch(ent).then(() => { if (ent._started) _wake(ent); });
    },

    /** Hint that new files were added (may spawn new build tasks). */
    onFilesAdded(dataset) {
        const ent = peekStore(dataset);
        if (ent && ent._started) _fetch(ent).then(() => _wake(ent));
    },

    /**
     * How many task-list requests of this dataset were asked for so far, or null when the dataset is not followed
     * (or was deleted): no list will come. A 'tasksListed' with a higher `request` answers a request asked after now.
     */
    listRequests(dataset) {
        const ent = peekStore(dataset);
        return ent && !ent.gone && !ent.refused ? ent.fetches : null;
    },

    /**
     * Installs the check of whether the user may read the task list of a dataset (the app's: libs/tasks/taskAccess); null
     * reads every list. It applies to the datasets followed from then on.
     * @param {((dataset: any) => boolean | Promise<boolean>) | null} check
     */
    setAccessCheck(check) {
        accessCheck = check;
    },

    /**
     * Whether the user may read the task list of `dataset` as the store knows it now: true, false, or null while the
     * access check has not answered (listReadable waits for it).
     * @param {any} dataset
     * @returns {boolean | null}
     */
    listAccess(dataset) {
        const ent = peekStore(dataset);
        if (!ent) return accessCheck ? null : true;
        return ent.refused ? false : ent.readable;
    },

    /**
     * Whether the user may read the task list of `dataset` (the Tasks tab, the list a dialog reads its task from): the
     * answer of the access check, false once the Registry refused the list. A dataset that is not followed is asked now.
     * @param {any} dataset
     * @returns {Promise<boolean>}
     */
    listReadable(dataset) {
        const ent = peekStore(dataset);
        if (ent) return readable(ent).then(ok => ok === true);
        if (!accessCheck) return Promise.resolve(true);
        return Promise.resolve().then(() => accessCheck(dataset)).then(ok => ok === true, () => false);
    },

    /** Whether the server has returned this dataset's task list at least once. */
    isLoaded(dataset) {
        return peekStore(dataset)?.loaded === true;
    },

    /** Get all task summaries for a dataset (TaskSummaryDto[]). */
    getTasks(dataset) {
        const ent = peekStore(dataset);
        return ent ? Array.from(ent.tasks.values()) : [];
    },

    /** Get a single task by taskId, or null. */
    getTask(dataset, taskId) {
        const ent = peekStore(dataset);
        if (!ent) return null;
        return ent.tasks.get(taskId) || null;
    },

    /**
     * Whether the server answered 404 to this dataset's task list: the dataset was deleted (a rolled
     * back import) and its tasks will not change any more.
     */
    isGone(dataset) {
        return peekStore(dataset)?.gone === true;
    },

    /** Does this dataset have any active tasks? (never a dataset that is gone) */
    hasActiveTasks(dataset) {
        const ent = peekStore(dataset);
        return ent ? hasActive(ent) : false;
    },

    /**
     * Tracks a task that keeps `dataset` busy (an import, a rescan) until it ends: the dataset's monitor stays acquired
     * while the task runs, whoever closes or leaves, and 'busyEnded' tells when it is over. One task is tracked once.
     * A store that is already followed and does not list the task yet asks for its list now, so the readers of getBusy
     * see the task at once (a rescan just started). The import the user cancelled is not tracked again once its end
     * was told: the Registry still says that it keeps its dataset busy while its worker stops (in the dataset list, in
     * the 409 of a request), and a page that tracks it from that would tell "Import cancelled" once more; its dataset is
     * followed until it is gone (followCancelled), and 'datasetGone' says when.
     * @param {any} dataset
     * @param {string | null | undefined} taskId
     * @param {string | null} [kind]  the busy kind, when known ('importing', 'rescanning'); else read from the task
     */
    trackBusy(dataset, taskId, kind = null) {
        if (!taskId) return;
        const key = datasetKey(dataset);
        let track = busyTracks.get(key);
        if (track?.kinds.has(taskId)) return;
        // followCancelled tracks the task before it follows the removal: a removal of this task that is not tracked has ended
        if (removals.get(key)?.taskId === taskId) return;
        const followed = peekStore(dataset)?._started === true;
        if (!track) {
            track = { dataset, kinds: new Map(), last: new Map(), cancelled: new Set() };
            busyTracks.set(key, track);
            TaskMonitor.acquire(dataset, BACKGROUND);
        }
        track.kinds.set(taskId, kind);
        const ent = peekStore(dataset);
        if (followed && ent && !ent.tasks.has(taskId)) _fetch(ent).then(() => { if (ent._started) _wake(ent); });
    },

    /**
     * Stops tracking the busy tasks of `dataset` without telling that they ended, and lets the monitor go: the user
     * deletes the dataset, which stops its task.
     * @param {any} dataset
     */
    forgetBusy(dataset) {
        const key = datasetKey(dataset);
        const removal = removals.get(key);
        if (removal) {
            removals.delete(key);
            TaskMonitor.release(removal.dataset, BACKGROUND);
        }
        const track = busyTracks.get(key);
        if (!track) return;
        busyTracks.delete(key);
        TaskMonitor.release(track.dataset, BACKGROUND);
    },

    /**
     * The user cancelled `task`, a task that keeps its dataset busy: it ends cancelled for the readers of 'busyEnded' and
     * 'importEnded' (the notice says "Import cancelled", also when the dataset is deleted before the task list says it
     * ended). The dataset of a cancelled import is deleted by the Registry: the store follows it until it is gone, getBusy
     * says it is being deleted meanwhile, and 'datasetGone' tells when it is. An import of a file from a URL that the
     * store follows (its dialog was closed, URL_IMPORT_KIND) ends cancelled the same way, and its own notice tells it.
     * @param {any} dataset
     * @param {{ taskId: string, toolId?: string | null }} task
     * @returns {boolean}  whether the import notice tells how the task ended (an import): the caller says nothing more
     */
    followCancelled(dataset, task) {
        const track = busyTracks.get(datasetKey(dataset));
        if (task?.taskId && track?.kinds.get(task.taskId) === URL_IMPORT_KIND) {
            track.cancelled.add(task.taskId);
            return true;
        }
        const kind = BUSY_TOOLS[task?.toolId];
        if (!kind || !task.taskId) return false;
        TaskMonitor.trackBusy(dataset, task.taskId, kind);
        busyTracks.get(datasetKey(dataset))?.cancelled.add(task.taskId);
        if (kind !== IMPORTING) return false;
        const key = datasetKey(dataset);
        if (!removals.has(key)) {
            removals.set(key, { dataset, taskId: task.taskId });
            TaskMonitor.acquire(dataset, BACKGROUND);
        }
        return true;
    },

    /**
     * What the store says `dataset` is busy with: the first task of its list that keeps it busy, as
     * { kind, taskId, progress }, else 'deleting' while the dataset of an import the user cancelled is not gone yet, or
     * null (none runs, the list is not loaded, the dataset is gone).
     * @param {any} dataset
     * @returns {{ kind: string, taskId: string, progress: number | null } | null}
     */
    getBusy(dataset) {
        const ent = peekStore(dataset);
        if (!ent || ent.gone) return null;
        for (const task of ent.tasks.values()) {
            const busy = busyOfTask(task);
            if (busy) return busy;
        }
        const removal = removals.get(datasetKey(dataset));
        return removal ? { kind: BUSY_DELETING, taskId: removal.taskId, progress: null } : null;
    },

    /** Subscribe to events (tasksUpdated, datasetGone, busyEnded, importEnded). */
    on(event, fn) {
        (this._listeners[event] || (this._listeners[event] = [])).push(fn);
    },

    /** Unsubscribe from events. */
    off(event, fn) {
        const list = this._listeners[event];
        if (!list) return;
        this._listeners[event] = list.filter(f => f !== fn);
    },

    // Internal event listeners storage (accessed by emit())
    _listeners: {},

};

export default TaskMonitor;