// @ts-check
/** How the last run and the state of a recurring job are shown (Recurring and Storage tabs). */
import { EMPTY_CELL, formatTimeAgo } from '@/libs/format';

/** @typedef {{ label: string, severity: string, icon: string }} RecurringTag */

/** @type {Readonly<Record<import('./types').RecurringJob['outcome'], RecurringTag>>} */
export const RECURRING_OUTCOMES = Object.freeze({
    never: { label: 'Never run', severity: 'secondary', icon: 'fa-solid fa-minus' },
    queued: { label: 'Queued', severity: 'secondary', icon: 'fa-regular fa-clock' },
    running: { label: 'Running', severity: 'info', icon: 'fa-solid fa-gear fa-spin' },
    done: { label: 'Done', severity: 'success', icon: 'fa-solid fa-check' },
    failed: { label: 'Failed', severity: 'danger', icon: 'fa-solid fa-xmark' },
    'retry-scheduled': { label: 'Retry scheduled', severity: 'warn', icon: 'fa-solid fa-rotate-right' },
    skipped: { label: 'Skipped or deleted', severity: 'secondary', icon: 'fa-solid fa-ban' },
    expired: { label: 'Details expired', severity: 'secondary', icon: 'fa-regular fa-hourglass' }
});

/** A job that has no next run: an enabled one has none of these */
export const RECURRING_STATUSES = Object.freeze(/** @type {Record<string, RecurringTag>} */ ({
    disabled: { label: 'Disabled', severity: 'secondary', icon: 'fa-solid fa-power-off' },
    'not-scheduled': { label: 'Not scheduled', severity: 'danger', icon: 'fa-solid fa-triangle-exclamation' }
}));

/**
 * When the job runs next: "20 minutes from now", "due now" once its time has come, "3 minutes ago" for a late one.
 * @param {string|null|undefined} nextRun
 * @param {number} [now]
 */
export function nextRunText(nextRun, now = Date.now()) {
    const at = Date.parse(nextRun ?? '');
    if (!Number.isFinite(at)) return EMPTY_CELL;
    // formatTimeAgo calls the minute before and the one after "just now", which a run to come is not
    if (Math.abs(at - now) < 60000) return at > now ? 'in less than a minute' : 'due now';
    return formatTimeAgo(at);
}
