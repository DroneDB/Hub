<template>
    <JobsCard :title="card.machine" :data-machine="card.machine">
        <template #actions>
            <span v-if="about" class="text-muted">{{ about }}</span>
            <Tag v-bind="health" class="host-health" />
        </template>

        <ul v-if="card.servers.length" class="server-list">
            <li v-for="server in card.servers" :key="server.id" class="server-row">
                <span>
                    <strong>{{ server.machine }}:{{ server.kind }}</strong>
                    <span class="cell-note">queues: {{ server.queues.join(', ') }}</span>
                </span>
                <span>
                    <span class="cell-note">Heartbeat</span>
                    {{ durationText(secondsBetween(server.heartbeatAt, snapshot.computedAt)) }} ago
                    <span v-if="server.startedAt" class="cell-note">started {{ taskTimeAgo(server.startedAt) }}</span>
                </span>
                <span>
                    <span class="cell-note">Workers</span>
                    {{ server.running.length }} of {{ server.workerCount }} busy
                </span>
                <span class="server-work">
                    <WorkerCells :busy="server.running.length" :total="server.workerCount" />
                    <button v-for="job in jobsOf(server)" :key="job.id" type="button" class="btn-reset server-job" :data-job="job.id"
                            @click="openJob(job.id)">
                        {{ job.label }}
                    </button>
                </span>
            </li>
        </ul>

        <p v-if="card.budget" class="budget">
            <span>Processing budget:</span>
            <Tag v-for="entry in budget" :key="entry" severity="secondary" :value="entry" />
        </p>

        <div v-if="resources.length" class="resources">
            <div v-for="resource in resources" :key="resource.label">
                <span class="resource-head">
                    <span class="text-muted">{{ resource.label }}</span>
                    <span>{{ resource.text }}</span>
                </span>
                <UsageBar :fraction="resource.fraction" :level="resource.level" :label="`${resource.label} of ${card.machine}`" />
            </div>
        </div>
    </JobsCard>
</template>

<script setup>
/** ServerHost - one machine that runs jobs: its servers and their workers, its processing budget and its resources. */
import { computed } from 'vue';
import Tag from 'primevue/tag';
import { formatBytes, formatNumber, formatPercent } from '@/libs/format';
import { useJobsConsole } from '@/libs/jobs/context';
import { durationText, jobName, secondsBetween } from '@/libs/jobs/jobText';
import { problemSeverity } from '@/libs/jobs/problems';
import { taskTimeAgo } from '@/libs/tasks/taskFormat';
import JobsCard from './JobsCard.vue';
import UsageBar from './UsageBar.vue';
import WorkerCells from './WorkerCells.vue';

/** A disk with less than this free is nearly full, the level of the disk health check of the Registry */
const LOW_DISK = 0.1;

const props = defineProps({
    card: { type: /** @type {import('vue').PropType<import('@/libs/jobs/hosts').MachineCard>} */ (Object), required: true },
    snapshot: { type: /** @type {import('vue').PropType<import('@/libs/jobs/types').JobsSnapshot>} */ (Object), required: true },
    toolTitle: { type: /** @type {import('vue').PropType<import('@/libs/jobs/jobText').ToolTitle>} */ (Function), required: true }
});

const { openJob } = useJobsConsole();

const about = computed(() => {
    const host = props.card.host;
    return host ? `role ${host.role} \u00b7 Registry ${host.version} \u00b7 started ${taskTimeAgo(host.startedAt)}` : '';
});

/** The state of the machine: lost, or as its server with the oldest heartbeat is, by the rules of the snapshot */
const health = computed(() => {
    const { host, servers } = props.card;
    if (host?.lost) return { severity: 'warn', icon: 'fa-solid fa-heart-crack', value: `Lost, last heartbeat ${taskTimeAgo(host.updatedAt)}` };
    if (!servers.length) return { severity: 'secondary', value: 'No job server' };
    const levels = servers.map(server => problemSeverity(props.snapshot.problems, 'server-heartbeat', server.id));
    if (levels.includes('danger')) return { severity: 'danger', icon: 'fa-solid fa-heart-crack', value: 'No heartbeat' };
    if (levels.includes('warn')) return { severity: 'warn', icon: 'fa-solid fa-heart-crack', value: 'Heartbeat late' };
    return { severity: 'success', icon: 'fa-solid fa-heart-pulse', value: 'Alive' };
});

/**
 * The jobs of the busy workers: a job the snapshot does not list is said by its id.
 * @param {import('@/libs/jobs/types').JobsServer} server
 */
function jobsOf(server) {
    return server.running.map(id => {
        const job = props.snapshot.running.find(j => j.jobId === id);
        if (!job) return { id, label: `Job ${id}` };
        const progress = typeof job.progressPercent === 'number' ? ` ${formatPercent(job.progressPercent)}` : '';
        return { id, label: `${jobName(job, props.toolTitle)}${progress}` };
    });
}

const budget = computed(() => {
    const b = props.card.budget;
    if (!b) return [];
    const count = value => formatNumber(value, 0);
    return [
        `Heavy workers ${count(b.heavyWorkers)}`,
        `Light workers ${count(b.lightWorkers)}`,
        `Build threads ${count(b.buildThreads)}`,
        `Background rebuild threads ${count(b.backgroundRebuildThreads)}`,
        `Build cache ${count(b.buildCacheMb)} MB`,
        `Warp memory ${count(b.buildWarpMemoryMb)} MB`
    ];
});

const resources = computed(() => {
    const host = props.card.host;
    // The figures of a lost host are those of when it was last heard: not its state now
    if (!host || host.lost) return [];
    const list = [];
    if (typeof host.cpuPercent === 'number') {
        list.push({ label: 'CPU', text: formatPercent(host.cpuPercent), fraction: host.cpuPercent / 100 });
    }
    if (host.memoryUsedBytes && host.memoryTotalBytes) {
        list.push({
            label: 'Memory', text: `${formatBytes(host.memoryUsedBytes)} of ${formatBytes(host.memoryTotalBytes)}`,
            fraction: host.memoryUsedBytes / host.memoryTotalBytes
        });
    }
    // Windows has no load average
    if (typeof host.load1 === 'number') {
        list.push({
            label: 'Load (1 min)', text: `${formatNumber(host.load1, 1)} / ${formatNumber(host.cores, 0)} cores`,
            fraction: host.cores ? host.load1 / host.cores : 0
        });
    }
    for (const disk of host.disks) {
        const free = disk.totalBytes ? disk.freeBytes / disk.totalBytes : 0;
        list.push({
            label: `Disk ${disk.name}`, text: `${formatBytes(disk.freeBytes)} free of ${formatBytes(disk.totalBytes)}`,
            fraction: 1 - free, level: free <= LOW_DISK ? 'warn' : null
        });
    }
    return list;
});
</script>

<style scoped>
.server-list {
    list-style: none;
    margin: 0;
    padding: 0;
}

.server-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--ddb-spacing-sm) var(--ddb-spacing-lg);
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-lg);
    border-bottom: var(--ddb-border-width) solid var(--ddb-border-light);
    overflow-wrap: anywhere;
}

@media only screen and (min-width: 768px) {
    .server-row {
        grid-template-columns: minmax(0, 2fr) minmax(0, 1.5fr) minmax(0, 1fr) minmax(0, 4fr);
    }
}

.server-work {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-xs) var(--ddb-spacing-md);
}

.server-job {
    color: var(--ddb-link);
}

.budget {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    margin: 0;
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-lg);
}

.resources {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
    gap: var(--ddb-spacing-lg);
    padding: var(--ddb-spacing-md) var(--ddb-spacing-lg);
    border-top: var(--ddb-border-width) solid var(--ddb-border-light);
}

.resource-head {
    display: flex;
    justify-content: space-between;
    gap: var(--ddb-spacing-sm);
    font-size: var(--ddb-font-size-ui);
}
</style>
