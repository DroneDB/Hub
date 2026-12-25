// @ts-check
/**
 * useJobsRead - one answer of the Jobs console that the snapshot does not hold, kept for a tab: read at the rate given
 * (useJobsPoll), with the error to show while it cannot be read. The last answer stays on a failed read.
 *
 *   const { data, error, now } = useJobsRead(props, 'the queues', () => reg.admin.jobsQueues(), 15000);
 */
import { ref, shallowRef } from 'vue';
import { useJobsPoll } from '@/composables/useJobsPoll';

/**
 * @template T
 * @param {{ paused?: boolean, refreshSignal?: number }} props  those of the tab (tabProps.js)
 * @param {string} what  names the data in the error
 * @param {() => Promise<T>} read
 * @param {number} [every]  ms between reads; 0: when the tab opens and at each Refresh
 */
export function useJobsRead(props, what, read, every = 0) {
    const data = /** @type {import('vue').ShallowRef<T|null>} */ (shallowRef(null));
    const error = ref('');
    const poll = useJobsPoll(async current => {
        try {
            const answer = await read();
            if (!current()) return;
            data.value = answer;
            error.value = '';
        } catch (e) {
            if (current()) error.value = `Cannot read ${what}: ${/** @type {Error} */ (e).message}`;
            throw e;
        }
    }, { every, paused: () => !!props.paused, refreshSignal: () => props.refreshSignal ?? 0 });
    return { data, error, now: poll.now };
}
