<template>
    <div class="jobs-chart">
        <p v-if="failed" class="text-muted" role="status">The chart cannot be loaded. Reload the page to try again.</p>
        <canvas v-else ref="canvas" role="img" :aria-label="label" />
    </div>
</template>

<script>
/** @type {Promise<any>|null} */
let loading = null;

/** The chart library, loaded with the first chart (no other page pays for it) and set up once for them all */
function chartLibrary() {
    loading ??= import('chart.js').then(library => {
        const { Chart, BarController, BarElement, CategoryScale, Legend, LinearScale, LineController, LineElement, PointElement,
            Tooltip } = library;
        Chart.register(BarController, BarElement, CategoryScale, Legend, LinearScale, LineController, LineElement, PointElement,
            Tooltip);
        return Chart;
    }).catch(error => {
        // The next chart tries again
        loading = null;
        throw error;
    });
    return loading;
}
</script>

<script setup>
/**
 * JobsChart - the one chart of the Jobs console: stacked bars on the left axis, and lines on a right axis. The colours
 * are tokens of the theme, read at each drawing: a canvas cannot use them, so a change of scheme draws again.
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { colorToken, onColorSchemeChange } from '@/libs/colorScheme';
import { formatNumber } from '@/libs/format';

/** The token of each role of a series */
const TONES = {
    main: '--ddb-primary', light: '--ddb-primary-200', third: '--ddb-success', muted: '--ddb-text-muted',
    failed: '--ddb-danger', line: '--ddb-text-secondary'
};

const props = defineProps({
    /** The names of the buckets */
    labels: { type: /** @type {import('vue').PropType<string[]>} */ (Array), required: true },
    series: { type: /** @type {import('vue').PropType<import('@/libs/jobs/metrics').ChartSeries[]>} */ (Array), required: true },
    /** Writes a value of the right axis */
    rightFormat: { type: /** @type {import('vue').PropType<(value: number) => string>} */ (Function), default: v => formatNumber(v, 0) },
    /** Says what the chart shows, to who cannot see it */
    label: { type: String, required: true }
});

const canvas = ref(/** @type {HTMLCanvasElement|null} */ (null));
const failed = ref(false);
/** @type {any} */
let Chart = null;
/** @type {any} */
let chart = null;
let disposed = false;

function configuration() {
    const text = colorToken('--ddb-text-muted');
    const grid = colorToken('--ddb-border-separator');
    const axis = { ticks: { color: text }, grid: { color: grid } };
    const lines = props.series.some(s => s.type === 'line');
    return {
        data: {
            labels: props.labels,
            datasets: props.series.map(s => {
                const color = colorToken(TONES[s.tone]);
                // A value between two buckets that have none is a point: no line reaches it
                const base = { label: s.label, data: s.values, backgroundColor: color, borderColor: color };
                return s.type === 'line'
                    ? { ...base, type: 'line', yAxisID: 'right', borderWidth: 2, pointRadius: 3, order: 0 }
                    : { ...base, order: 1 };
            })
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: {
                    align: 'start',
                    labels: {
                        color: text, boxWidth: 12, usePointStyle: true,
                        // The mark of a line is a line, that of the bars a box
                        generateLabels: owner => Chart.defaults.plugins.legend.labels.generateLabels(owner)
                            .map(item => ({ ...item, pointStyle: props.series[item.datasetIndex]?.type === 'line' ? 'line' : 'rect' }))
                    }
                },
                tooltip: {
                    callbacks: {
                        label: item => `${item.dataset.label}: ${item.dataset.yAxisID === 'right'
                            ? props.rightFormat(item.parsed.y) : formatNumber(item.parsed.y, 0)}`
                    }
                }
            },
            scales: {
                x: { ...axis, stacked: true, grid: { display: false }, ticks: { color: text, maxRotation: 0, autoSkipPadding: 16 } },
                y: { ...axis, stacked: true, beginAtZero: true, ticks: { color: text, precision: 0 } },
                ...(lines ? {
                    right: {
                        axis: 'y', position: 'right', beginAtZero: true, grid: { display: false },
                        ticks: { color: text, callback: v => props.rightFormat(v) }
                    }
                } : {})
            }
        }
    };
}

function draw() {
    if (!Chart || !canvas.value) return;
    const { data, options } = configuration();
    if (!chart) {
        chart = new Chart(canvas.value, { type: 'bar', data, options });
        return;
    }
    Object.assign(chart, { data, options });
    chart.update('none');
}

onMounted(async () => {
    try {
        const library = await chartLibrary();
        if (disposed) return;
        Chart = library;
        draw();
    } catch (e) {
        console.error('Cannot draw a chart of the jobs:', e);
        failed.value = true;
    }
});

watch(() => [props.labels, props.series], draw);
const stopSchemeListener = onColorSchemeChange(draw);

onBeforeUnmount(() => {
    disposed = true;
    stopSchemeListener();
    chart?.destroy();
    chart = null;
});
</script>

<style scoped>
/* Chart.js takes the size of this box, which must not come from the canvas it holds */
.jobs-chart {
    position: relative;
    height: 18rem;
    padding: var(--ddb-spacing-sm);
}
</style>
