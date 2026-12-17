// @ts-check
/**
 * outageLog - what the console says of a request that is tried again by itself (a poll) while the server cannot be
 * reached: one warning when the outage starts, nothing for the failures that follow, and one line when the server
 * answers again. A poll every few seconds during an outage of minutes would otherwise log an error with its stack each
 * time, while the page waits for the server as it should.
 *
 * Only a request that got no answer at all counts (a network failure or a timeout: isUnanswered). An answer of the
 * server that is an error (a 5xx with its body, a body that does not parse) is no outage: `failed` returns false for it,
 * and the caller logs it as the error it is. Any answer ends the outage.
 *
 *   const outage = createOutageLog('taskMonitor');
 *   try { const list = await poll(); outage.answered(); ... }
 *   catch (e) { if (outage.failed(e)) return; outage.answered(); console.error('taskMonitor: fetch failed', e); }
 */
import { isUnanswered } from '@/libs/ddb/apiError';

/**
 * @param {string} name  who polls, at the start of each line (as its other logs start)
 * @param {{ logger?: Pick<Console, 'warn' | 'info'> }} [options]
 */
export function createOutageLog(name, { logger = console } = {}) {
    let down = false;

    return {
        /**
         * A request failed. True when it got no answer (it is part of an outage, logged when the outage starts: one
         * line, the message without the stack), false for any other error, which is the caller's to log.
         * @param {unknown} error
         * @returns {boolean}
         */
        failed(error) {
            if (!isUnanswered(error)) return false;
            if (!down) {
                down = true;
                const why = error instanceof Error ? error.message : String(error);
                logger.warn(`${name}: the server cannot be reached (${why}); trying again until it answers`);
            }
            return true;
        },
        /** The server answered (whatever the status): an outage that was logged ends, with one line. */
        answered() {
            if (!down) return;
            down = false;
            logger.info(`${name}: the server answers again`);
        },
        /** Whether an outage is on (a request got no answer, and none has been answered since). */
        get down() {
            return down;
        }
    };
}
