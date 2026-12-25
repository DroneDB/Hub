// @ts-check
/**
 * The tabs of the Jobs console and their addresses: `/admin/jobs` is the overview, every other tab is
 * `/admin/jobs/<id>`. The filters of a tab are the query of its address.
 */
import { applyQueryUpdates } from '@/libs/routeQuery';

/** @typedef {'overview'|'queues'|'tasks'|'failures'|'recurring'|'servers'|'storage'} JobsTab */

/** The tabs, in the order they are shown */
export const JOB_TABS = Object.freeze(/** @type {{ id: JobsTab, label: string, icon: string }[]} */ ([
    { id: 'overview', label: 'Overview', icon: 'fa-solid fa-gauge-high' },
    { id: 'queues', label: 'Queues', icon: 'fa-solid fa-layer-group' },
    { id: 'tasks', label: 'Tasks', icon: 'fa-solid fa-list-check' },
    { id: 'failures', label: 'Failures', icon: 'fa-solid fa-triangle-exclamation' },
    { id: 'recurring', label: 'Recurring', icon: 'fa-solid fa-clock-rotate-left' },
    { id: 'servers', label: 'Servers', icon: 'fa-solid fa-server' },
    { id: 'storage', label: 'Storage', icon: 'fa-solid fa-database' }
]));

/** The queues of the Registry */
export const JOB_QUEUES = Object.freeze(['builds', 'rebuilds', 'tasks', 'default']);

/**
 * The tab of a route parameter: an unknown one is the overview.
 * @param {unknown} param
 * @returns {JobsTab}
 */
export function jobsTabOf(param) {
    return JOB_TABS.find(tab => tab.id === param)?.id ?? 'overview';
}

/**
 * The address of a tab with the given filters and nothing else.
 * @param {JobsTab} tab
 * @param {Record<string, string|null>} [query]
 */
export function jobsTabUrl(tab, query = {}) {
    const id = jobsTabOf(tab);
    const search = applyQueryUpdates('', query);
    return `/admin/jobs${id === 'overview' ? '' : `/${id}`}${search ? `?${search}` : ''}`;
}
