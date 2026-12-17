/**
 * useUploadQueue - the upload scheduler wired for a Vue component: concurrency from
 * the negotiated protocol, the shared retry policy, a snapshot refreshed at most 4 times a
 * second, and an "uploading" signal on the event bus (the task monitor pauses its event
 * stream meanwhile, so it does not take one of the browser's 6 HTTP/1.1 connections).
 *
 * The component renders `state.value` (counts, bytes, speed, ETA, rows); rows are the
 * scheduler's own objects, so `rows()` returns copies for the list it shows.
 */
import { shallowRef } from 'vue';
import emitter from '@/libs/eventBus';
import { createUploadScheduler } from '@/libs/upload/uploadScheduler';
import { negotiatedProtocol, uploadConcurrency, MULTIPLEXED_STREAMS } from '@/libs/upload/protocolLimits';
import { sharedUploadSlots } from '@/libs/upload/uploadSlots';
import { createServerReachability } from '@/libs/upload/serverReachability';
import reg from '@/libs/api/sharedRegistry';
import { useResilientUpload } from '@/composables/useResilientUpload';
import { UPLOAD_ACTIVITY_EVENT } from '@/libs/upload/uploadEvents';
import { splatLodWarning } from '@/libs/upload/splatLodFolder';
import { notify } from '@/libs/notify';

let nextItemId = 0;

/** @type {ReturnType<typeof createServerReachability>|null} */
let pageReachability = null;

/**
 * The page's watch of the connection to the Registry: every queue (a dataset's, /upload's) whose files lost the
 * connection waits on the same questions. Any HTTP answer to a GET of the version means the server can be reached.
 */
function reachability() {
    pageReachability ??= createServerReachability({
        probe: signal => reg.sys.ping({ signal }).then(() => true, () => false)
    });
    return pageReachability;
}

/**
 * @param {object} opts
 * @param {(job, hooks) => Promise<Array>} opts.send the request layer (uploadRequests().send)
 * @param {(job) => object} [opts.plan] request planning (default: bundles and chunks)
 * @param {(item, entry) => void} [opts.onItemDone]
 * @param {(item) => void} [opts.onItemFailed] a file failed for good (`item.conflictPath`: its name exists)
 * @param {(snapshot) => void} [opts.onIdle] the queue has nothing left to do
 * @param {boolean} [opts.announceActivity] emit the "uploading" signal (default true); the app-wide store of the
 *   dataset uploads (stores/uploads.js) has several queues and emits the one signal itself
 * @param {(active: boolean) => void} [opts.onActivity] the queue started or stopped sending
 */
export function useUploadQueue(opts) {
    const state = shallowRef(null);
    // AIMD can grow up to what a multiplexed connection allows; the protocol limit caps it
    const resilience = useResilientUpload({ parallelUploads: MULTIPLEXED_STREAMS });

    const scheduler = createUploadScheduler({
        send: opts.send,
        plan: opts.plan,
        policy: resilience,
        maxConcurrency: () => uploadConcurrency(negotiatedProtocol()),
        // The limit is the page's: every queue (a dataset's, /upload's) takes its requests from the same slots
        slots: sharedUploadSlots,
        // A request that got no answer waits for the connection instead of spending its retries
        reachability: reachability(),
        onItemDone: opts.onItemDone,
        onItemFailed: opts.onItemFailed,
        onActivity: active => {
            if (opts.announceActivity !== false) emitter.emit(UPLOAD_ACTIVITY_EVENT, { active });
            opts.onActivity?.(active);
        },
        onChange: snapshot => {
            state.value = snapshot;
            // The state a queue stops in is no end of its files: the cancel that stopped it tells how it ended
            if (snapshot.done && !snapshot.stopped) opts.onIdle?.(snapshot);
        }
    });

    return {
        state,
        /**
         * @param {Array<{file: File, path: string, overwrite?: boolean, fileId?: string}>} files  `path` is the dataset
         *   path (the name it gets: Keep both changes it); `overwrite` replaces a file that has it (Replace);
         *   `fileId` resumes the stored chunked upload that has it (at its `path`). A selection that holds a
         *   `lod-meta.json` (a SOG level-of-detail splat folder, not supported) gets a warning, and is queued all the same
         */
        add(files) {
            // The one step before the queue that the dataset upload and /upload share: a splat folder that
            // DroneDB does not read gets its warning here, whichever page the files come from. The files are still queued
            const lodWarning = splatLodWarning(files);
            if (lodWarning) notify.warn(lodWarning, { summary: 'Splat folder not supported', life: 'long' });

            scheduler.add(files.map(({ file, path, overwrite, fileId }) => ({
                id: `u${++nextItemId}`,
                file,
                name: path,
                path,
                overwrite: overwrite === true,
                fileId,
                size: file.size
            })));
        },
        /** Stops sending: the file being sent is aborted and waits, a chunked one goes on where it was. */
        pause: () => scheduler.pause(),
        resume: () => scheduler.resume(),
        retry: id => scheduler.retry(id),
        retryFailed: () => scheduler.retryFailed(),
        /** @param {string} id @param {{ path?: string, overwrite?: boolean }} changes */
        requeue: (id, changes) => scheduler.requeue(id, changes),
        /**
         * The one way the Hub cancels an upload. `confirm({ staying })` asks the user first: when it answers false
         * nothing happens. While it is open the queue is held (no file starts, the requests in flight go on), and
         * `staying` is the number of files that are in the dataset whatever the answer: the done ones and those in
         * flight. "Keep uploading" (false) lets the files that wait start again. "Stop" (true) drops the files that
         * wait, lets the requests in flight finish, and stops the queue for good; `cleanup()` then undoes what the
         * upload left on the server: /upload rolls its share batch back (ShareApi.rollback), the dataset page passes
         * none, because the files already sent stay. Without `confirm` the stop is synchronous: the requests in flight are
         * aborted (the session ended, the page was left). A failing cleanup does not throw: the queue is stopped
         * either way, and the caller gets the error to tell the user.
         * A cancel while the queue is stopping (`state.stopping`: it waits for the files being sent) is the way out of a
         * request that does not end: the requests in flight are aborted now and nothing is asked. It answers
         * `cancelled: false`, as does a confirmed cancel that finds the queue stopped by another one meanwhile: the cancel
         * that began the stop reports its end (its cleanup, its notice), so the user is told once. A cancel of a queue that has
         * stopped (a Stop now pressed after the end of the stop) does nothing and answers `cancelled: false` too: its
         * cleanup ran once, with the cancel that stopped it.
         * @param {object} [steps]
         * @param {(held: { staying: number }) => boolean | Promise<boolean>} [steps.confirm]
         * @param {() => unknown} [steps.cleanup]
         * @returns {Promise<{ cancelled: boolean, cleanupError: unknown, uploaded: number }>}  `uploaded`: the files
         *   that were added to the dataset when the queue stopped
         */
        async cancel({ confirm, cleanup } = {}) {
            if (scheduler.isStopped()) return { cancelled: false, cleanupError: null, uploaded: 0 };
            if (scheduler.isStopping()) {
                void scheduler.finishAndStop();
                return { cancelled: false, cleanupError: null, uploaded: 0 };
            }
            if (confirm) {
                scheduler.hold();
                let confirmed = false;
                try {
                    confirmed = await confirm({ staying: scheduler.staying() });
                } finally {
                    if (!confirmed) scheduler.unhold();
                }
                if (!confirmed || scheduler.isStopping() || scheduler.isStopped()) return { cancelled: false, cleanupError: null, uploaded: 0 };
                await scheduler.finishAndStop();
            } else {
                scheduler.cancelAll();
            }
            if (opts.announceActivity !== false) emitter.emit(UPLOAD_ACTIVITY_EVENT, { active: false });

            let cleanupError = null;
            if (cleanup) {
                try {
                    await cleanup();
                } catch (e) {
                    cleanupError = e;
                }
            }
            return { cancelled: true, cleanupError, uploaded: scheduler.snapshot().counts.done };
        },
        rows: filter => (state.value?.items ?? []).filter(filter ?? (() => true)).map(item => ({ ...item }))
    };
}
