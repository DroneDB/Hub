// @ts-check
/**
 * One request at a time whose answer counts, with the abort of the one it replaces (useLatestOnly numbers the starts):
 * starting a request aborts the one in flight, and the answer of a request that a later one (or a cancel) replaced is not
 * given to anybody, whenever it arrives.
 *
 *   const lookup = useLatestRequest();
 *   const result = await lookup.run(signal => dataset.previewRasterCrs(paths, crs, { signal }));
 *   if (!result) return;                 // replaced, or cancelled: nothing to do with it
 *   if (result.error) show(result.error); else use(result.answer);
 */
import { useLatestOnly } from '@/composables/useLatestOnly';

/**
 * @template T
 * @returns {{
 *   run: (request: (signal: AbortSignal) => Promise<T>) => Promise<{ answer: T, error?: undefined } | { error: any, answer?: undefined } | null>,
 *   cancel: () => void
 * }}
 */
export function useLatestRequest() {
    const latest = useLatestOnly();
    /** @type {AbortController | null} */
    let controller = null;
    return {
        async run(request) {
            controller?.abort();
            const current = latest();
            const own = new AbortController();
            controller = own;
            try {
                const answer = await request(own.signal);
                return current() ? { answer } : null;
            } catch (error) {
                // An abort is what replaced or cancelled it, never a failure to show
                return current() && /** @type {any} */ (error)?.name !== 'AbortError' ? { error } : null;
            }
        },
        cancel() {
            latest();
            controller?.abort();
            controller = null;
        }
    };
}
