// @ts-check
/**
 * useJobsPoll - reads data of the Jobs console that the live snapshot does not hold, for as long as the component that
 * owns it is mounted (a tab that is not open has no component, so it reads nothing).
 *
 *   const poll = useJobsPoll(async current => {
 *       const data = await reg.admin.jobsQueues();
 *       if (current()) queues.value = data;          // a later read, or an unmount, replaced this one
 *   }, { every: 15000, paused: () => props.paused, refreshSignal: () => props.refreshSignal });
 *
 * The next periodic read waits for the last one to end, so reads never overlap on their own. Nothing is read while the
 * browser tab is hidden or the updates are paused. The first read and a Refresh (a change of `refreshSignal`) happen at
 * once, during a pause too: a tab opened then is not left empty. `poll.now()` reads at once, for what the user asks (a
 * filter, an action); the read in flight is then superseded, which `current()` tells it.
 */
import { getCurrentScope, onScopeDispose, ref, watch } from 'vue';
import { useEventListener } from '@/composables/useEventListener';
import { useLatestOnly } from '@/composables/useLatestOnly';
import { createOutageLog } from '@/libs/outageLog';

/**
 * @param {(current: () => boolean) => unknown} read  reads and shows the data; it handles the errors it can show
 * @param {object} [options]
 * @param {number | (() => number)} [options.every]  ms from the end of a read to the next one; 0: only the first read
 *   and each Refresh
 * @param {() => boolean} [options.paused]
 * @param {() => number} [options.refreshSignal]
 * @param {() => boolean} [options.enabled]  false: no read on its own; true again: one at once
 * @param {boolean} [options.immediate]  false: nothing is read until the first now()
 * @returns {{ now: () => Promise<void>, loading: import('vue').Ref<boolean> }}
 */
export function useJobsPoll(read, { every = 0, paused = () => false, refreshSignal = () => 0, enabled = () => true, immediate = true } = {}) {
    const latest = useLatestOnly();
    const outage = createOutageLog('jobsPoll');
    const loading = ref(false);
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    let inFlight = 0;
    let wanted = immediate;
    let done = false;
    let disposed = false;

    const delay = () => (typeof every === 'function' ? every() : every);
    const hidden = () => document.hidden === true;
    const stop = () => clearTimeout(timer);

    function schedule() {
        stop();
        if (disposed || inFlight || paused() || hidden() || !enabled()) return;
        const ms = delay();
        if (ms > 0) timer = setTimeout(now, ms);
    }

    async function now() {
        if (disposed) return;
        wanted = done = true;
        stop();
        const current = latest();
        inFlight++;
        loading.value = true;
        try {
            await read(() => !disposed && current());
            outage.answered();
        } catch (error) {
            if (!outage.failed(error)) console.error('Cannot read the data of the Jobs console:', error);
        } finally {
            inFlight--;
            loading.value = inFlight > 0;
            schedule();
        }
    }

    // A read nobody asked for: the first one that could not happen yet, or the next of the periodic ones
    function resume() {
        if (!wanted || hidden() || !enabled()) return;
        if (!done || (delay() > 0 && !paused())) now();
    }

    useEventListener(document, 'visibilitychange', () => (hidden() ? stop() : resume()));
    watch(paused, on => (on ? stop() : resume()));
    watch(enabled, on => (on ? resume() : stop()));
    watch(refreshSignal, () => { if (wanted) now(); });
    if (getCurrentScope()) {
        onScopeDispose(() => {
            disposed = true;
            stop();
        });
    }
    if (immediate && !hidden() && enabled()) now();

    return { now, loading };
}
