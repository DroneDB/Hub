<template>
    <div class="jobs-failures">
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
            <span class="muted">Builds and tasks that are still failed, grouped by tool and error.</span>
            <SelectButton :model-value="range" :options="HISTORY_RANGES" option-label="label" option-value="value" :allow-empty="false"
                          aria-label="Time window" class="failure-range" @update:model-value="setRange" />
        </div>

        <BulkActions :bulk="bulk" />

        <MessageBox v-if="error" severity="error" class="mb-2">Cannot read the failures: {{ error }}</MessageBox>

        <LoadingSpinner v-if="!report && !error" label="Loading the failures" />

        <template v-else-if="report">
            <EmptyState v-if="!report.groups.length" title="No failed tasks">
                <p>No build or task that failed in this window is still failed.</p>
            </EmptyState>

            <DataTable v-else v-model:expanded-rows="expanded" :value="report.groups" data-key="fingerprint"
                       :class="['failure-table', STACKED_TABLE_CLASS]">
                <Column header="Error" v-bind="stackedColumn()">
                    <template #body="{ data }">
                        <div class="error-message">{{ data.message || 'No error message' }}</div>
                        <small class="muted">{{ data.errorType }}</small>
                    </template>
                </Column>
                <Column header="Tool" class="col-fit" v-bind="stackedColumn('Tool')">
                    <template #body="{ data }">{{ toolTitle(data.toolId) }}</template>
                </Column>
                <Column header="Tasks" class="col-fit" v-bind="stackedColumn('Tasks')">
                    <template #body="{ data }"><strong>{{ formatNumber(data.count, 'count') }}</strong></template>
                </Column>
                <Column header="Trend" class="col-fit" v-bind="stackedColumn('Trend', 'xl')">
                    <template #body="{ data }"><TrendLine :values="data.trend" /></template>
                </Column>
                <Column header="First seen" class="col-fit" v-bind="stackedColumn('First seen', 'xxl')">
                    <template #body="{ data }">
                        <span :title="formatDateTime(data.firstSeen)">{{ taskTimeAgo(data.firstSeen) }}</span>
                    </template>
                </Column>
                <Column header="Last seen" class="col-fit" v-bind="stackedColumn('Last seen', 'md')">
                    <template #body="{ data }">
                        <span :title="formatDateTime(data.lastSeen)">{{ taskTimeAgo(data.lastSeen) }}</span>
                    </template>
                </Column>
                <Column header="Organizations" v-bind="stackedColumn('Organizations', 'lg')">
                    <template #body="{ data }">
                        {{ data.organizations.join(', ') }}
                        <span v-if="data.organizationCount > data.organizations.length" class="muted">
                            and {{ data.organizationCount - data.organizations.length }} more
                        </span>
                    </template>
                </Column>
                <Column header="Actions" class="col-fit" v-bind="stackedColumn()">
                    <template #body="{ data }">
                        <div class="row-actions">
                            <Button size="small" variant="text" :label="expanded[data.fingerprint] ? 'Hide tasks' : 'Show tasks'"
                                    :aria-expanded="expanded[data.fingerprint] ? 'true' : 'false'" data-group-action="open"
                                    @click="toggle(data)" />
                            <Button size="small" severity="secondary" label="Example" data-group-action="sample"
                                    @click="openJob(data.sampleTaskId)" />
                            <Button size="small" severity="secondary" icon="fa-solid fa-rotate-right" :label="retryLabel(data)"
                                    data-group-action="retry" :disabled="bulk.state.running" @click="retry(data)" />
                        </div>
                    </template>
                </Column>
                <template #expansion="{ data }">
                    <FailureTasks :task-ids="data.taskIds" />
                </template>
            </DataTable>
        </template>

        <p class="mt-2">
            <a :href="tabHref('tasks', FAILED_SYSTEM_JOBS)" class="failed-system-jobs"
               @click.exact.prevent="goToTab('tasks', FAILED_SYSTEM_JOBS)">Failed system jobs</a>
        </p>

        <DialogHost :dialogs="dialogs" />
    </div>
</template>

<script setup>
/**
 * JobsFailures - the failed tasks of a window grouped by their error, with the retry of a whole group. The report is
 * made by the server at each read: it is read when the tab opens, at a Refresh and after a retry.
 */
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable from 'primevue/datatable';
import SelectButton from 'primevue/selectbutton';
import DialogHost from '@/components/DialogHost.vue';
import EmptyState from '@/components/EmptyState.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import MessageBox from '@/components/MessageBox.vue';
import BulkActions from './BulkActions.vue';
import FailureTasks from './FailureTasks.vue';
import TrendLine from './TrendLine.vue';
import { useBulkJobActions } from '@/composables/useBulkJobActions';
import { useConfirm } from '@/composables/useConfirm';
import { useDialogs } from '@/composables/useDialogs';
import { useJobsPoll } from '@/composables/useJobsPoll';
import { useTaskFormatting } from '@/composables/useTaskFormatting';
import reg from '@/libs/api/sharedRegistry';
import { deniedLocation } from '@/libs/authRoutes';
import { isForbidden } from '@/libs/ddb/apiError';
import { formatDateTime, formatNumber } from '@/libs/format';
import { useJobsConsole } from '@/libs/jobs/context';
import { HISTORY_RANGES } from '@/libs/jobs/metrics';
import { jobsTabProps } from '@/libs/jobs/tabProps';
import { STACKED_TABLE_CLASS, stackedColumn } from '@/libs/responsiveColumns';
import { currentLocation, replaceQueryKeys } from '@/libs/routeQuery';
import { taskTimeAgo } from '@/libs/tasks/taskFormat';

defineOptions({ name: 'JobsFailures' });
const props = defineProps(jobsTabProps);

/** @typedef {import('@/libs/jobs/types').FailuresRange} FailuresRange */
const DEFAULT_RANGE = /** @type {FailuresRange} */ ('24h');
const FAILED_SYSTEM_JOBS = { kind: 'system', state: 'Failed' };

const router = useRouter();
const { openJob, goToTab, tabHref } = useJobsConsole();
const { toolTitle } = useTaskFormatting();

const asked = currentLocation().query.range;
const range = ref(HISTORY_RANGES.find(option => option.value === asked)?.value ?? DEFAULT_RANGE);
const report = ref(/** @type {import('@/libs/jobs/types').FailureReport|null} */ (null));
const error = ref('');
/** The open groups, by fingerprint */
const expanded = ref(/** @type {Record<string, boolean>} */ ({}));

const poll = useJobsPoll(async current => {
    try {
        const answer = await reg.admin.jobsFailures(range.value);
        if (!current()) return;
        report.value = answer;
        error.value = '';
    } catch (e) {
        if (!current()) return;
        if (isForbidden(e)) {
            router.push(deniedLocation('AdminJobs')).catch(() => { });
            return;
        }
        error.value = e.message;
    }
}, { paused: () => props.paused, refreshSignal: () => props.refreshSignal });

/** @param {FailuresRange} value */
function setRange(value) {
    range.value = value;
    replaceQueryKeys({ range: value === DEFAULT_RANGE ? null : value });
    report.value = null;
    error.value = '';
    poll.now();
}

function toggle(group) {
    const { [group.fingerprint]: open, ...others } = expanded.value;
    expanded.value = open ? others : { ...others, [group.fingerprint]: true };
}

const dialogs = useDialogs();
const bulk = useBulkJobActions({
    confirm: useConfirm(dialogs),
    // The retried tasks left their group
    finished: () => poll.now()
});

/** The answer holds the newest ids of a group only: a larger group is retried that many at a time */
const retryLabel = group => (group.taskIds.length < group.count ? `Retry the newest ${group.taskIds.length}` : `Retry ${group.count}`);

function retry(group) {
    return bulk.run('retry', group.taskIds.map(id => ({ id })),
        { about: `${toolTitle(group.toolId)}: ${group.message || group.errorType || 'no error message'}` });
}
</script>

<style scoped>
.muted {
    color: var(--ddb-text-muted);
}

.error-message {
    font-family: var(--bs-font-monospace);
    overflow-wrap: anywhere;
}

.row-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--ddb-spacing-xs);
}
</style>
