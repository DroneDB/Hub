// @ts-check
/** How the Jobs console names a job, its target and its times: one wording for every tab. */
import { EMPTY_CELL, formatDurationSeconds } from '@/libs/format';

/** @typedef {(toolId: string) => string} ToolTitle  the title of a tool (useTaskFormatting) */

/**
 * What a running job is called: a task by the title of its tool, a system job by its name.
 * @param {Pick<import('./types').RunningJob, 'kind'|'name'|'toolId'|'queue'>} job
 * @param {ToolTitle} toolTitle
 */
export function jobName(job, toolTitle) {
    if (job.kind !== 'task' || !job.toolId) return job.name;
    return job.queue === 'rebuilds' ? 'Background rebuild' : toolTitle(job.toolId);
}

/**
 * What a job works on: the dataset and the files, or nothing.
 * @param {Pick<import('./types').RunningJob, 'orgSlug'|'dsSlug'|'target'>} job
 */
export function jobTarget(job) {
    const dataset = job.orgSlug && job.dsSlug ? `${job.orgSlug}/${job.dsSlug}` : '';
    return [dataset, job.target].filter(Boolean).join(' \u00b7 ');
}

/**
 * Seconds from one time of the server to another; null when one is missing. The age of something in a snapshot is
 * measured up to its `computedAt`, so that the clock of the browser, which may be wrong, has no part in it.
 * @param {string|null|undefined} from
 * @param {string|null|undefined} to
 * @returns {number|null}
 */
export function secondsBetween(from, to) {
    const ms = Date.parse(to ?? '') - Date.parse(from ?? '');
    return Number.isFinite(ms) ? Math.max(0, ms / 1000) : null;
}

/**
 * A duration in a cell or a tile; EMPTY_CELL when it is not known.
 * @param {number|null|undefined} seconds
 */
export const durationText = seconds => formatDurationSeconds(seconds, { placeholder: EMPTY_CELL });

/**
 * The median and the 95th percentile of a duration.
 * @param {number|null|undefined} p50
 * @param {number|null|undefined} p95
 */
export const percentilePair = (p50, p95) => `${durationText(p50)} / ${durationText(p95)}`;
