/**
 * serverReachability - tells an upload that got no answer at all whether the network is gone, and waits until the
 * Registry can be reached again.
 *
 * An upload request that ends without an HTTP response (status 0) failed for one of two reasons: the connection to the
 * Registry is gone (Wi-Fi roaming, a VPN that reconnects, an outage of some seconds), or the server could be reached and
 * the request itself broke. Only the second is a failure of the upload, which costs one of its retries; the first is
 * waited out, however many retries the file has left, and the upload goes on by itself when the Registry answers again.
 *
 * `waitForServer()` asks the Registry a cheap question (`probe`, a GET with no body): any HTTP answer, whatever its status,
 * means the server can be reached. While it cannot, the question is asked again every `probeIntervalMs`, and at once
 * when the browser reports that it is online again; while the browser reports offline nothing is asked. The wait is
 * bounded: after `maxWaitMs` without an answer it ends as `timeout`, so that the file shows a failure the user can retry
 * instead of waiting forever.
 *
 * The queues of the page that lost the connection at the same time share one wait (one probe at a time, not one per
 * file); the wait stops when every file that waits for it has stopped waiting (cancelled).
 */

export const PROBE_INTERVAL_MS = 3000;
export const PROBE_TIMEOUT_MS = 5000;
export const MAX_OFFLINE_WAIT_MS = 5 * 60 * 1000;

/**
 * How a wait ended:
 * - `reachable`: the server answered the first question: the connection was not lost, the failure was the request's;
 * - `restored`: the server could not be reached, and answers again;
 * - `timeout`: the server could not be reached for `maxWaitMs`;
 * - `aborted`: the caller stopped waiting.
 * @typedef {'reachable'|'restored'|'timeout'|'aborted'} ReachabilityOutcome
 */

/**
 * @param {object} deps
 * @param {(signal: AbortSignal) => Promise<boolean>} deps.probe true when the Registry gave any HTTP answer
 * @param {() => boolean} [deps.isOnline] false when the browser knows it has no network (navigator.onLine)
 * @param {(listener: () => void) => () => void} [deps.onOnline] calls `listener` when the browser is online again;
 *   returns the function that stops listening
 * @param {{now: () => number, setTimeout: Function, clearTimeout: Function}} [deps.clock]
 * @param {number} [deps.probeIntervalMs]
 * @param {number} [deps.probeTimeoutMs] a question that has no answer after this long counts as unanswered
 * @param {number} [deps.maxWaitMs]
 */
export function createServerReachability(deps) {
    const clock = deps.clock ?? { now: () => Date.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: id => clearTimeout(id) };
    const isOnline = deps.isOnline ?? browserOnline;
    const onOnline = deps.onOnline ?? listenOnline;
    const probeIntervalMs = deps.probeIntervalMs ?? PROBE_INTERVAL_MS;
    const probeTimeoutMs = deps.probeTimeoutMs ?? PROBE_TIMEOUT_MS;
    const maxWaitMs = deps.maxWaitMs ?? MAX_OFFLINE_WAIT_MS;

    /** @type {{ outcome: Promise<ReachabilityOutcome>, waiters: number, stop: () => void }|null} */
    let current = null;

    // One wait: asks until the server answers, the deadline passes or nobody waits any more
    function startWait() {
        const deadline = clock.now() + maxWaitMs;
        let ended = false;
        let asked = false;
        let probing = false;
        let timer = null;
        /** @type {AbortController|null} */
        let question = null;
        /** @type {(outcome: ReachabilityOutcome) => void} */
        let finish = () => {};
        /** @type {Promise<ReachabilityOutcome>} */
        const outcome = new Promise(resolve => { finish = resolve; });

        const wait = { outcome, waiters: 0, stop: () => end('aborted') };

        function end(/** @type {ReachabilityOutcome} */ result) {
            if (ended) return;
            ended = true;
            if (timer != null) clock.clearTimeout(timer);
            timer = null;
            stopListening();
            question?.abort();
            if (current === wait) current = null;
            finish(result);
        }

        async function ask() {
            timer = null;
            if (ended || probing) return;
            if (isOnline()) {
                probing = true;
                const answered = await askOnce();
                probing = false;
                if (ended) return;
                // An answer to the very first question: the server was never out of reach
                if (answered) return end(asked ? 'restored' : 'reachable');
            }
            asked = true;
            const left = deadline - clock.now();
            if (left <= 0) return end('timeout');
            timer = clock.setTimeout(ask, Math.min(probeIntervalMs, left));
        }

        // One question, with a time limit: a connection that hangs is no answer
        function askOnce() {
            question = new AbortController();
            const signal = question.signal;
            let limit = null;
            const timedOut = new Promise(resolve => {
                limit = clock.setTimeout(() => {
                    question?.abort();
                    resolve(false);
                }, probeTimeoutMs);
            });
            const answer = Promise.resolve().then(() => deps.probe(signal)).then(ok => ok === true, () => false);
            return Promise.race([answer, timedOut]).finally(() => clock.clearTimeout(limit));
        }

        // The browser says it is online again: ask now instead of at the next interval
        const stopListening = onOnline(() => {
            if (ended || probing || timer == null) return;
            clock.clearTimeout(timer);
            void ask();
        });

        void ask();
        return wait;
    }

    /**
     * Waits until the Registry can be reached (see the top).
     * @param {AbortSignal} [signal] stops this caller's wait (it then ends as `aborted`)
     * @returns {Promise<ReachabilityOutcome>}
     */
    function waitForServer(signal) {
        if (signal?.aborted) return Promise.resolve('aborted');
        const wait = current ?? (current = startWait());
        wait.waiters++;
        return new Promise(resolve => {
            const leave = () => {
                wait.waiters--;
                // Nobody waits for the server any more: no more questions
                if (wait.waiters === 0) wait.stop();
                resolve('aborted');
            };
            signal?.addEventListener('abort', leave, { once: true });
            wait.outcome.then(outcome => {
                signal?.removeEventListener('abort', leave);
                resolve(outcome);
            });
        });
    }

    return { waitForServer };
}

function browserOnline() {
    return globalThis.navigator?.onLine !== false;
}

function listenOnline(/** @type {() => void} */ listener) {
    if (typeof globalThis.addEventListener !== 'function') return () => {};
    globalThis.addEventListener('online', listener);
    return () => globalThis.removeEventListener('online', listener);
}
