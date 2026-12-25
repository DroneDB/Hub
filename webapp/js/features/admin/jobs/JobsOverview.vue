<template>
    <div class="jobs-overview">
        <LoadingSpinner v-if="!snapshot" />
        <template v-else>
            <HealthStrip :snapshot="snapshot" :tool-title="toolTitle" />

            <div class="tiles">
                <KpiTile v-for="tile in tiles" :key="tile.id" :data-tile="tile.id" v-bind="tile.props" />
            </div>

            <div class="overview-columns">
                <div class="overview-main">
                    <OverviewCharts :paused="paused" :refresh-signal="refreshSignal" />

                    <JobsCard title="Run and wait per tool, 24&nbsp;h" :error="top.error.value" :loading="!top.data.value && !top.error.value">
                        <template v-if="top.data.value">
                            <EmptyState v-if="!top.data.value.tools.length" title="No task in the last 24 hours" />
                            <table v-else class="ui table stacked-table tool-durations">
                                <thead>
                                    <tr>
                                        <th class="stack-col">Tool</th>
                                        <th class="stack-col">Tasks</th>
                                        <th class="stack-col">Wait p50 / p95</th>
                                        <th class="stack-col">Run p50 / p95</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr v-for="tool in top.data.value.tools" :key="tool.toolId">
                                        <td v-bind="stackedCell()"><strong>{{ toolTitle(tool.toolId) }}</strong></td>
                                        <td v-bind="stackedCell('Tasks')">{{ formatNumber(tool.count, 0) }}</td>
                                        <td v-bind="stackedCell('Wait')">{{ percentilePair(tool.waitP50, tool.waitP95) }}</td>
                                        <td v-bind="stackedCell('Run')">{{ percentilePair(tool.runP50, tool.runP95) }}</td>
                                    </tr>
                                </tbody>
                            </table>
                        </template>
                    </JobsCard>
                </div>

                <div class="overview-side">
                    <OverviewRunning :snapshot="snapshot" :tool-title="toolTitle" />
                    <OverviewActivity :top="top.data.value" :error="top.error.value" :tool-title="toolTitle" :paused="paused"
                                      :refresh-signal="refreshSignal" />
                </div>
            </div>
        </template>
    </div>
</template>

<script setup>
/** JobsOverview - The health problems, the tiles, the charts and the running jobs. */
import { computed } from 'vue';
import EmptyState from '@/components/EmptyState.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import { useTaskFormatting } from '@/composables/useTaskFormatting';
import reg from '@/libs/api/sharedRegistry';
import { formatNumber, formatPercent } from '@/libs/format';
import { durationText, percentilePair } from '@/libs/jobs/jobText';
import { problemSeverity } from '@/libs/jobs/problems';
import { jobsTabProps } from '@/libs/jobs/tabProps';
import { jobsTabUrl } from '@/libs/jobs/tabs';
import { useJobsRead } from '@/libs/jobs/useJobsRead';
import { stackedCell } from '@/libs/responsiveColumns';
import HealthStrip from './HealthStrip.vue';
import JobsCard from './JobsCard.vue';
import KpiTile from './KpiTile.vue';
import OverviewActivity from './OverviewActivity.vue';
import OverviewCharts from './OverviewCharts.vue';
import OverviewRunning from './OverviewRunning.vue';

/** @typedef {import('@/libs/jobs/types').JobsSnapshot} JobsSnapshot */

defineOptions({ name: 'JobsOverview' });
const props = defineProps(jobsTabProps);

const RATE_MS = 60000;

const { toolTitle } = useTaskFormatting();
const top = useJobsRead(props, 'the figures of the last day', () => reg.admin.jobsTopMetrics(), RATE_MS);

const count = value => formatNumber(value, 0);

/** @param {JobsSnapshot} snapshot */
function runningTile({ counts, queues }) {
    const { busyWorkers, totalWorkers } = counts;
    return {
        label: 'Running', to: jobsTabUrl('servers'), value: count(busyWorkers), unit: `/ ${count(totalWorkers)} workers`,
        progress: totalWorkers ? busyWorkers / totalWorkers : 0,
        // tasks and default share their workers: one of the two says them
        detail: queues.filter(q => q.name !== 'default').map(q => `${q.name} ${q.busyWorkers}/${q.totalWorkers}`).join(' \u00b7 ')
    };
}

/** @param {JobsSnapshot} snapshot */
function waitingTile({ counts }) {
    const { enqueued, waitingForSlot, waitingForNode } = counts;
    return {
        label: 'Waiting', to: jobsTabUrl('queues'), value: count(enqueued + waitingForSlot + waitingForNode),
        detail: `queue ${count(enqueued)} \u00b7 user slot ${count(waitingForSlot)} \u00b7 node ${count(waitingForNode)}`
    };
}

/** @param {JobsSnapshot} snapshot */
function oldestWaitTile({ oldestWait, problems }) {
    return {
        label: 'Oldest wait', to: jobsTabUrl('queues'),
        value: oldestWait ? durationText(oldestWait.seconds) : 'None',
        detail: oldestWait ? `queue ${oldestWait.queue}` : 'No job is queued',
        level: oldestWait ? problemSeverity(problems, 'queue-latency', oldestWait.queue) : null
    };
}

/** @param {JobsSnapshot} snapshot */
function failedTile({ counts }) {
    const { succeededLastHour, failedLastHour } = counts;
    const finished = succeededLastHour + failedLastHour;
    const day = top.data.value;
    // The day is read once a minute, the hour with each snapshot: a task that failed since is in the hour only
    const failedDay = day ? Math.max(day.failedTasks, failedLastHour) : 0;
    return {
        label: 'Failed, last hour', to: jobsTabUrl('tasks', { state: 'Failed', finished: '1h' }),
        value: count(failedLastHour), level: failedLastHour ? 'danger' : null,
        unit: finished ? formatPercent((failedLastHour / finished) * 100, 1) : '',
        detail: day ? `${count(failedDay)} in 24\u00a0h, still failed` : ''
    };
}

function buildTile() {
    const build = top.data.value?.tools.find(t => t.toolId === 'build');
    return {
        label: 'Build run p95, 30\u00a0d', to: jobsTabUrl('tasks', { toolId: 'build' }),
        value: durationText(top.data.value?.buildRunP95),
        detail: build ? `wait p95, 24\u00a0h: ${durationText(build.waitP95)}` : ''
    };
}

const tiles = computed(() => {
    const snapshot = props.snapshot;
    if (!snapshot) return [];
    return [
        { id: 'running', props: runningTile(snapshot) },
        { id: 'waiting', props: waitingTile(snapshot) },
        { id: 'oldest', props: oldestWaitTile(snapshot) },
        {
            id: 'done', props: {
                label: 'Done, last hour', to: jobsTabUrl('tasks', { state: 'Succeeded', finished: '1h' }),
                value: count(snapshot.counts.succeededLastHour)
            }
        },
        { id: 'failed', props: failedTile(snapshot) },
        { id: 'build', props: buildTile() }
    ];
});
</script>

<style scoped>
.tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
    gap: var(--ddb-spacing-lg);
    margin-bottom: var(--ddb-spacing-lg);
}

/* The charts beside the lists from a tablet in landscape up, one column below */
.overview-columns {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    column-gap: var(--ddb-spacing-lg);
    align-items: start;
}

@media only screen and (min-width: 992px) {
    .overview-columns {
        grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
    }
}
</style>
