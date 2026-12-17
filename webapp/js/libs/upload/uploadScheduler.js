/**
 * uploadScheduler - runs a queue of file uploads.
 *
 * A pool of request slots: the moment a request settles its slot takes the next request
 * (no timer between files). Concurrency follows the protocol limit (4 on HTTP/1.1, 16 on
 * HTTP/2) and the AIMD controller, which only backs off when the server asks for it (429 or
 * 503 with Retry-After). Retries follow the shared policy of useResilientUpload. A file
 * whose bytes are all sent is "processing" until the server answers: no progress, no ETA.
 * Counts and bytes are kept as the files change state; listeners get a snapshot at most
 * every `throttleMs`, so the dialog does not recompute anything per progress event.
 *
 * A request that gets no answer at all (status 0) may have lost the network rather than failed: the file then waits
 * until the Registry can be reached again (`reachability`) and is sent again by itself, without spending a retry. Only
 * when the server answered the very first question was the connection not lost: the failure then counts as a retry,
 * as any other. A wait that lasts too long (minutes) ends the file as failed, with a reason that says so.
 *
 * Pause and resume: `pause()` stops pumping and aborts the requests in flight whose files are still being
 * sent; their files stay in the queue as pending (a chunked file goes on from the chunks the server stored, any other
 * file is sent again). A file whose bytes are all sent is left to finish: aborting it could not tell whether the server
 * added it. `resume()` pumps again.
 *
 * Hold and stop: `hold()` is the state of a queue whose user is being asked whether to stop it: no file starts
 * (the pump checks it before it plans a job, so no slot is taken), and the requests in flight go on and finish.
 * `staying()` is then the number of files that will be in the dataset whatever the answer: the done ones and those
 * in flight. `unhold()` goes back to sending. `finishAndStop()` is the answer "stop": the files that wait are dropped, the
 * requests in flight finish (a file is never half added), and the queue then stops for good (`cancelAll()`). Meanwhile
 * the queue is stopping (`isStopping()`, `stopping` in the snapshot), which can last minutes for big files. A second
 * `finishAndStop()` while the first waits, and `cancelAll()`, abort the requests in flight: the way out of one that does not end.
 *
 * No DOM, no HTTP: `send(job, hooks)` performs the request(s) of a job (see uploadRequests).
 */
import { planNextJob } from './uploadPlanner';

export const STATUS = Object.freeze({
    PENDING: 'pending',
    UPLOADING: 'uploading',
    PROCESSING: 'processing',
    DONE: 'done',
    ERROR: 'error'
});

const SPEED_WINDOW_MS = 5000;
// The reason of a file whose server could not be reached for minutes (serverReachability)
export const CONNECTION_LOST_MESSAGE = 'No connection to the server for several minutes';

/**
 * @param {object} opts
 * @param {(job, hooks) => Promise<Array<object>>} opts.send performs a job; resolves with one
 *   result per item: `{ id, ok: true, entry }` or `{ id, ok: false, status, error, noRetry, retryAfter, conflictPath }`
 * @param {() => number} opts.maxConcurrency protocol limit (read on every scheduling decision)
 * @param {ReturnType<typeof import('./uploadSlots').createUploadSlots>} [opts.slots] request slots shared with the
 *   other queues of the page: a request starts only with a slot, so the queues together stay within the protocol limit
 * @param {object} opts.policy useResilientUpload(): maxRetries, shouldRetryStatus, computeRetryDelayMs, aimd
 * @param {ReturnType<typeof import('./serverReachability').createServerReachability>} [opts.reachability] waits until
 *   the Registry answers after a request that got no answer; without it such a failure is a retry as any other
 * @param {(job) => object} [opts.plan] groups ready items into a job (default: uploadPlanner)
 * @param {(snapshot) => void} [opts.onChange]
 * @param {(active: boolean) => void} [opts.onActivity] true when the first request starts, false when the queue is idle
 * @param {(item, entry) => void} [opts.onItemDone]
 * @param {(item) => void} [opts.onItemFailed] a file failed for good (after its retries); `item.conflictPath`
 *   is set when its name exists (409)
 * @param {number} [opts.throttleMs]
 * @param {{now: () => number, setTimeout: Function, clearTimeout: Function}} [opts.clock]
 */
export function createUploadScheduler(opts) {
    const clock = opts.clock ?? { now: () => Date.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: id => clearTimeout(id) };
    const plan = opts.plan ?? planNextJob;
    const throttleMs = opts.throttleMs ?? 250;

    const items = [];
    const byId = new Map();
    const counts = { total: 0, pending: 0, uploading: 0, processing: 0, done: 0, error: 0 };
    const inFlight = new Map(); // job id -> { job, controller }
    const retryTimers = new Set();
    // The waits of files that lost the connection: cancelAll() ends them
    const connectionWaits = new Set();
    const samples = [];
    let totalBytes = 0;
    let bytesSent = 0;
    let doneBytes = 0;
    let jobSeq = 0;
    let notifyTimer = null;
    let lastNotify = -Infinity;
    let active = false;
    let stopped = false;
    let paused = false;
    // The user is being asked whether to stop: no request starts, those in flight finish
    let held = false;
    // The answer was "stop": held for good, and the queue stops when the last request in flight has settled
    let draining = false;
    /** @type {(() => void) | null} */
    let onDrained = null;
    /** @type {Promise<void> | null} */
    let drained = null;
    let startedAt = null;
    let endedAt = null;
    // Another queue gave a slot back: this one may start what it has ready
    const stopWaiting = opts.slots?.onRelease(() => pump()) ?? (() => {});

    function setStatus(item, status) {
        if (item.status === status) return;
        if (item.status) counts[item.status]--;
        counts[status]++;
        item.status = status;
    }

    // Back to what the server holds of the file (a chunked file's stored chunks, nothing for any other): a file that
    // waits, retries or failed shows those bytes, not 0
    function rewind(item) {
        setSent(item, item.storedBytes);
    }

    function setSent(item, sent) {
        const clamped = Math.max(0, Math.min(item.size, sent));
        bytesSent += clamped - item.bytesSent;
        item.bytesSent = clamped;
        item.progress = item.size > 0 ? (clamped / item.size) * 100 : 100;
    }

    function add(files) {
        for (const f of files) {
            const item = {
                id: f.id,
                file: f.file,
                name: f.name,
                path: f.path,
                size: f.size,
                overwrite: f.overwrite === true,
                // Resuming a stored chunked upload: its id, valid for the path it was started at (uploadRequests)
                fileId: f.fileId ?? null,
                fileIdFor: f.fileId ? f.path : null,
                conflictPath: null,
                status: null,
                progress: 0,
                bytesSent: 0,
                // What the server holds of a chunked file (uploadRequests reports it): kept while the file retries
                storedBytes: 0,
                errorMessage: '',
                retryCount: 0,
                canRetry: false,
                notBefore: 0,
                entry: null
            };
            setStatus(item, STATUS.PENDING);
            items.push(item);
            byId.set(item.id, item);
            counts.total++;
            totalBytes += item.size;
        }
        if (startedAt == null && items.length > 0) startedAt = clock.now();
        endedAt = null;
        pump();
        notify();
    }

    function concurrency() {
        return Math.max(1, Math.min(opts.maxConcurrency(), opts.policy.aimd.current));
    }

    function readyItems(now) {
        const ready = [];
        for (const item of items)
            if (item.status === STATUS.PENDING && item.notBefore <= now) ready.push(item);
        return ready;
    }

    // Fills every free slot now: called when files are added, when a request settles and
    // when a retry delay ends - never on a timer of its own
    function pump() {
        if (stopped) return;
        while (!paused && !held && inFlight.size < concurrency()) {
            const ready = readyItems(clock.now());
            const job = plan(ready);
            if (!job) break;
            if (opts.slots && !opts.slots.tryAcquire()) break;
            start(job);
        }
        updateActivity();
    }

    function start(job) {
        const id = ++jobSeq;
        const controller = new AbortController();
        inFlight.set(id, { job, controller, pausedByUser: false });
        for (const item of job.items) {
            setStatus(item, STATUS.UPLOADING);
            rewind(item);
            item.errorMessage = '';
        }

        const hooks = {
            signal: controller.signal,
            onProgress(itemId, sent) {
                const item = byId.get(itemId);
                if (item && item.status === STATUS.UPLOADING) {
                    setSent(item, sent);
                    notify();
                }
            },
            // The bytes of the file that the server holds (its status read, then each chunk stored). More than before:
            // the file moves on, so the failures before no longer count against its retries
            onStored(itemId, bytes) {
                const item = byId.get(itemId);
                if (!item || item.status !== STATUS.UPLOADING || !Number.isFinite(bytes)) return;
                if (bytes > item.storedBytes) item.retryCount = 0;
                item.storedBytes = Math.max(0, Math.min(item.size, bytes));
            },
            onUploaded(itemIds) {
                for (const itemId of itemIds) {
                    const item = byId.get(itemId);
                    if (item && item.status === STATUS.UPLOADING) {
                        setSent(item, item.size);
                        setStatus(item, STATUS.PROCESSING);
                    }
                }
                notify();
            }
        };

        Promise.resolve()
            .then(() => opts.send(job, hooks))
            .then(results => settle(id, job, results), error => settle(id, job, null, error));
    }

    function settle(id, job, results, error) {
        const entry = inFlight.get(id);
        inFlight.delete(id);
        // cancelAll() gave the slots of the requests it aborted back already
        if (stopped) return;
        // The slot goes back once the files of the request have their new state, so a queue it wakes (this one
        // included) sees them as they are
        const releaseSlot = () => { if (entry) opts.slots?.release(); };

        // Aborted by pause(): its files wait for resume() as they were, not failed and not counted as a retry
        if (entry?.pausedByUser) {
            for (const item of job.items) {
                if (item.status !== STATUS.UPLOADING) continue;
                rewind(item);
                setStatus(item, STATUS.PENDING);
            }
            // resume() may have come while this request was still ending: its slot is free now and nobody else
            // would start the files that went back to pending (pump does nothing while paused)
            releaseSlot();
            pump();
            notify(true);
            endDrainIfSettled();
            return;
        }

        const byItem = new Map((results ?? []).map(r => [r.id, r]));
        for (const item of job.items) {
            const r = byItem.get(item.id) ??
                { id: item.id, ok: false, status: 0, error: error?.message || 'Upload failed', noRetry: error?.name === 'AbortError' };
            if (r.ok) succeed(item, r.entry);
            else if (draining) drop(item);
            else if (lostConnection(r)) waitForConnection(item, r);
            else fail(item, r);
        }

        releaseSlot();
        pump();
        notify();
        endDrainIfSettled();
    }

    // A file of a queue that is stopping and was not added: dropped like the files that never started, with no retry
    // and no report of failure (the queue is being discarded)
    function drop(item) {
        rewind(item);
        item.notBefore = Number.POSITIVE_INFINITY;
        setStatus(item, STATUS.PENDING);
    }

    // The last request in flight of a stopping queue has settled: it stops for good
    function endDrainIfSettled() {
        if (!draining || inFlight.size > 0) return;
        notify(true);
        cancelAll();
    }

    function succeed(item, entry) {
        setSent(item, item.size);
        setStatus(item, STATUS.DONE);
        doneBytes += item.size;
        item.entry = entry ?? null;
        item.errorMessage = '';
        opts.policy.aimd.onSuccess();
        opts.onItemDone?.(item, entry);
    }

    // No answer at all, and not a request the user or the session stopped: the network may be gone
    function lostConnection(r) {
        return opts.reachability != null && r.status === 0 && !r.noRetry;
    }

    // Waits until the Registry can be reached, retries not spent; the server answering at once means the connection
    // was not lost, and the failure counts as a retry
    function waitForConnection(item, r) {
        rewind(item);
        item.notBefore = Number.POSITIVE_INFINITY;
        item.errorMessage = 'No connection, waiting to go on...';
        setStatus(item, STATUS.PENDING);

        const waiting = new AbortController();
        connectionWaits.add(waiting);
        void opts.reachability.waitForServer(waiting.signal).then(outcome => {
            connectionWaits.delete(waiting);
            if (stopped || outcome === 'aborted' || item.status !== STATUS.PENDING) return;
            if (outcome === 'reachable') fail(item, r);
            else if (outcome === 'timeout') failForGood(item, { ...r, error: CONNECTION_LOST_MESSAGE });
            else {
                item.notBefore = 0;
                item.errorMessage = '';
            }
            pump();
            notify();
        });
    }

    function fail(item, r) {
        rewind(item);

        // Back off only when the server says so: a single network error is not congestion
        if ((r.status === 429 || r.status === 503) && r.retryAfter != null)
            opts.policy.aimd.onFailure();

        // A transient status, or a refusal that the server says goes away by itself (`retryable`: an upload that is
        // still in progress, chunks that are missing)
        const canRetry = !r.noRetry && (r.retryable === true || opts.policy.shouldRetryStatus(r.status)) &&
            item.retryCount < opts.policy.maxRetries;
        if (canRetry) {
            const delay = opts.policy.computeRetryDelayMs(item.retryCount, r.retryAfter ?? null);
            item.retryCount++;
            // Waiting: only the timer below makes the file ready, not a comparison with the clock, so a clock that
            // was set back meanwhile cannot leave the file with nothing to start it
            item.notBefore = Number.POSITIVE_INFINITY;
            item.errorMessage = `Retrying... (${item.retryCount}/${opts.policy.maxRetries})`;
            setStatus(item, STATUS.PENDING);
            let timer = null;
            let fired = false;
            timer = clock.setTimeout(() => {
                fired = true;
                retryTimers.delete(timer);
                item.notBefore = 0;
                pump();
            }, delay);
            if (!fired) retryTimers.add(timer);
            return;
        }

        failForGood(item, r);
    }

    // The file stays failed until the user retries it (when it can succeed if sent again)
    function failForGood(item, r) {
        rewind(item);
        item.errorMessage = r.error || 'Upload failed';
        item.canRetry = !r.noRetry;
        item.conflictPath = r.conflictPath ?? null;
        setStatus(item, STATUS.ERROR);
        opts.onItemFailed?.(item);
    }

    function retry(id) {
        const item = byId.get(id);
        if (!item || item.status !== STATUS.ERROR) return;
        item.retryCount = 0;
        item.notBefore = 0;
        item.canRetry = false;
        item.errorMessage = '';
        item.conflictPath = null;
        setStatus(item, STATUS.PENDING);
        endedAt = null;
        pump();
        notify();
    }

    // Only what can succeed when sent again: a refusal (noRetry) stays failed with its reason
    function retryFailed() {
        for (const item of items) if (item.status === STATUS.ERROR && item.canRetry) retry(item.id);
    }

    /**
     * Sends a failed file again with a new decision: another dataset path (Keep both) or
     * `overwrite` (Replace), after the conflict prompt answered a 409.
     * @param {string} id @param {{ path?: string, overwrite?: boolean }} changes
     */
    function requeue(id, changes) {
        const item = byId.get(id);
        if (!item || item.status !== STATUS.ERROR) return;
        if (changes.path != null) {
            // Another destination is another upload: nothing of it is stored yet
            if (changes.path !== item.path) {
                item.storedBytes = 0;
                rewind(item);
            }
            item.path = changes.path;
            item.name = changes.path;
        }
        if (changes.overwrite != null) item.overwrite = changes.overwrite;
        retry(id);
    }

    // Stops everything: requests in flight are aborted, queued and retrying files are dropped. The state it stops in is
    // published once (`stopped`, no longer `stopping`): notify() sends nothing after the stop, and a surface that outlives
    // the queue must not show it stopping for good
    function cancelAll() {
        const wasStopped = stopped;
        stopped = true;
        for (const timer of retryTimers) clock.clearTimeout(timer);
        retryTimers.clear();
        for (const waiting of connectionWaits) waiting.abort();
        connectionWaits.clear();
        stopWaiting();
        for (const { controller } of inFlight.values()) {
            controller.abort();
            opts.slots?.release();
        }
        inFlight.clear();
        if (notifyTimer != null) clock.clearTimeout(notifyTimer);
        notifyTimer = null;
        updateActivity();
        if (!wasStopped) opts.onChange?.(snapshot());
        const waiter = onDrained;
        onDrained = null;
        waiter?.();
    }

    /** Stops sending: nothing new starts, and the requests whose files are still being sent are aborted. */
    function pause() {
        if (stopped || paused) return;
        paused = true;
        for (const entry of inFlight.values()) {
            // All bytes sent (processing): the server is adding the file, let it finish
            if (!entry.job.items.every(item => item.status === STATUS.UPLOADING)) continue;
            entry.pausedByUser = true;
            entry.controller.abort();
        }
        updateActivity();
        notify(true);
    }

    function resume() {
        if (stopped || !paused) return;
        paused = false;
        pump();
        notify(true);
    }

    /** Nothing new starts while the user is asked whether to stop; the requests in flight go on and finish. */
    function hold() {
        if (stopped || held) return;
        held = true;
        notify(true);
    }

    /** The answer was "keep uploading": the files that wait start again. */
    function unhold() {
        if (stopped || draining || !held) return;
        held = false;
        pump();
        notify(true);
    }

    /**
     * The files that are in the dataset once the queue stops, whatever is asked meanwhile: the done ones and those in
     * flight, which finish. Read from the live counts, not from a snapshot, which can be up to `throttleMs` old.
     */
    function staying() {
        // Assumes the requests in flight succeed: one that fails meanwhile is dropped by the stop, so fewer files may stay
        // (the notice after the stop reads the files that are done, the true count)
        return counts.done + counts.uploading + counts.processing;
    }

    /** Whether the answer was "stop" and the queue waits for the requests in flight before it stops for good. */
    function isStopping() {
        return draining && !stopped;
    }

    /** Whether the queue has stopped for good (cancelAll, or the end of a stop): it sends nothing more. */
    function isStopped() {
        return stopped;
    }

    /**
     * The answer "stop": the files that wait are dropped, the requests in flight finish, and the queue then stops for
     * good. Resolves when it has stopped. A queue that stopped already resolves at once.
     * @returns {Promise<void>}
     */
    function finishAndStop() {
        if (stopped) return Promise.resolve();
        // A second "stop" while the first waits for the requests in flight is the user's way out of a request that does
        // not end: those requests are aborted now
        if (drained) {
            cancelAll();
            return drained;
        }
        held = true;
        draining = true;
        for (const timer of retryTimers) clock.clearTimeout(timer);
        retryTimers.clear();
        for (const waiting of connectionWaits) waiting.abort();
        connectionWaits.clear();
        drained = new Promise(resolve => {
            onDrained = resolve;
            // The user sees at once that the queue stops (and what it waits for), not at the next change of a file
            notify(true);
            endDrainIfSettled();
        });
        return drained;
    }

    function isIdle() {
        return counts.pending + counts.uploading + counts.processing === 0;
    }

    function updateActivity() {
        const nowActive = !stopped && inFlight.size > 0;
        if (nowActive !== active) {
            active = nowActive;
            opts.onActivity?.(active);
        }
        if (isIdle() && items.length > 0 && endedAt == null) endedAt = clock.now();
    }

    function speed(now) {
        samples.push({ t: now, bytes: bytesSent });
        while (samples.length > 2 && samples[0].t < now - SPEED_WINDOW_MS) samples.shift();
        const first = samples[0];
        const dt = now - first.t;
        return dt > 0 ? Math.max(0, ((bytesSent - first.bytes) / dt) * 1000) : 0;
    }

    function snapshot() {
        const now = clock.now();
        const bps = speed(now);
        // Files being processed by the server are fully sent: they add nothing to the ETA
        const remaining = totalBytes - bytesSent;
        return {
            counts: { ...counts },
            totalBytes,
            bytesSent,
            // What was added to the dataset: the sizes of the files that are done
            doneBytes,
            speed: bps,
            eta: bps > 0 ? remaining / bps : null,
            done: isIdle(),
            paused,
            held,
            // The answer was "stop": the queue waits for the files in flight (counts.uploading + counts.processing)
            stopping: isStopping(),
            // Stopped for good: the last snapshot the queue publishes says so
            stopped,
            startedAt,
            endedAt,
            items
        };
    }

    // Throttled: at most one snapshot per throttleMs, the last change always delivered; `immediate`: a change the
    // user made (pause, resume) shows at once
    function notify(immediate = false) {
        if (!opts.onChange || stopped) return;
        const now = clock.now();
        const wait = lastNotify + throttleMs - now;
        if (wait <= 0 || immediate || isIdle()) {
            if (notifyTimer != null) {
                clock.clearTimeout(notifyTimer);
                notifyTimer = null;
            }
            lastNotify = now;
            opts.onChange(snapshot());
            return;
        }
        if (notifyTimer == null) {
            notifyTimer = clock.setTimeout(() => {
                notifyTimer = null;
                lastNotify = clock.now();
                opts.onChange(snapshot());
            }, wait);
        }
    }

    return {
        add,
        retry,
        retryFailed,
        requeue,
        cancelAll,
        pause,
        resume,
        hold,
        unhold,
        staying,
        isStopping,
        isStopped,
        finishAndStop,
        snapshot
    };
}
