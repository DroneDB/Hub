<template>
    <ProgressBar class="usage-bar" :value="percent" :show-value="false" :aria-label="label"
                 :pt="level ? { value: { style: { background: COLORS[level] } } } : {}" />
</template>

<script setup>
/** UsageBar - how much of something is used: brand blue, yellow as a warning, red as a failure. */
import { computed } from 'vue';
import ProgressBar from 'primevue/progressbar';

const COLORS = { warn: 'var(--ddb-warning)', danger: 'var(--ddb-danger)' };

const props = defineProps({
    /** 0 to 1; more is a full bar */
    fraction: { type: Number, default: 0 },
    level: { type: String, default: null, validator: v => v === null || v === 'warn' || v === 'danger' },
    label: { type: String, required: true }
});

const percent = computed(() => Math.min(100, Math.max(0, Math.round((props.fraction || 0) * 100))));
</script>

<style scoped>
.usage-bar {
    height: 0.5rem;
}
</style>
