<template>
    <div class="jobs-storage">
        <Message :model-value="storage.error.value" severity="error" no-dismiss />
        <LoadingSpinner v-if="!storage.data.value && !storage.error.value" />
        <template v-else-if="storage.data.value">
            <JobsCard v-if="storage.data.value.available" title="Job storage tables">
                <table class="ui table stacked-table tables">
                    <thead>
                        <tr>
                            <th class="stack-col">Table</th>
                            <th class="stack-col">Rows</th>
                            <th class="stack-col stack-col-md">Data</th>
                            <th class="stack-col stack-col-md">Indexes</th>
                            <th class="stack-col stack-col-lg">Id column</th>
                            <th class="stack-col">Ids used</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="table in storage.data.value.tables" :key="table.name" :data-table="table.name">
                            <td v-bind="stackedCell()"><strong>{{ table.name }}</strong></td>
                            <td v-bind="stackedCell('Rows')">{{ formatNumber(table.rows, 0) }}</td>
                            <td v-bind="stackedCell('Data', 'md')">{{ formatBytes(table.dataBytes) }}</td>
                            <td v-bind="stackedCell('Indexes', 'md')">{{ formatBytes(table.indexBytes) }}</td>
                            <td v-bind="stackedCell('Id column', 'lg')">{{ idType(table.maxId) }}</td>
                            <td v-bind="stackedCell('Ids used')">
                                <span v-if="typeof table.usedFraction === 'number'" class="ids-used">
                                    <UsageBar :fraction="table.usedFraction" :level="table.level ? severityOf(table.level) : null"
                                              :label="`Ids used by ${table.name}`" />
                                    <span>{{ usedText(table) }}</span>
                                    <Tag v-if="table.level" :severity="severityOf(table.level)"
                                         :value="table.level === 'failure' ? 'Failure' : 'Warning'" />
                                </span>
                                <span v-else>{{ EMPTY_CELL }}</span>
                            </td>
                        </tr>
                    </tbody>
                </table>
                <p class="storage-note">A table that has used all the ids of its column refuses every new row.</p>
            </JobsCard>

            <JobsCard v-else title="Job counts">
                <p class="storage-note">This storage has no table facts: only the jobs of each state are counted.</p>
                <table class="ui table stacked-table state-counts">
                    <thead>
                        <tr>
                            <th class="stack-col">State</th>
                            <th class="stack-col">Jobs</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="entry in storage.data.value.stateCounts" :key="entry.state">
                            <td v-bind="stackedCell()"><strong>{{ entry.state }}</strong></td>
                            <td v-bind="stackedCell('Jobs')">{{ formatNumber(entry.count, 0) }}</td>
                        </tr>
                    </tbody>
                </table>
            </JobsCard>

            <div class="row">
                <div class="col-lg-6">
                    <JobsCard title="Retention">
                        <dl class="retention">
                            <dt>Hangfire jobs</dt>
                            <dd>{{ days(storage.data.value.retention.hangfireDays) }} <code>HangfireJobRetentionDays</code></dd>
                            <dt>Job index rows</dt>
                            <dd>{{ days(storage.data.value.retention.taskDays) }} <code>JobIndexRetentionDays</code></dd>
                        </dl>
                    </JobsCard>
                </div>
                <div class="col-lg-6">
                    <JobsCard title="Clean-up jobs">
                        <table class="ui table stacked-table cleanups">
                            <thead>
                                <tr>
                                    <th class="stack-col">Job</th>
                                    <th class="stack-col">Outcome</th>
                                    <th class="stack-col">Last run</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-for="job in storage.data.value.cleanups" :key="job.id">
                                    <td v-bind="stackedCell()"><strong>{{ job.name }}</strong></td>
                                    <td v-bind="stackedCell('Outcome')">
                                        <span><RecurringTagView :value="job.status === 'disabled' ? job.status : job.outcome" /></span>
                                    </td>
                                    <td v-bind="stackedCell('Last run')" :title="formatDateTime(job.lastRun)">
                                        {{ taskTimeAgo(job.lastRun) || EMPTY_CELL }}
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
/** JobsStorage - The tables of the job storage and how many ids they have left, the retention and its clean-up jobs. */
import Tag from 'primevue/tag';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import Message from '@/components/HubMessage.vue';
import reg from '@/libs/api/sharedRegistry';
import { countOf, EMPTY_CELL, formatBytes, formatDateTime, formatNumber, formatPercent } from '@/libs/format';
import { severityOf } from '@/libs/jobs/problems';
import { jobsTabProps } from '@/libs/jobs/tabProps';
import { useJobsRead } from '@/libs/jobs/useJobsRead';
import { stackedCell } from '@/libs/responsiveColumns';
import { taskTimeAgo } from '@/libs/tasks/taskFormat';
import JobsCard from './JobsCard.vue';
import RecurringTagView from './RecurringTagView.vue';
import UsageBar from './UsageBar.vue';

defineOptions({ name: 'JobsStorage' });
const props = defineProps(jobsTabProps);

const MAX_INT = 2 ** 31 - 1;

// The tables change slowly and are read from the database's own catalogue: when the tab opens and on Refresh
const storage = useJobsRead(props, 'the job storage', () => reg.admin.jobsStorage());

const idType = maxId => (maxId ? (maxId > MAX_INT ? 'bigint' : 'int') : EMPTY_CELL);

const days = value => (typeof value === 'number' ? countOf(value, 'day') : EMPTY_CELL);

/**
 * The share of the ids used, with decimals while it is under 1 %, and the last id.
 * @param {import('@/libs/jobs/types').JobsStorageInfo['tables'][number]} table
 */
function usedText({ usedFraction, autoIncrement }) {
    const percent = usedFraction * 100;
    const share = formatPercent(percent, percent < 1 ? 2 : 0);
    return typeof autoIncrement === 'number' ? `${share} (${formatNumber(autoIncrement, 0)})` : share;
}
</script>

<style scoped>
.ids-used {
    display: grid;
    grid-template-columns: minmax(4rem, 1fr) auto auto;
    align-items: center;
    gap: var(--ddb-spacing-sm);
}

.storage-note {
    margin: 0;
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-lg) var(--ddb-spacing-md);
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-ui);
}

.retention {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--ddb-spacing-sm) var(--ddb-spacing-lg);
    margin: 0;
    padding: var(--ddb-spacing-md) var(--ddb-spacing-lg);
}

.retention dd {
    margin: 0;
}
</style>
