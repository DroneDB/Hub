// @ts-check
/** What the queues, the waiting lines and the task limits of the Registry are, and the list behind each. */

/** @type {Readonly<Record<string, string>>} */
export const QUEUE_DESCRIPTIONS = Object.freeze({
    builds: 'Builds of user files',
    rebuilds: 'Background rebuilds of entries built by an older version',
    tasks: 'User tasks that are not builds',
    default: 'Housekeeping, e-mail, cleanups, recurring jobs'
});

/** The queue that holds only system jobs: the metrics of the tasks say nothing about it */
export const SYSTEM_QUEUE = 'default';

/**
 * The query of the Tasks tab that lists the jobs of a queue.
 * @param {string} queue
 * @returns {Record<string, string>}
 */
export function queueListQuery(queue) {
    return queue === SYSTEM_QUEUE ? { kind: 'system', state: 'Enqueued', queue } : { queue };
}

/** The lines the Registry keeps beside the queues of Hangfire, in the order they are shown */
export const WAITING_LINES = Object.freeze(/** @type {{ kind: import('./types').JobsWaitingLine['kind'], label: string,
    detail: string, icon: string, query: Record<string, string> }[]} */ ([
    {
        kind: 'slot', label: 'User slots', icon: 'fa-solid fa-user-clock', query: { state: 'Waiting' },
        detail: 'The user already runs as many tasks as one user may'
    },
    {
        kind: 'node', label: 'NodeODX nodes', icon: 'fa-solid fa-server', query: { waiting: 'node' },
        detail: 'Waiting for the node to start the task'
    },
    {
        kind: 'scheduled', label: 'Scheduled retries', icon: 'fa-solid fa-rotate-right', query: { state: 'Scheduled' },
        detail: 'Failed once, retried by the retry policy'
    },
    {
        kind: 'indexing', label: 'Indexing', icon: 'fa-solid fa-database', query: { state: 'Indexing' },
        detail: 'Being published to the job index'
    }
]));

/** Each limit of tasks running at once: who it is for and the setting that holds it */
export const SLOT_LIMITS = Object.freeze({
    user: { icon: 'fa-solid fa-user', text: 'user', setting: 'MaxConcurrentTasksPerUser' },
    organization: { icon: 'fa-solid fa-sitemap', text: 'organization', setting: 'MaxConcurrentTasksPerOrg' },
    server: { icon: 'fa-solid fa-globe', text: 'all users', setting: 'MaxConcurrentTasksGlobal' }
});
