<template>
    <Drawer ref="drawer" :visible="visible" position="right" modal :close-on-escape="false" class="job-drawer"
            :pt="{ root: { 'aria-labelledby': titleId }, mask: { onMousedown: keepFocus } }" @update:visible="close" @after-hide="emit('after-hide')">
        <template #header>
            <div ref="head" class="drawer-head">
                <div class="d-flex flex-wrap align-items-center gap-2">
                    <h2 :id="titleId" ref="heading" tabindex="-1">{{ title }}</h2>
                    <Tag v-if="tag" :severity="tag.severity" :icon="tag.icon" :value="tag.label" :title="tag.title" />
                </div>
                <div v-if="subtitle" class="muted">{{ subtitle }}</div>
                <div class="drawer-facts">
                    <template v-if="task">
                        <JobLink :link="{ kind: 'dataset', orgSlug: task.orgSlug, dsSlug: task.dsSlug }" :label="`${task.orgSlug}/${task.dsSlug}`"
                                 data-fact="dataset" />
                        <JobLink v-if="task.path" :link="{ kind: 'entry', orgSlug: task.orgSlug, dsSlug: task.dsSlug, path: task.path }"
                                 :label="task.path" data-fact="entry" />
                        <span data-fact="user">User:
                            <JobLink v-if="task.userId" :link="{ kind: 'user', userId: task.userId }" :label="task.owner || task.userId"
                                     @leave="close" />
                            <template v-else>System</template>
                        </span>
                        <span data-fact="organization">Organization: {{ task.orgSlug }}</span>
                        <span v-if="task.nodeLabel || task.nodeId" data-fact="node">Node: {{ task.nodeLabel || task.nodeId }}</span>
                    </template>
                    <span class="muted">Job {{ jobId }}</span>
                </div>
            </div>
        </template>

        <MessageBox v-if="gone" severity="warn" class="job-gone">
            This job was removed: neither the task history nor Hangfire has it any more.
        </MessageBox>
        <template v-else>
            <MessageBox v-if="loadError" severity="error" class="mb-2">Cannot read the job: {{ loadError }}</MessageBox>
            <LoadingSpinner v-if="!detail && !loadError" label="Loading the job" />
        </template>

        <template v-if="detail">
            <BulkActions :bulk="bulk" />

            <section v-if="task && detail.state === 'Processing'" class="job-progress">
                <h3>Progress</h3>
                <div class="d-flex align-items-center gap-2">
                    <ProgressBar class="flex-grow-1" :value="task.progressPercent || 0" :show-value="false" style="height: 0.5rem;"
                                 :mode="task.progressPercent > 0 ? 'determinate' : 'indeterminate'" aria-label="Progress of the job" />
                    <span v-if="task.progressPercent > 0">{{ task.progressPercent }}%</span>
                </div>
                <small class="muted">{{ [task.phaseMessage, task.waitingForNode ? 'waiting for the node' : `running for ${runningTime(task)}`]
                    .filter(Boolean).join(' \u00b7 ') }}</small>
            </section>

            <section v-if="failure" class="job-error">
                <h3>Error</h3>
                <MessageBox severity="error">{{ failure.message || 'No error message' }}</MessageBox>
                <details v-if="failure.type || failure.details" class="mt-2">
                    <summary>Technical details</summary>
                    <p v-if="failure.type" class="mt-1 mb-1">Exception: <code>{{ failure.type }}</code></p>
                    <pre v-if="failure.details" class="stack-trace">{{ failure.details }}</pre>
                </details>
            </section>

            <section v-if="detail.timeline.length">
                <h3>Timeline</h3>
                <JobTimeline :steps="detail.timeline" :active="active" :state-label="system ? systemJobStateLabel : undefined" />
                <small v-if="detail.timelineSource === 'index'" class="muted">
                    Hangfire no longer has the history of this job: the time before it started is one step.
                </small>
            </section>

            <section v-if="hasLog" class="job-log-section">
                <h3>Log</h3>
                <MessageBox v-if="logError" severity="warn">The log cannot be read: {{ logError }}</MessageBox>
                <JobLog v-else-if="logLines.length" :lines="logLines" />
                <p v-else class="muted">No log output.</p>
            </section>
            <section v-else-if="consoleLines.length" class="job-log-section">
                <h3>Log</h3>
                <JobLog :lines="consoleLines" />
            </section>

            <section v-if="detail.parameters.length" class="job-parameters">
                <h3>Parameters</h3>
                <dl>
                    <template v-for="(parameter, i) in detail.parameters" :key="`${i}:${parameter.label}`">
                        <dt>{{ parameter.label }}</dt>
                        <dd>
                            <JobLink v-if="parameter.link" :link="parameter.link" :label="parameter.value || parameter.label" @leave="close" />
                            <template v-else>{{ parameter.value ?? EMPTY_CELL }}</template>
                        </dd>
                    </template>
                </dl>
            </section>

            <section v-if="detail.relations.length" class="job-relations">
                <h3>Related jobs</h3>
                <ul class="list-unstyled">
                    <li v-for="relation in detail.relations" :key="relation.jobId" class="d-flex flex-wrap align-items-center gap-2 py-1">
                        <span class="muted">{{ RELATIONS[relation.relation] }}</span>
                        <RowOpenButton @click="openJob(relation.jobId)">{{ toolTitle(relation.toolId) }} {{ relation.target }}</RowOpenButton>
                        <span class="muted">{{ relation.orgSlug }}/{{ relation.dsSlug }}</span>
                        <Tag :severity="stateTag(relation).severity" :icon="stateTag(relation).icon" :value="stateTag(relation).label" />
                    </li>
                </ul>
            </section>

            <section class="job-run">
                <h3>Run details</h3>
                <dl>
                    <template v-if="task">
                        <dt>Queue</dt>
                        <dd>{{ task.queue || EMPTY_CELL }}</dd>
                    </template>
                    <dt>Server</dt>
                    <dd data-run="server">{{ detail.run.serverId || EMPTY_CELL }}</dd>
                    <dt>Attempts</dt>
                    <dd data-run="attempts">{{ detail.run.attemptCount ?? EMPTY_CELL }}</dd>
                    <dt>Request hash</dt>
                    <dd data-run="hash">{{ detail.run.requestHash || EMPTY_CELL }}</dd>
                    <dt>Run p95 of this tool</dt>
                    <dd data-run="p95">{{ durationText(detail.run.toolRunP95) }}</dd>
                </dl>
            </section>
        </template>

        <!-- The footer is there before the job is read: the drawer's focus trap fails when it is added with the focus outside -->
        <template #footer>
            <div v-if="detail" class="d-flex flex-wrap align-items-center gap-2 w-100">
                <template v-if="task">
                    <Button v-if="taskActions.can(task, 'retry')" label="Retry" icon="fa-solid fa-rotate-right" data-job-action="retry"
                            :disabled="taskActions.isBusy(task)" @click="taskActions.retry(task)" />
                    <Button v-if="taskActions.can(task, 'cancel')" label="Cancel" severity="secondary" icon="fa-solid fa-stop" data-job-action="cancel"
                            :disabled="taskActions.isBusy(task)" @click="taskActions.cancel(task)" />
                    <Button v-if="taskActions.can(task, 'delete')" label="Delete" severity="danger" icon="fa-solid fa-trash" data-job-action="delete"
                            @click="remove" />
                    <Button v-if="taskActions.can(task, 'viewLog') && canDownloadResult(task)" label="Result" severity="secondary"
                            icon="fa-solid fa-download" :title="resultAvailabilityHint(task)" @click="downloadResult" />
                </template>
                <template v-else-if="system">
                    <Button v-if="system.actions.includes('requeue')" label="Requeue" severity="secondary" icon="fa-solid fa-arrow-turn-up"
                            data-job-action="requeue" :disabled="bulk.state.running" @click="runSystem('requeue')" />
                    <Button v-if="system.actions.includes('delete')" label="Delete" severity="danger" icon="fa-solid fa-trash"
                            data-job-action="delete" :disabled="bulk.state.running" @click="runSystem('delete')" />
                </template>
                <Button v-if="detail.inHangfire" as="a" variant="link" class="ms-auto open-hangfire" icon="fa-solid fa-fire" label="Open in Hangfire"
                        :href="`/hangfire/jobs/details/${encodeURIComponent(jobId)}`" target="_blank" rel="noopener"
                        aria-label="Open in Hangfire (opens in a new tab)" />
            </div>
        </template>
    </Drawer>

    <DialogHost :dialogs="dialogs" />
</template>

<script setup>
/**
 * JobDrawer - everything about one job, task or system job, opened from any tab (openJob of the Jobs page). It reads the
 * job again while the job is active, and the log of a task from where the last read ended (the cursor of the dataset's
 * log endpoint). The page shows and closes it with `visible`, and removes it after `after-hide`.
 */
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
import { useRouter } from 'vue-router';
import Button from 'primevue/button';
import Drawer from 'primevue/drawer';
import ProgressBar from 'primevue/progressbar';
import Tag from 'primevue/tag';
import DialogHost from '@/components/DialogHost.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import MessageBox from '@/components/MessageBox.vue';
import RowOpenButton from '@/components/RowOpenButton.vue';
import BulkActions from './BulkActions.vue';
import JobLink from './JobLink.vue';
import JobLog from './JobLog.vue';
import JobTimeline from './JobTimeline.vue';
import { useBulkJobActions } from '@/composables/useBulkJobActions';
import { useConfirm } from '@/composables/useConfirm';
import { useDialogs } from '@/composables/useDialogs';
import { useJobsPoll } from '@/composables/useJobsPoll';
import { useOverlay } from '@/composables/useOverlay';
import { useTaskActions, TaskAction } from '@/composables/useTaskActions';
import { useTaskFormatting } from '@/composables/useTaskFormatting';
import reg from '@/libs/api/sharedRegistry';
import { deniedLocation } from '@/libs/authRoutes';
import { isForbidden, isNotFound } from '@/libs/ddb/apiError';
import { EMPTY_CELL, formatTime } from '@/libs/format';
import { useJobsConsole } from '@/libs/jobs/context';
import { durationText } from '@/libs/jobs/jobText';
import { systemJobStateLabel, systemJobTag } from '@/libs/jobs/systemJobs';
import { jobsTabProps } from '@/libs/jobs/tabProps';
import { isTerminalState } from '@/libs/tasks/taskStates';

defineOptions({ name: 'JobDrawer' });
const props = defineProps({
    ...jobsTabProps,
    jobId: { type: String, required: true },
    visible: { type: Boolean, required: true }
});
const emit = defineEmits(['update:visible', 'after-hide']);

const RATE_MS = 2500;
/** The most log lines kept: the Registry keeps less of a task, a long tail adds up */
const LOG_LINES = 500;
const RELATIONS = { parent: 'Parent', child: 'Child', sibling: 'Sibling' };

const router = useRouter();
const { openJob, refresh } = useJobsConsole();
const { toolTitle, stateTag, taskTarget, runningTime, canDownloadResult, resultAvailabilityHint } = useTaskFormatting();
const titleId = useId();
const head = ref(/** @type {HTMLElement|null} */ (null));
const heading = ref(/** @type {HTMLElement|null} */ (null));
const close = () => emit('update:visible', false);

/** A press beside the drawer closes it: the browser then takes the focus from what it went back to */
const keepFocus = event => { if (event.target === event.currentTarget) event.preventDefault(); };

// PrimeVue takes its key listener off the document when the drawer has closed, not when the page goes away with it open
const drawer = ref(/** @type {any} */ (null));
onBeforeUnmount(() => drawer.value?.unbindDocumentKeyDownListener());

// Escape closes the drawer (not while a question is above it), and the focus goes back to what opened it
useOverlay({
    active: () => props.visible,
    container: () => /** @type {HTMLElement|null} */ (head.value?.closest('[role="dialog"]')),
    modal: true,
    onEscape: event => {
        event.preventDefault();
        close();
    }
});

// ---- The job ------------------------------------------------------------------------------

const detail = ref(/** @type {import('@/libs/jobs/types').JobDetail|null} */ (null));
const gone = ref(false);
const loadError = ref('');
const logLines = ref(/** @type {string[]} */ ([]));
const logError = ref('');
let logCursor = 0;

const task = computed(() => (detail.value?.kind === 'task' ? detail.value.task : null));
const system = computed(() => (detail.value?.kind === 'system' ? detail.value.system : null));
const active = computed(() => !!detail.value && !isTerminalState(detail.value.state));
const hasLog = computed(() => !!task.value && taskActions.can(task.value, TaskAction.VIEW_LOG));
const consoleLines = computed(() => (detail.value?.console ?? [])
    .map(line => (line.at ? `${formatTime(line.at)} ${line.text}` : line.text)));

const title = computed(() => {
    if (task.value) return toolTitle(task.value.toolId);
    return detail.value?.name ?? `Job ${props.jobId}`;
});
const subtitle = computed(() => (task.value ? taskTarget(task.value) : system.value?.parameter ?? ''));
const tag = computed(() => detail.value && (task.value ? stateTag(task.value) : systemJobTag(detail.value)));
/** The message and the exception of a job that failed; a task has them on its row too */
const failure = computed(() => {
    const error = detail.value?.error;
    return error?.message || error?.type || error?.details ? error : null;
});

// ---- Actions ------------------------------------------------------------------------------

// After an action the page reads everything again: the list of the open tab, and this job (refreshSignal)
const dialogs = useDialogs();
const confirm = useConfirm(dialogs);
const taskActions = useTaskActions({
    datasetOf: row => reg.Organization(row.orgSlug).Dataset(row.dsSlug),
    deleteTask: row => reg.admin.adminDeleteTask(row.taskId),
    refresh: async () => refresh(),
    confirm,
    toolTitle: row => toolTitle(row.toolId),
    datasetName: row => `${row.orgSlug}/${row.dsSlug}`
});
const bulk = useBulkJobActions({ confirm, finished: refresh });

async function remove() {
    if (await taskActions.remove(task.value)) close();
}

const runSystem = action => bulk.run(action, [{ id: props.jobId, label: system.value?.name }], { noun: 'system job' });

function downloadResult() {
    // The server sends the file as an attachment (cookie authentication)
    window.location.href = reg.Organization(task.value.orgSlug).Dataset(task.value.dsSlug).taskResultUrl(task.value.taskId);
}

// ---- Reading ------------------------------------------------------------------------------

async function readLog(job, current) {
    const read = since => reg.Organization(job.task.orgSlug).Dataset(job.task.dsSlug).getTaskLog(job.jobId, since);
    try {
        let log = await read(logCursor);
        // A cursor that went back is of a log that started again
        const restarted = log.cursor < logCursor;
        if (restarted) log = await read(0);
        if (!current()) return;
        if (restarted || log.lines.length) logLines.value = [...(restarted ? [] : logLines.value), ...log.lines].slice(-LOG_LINES);
        logCursor = log.cursor;
        logError.value = '';
    } catch (e) {
        if (current()) logError.value = e.message;
    }
}

const poll = useJobsPoll(async current => {
    let answer;
    try {
        answer = await reg.admin.jobDetail(props.jobId);
    } catch (e) {
        if (!current()) return;
        if (isNotFound(e)) {
            gone.value = true;
            detail.value = null;
        } else if (isForbidden(e)) {
            router.push(deniedLocation('AdminJobs')).catch(() => { });
        } else {
            loadError.value = e.message;
        }
        return;
    }
    if (!current()) return;
    gone.value = false;
    loadError.value = '';
    detail.value = answer;
    // The read that finds the job ended takes its last lines
    if (answer.kind === 'task' && answer.task && taskActions.can(answer.task, TaskAction.VIEW_LOG)) await readLog(answer, current);
}, {
    // A first read that failed is tried again; a job that was removed is not asked for any more
    every: () => (!gone.value && (!detail.value || active.value) ? RATE_MS : 0),
    paused: () => props.paused,
    refreshSignal: () => props.refreshSignal
});

// A related job opens in the same drawer
watch(() => props.jobId, () => {
    detail.value = null;
    gone.value = false;
    loadError.value = '';
    logError.value = '';
    logLines.value = [];
    logCursor = 0;
    bulk.dismiss();
    poll.now();
    // The button that opened it, which has the focus, goes away with the job before
    nextTick(() => heading.value?.focus());
});
</script>

<style scoped>
.drawer-head {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
}

.drawer-head h2 {
    margin: 0;
    font-size: 1.25rem;
}

.drawer-facts {
    display: flex;
    flex-wrap: wrap;
    column-gap: var(--ddb-spacing-md);
}

.muted {
    color: var(--ddb-text-muted);
}

section {
    margin-bottom: var(--ddb-spacing-xl);
}

section h3 {
    margin: 0 0 var(--ddb-spacing-sm);
    color: var(--ddb-text-muted);
    font-size: 0.8rem;
    text-transform: uppercase;
}

.stack-trace {
    max-height: 20rem;
    overflow: auto;
    padding: var(--ddb-spacing-md);
    border-radius: var(--ddb-radius-md);
    background: var(--ddb-console-bg);
    color: var(--ddb-console-text);
    font-size: 0.8rem;
    white-space: pre-wrap;
    word-break: break-word;
}

dl {
    display: grid;
    grid-template-columns: minmax(7rem, max-content) 1fr;
    gap: var(--ddb-spacing-xs) var(--ddb-spacing-md);
    margin: 0;
}

dt {
    color: var(--ddb-text-muted);
    font-weight: normal;
}

dd {
    margin: 0;
    overflow-wrap: anywhere;
}
</style>

<!-- The drawer is moved to the body: scoped rules do not reach it -->
<style>
.p-drawer-mask .p-drawer.job-drawer {
    width: min(42rem, 100%);
}
</style>
