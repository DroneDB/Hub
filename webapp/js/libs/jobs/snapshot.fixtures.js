/** A snapshot as the Registry sends one, for the specs of the Jobs console: every part is there, `over` changes some. */
export function jobsSnapshot(over = {}) {
    return {
        computedAt: new Date().toISOString(),
        intervalSeconds: 3,
        counts: {
            busyWorkers: 0, totalWorkers: 13, enqueued: 0, waitingForSlot: 0, waitingForNode: 0, scheduled: 0, indexing: 0,
            succeededLastHour: 0, failedLastHour: 0
        },
        oldestWait: null,
        queues: ['builds', 'rebuilds', 'tasks', 'default'].map(name => ({ name, busyWorkers: 0, totalWorkers: 1, enqueued: 0 })),
        waitingLines: [],
        servers: [],
        running: [],
        runningTotal: 0,
        problems: [],
        ...over
    };
}

/** What the reads of the console's tabs answer when there is nothing to show, to set on the `reg.admin` of a spec. */
export function emptyJobsAnswers() {
    return {
        jobsMetrics: { range: '24h', bucketSeconds: 3600, group: 'kind', buckets: [], succeeded: [], failed: [], waitP95: [] },
        jobsTopMetrics: { failedTasks: 0, failingTools: [], organizations: [], users: [], buildRunP95: null, tools: [] },
        jobsFailures: { range: '24h', total: 0, groups: [] },
        jobsQueues: { slots: [], queues: [] },
        jobsServers: { machine: '', budget: null, hosts: [], nodes: [] }
    };
}
