// @ts-check
/**
 * What the Jobs page offers to everything inside it, at any depth: opening the drawer of a job, going to another tab and
 * reading everything again. The data of the page goes down as props (see JobsPage.vue).
 *
 *   const { openJob, goToTab } = useJobsConsole();
 */
import { inject } from 'vue';
import { jobsTabUrl } from './tabs';

/**
 * @typedef {object} JobsConsole
 * @property {(jobId: string) => void} openJob  opens the drawer of a job (a task or a system job)
 * @property {(tab: import('./tabs').JobsTab, query?: Record<string, string|null>) => void} goToTab  shows a tab with
 *   these filters and no others
 * @property {(tab: import('./tabs').JobsTab, query?: Record<string, string|null>) => string} tabHref  the address of
 *   that, for the `href` of a link (whose click calls goToTab)
 * @property {() => void} refresh  reads the data of the page again at once, during a pause too, as its Refresh button does
 */

/** @type {import('vue').InjectionKey<JobsConsole>} */
export const JOBS_CONSOLE = Symbol('jobs-console');

/** @returns {JobsConsole} what the page provides; outside the page, links that do nothing */
export function useJobsConsole() {
    return inject(JOBS_CONSOLE, { openJob: () => { }, goToTab: () => { }, tabHref: jobsTabUrl, refresh: () => { } });
}
