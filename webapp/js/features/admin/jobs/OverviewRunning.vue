<template>
    <JobsCard title="Running now" :count="snapshot.runningTotal">
        <template #actions>
            <RouterLink :to="jobsTabUrl('tasks', { state: 'Processing' })">All running</RouterLink>
        </template>
        <EmptyState v-if="!snapshot.running.length" title="No job is running" />
        <ul v-else class="running-list">
            <li v-for="job in snapshot.running" :key="job.jobId">
                <button type="button" class="btn-reset running-job" :data-job="job.jobId" @click="openJob(job.jobId)">
                    <span class="running-head">
                        <strong>{{ jobName(job, toolTitle) }}</strong>
                        <span>{{ durationText(secondsBetween(job.startedAt, snapshot.computedAt)) }}</span>
                    </span>
                    <span v-if="jobTarget(job)" class="running-note">{{ jobTarget(job) }}</span>
                    <span v-if="typeof job.progressPercent === 'number'" class="running-progress">
                        <UsageBar :fraction="job.progressPercent / 100" :level="job.longRunning ? 'warn' : null"
                                  :label="`Progress of ${jobName(job, toolTitle)}`" />
                        <span>{{ formatPercent(job.progressPercent) }}</span>
                    </span>
                    <span v-if="job.phaseMessage || job.waitingForNode" class="running-note">
                        {{ job.phaseMessage || 'Queued on node' }}
                    </span>
                    <span v-if="job.longRunning" class="running-long">
                        <i class="fa-solid fa-triangle-exclamation" /> longer than usual
                    </span>
                </button>
            </li>
        </ul>
        <p v-if="snapshot.running.length < snapshot.runningTotal" class="running-more">
            Showing {{ snapshot.running.length }} of {{ snapshot.runningTotal }}, the longest runs first.
        </p>
    </JobsCard>
</template>

<script setup>
/** OverviewRunning - the jobs that run now, tasks and system jobs, each opening its drawer. */
import { RouterLink } from 'vue-router';
import EmptyState from '@/components/EmptyState.vue';
import { formatPercent } from '@/libs/format';
import { useJobsConsole } from '@/libs/jobs/context';
import { durationText, jobName, jobTarget, secondsBetween } from '@/libs/jobs/jobText';
import { jobsTabUrl } from '@/libs/jobs/tabs';
import JobsCard from './JobsCard.vue';
import UsageBar from './UsageBar.vue';

defineProps({
    snapshot: { type: /** @type {import('vue').PropType<import('@/libs/jobs/types').JobsSnapshot>} */ (Object), required: true },
    toolTitle: { type: /** @type {import('vue').PropType<import('@/libs/jobs/jobText').ToolTitle>} */ (Function), required: true }
});

const { openJob } = useJobsConsole();
</script>

<style scoped>
.running-list {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 32rem;
    overflow-y: auto;
}

.running-list li + li {
    border-top: var(--ddb-border-width) solid var(--ddb-border-light);
}

.running-job {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-xs);
    width: 100%;
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-lg);
    overflow-wrap: anywhere;
}

.running-job:hover {
    background: var(--ddb-bg-hover);
}

/* The list clips what is around it: the ring goes inside the row */
.running-job:focus-visible {
    outline-offset: calc(-1 * var(--ddb-focus-ring-width));
}

.running-head {
    display: flex;
    justify-content: space-between;
    gap: var(--ddb-spacing-sm);
}

.running-note,
.running-more {
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-ui);
}

.running-progress {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    font-size: var(--ddb-font-size-sm);
}

.running-long {
    color: var(--ddb-warning-text);
    font-size: var(--ddb-font-size-ui);
}

.running-more {
    margin: 0;
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-lg);
}
</style>
