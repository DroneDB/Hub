<template>
    <div class="system-jobs">
        <div class="system-filters d-flex flex-wrap align-items-center gap-2 mb-2">
            <JobKindSwitch kind="system" />
            <Select :model-value="filters.state" :options="SYSTEM_JOB_STATES" option-label="label" option-value="value" aria-label="State of the jobs"
                    class="filter-state" @update:model-value="value => setFilter('state', value)" />
            <!-- A Select shows no label for a value of '': the option that filters nothing is its placeholder -->
            <Select :model-value="filters.type || null" :options="TYPES" option-label="label" option-value="value" aria-label="Type of job"
                    :placeholder="TYPES[0].label" class="filter-type" @update:model-value="value => setFilter('type', value)" />
            <Select :model-value="filters.queue || null" :options="QUEUES" option-label="label" option-value="value" aria-label="Queue"
                    :placeholder="QUEUES[0].label" class="filter-queue" @update:model-value="value => setFilter('queue', value)" />
            <span class="muted">Jobs with no dataset task: recurring runs, e-mails, cleanups.</span>
        </div>

        <BulkActions :bulk="bulk" :count="selected.length" :actions="bulkActions" @run="runBulk" @clear="selected = []" />

        <MessageBox v-if="error" severity="error" class="mb-2">Cannot read the system jobs: {{ error }}</MessageBox>

        <LoadingSpinner v-if="!answered && !error" label="Loading the system jobs" />

        <template v-else-if="answered">
            <EmptyState v-if="!items.length && next === null" title="No system jobs">
                <p>No job of this state matches the filters.</p>
            </EmptyState>

            <DataTable v-else-if="items.length" v-model:selection="selected" :value="items" data-key="jobId" row-hover
                       :class="['system-table', STACKED_TABLE_CLASS]" @row-click="onRowClick">
                <Column selection-mode="multiple" class="col-fit col-select" v-bind="stackedColumn()" />
                <Column header="State" class="col-fit" v-bind="stackedColumn('State')">
                    <template #body="{ data }">
                        <Tag :severity="systemJobTag(data).severity" :icon="systemJobTag(data).icon" :value="systemJobTag(data).label" />
                    </template>
                </Column>
                <Column header="Job" class="col-fit" v-bind="stackedColumn('Job')">
                    <template #body="{ data }">
                        <RowOpenButton @click="jobs.openJob(data.jobId)">{{ data.name }}</RowOpenButton>
                        <small class="muted d-block">{{ typeLabel(data.type) }}</small>
                    </template>
                </Column>
                <Column header="About" v-bind="stackedColumn('About')">
                    <template #body="{ data }">
                        <div class="about">{{ data.parameter || EMPTY_CELL }}</div>
                        <small v-if="data.error" class="job-error">{{ data.error }}</small>
                    </template>
                </Column>
                <Column header="Queue" class="col-fit" v-bind="stackedColumn('Queue', 'lg')">
                    <template #body="{ data }">{{ data.queue || EMPTY_CELL }}</template>
                </Column>
                <Column header="Since" class="col-fit" v-bind="stackedColumn('Since', 'md')">
                    <template #body="{ data }">
                        <span :title="formatDateTime(data.stateAt, { seconds: true })">{{ since(data.stateAt) }}</span>
                    </template>
                </Column>
                <Column header="Duration" class="col-fit" v-bind="stackedColumn('Duration', 'lg')">
                    <template #body="{ data }">{{ durationText(data.durationSeconds) }}</template>
                </Column>
                <Column header="Actions" class="col-fit col-actions" v-bind="stackedColumn()">
                    <template #body="{ data }">
                        <div class="row-actions">
                            <Button v-if="data.actions.includes('requeue')" size="small" severity="secondary" icon="fa-solid fa-arrow-turn-up"
                                    title="Requeue" aria-label="Requeue" data-row-action="requeue" :disabled="bulk.state.running"
                                    @click="run('requeue', [data])" />
                            <Button v-if="data.actions.includes('delete')" size="small" severity="danger" icon="fa-solid fa-trash"
                                    title="Delete" aria-label="Delete" data-row-action="delete" :disabled="bulk.state.running"
                                    @click="run('delete', [data])" />
                        </div>
                    </template>
                </Column>
            </DataTable>

            <!-- A page of the server is a bounded scan: it may hold no system job and still not be the end -->
            <div v-if="next !== null" class="more text-center my-2">
                <p v-if="emptyScan" class="empty-scan">No system job in the {{ countOf(scanned, 'job') }} of this state just read; older ones may follow.</p>
                <Button severity="secondary" :label="emptyScan ? 'Continue' : 'Load more'" :loading="loadingMore" data-testid="load-more"
                        @click="loadMore" />
            </div>
            <p v-if="extended" class="muted text-center">This list is no longer read again on its own: Refresh starts over from the newest jobs.</p>
        </template>

        <p class="retention muted">One state at a time, newest first. {{ retentionText }}</p>

        <DialogHost :dialogs="dialogs" />
    </div>
</template>

<script setup>
/**
 * SystemJobsList - the jobs that are not tasks, one state at a time, with requeue and delete. The list has no pages: it
 * grows with "Load more", and from then on it changes only with Refresh, so that what was loaded stays in place.
 */
import { computed, reactive, ref, shallowRef } from 'vue';
import { useRouter } from 'vue-router';
import Button from 'primevue/button';
import Column from 'primevue/column';
import DataTable from 'primevue/datatable';
import Select from 'primevue/select';
import Tag from 'primevue/tag';
import DialogHost from '@/components/DialogHost.vue';
import EmptyState from '@/components/EmptyState.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import MessageBox from '@/components/MessageBox.vue';
import RowOpenButton from '@/components/RowOpenButton.vue';
import BulkActions from './BulkActions.vue';
import JobKindSwitch from './JobKindSwitch.vue';
import { useBulkJobActions, refreshedSelection } from '@/composables/useBulkJobActions';
import { useConfirm } from '@/composables/useConfirm';
import { useDialogs } from '@/composables/useDialogs';
import { useJobsPoll } from '@/composables/useJobsPoll';
import reg from '@/libs/api/sharedRegistry';
import { deniedLocation } from '@/libs/authRoutes';
import { isForbidden } from '@/libs/ddb/apiError';
import { countOf, EMPTY_CELL, formatDateTime, formatDurationSeconds, formatTimeAgo, pluralize } from '@/libs/format';
import { useJobsConsole } from '@/libs/jobs/context';
import { durationText } from '@/libs/jobs/jobText';
import { SYSTEM_JOB_STATES, systemJobTag } from '@/libs/jobs/systemJobs';
import { jobsTabProps } from '@/libs/jobs/tabProps';
import { JOB_QUEUES } from '@/libs/jobs/tabs';
import { STACKED_TABLE_CLASS, stackedColumn } from '@/libs/responsiveColumns';
import { currentLocation, replaceQueryKeys } from '@/libs/routeQuery';

defineOptions({ name: 'SystemJobsList' });
const props = defineProps(jobsTabProps);

const RATE_MS = 15000;
const DEFAULT_STATE = 'Failed';
const TYPES = [
    { value: '', label: 'All types' },
    { value: 'recurring', label: 'Recurring run' },
    { value: 'email', label: 'E-mail' },
    { value: 'cleanup', label: 'Cleanup' },
    { value: 'other', label: 'Other' }
];
const QUEUES = [{ value: '', label: 'All queues' }, ...JOB_QUEUES.map(queue => ({ value: queue, label: queue }))];

const typeLabel = type => TYPES.find(option => option.value === type)?.label ?? type;
const since = at => (at ? formatTimeAgo(Date.parse(at)) : EMPTY_CELL);

/** The filters as the address has them; anything else is the default */
function readFilters() {
    const { query } = currentLocation();
    const known = (options, value, fallback) => (options.some(option => option.value === value) ? String(value) : fallback);
    return {
        state: known(SYSTEM_JOB_STATES, query.state, DEFAULT_STATE),
        type: known(TYPES, query.type, ''),
        queue: known(QUEUES, query.queue, '')
    };
}

const router = useRouter();
const jobs = useJobsConsole();
const filters = reactive(readFilters());

const items = shallowRef(/** @type {import('@/libs/jobs/types').SystemJob[]} */ ([]));
const selected = shallowRef(/** @type {import('@/libs/jobs/types').SystemJob[]} */ ([]));
const next = ref(/** @type {number|null} */ (null));
const scanned = ref(0);
const retention = ref(/** @type {import('@/libs/jobs/types').SystemJobPage['retention']|null} */ (null));
const answered = ref(false);
const error = ref('');
/** More than the first page is shown: no periodic read */
const extended = ref(false);
/** The last read added no job to the list */
const emptyScan = ref(false);
const loadingMore = ref(false);
/** Where the next read continues from; null: it starts at the newest */
let pendingFrom = null;

async function read(current) {
    const from = pendingFrom;
    pendingFrom = null;
    try {
        const page = await reg.admin.jobsSystem({
            state: /** @type {any} */ (filters.state),
            type: /** @type {any} */ (filters.type) || undefined,
            queue: filters.queue || undefined,
            from: from ?? undefined
        });
        if (!current()) return;
        const shown = from === null ? [] : items.value;
        // Jobs that entered the state meanwhile push the others down: a continued read repeats some
        const ids = new Set(shown.map(job => job.jobId));
        const added = page.items.filter(job => !ids.has(job.jobId));
        items.value = [...shown, ...added];
        extended.value = from !== null;
        emptyScan.value = !added.length;
        next.value = page.next ?? null;
        scanned.value = page.scanned;
        retention.value = page.retention;
        selected.value = refreshedSelection(selected.value, items.value, 'jobId');
        answered.value = true;
        error.value = '';
    } catch (e) {
        if (!current()) return;
        if (isForbidden(e)) {
            router.push(deniedLocation('AdminJobs')).catch(() => { });
            return;
        }
        error.value = e.message;
    } finally {
        if (current()) loadingMore.value = false;
    }
}

const poll = useJobsPoll(read, {
    every: () => (extended.value ? 0 : RATE_MS),
    paused: () => props.paused,
    refreshSignal: () => props.refreshSignal
});

function loadMore() {
    pendingFrom = next.value;
    loadingMore.value = true;
    poll.now();
}

function setFilter(key, value) {
    filters[key] = value;
    replaceQueryKeys({
        kind: 'system',
        state: filters.state === DEFAULT_STATE ? null : filters.state,
        type: filters.type || null,
        queue: filters.queue || null
    });
    items.value = [];
    selected.value = [];
    next.value = null;
    extended.value = false;
    answered.value = false;
    error.value = '';
    poll.now();
}

function onRowClick({ originalEvent, data }) {
    if (!originalEvent?.target?.closest?.('.col-select, .col-actions')) jobs.openJob(data.jobId);
}

const retentionText = computed(() => {
    if (!retention.value) return '';
    const keeps = seconds => {
        if (seconds === null || seconds === undefined) return 'until somebody deletes them';
        const [size, unit] = seconds % 86400 === 0 ? [86400, 'day'] : [3600, 'hour'];
        const span = seconds % size === 0 ? `${seconds / size} ${pluralize(seconds / size, unit)}` : formatDurationSeconds(seconds);
        return `for ${span}`;
    };
    return `Hangfire keeps successful jobs ${keeps(retention.value.succeededSeconds)} (some recurring runs for less) `
        + `and failed jobs ${keeps(retention.value.failedSeconds)}.`;
});

// ---- Actions ------------------------------------------------------------------------------

const dialogs = useDialogs();
const bulk = useBulkJobActions({
    confirm: useConfirm(dialogs),
    finished: ({ done }) => {
        // The jobs acted on left this state: they leave the list, and the ones after them move up
        const before = items.value.length;
        items.value = items.value.filter(job => !done.includes(job.jobId));
        selected.value = selected.value.filter(job => !done.includes(job.jobId));
        if (next.value !== null) next.value = Math.max(0, next.value - (before - items.value.length));
        return extended.value ? undefined : poll.now();
    }
});

/** The actions that at least one selected row offers */
const bulkActions = computed(() => /** @type {import('@/libs/jobs/types').SystemJobAction[]} */ (['requeue', 'delete'])
    .filter(action => selected.value.some(job => job.actions.includes(action)))
    .map(action => ({ action })));

/** @param {'requeue'|'delete'} action @param {import('@/libs/jobs/types').SystemJob[]} rows */
function run(action, rows) {
    return bulk.run(action, rows.map(job => ({ id: job.jobId, label: job.parameter ? `${job.name} (${job.parameter})` : job.name })),
        { noun: 'system job' });
}

const runBulk = action => run(action, selected.value.filter(job => job.actions.includes(action)));
</script>

<style scoped>
/* The tab is as high as the screen: the list scrolls in it */
.system-jobs {
    flex: 1;
    min-height: 0;
    overflow: auto;
}

.filter-state,
.filter-type,
.filter-queue {
    min-width: 11rem;
}

.system-table :deep(tbody > tr) {
    cursor: pointer;
}

.muted {
    color: var(--ddb-text-muted);
}

.about {
    overflow-wrap: anywhere;
}

.job-error {
    display: block;
    color: var(--ddb-danger);
    overflow-wrap: anywhere;
}

.row-actions {
    display: flex;
    gap: var(--ddb-spacing-xs);
}

@media only screen and (max-width: 575.98px) {
    .filter-state,
    .filter-type,
    .filter-queue {
        flex: 1 1 100%;
    }
}
</style>
