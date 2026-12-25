<template>
    <JobsCard title="Failing most, 24&nbsp;h" :error="failures.error.value" :loading="!failures.data.value && !failures.error.value">
        <template #actions>
            <RouterLink :to="jobsTabUrl('failures')">Failures</RouterLink>
        </template>
        <template v-if="failures.data.value">
            <EmptyState v-if="!failures.data.value.groups.length" title="No task failed in the last 24 hours" />
            <ul v-else class="activity-list">
                <li v-for="group in failures.data.value.groups.slice(0, SHOWN)" :key="group.fingerprint">
                    <RouterLink class="activity-row failing" :to="jobsTabUrl('failures')">
                        <span class="activity-name">
                            <strong>{{ toolTitle(group.toolId) }}</strong>
                            <span class="activity-note">{{ group.message || group.errorType || 'No error message' }}</span>
                        </span>
                        <span>{{ formatNumber(group.count, 0) }}</span>
                    </RouterLink>
                </li>
            </ul>
        </template>
    </JobsCard>

    <JobsCard title="Busiest, 24&nbsp;h" :error="error" :loading="!top && !error">
        <template v-if="top">
            <EmptyState v-if="!busiest.length" title="No task was created in the last 24 hours" />
            <ul v-else class="activity-list">
                <li v-for="who in busiest" :key="`${who.kind}:${who.id}`">
                    <RouterLink class="activity-row busiest" :to="jobsTabUrl('tasks', who.query)">
                        <span class="activity-name">
                            <strong>{{ who.name }}</strong>
                            <span class="activity-note">{{ who.kind }}</span>
                        </span>
                        <span>{{ countOf(who.created, 'task') }}</span>
                    </RouterLink>
                </li>
            </ul>
        </template>
    </JobsCard>
</template>

<script setup>
/** OverviewActivity - the errors that fail most tasks, and who creates most of them. */
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import EmptyState from '@/components/EmptyState.vue';
import reg from '@/libs/api/sharedRegistry';
import { countOf, formatNumber } from '@/libs/format';
import { jobsTabProps } from '@/libs/jobs/tabProps';
import { jobsTabUrl } from '@/libs/jobs/tabs';
import { useJobsRead } from '@/libs/jobs/useJobsRead';
import JobsCard from './JobsCard.vue';

const SHOWN = 5;
const RATE_MS = 60000;

const props = defineProps({
    ...jobsTabProps,
    /** Read by the Overview */
    top: { type: /** @type {import('vue').PropType<import('@/libs/jobs/types').JobsTopMetrics | null>} */ (Object), default: null },
    error: { type: String, default: '' },
    toolTitle: { type: /** @type {import('vue').PropType<import('@/libs/jobs/jobText').ToolTitle>} */ (Function), required: true }
});

const failures = useJobsRead(props, 'the failures', () => reg.admin.jobsFailures('24h'), RATE_MS);

const busiest = computed(() => [
    ...(props.top?.organizations ?? []).map(o => ({
        kind: 'organization', id: o.orgSlug, name: o.orgSlug, created: o.created, query: { orgSlug: o.orgSlug, created: '24h' }
    })),
    ...(props.top?.users ?? []).map(u => ({
        kind: 'user', id: u.userId, name: u.userName || u.userId, created: u.created, query: { userId: u.userId, created: '24h' }
    }))
]);
</script>

<style scoped>
.activity-list {
    list-style: none;
    margin: 0;
    padding: 0;
}

.activity-list li + li {
    border-top: var(--ddb-border-width) solid var(--ddb-border-light);
}

.activity-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--ddb-spacing-md);
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-lg);
    color: var(--ddb-text);
    text-decoration: none;
}

.activity-row:hover {
    background: var(--ddb-bg-hover);
    color: var(--ddb-text);
}

.activity-name {
    display: flex;
    flex-direction: column;
    min-width: 0;
}

.activity-note {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-ui);
}
</style>
