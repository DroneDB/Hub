<template>
    <JobsCard title="Builds and tasks, last 60 minutes" :error="live.error.value" :loading="!live.data.value && !live.error.value">
        <template v-if="live.data.value">
            <JobsChart :labels="bucketLabels(live.data.value)" :series="lastHour"
                       :label="`Builds and tasks of the last 60 minutes: ${totals(lastHour)}`" />
            <p class="chart-note">{{ METRICS_CAVEAT }}</p>
        </template>
    </JobsCard>

    <JobsCard title="History" :error="history.error.value" :loading="!history.data.value && !history.error.value">
        <template #actions>
            <SelectButton v-model="range" :options="HISTORY_RANGES" option-label="label" option-value="value" :allow-empty="false"
                          aria-label="Time range of the history" size="small" />
            <Select v-model="group" :options="GROUPS" option-label="label" option-value="value" aria-label="Group the history by"
                    size="small" />
        </template>
        <template v-if="history.data.value">
            <JobsChart :labels="historyLabels" :series="past" :right-format="formatDurationSeconds"
                       :label="`Builds and tasks, history: ${totals(past)}`" />
            <p class="chart-note">{{ METRICS_CAVEAT }} {{ bucketText(history.data.value.bucketSeconds) }}</p>
        </template>
    </JobsCard>
</template>

<script setup>
/** OverviewCharts - the tasks that succeeded and failed: the last hour minute by minute, and a longer history. */
import { computed, ref, watch } from 'vue';
import Select from 'primevue/select';
import SelectButton from 'primevue/selectbutton';
import reg from '@/libs/api/sharedRegistry';
import { countOf, formatDurationSeconds } from '@/libs/format';
import { bucketLabels, bucketText, historySeries, liveSeries, sumOf, HISTORY_RANGES, METRICS_CAVEAT } from '@/libs/jobs/metrics';
import { jobsTabProps } from '@/libs/jobs/tabProps';
import { useJobsRead } from '@/libs/jobs/useJobsRead';
import JobsCard from './JobsCard.vue';
import JobsChart from './JobsChart.vue';

const RATE_MS = 60000;
const GROUPS = [{ label: 'By kind', value: 'kind' }, { label: 'By queue', value: 'queue' }];

const props = defineProps(jobsTabProps);

const range = ref(/** @type {import('@/libs/jobs/types').MetricsRange} */ ('24h'));
const group = ref(/** @type {import('@/libs/jobs/types').MetricsGroup} */ ('kind'));

const live = useJobsRead(props, 'the last hour', () => reg.admin.jobsMetrics({ range: '60m' }), RATE_MS);
const history = useJobsRead(props, 'the history',
    () => reg.admin.jobsMetrics({ range: range.value, group: group.value }), RATE_MS);
watch([range, group], () => history.now());

const lastHour = computed(() => (live.data.value ? liveSeries(live.data.value) : []));
const past = computed(() => (history.data.value ? historySeries(history.data.value) : []));
const historyLabels = computed(() => (history.data.value ? bucketLabels(history.data.value) : []));

/** The counts a chart shows, in words. @param {import('@/libs/jobs/metrics').ChartSeries[]} series */
function totals(series) {
    const bars = series.filter(s => s.type !== 'line');
    const failed = sumOf(bars.find(s => s.tone === 'failed')?.values ?? []);
    const succeeded = sumOf(bars.filter(s => s.tone !== 'failed').flatMap(s => s.values));
    return `${countOf(succeeded, 'task')} succeeded, ${countOf(failed, 'task')} failed`;
}
</script>

<style scoped>
.chart-note {
    margin: 0;
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-lg) var(--ddb-spacing-md);
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-sm);
}
</style>
