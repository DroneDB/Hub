<template>
    <div class="jobs-queues">
        <LoadingSpinner v-if="!snapshot" />
        <template v-else>
            <JobsCard title="Hangfire queues" :error="info.error.value">
                <p class="queues-note">
                    Latency: how long the oldest queued job has been queued. Done, wait and run count builds and tasks only.
                </p>
                <table class="ui table stacked-table queues">
                    <thead>
                        <tr>
                            <th class="stack-col">Queue</th>
                            <th class="stack-col">Workers</th>
                            <th class="stack-col">Queued</th>
                            <th class="stack-col">Latency</th>
                            <th class="stack-col stack-col-md">Done, 1&nbsp;h</th>
                            <th class="stack-col stack-col-xl">Wait p50 / p95, 24&nbsp;h</th>
                            <th class="stack-col stack-col-xl">Run p50 / p95, 24&nbsp;h</th>
                            <th class="stack-col"><span class="visually-hidden">List</span></th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="row in queues" :key="row.name" :data-queue="row.name">
                            <td v-bind="stackedCell()">
                                <strong>{{ row.name }}</strong>
                                <span class="cell-note">{{ QUEUE_DESCRIPTIONS[row.name] }}</span>
                            </td>
                            <td v-bind="stackedCell('Workers')">
                                <span>
                                    <WorkerCells :busy="row.busyWorkers" :total="row.totalWorkers" />
                                    <span class="cell-note">{{ row.busyWorkers }} of {{ row.totalWorkers }} busy</span>
                                </span>
                            </td>
                            <td v-bind="stackedCell('Queued')">{{ formatNumber(row.enqueued, 0) }}</td>
                            <td v-bind="stackedCell('Latency')">
                                <span>
                                    <Tag v-if="row.level" :severity="row.level" icon="fa-solid fa-triangle-exclamation"
                                         :value="durationText(row.latencySeconds)" />
                                    <template v-else>{{ durationText(row.latencySeconds) }}</template>
                                </span>
                            </td>
                            <td v-bind="stackedCell('Done, 1\u00a0h', 'md')">{{ row.done }}</td>
                            <td v-bind="stackedCell('Wait', 'xl')">
                                {{ percentilePair(row.percentiles?.waitP50, row.percentiles?.waitP95) }}
                            </td>
                            <td v-bind="stackedCell('Run', 'xl')">
                                {{ percentilePair(row.percentiles?.runP50, row.percentiles?.runP95) }}
                            </td>
                            <td v-bind="stackedCell()">
                                <RouterLink :to="jobsTabUrl('tasks', queueListQuery(row.name))">
                                    {{ row.name === SYSTEM_QUEUE ? 'System jobs' : 'Tasks' }}
                                    <span class="visually-hidden">of the queue {{ row.name }}</span>
                                </RouterLink>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </JobsCard>

            <div class="row">
                <div class="col-xl-6">
                    <JobsCard title="Registry waiting lines">
                        <table class="ui table stacked-table waiting-lines">
                            <thead>
                                <tr>
                                    <th class="stack-col">Line</th>
                                    <th class="stack-col">Waiting</th>
                                    <th class="stack-col">Oldest</th>
                                    <th class="stack-col"><span class="visually-hidden">List</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="line in lines" :key="line.kind" :data-line="line.kind">
                                    <td v-bind="stackedCell()">
                                        <strong><i :class="line.icon" /> {{ line.label }}</strong>
                                        <span class="cell-note">{{ line.detail }}</span>
                                    </td>
                                    <td v-bind="stackedCell('Waiting')">{{ formatNumber(line.count, 0) }}</td>
                                    <td v-bind="stackedCell('Oldest')">{{ durationText(line.oldestSeconds) }}</td>
                                    <td v-bind="stackedCell()">
                                        <RouterLink :to="jobsTabUrl('tasks', line.query)">
                                            Show <span class="visually-hidden">{{ line.label }}</span>
                                        </RouterLink>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </JobsCard>
                </div>

                <div class="col-xl-6">
                    <JobsCard title="Task slots at or near their limit" :error="info.error.value"
                              :loading="!info.data.value && !info.error.value">
                        <table v-if="info.data.value" class="ui table stacked-table slots">
                            <thead>
                                <tr>
                                    <th class="stack-col">Who</th>
                                    <th class="stack-col">Use</th>
                                    <th class="stack-col">Waiting behind</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="slot in info.data.value.slots" :key="`${slot.scope}:${slot.id ?? ''}`">
                                    <td v-bind="stackedCell()">
                                        <strong><i :class="SLOT_LIMITS[slot.scope].icon" /> {{ slotName(slot) }}</strong>
                                        <span class="cell-note">{{ SLOT_LIMITS[slot.scope].text }}, limit {{ SLOT_LIMITS[slot.scope].setting }}</span>
                                    </td>
                                    <td v-bind="stackedCell('Use')">
                                        <span class="slot-use">
                                            <UsageBar :fraction="slot.used / slot.limit" :level="slot.used >= slot.limit ? 'warn' : null"
                                                      :label="`Task slots of ${slotName(slot)}`" />
                                            <span>{{ slot.used }} / {{ slot.limit }}</span>
                                        </span>
                                    </td>
                                    <td v-bind="stackedCell('Waiting')">
                                        <RouterLink v-if="slot.scope === 'user' && slot.waiting"
                                                    :to="jobsTabUrl('tasks', { state: 'Waiting', userId: slot.id })">
                                            {{ formatNumber(slot.waiting, 0) }}
                                        </RouterLink>
                                        <span v-else>{{ EMPTY_CELL }}</span>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </JobsCard>
                </div>
            </div>
        </template>
    </div>
</template>

<script setup>
/** JobsQueues - The queues, the waiting lines and the use of the task slots. */
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import Tag from 'primevue/tag';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import reg from '@/libs/api/sharedRegistry';
import { EMPTY_CELL, formatNumber } from '@/libs/format';
import { durationText, percentilePair } from '@/libs/jobs/jobText';
import { problemSeverity } from '@/libs/jobs/problems';
import { queueListQuery, QUEUE_DESCRIPTIONS, SLOT_LIMITS, SYSTEM_QUEUE, WAITING_LINES } from '@/libs/jobs/queues';
import { jobsTabProps } from '@/libs/jobs/tabProps';
import { jobsTabUrl } from '@/libs/jobs/tabs';
import { useJobsRead } from '@/libs/jobs/useJobsRead';
import { stackedCell } from '@/libs/responsiveColumns';
import JobsCard from './JobsCard.vue';
import UsageBar from './UsageBar.vue';
import WorkerCells from './WorkerCells.vue';

defineOptions({ name: 'JobsQueues' });
const props = defineProps(jobsTabProps);

const info = useJobsRead(props, 'the slot use and throughput', () => reg.admin.jobsQueues(), 15000);

/** The queues of the snapshot, with what only GET /sys/jobs/queues knows of them */
const queues = computed(() => (props.snapshot?.queues ?? []).map(queue => {
    const facts = info.data.value?.queues.find(q => q.queue === queue.name);
    return {
        ...queue,
        level: problemSeverity(props.snapshot.problems, 'queue-latency', queue.name),
        done: facts && queue.name !== SYSTEM_QUEUE ? formatNumber(facts.succeededLastHour, 0) : EMPTY_CELL,
        percentiles: facts?.percentiles
    };
}));

const lines = computed(() => WAITING_LINES.map(line => {
    const now = props.snapshot?.waitingLines.find(l => l.kind === line.kind);
    return { ...line, count: now?.count ?? 0, oldestSeconds: now?.oldestSeconds };
}));

const slotName = slot => (slot.scope === 'server' ? 'All users' : slot.name || slot.id);
</script>

<style scoped>
.queues-note {
    margin: 0;
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-lg);
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-ui);
}

.slot-use {
    display: grid;
    grid-template-columns: minmax(4rem, 1fr) auto;
    align-items: center;
    gap: var(--ddb-spacing-sm);
}
</style>
