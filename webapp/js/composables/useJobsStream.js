// @ts-check
/**
 * useJobsStream - the live picture of the jobs for the Jobs console: one event stream for the page, which all its tabs
 * share.
 *
 * The stream is closed while the browser tab is hidden (in production a browser has few connections to the server) and
 * when the page goes away. While it is down, at first and after a failure, the overview is polled, so the page keeps
 * data; so it is while the stream is up but has sent nothing yet. A stream that ended is opened again. Pause keeps the stream open and freezes what the page shows.
 */
import { computed, getCurrentScope, onScopeDispose, ref, shallowRef } from 'vue';
import reg from '@/libs/api/sharedRegistry';
import { openEventStream } from '@/libs/sse';
import { isForbidden } from '@/libs/ddb/apiError';
import { useEventListener } from '@/composables/useEventListener';
import { useJobsPoll } from '@/composables/useJobsPoll';
import { useNow } from '@/composables/useTimers';

/** @typedef {import('@/libs/jobs/types').JobsSnapshot} JobsSnapshot */
/**
 * paused: the user froze the page. connecting: no data yet. offline: the stream is down (the page polls). stale: no
 * new snapshot has arrived for a while. live: the data follows the server.
 * @typedef {'paused'|'connecting'|'offline'|'stale'|'live'} JobsStreamStatus
 */

const RECONNECT_MS = 5000;
const POLL_MS = 15000;
/** A snapshot older than this, or than this many intervals of the server, is no longer live */
const STALE_AFTER_SECONDS = 30;
const STALE_AFTER_INTERVALS = 3;

/**
 * A snapshot and when this browser first had it. The age of a snapshot is counted from there: the clock of the server
 * that computed it may not agree with that of the browser.
 * @typedef {{ snapshot: JobsSnapshot, receivedAt: number }} Received
 */

export function useJobsStream() {
    const newest = shallowRef(/** @type {Received|null} */ (null));
    const frozen = shallowRef(/** @type {Received|null} */ (null));
    const paused = ref(false);
    const connected = ref(false);
    /** The server refuses the admin rights the client believed in: nothing more is asked */
    const forbidden = ref(false);
    /** Why the last read of the overview failed; '' once a snapshot arrives */
    const error = ref('');
    const clock = useNow();
    /** Snapshots shown so far, from either source */
    let received = 0;
    /** @type {AbortController|null} the stream that may write; a superseded one writes nothing */
    let stream = null;
    /** @type {ReturnType<typeof setTimeout>|undefined} */
    let reconnectTimer;

    /** @param {JobsSnapshot} snapshot */
    function show(snapshot) {
        received++;
        error.value = '';
        const last = newest.value;
        // The same computation sent again (the server has not made a new one) is as old as it was
        const receivedAt = last?.snapshot.computedAt === snapshot.computedAt ? last.receivedAt : Date.now();
        newest.value = { snapshot, receivedAt };
        // A pause that began before there was anything to show keeps the first one
        if (paused.value && !frozen.value) frozen.value = newest.value;
    }

    function close() {
        clearTimeout(reconnectTimer);
        stream?.abort();
        stream = null;
        connected.value = false;
    }

    function open() {
        close();
        if (forbidden.value || document.hidden) return;
        const own = new AbortController();
        stream = own;
        openEventStream({
            url: `${reg.url}/sys/jobs/events`,
            headers: reg.authHeaders(),
            signal: own.signal,
            onOpen: () => { if (stream === own) connected.value = true; },
            onEvent: event => {
                if (stream !== own || event.type !== 'snapshot') return;
                try {
                    show(JSON.parse(event.data));
                } catch (e) {
                    console.error('Cannot read a snapshot of the jobs:', e);
                }
            },
            onClose: () => {
                if (stream !== own) return;
                close();
                reconnectTimer = setTimeout(open, RECONNECT_MS);
            }
        });
    }

    const poll = useJobsPoll(async current => {
        const before = received;
        try {
            const snapshot = await reg.admin.jobsOverview();
            // What the stream sent while this was asked is newer
            if (current() && received === before && snapshot) show(snapshot);
        } catch (e) {
            if (!isForbidden(e)) {
                if (current()) error.value = /** @type {Error} */ (e).message;
                throw e;
            }
            forbidden.value = true;
            close();
        }
    }, { every: POLL_MS, enabled: () => (!connected.value || !newest.value) && !forbidden.value });

    useEventListener(document, 'visibilitychange', () => (document.hidden ? close() : open()));
    if (getCurrentScope()) onScopeDispose(close);
    open();

    const shown = computed(() => (paused.value && frozen.value) || newest.value);
    const snapshot = computed(() => shown.value?.snapshot ?? null);
    const updatedAt = computed(() => shown.value?.receivedAt ?? null);

    const stale = computed(() => {
        const last = newest.value;
        if (!last) return false;
        const limit = Math.max(STALE_AFTER_SECONDS, STALE_AFTER_INTERVALS * (last.snapshot.intervalSeconds || 0));
        return clock.value - last.receivedAt > limit * 1000;
    });

    /** @type {import('vue').ComputedRef<JobsStreamStatus>} */
    const status = computed(() => {
        if (paused.value) return 'paused';
        if (!newest.value) return 'connecting';
        if (!connected.value) return 'offline';
        return stale.value ? 'stale' : 'live';
    });

    /** @param {boolean} on */
    function setPaused(on) {
        frozen.value = on ? newest.value : null;
        paused.value = on;
    }

    /** Reads the overview at once, and shows it during a pause too */
    async function refresh() {
        if (forbidden.value) return;
        await poll.now();
        if (paused.value) frozen.value = newest.value;
    }

    return { snapshot, updatedAt, status, error, paused, forbidden, setPaused, refresh };
}
