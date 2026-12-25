// @ts-check
/**
 * The shapes the Registry answers to the calls of the Jobs console (libs/ddb/adminApi.js). Dates are ISO strings in UTC,
 * durations are seconds, `?` fields may be null or absent. Import a type as
 * `@typedef {import('@/libs/jobs/types').JobsSnapshot} JobsSnapshot`.
 */

/**
 * @typedef {object} JobsCounts
 * @property {number} busyWorkers
 * @property {number} totalWorkers
 * @property {number} enqueued
 * @property {number} waitingForSlot
 * @property {number} waitingForNode
 * @property {number} scheduled
 * @property {number} indexing
 * @property {number} succeededLastHour
 * @property {number} failedLastHour
 */

/**
 * @typedef {object} JobsQueueState
 * @property {string} name
 * @property {number} busyWorkers
 * @property {number} totalWorkers
 * @property {number} enqueued
 * @property {number|null} [latencySeconds]
 */

/**
 * @typedef {object} JobsWaitingLine
 * @property {'slot'|'node'|'scheduled'|'indexing'} kind
 * @property {number} count
 * @property {number|null} [oldestSeconds]
 */

/**
 * @typedef {object} JobsServer
 * @property {string} id
 * @property {string} machine
 * @property {string} kind  builds, rebuilds or jobs
 * @property {string[]} queues
 * @property {number} workerCount
 * @property {string|null} [startedAt]
 * @property {string|null} [heartbeatAt]
 * @property {string[]} running  ids of jobs, at most workerCount; one that is not in the snapshot's `running` is shown by its id
 */

/**
 * @typedef {object} RunningJob
 * @property {string} jobId  the task id for a task
 * @property {'task'|'system'} kind
 * @property {string} name
 * @property {string|null} [toolId]
 * @property {string|null} [orgSlug]
 * @property {string|null} [dsSlug]
 * @property {string|null} [target]
 * @property {string|null} [userId]
 * @property {string|null} [queue]
 * @property {string|null} [serverId]
 * @property {string|null} [startedAt]
 * @property {number|null} [progressPercent]
 * @property {string|null} [phaseMessage]
 * @property {boolean} waitingForNode
 * @property {string|null} [recurringJobId]
 * @property {boolean} longRunning
 */

/**
 * @typedef {object} JobsProblem
 * @property {'queue-without-server'|'server-heartbeat'|'host-lost'|'queue-latency'|'long-run'|'failure-rate'
 *   |'recurring-late'|'recurring-not-scheduled'|'recurring-failed'|'id-headroom'|'disk-space'} rule
 * @property {'warning'|'failure'} level
 * @property {string} subject
 * @property {number|null} [value]  seconds, or a fraction 0..1 for a rate, an id headroom and a disk
 * @property {number|null} [limit]
 * @property {string|null} [jobId]
 * @property {string|null} [detail]
 */

/**
 * GET /sys/jobs/overview, and the `snapshot` event of GET /sys/jobs/events.
 * @typedef {object} JobsSnapshot
 * @property {string} computedAt
 * @property {number} intervalSeconds
 * @property {JobsCounts} counts
 * @property {{ queue: string, seconds: number }|null} [oldestWait]
 * @property {JobsQueueState[]} queues
 * @property {JobsWaitingLine[]} waitingLines
 * @property {JobsServer[]} servers
 * @property {RunningJob[]} running  at most 50, the longest run first
 * @property {number} runningTotal
 * @property {JobsProblem[]} problems
 */

/**
 * @typedef {object} Percentiles
 * @property {number} count
 * @property {number|null} [waitP50]
 * @property {number|null} [waitP95]
 * @property {number|null} [runP50]
 * @property {number|null} [runP95]
 */

/**
 * @typedef {object} JobsSlot
 * @property {'user'|'organization'|'server'} scope
 * @property {string|null} [id]
 * @property {string|null} [name]
 * @property {number} used
 * @property {number} limit
 * @property {number} waiting
 */

/**
 * GET /sys/jobs/queues
 * @typedef {object} JobsQueuesInfo
 * @property {JobsSlot[]} slots
 * @property {{ queue: string, succeededLastHour: number, failedLastHour: number, percentiles?: Percentiles|null }[]} queues
 */

/** @typedef {'60m'|'24h'|'7d'|'30d'} MetricsRange */
/** @typedef {'kind'|'queue'|'tool'} MetricsGroup */

/**
 * GET /sys/jobs/metrics
 * @typedef {object} JobsMetrics
 * @property {MetricsRange} range
 * @property {number} bucketSeconds
 * @property {MetricsGroup} group
 * @property {string[]} buckets
 * @property {{ key: string, values: number[] }[]} succeeded
 * @property {{ key: string, values: number[] }[]} failed
 * @property {(number|null)[]} waitP95
 */

/**
 * GET /sys/jobs/metrics/top
 * @typedef {object} JobsTopMetrics
 * @property {number} failedTasks
 * @property {{ toolId: string, failed: number }[]} failingTools
 * @property {{ orgSlug: string, created: number }[]} organizations
 * @property {{ userId: string, userName?: string|null, created: number }[]} users
 * @property {number|null} [buildRunP95]
 * @property {(Percentiles & { toolId: string })[]} tools
 */

/** @typedef {'Failed'|'Processing'|'Enqueued'|'Scheduled'|'Succeeded'|'Deleted'} SystemJobState */
/** @typedef {'recurring'|'email'|'cleanup'|'other'} SystemJobType */
/** @typedef {'requeue'|'delete'} SystemJobAction */

/**
 * @typedef {object} SystemJob
 * @property {string} jobId
 * @property {string} state
 * @property {SystemJobType} type
 * @property {string} name
 * @property {string|null} [parameter]
 * @property {string|null} [recurringJobId]
 * @property {string|null} [queue]
 * @property {string|null} [stateAt]
 * @property {number|null} [durationSeconds]
 * @property {string|null} [error]
 * @property {SystemJobAction[]} actions
 */

/**
 * GET /sys/jobs/system
 * @typedef {object} SystemJobPage
 * @property {SystemJob[]} items
 * @property {number|null} [next]  the `from` of the next read; absent at the end
 * @property {number} scanned
 * @property {{ succeededSeconds?: number|null, failedSeconds?: number|null }} retention
 */

/** @typedef {{ kind: 'dataset'|'entry'|'user'|'recurring', orgSlug?: string, dsSlug?: string, path?: string, userId?: string, recurringJobId?: string }} JobLink */

/**
 * GET /sys/jobs/{id}
 * @typedef {object} JobDetail
 * @property {string} jobId
 * @property {'task'|'system'} kind
 * @property {string} state
 * @property {string} name
 * @property {any} [task]  a row of GET /sys/tasks, for a task
 * @property {SystemJob|null} [system]  for a system job
 * @property {{ state: string, at: string, durationSeconds?: number|null }[]} timeline
 * @property {'history'|'index'} timelineSource  index: the states are Created, Waited, Processing and the finish
 * @property {{ message?: string|null, type?: string|null, details?: string|null }|null} [error]
 * @property {{ label: string, value?: string|null, link?: JobLink|null }[]} parameters
 * @property {{ relation: 'parent'|'child'|'sibling', jobId: string, toolId: string, state: string, target?: string|null, orgSlug: string, dsSlug: string }[]} relations
 *   at most 50
 * @property {{ serverId?: string|null, attemptCount?: number|null, requestHash?: string|null, toolRunP95?: number|null }} run
 * @property {{ at?: string|null, text: string }[]|null} [console]
 * @property {boolean} inHangfire
 */

/**
 * GET /sys/jobs/recurring
 * @typedef {object} RecurringJob
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {string|null} [cron]
 * @property {string|null} [setting]
 * @property {string|null} [nextRun]
 * @property {'enabled'|'disabled'|'not-scheduled'} status
 * @property {'never'|'queued'|'running'|'done'|'failed'|'retry-scheduled'|'skipped'|'expired'} outcome
 * @property {string|null} [lastRun]
 * @property {string|null} [lastJobId]
 * @property {number|null} [durationSeconds]
 * @property {string|null} [error]
 * @property {string|null} [scheduleError]
 */

/**
 * @typedef {object} ProcessingBudget
 * @property {number} heavyWorkers
 * @property {number} lightWorkers
 * @property {number} buildThreads
 * @property {number} backgroundRebuildThreads
 * @property {number} buildCacheMb
 * @property {number} buildWarpMemoryMb
 */

/**
 * @typedef {object} JobHost
 * @property {string} machine
 * @property {string} role
 * @property {string} version
 * @property {string} startedAt
 * @property {string} updatedAt
 * @property {boolean} lost
 * @property {ProcessingBudget|null} [budget]
 * @property {number|null} [cpuPercent]
 * @property {number|null} [memoryUsedBytes]
 * @property {number|null} [memoryTotalBytes]
 * @property {number|null} [load1]
 * @property {number} cores
 * @property {{ name: string, freeBytes: number, totalBytes: number }[]} disks
 */

/**
 * @typedef {object} JobsNode
 * @property {string} id
 * @property {string} title
 * @property {string} source
 * @property {boolean|null} [reachable]
 * @property {string|null} [version]
 * @property {number|null} [taskQueueCount]
 * @property {number|null} [maxParallelTasks]
 * @property {string|null} [error]
 * @property {number} waiting
 * @property {number} running
 */

/**
 * GET /sys/jobs/servers
 * @typedef {object} JobsServersInfo
 * @property {string} machine  the host that answers
 * @property {ProcessingBudget|null} [budget]
 * @property {JobHost[]} hosts
 * @property {JobsNode[]} nodes
 */

/** @typedef {'cancel'|'retry'|'delete'|'requeue'} JobActionName */

/**
 * POST /sys/jobs/actions
 * @typedef {object} JobActionResults
 * @property {{ id: string, result: 'done'|'refused', reason?: string|null }[]} results
 */

/** @typedef {'24h'|'7d'|'30d'} FailuresRange */

/**
 * @typedef {object} FailureGroup
 * @property {string} fingerprint
 * @property {string} toolId
 * @property {string|null} [errorType]
 * @property {string|null} [message]
 * @property {number} count
 * @property {number[]} trend  24 equal slices of the window
 * @property {string} firstSeen
 * @property {string} lastSeen
 * @property {string[]} organizations  at most 10
 * @property {number} organizationCount
 * @property {string} sampleTaskId
 * @property {string[]} taskIds  the newest 500
 */

/**
 * GET /sys/jobs/failures
 * @typedef {object} FailureReport
 * @property {FailuresRange} range
 * @property {number} total
 * @property {FailureGroup[]} groups
 */

/**
 * GET /sys/jobs/storage
 * @typedef {object} JobsStorageInfo
 * @property {boolean} available  false: the storage has no table facts, only the counts of states
 * @property {{ name: string, rows: number, dataBytes: number, indexBytes: number, autoIncrement?: number|null,
 *   maxId?: number|null, usedFraction?: number|null, level?: 'warning'|'failure'|null }[]} tables
 * @property {{ state: string, count: number }[]} stateCounts
 * @property {{ hangfireDays?: number|null, taskDays: number }} retention
 * @property {RecurringJob[]} cleanups
 */

export {};
