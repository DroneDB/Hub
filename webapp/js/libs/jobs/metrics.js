// @ts-check
/** The windows and the series of the charts of the Overview, from the answer of GET /sys/jobs/metrics. */
import { formatDate, formatDateTime, formatTime } from '@/libs/format';

/** @typedef {import('./types').JobsMetrics} JobsMetrics */
/**
 * @typedef {object} ChartSeries
 * @property {string} label
 * @property {(number|null)[]} values
 * @property {'main'|'light'|'third'|'muted'|'failed'|'line'} tone  the colour, by its role (JobsChart)
 * @property {'line'} [type]  a line on the right axis instead of bars on the left one
 */

/** The windows of the history and of the failures, as options of a SelectButton */
export const HISTORY_RANGES = /** @type {{ label: string, value: import('./types').FailuresRange }[]} */ ([
    { label: '24 h', value: '24h' }, { label: '7 d', value: '7d' }, { label: '30 d', value: '30d' }
]);

/** What both charts count, which their reader must know */
export const METRICS_CAVEAT = 'Builds and tasks only: system jobs are not counted. Failed means still failed, as a retry '
    + 'clears it. Removed tasks are not counted.';

const SERIES_NAMES = /** @type {Record<string, string>} */ ({ build: 'Builds', task: 'Tasks' });
const SERIES_TONES = /** @type {ChartSeries['tone'][]} */ (['main', 'light', 'third', 'muted']);

/** @param {{ values: number[] }[]} series @param {number} length */
function total(series, length) {
    return Array.from({ length }, (_, i) => series.reduce((sum, s) => sum + (s.values[i] || 0), 0));
}

/** @param {number[]} values */
export const sumOf = values => values.reduce((sum, v) => sum + v, 0);

/** @param {JobsMetrics} metrics */
function failedSeries(metrics) {
    return { label: 'Failed', values: total(metrics.failed, metrics.buckets.length), tone: /** @type {const} */ ('failed') };
}

/**
 * The last hour: everything that succeeded and everything that failed, per minute.
 * @param {JobsMetrics} metrics
 * @returns {ChartSeries[]}
 */
export function liveSeries(metrics) {
    return [
        { label: 'Succeeded per minute', values: total(metrics.succeeded, metrics.buckets.length), tone: 'main' },
        failedSeries(metrics)
    ];
}

/**
 * A longer window: the successes of each kind or queue, the failures together and the wait p95.
 * @param {JobsMetrics} metrics
 * @returns {ChartSeries[]}
 */
export function historySeries(metrics) {
    /** @type {ChartSeries[]} */
    const series = metrics.succeeded.map((s, i) =>
        ({ label: SERIES_NAMES[s.key] ?? s.key, values: s.values, tone: SERIES_TONES[i % SERIES_TONES.length] }));
    series.push(failedSeries(metrics));
    if (metrics.waitP95?.some(v => v !== null)) {
        series.push({ label: 'Wait p95 (right axis)', values: metrics.waitP95, tone: 'line', type: 'line' });
    }
    return series;
}

/**
 * The names of the buckets on the axis: the time of day within a day, the day beyond.
 * @param {JobsMetrics} metrics
 * @returns {string[]}
 */
export function bucketLabels(metrics) {
    return metrics.buckets.map(at => {
        if (metrics.bucketSeconds >= 86400) return formatDate(at);
        return metrics.range === '7d' ? formatDateTime(at) : formatTime(at, { seconds: false });
    });
}

/** @param {number} seconds  the width of a bar */
export function bucketText(seconds) {
    if (seconds >= 86400) return 'Each bar is one day.';
    if (seconds > 3600) return `Each bar is ${seconds / 3600} hours.`;
    return seconds === 3600 ? 'Each bar is one hour.' : 'Each bar is one minute.';
}
