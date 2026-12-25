<template>
    <svg class="trend-line" :viewBox="`0 0 ${WIDTH} ${HEIGHT}`" preserveAspectRatio="none" role="img"
         :aria-label="`Trend over the window, at most ${peak} at once`">
        <polyline :points="points" />
    </svg>
</template>

<script setup>
/** TrendLine - a count over equal slices of a window as a small line: its shape, not its values. */
import { computed } from 'vue';

defineOptions({ name: 'TrendLine' });
const props = defineProps({ values: { type: /** @type {import('vue').PropType<number[]>} */ (Array), required: true } });

const WIDTH = 96;
const HEIGHT = 24;

const peak = computed(() => Math.max(0, ...props.values));
const points = computed(() => {
    const step = WIDTH / Math.max(1, props.values.length - 1);
    // One unit off the edges, so that the stroke is whole at zero and at the peak
    return props.values
        .map((value, i) => `${(i * step).toFixed(1)},${(HEIGHT - 1 - (HEIGHT - 2) * value / (peak.value || 1)).toFixed(1)}`)
        .join(' ');
});
</script>

<style scoped>
.trend-line {
    width: 6rem;
    height: 1.5rem;
    fill: none;
    stroke: var(--ddb-danger);
    stroke-width: 1.5;
    vertical-align: middle;
}
</style>
