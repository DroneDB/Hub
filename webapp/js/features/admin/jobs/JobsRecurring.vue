<template>
    <div class="jobs-recurring">
        <JobsCard :error="list.error.value" :loading="!list.data.value && !list.error.value">
            <template v-if="list.data.value">
                <EmptyState v-if="!list.data.value.length" title="No recurring job" />
                <table v-else class="ui table stacked-table recurring">
                    <thead>
                        <tr>
                            <th class="stack-col">Job</th>
                            <th class="stack-col stack-col-lg">Schedule</th>
                            <th class="stack-col">Next run</th>
                            <th class="stack-col">Last run</th>
                            <th class="stack-col stack-col-md">Duration</th>
                            <th class="stack-col"><span class="visually-hidden">Actions</span></th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="job in rows" :key="job.id" :data-recurring="job.id">
                            <td v-bind="stackedCell()">
                                <strong>{{ job.name }}</strong>
                                <span class="cell-note">{{ job.description }}</span>
                            </td>
                            <td v-bind="stackedCell('Schedule', 'lg')">
                                <span>
                                    {{ cronText(job.cron) || EMPTY_CELL }}
                                    <span class="cell-note cron">{{ job.cron || EMPTY_CELL }} &middot; {{ job.setting || '(fixed)' }}</span>
                                </span>
                            </td>
                            <td v-bind="stackedCell('Next run')">
                                <span v-if="job.status === 'enabled'" :title="formatDateTime(job.nextRun)">{{ nextRunText(job.nextRun) }}</span>
                                <span v-else>
                                    <RecurringTagView :value="job.status" />
                                    <span v-if="job.scheduleError" class="cell-note text-danger">{{ job.scheduleError }}</span>
                                </span>
                            </td>
                            <td v-bind="stackedCell('Last run')">
                                <span>
                                    <RecurringTagView :value="job.outcome" />
                                    <button v-if="job.lastJobId && job.outcome !== 'expired'" type="button" class="btn-reset run-link last-run"
                                            :title="formatDateTime(job.lastRun)" :aria-label="`Open the last run of ${job.name}`"
                                            @click="openJob(job.lastJobId)">
                                        {{ taskTimeAgo(job.lastRun) || 'Open' }}
                                    </button>
                                    <span v-else :title="formatDateTime(job.lastRun)"> {{ taskTimeAgo(job.lastRun) }}</span>
                                    <button v-if="job.running" type="button" class="btn-reset run-link running-now"
                                            @click="openJob(job.running.jobId)">
                                        Running for {{ durationText(job.running.seconds) }}
                                    </button>
                                    <span v-if="job.error" class="cell-note text-danger">{{ job.error }}</span>
                                </span>
                            </td>
                            <td v-bind="stackedCell('Duration', 'md')">{{ durationText(job.durationSeconds) }}</td>
                            <td v-bind="stackedCell()">
                                <Button v-if="job.status !== 'disabled'" size="small" severity="secondary" icon="fa-solid fa-play"
                                        label="Run now" class="run-now" :aria-label="`Run ${job.name} now`" :loading="starting === job.id"
                                        :disabled="!!starting" @click="runNow(job)" />
                            </td>
                        </tr>
                    </tbody>
                </table>
            </template>
        </JobsCard>
        <p class="recurring-note">
            Schedules are settings (Configuration page); a schedule of "disabled" removes the job. Only the last run is shown.
            Skipped or deleted: another run was still in progress, or somebody deleted the run. Details expired: Hangfire has
            removed the run.
        </p>

        <DialogHost :dialogs="dialogs" />
    </div>
</template>

<script setup>
/** JobsRecurring - The recurring jobs: their schedule, their last run, and Run now. */
import { computed, ref } from 'vue';
import Button from 'primevue/button';
import DialogHost from '@/components/DialogHost.vue';
import EmptyState from '@/components/EmptyState.vue';
import { useConfirm } from '@/composables/useConfirm';
import { useDialogs } from '@/composables/useDialogs';
import reg from '@/libs/api/sharedRegistry';
import { EMPTY_CELL, formatDateTime } from '@/libs/format';
import { useJobsConsole } from '@/libs/jobs/context';
import { cronText } from '@/libs/jobs/cronText';
import { durationText, secondsBetween } from '@/libs/jobs/jobText';
import { nextRunText } from '@/libs/jobs/recurring';
import { jobsTabProps } from '@/libs/jobs/tabProps';
import { useJobsRead } from '@/libs/jobs/useJobsRead';
import { notify } from '@/libs/notify';
import { stackedCell } from '@/libs/responsiveColumns';
import { taskTimeAgo } from '@/libs/tasks/taskFormat';
import JobsCard from './JobsCard.vue';
import RecurringTagView from './RecurringTagView.vue';

defineOptions({ name: 'JobsRecurring' });
const props = defineProps(jobsTabProps);

const { openJob } = useJobsConsole();
const dialogs = useDialogs();
const confirm = useConfirm(dialogs);
const list = useJobsRead(props, 'the recurring jobs', () => reg.admin.jobsRecurring(), 15000);
/** The job whose start is being asked for */
const starting = ref('');

/** Each job, with the run of it that the snapshot says is in progress */
const rows = computed(() => (list.data.value ?? []).map(job => {
    const running = props.snapshot?.running.find(r => r.recurringJobId === job.id);
    return {
        ...job,
        running: running
            ? { jobId: running.jobId, seconds: secondsBetween(running.startedAt, props.snapshot.computedAt) }
            : null
    };
}));

async function runNow(job) {
    const yes = await confirm({ title: 'Run now', message: `Start "${job.name}" now?`, confirmText: 'Run now' });
    if (!yes) return;
    starting.value = job.id;
    try {
        await reg.admin.triggerRecurringJob(job.id);
        notify.success(`${job.name} is queued`, { summary: 'Job started' });
        await list.now();
    } catch (e) {
        notify.error(e, { summary: `Cannot start ${job.name}` });
    } finally {
        starting.value = '';
    }
}
</script>

<style scoped>
.cron {
    font-family: var(--bs-font-monospace);
}

.run-link {
    display: inline-block;
    margin-inline-start: var(--ddb-spacing-sm);
    color: var(--ddb-link);
}

.run-now {
    white-space: nowrap;
}

.recurring-note {
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-sm);
}
</style>
