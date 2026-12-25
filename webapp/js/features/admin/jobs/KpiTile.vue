<template>
    <RouterLink class="kpi-tile" :class="level ? `is-${level}` : ''" :to="to">
        <span class="kpi-label">
            {{ label }}
            <i v-if="level === 'warn'" class="fa-solid fa-triangle-exclamation" />
        </span>
        <span class="kpi-value">{{ value }} <span v-if="unit" class="kpi-unit">{{ unit }}</span></span>
        <UsageBar v-if="progress !== null" :fraction="progress" :label="`${label}: ${value} ${unit}`" />
        <span v-if="detail" class="kpi-detail">{{ detail }}</span>
    </RouterLink>
</template>

<script setup>
/** KpiTile - one number of the Overview, which is a link to the list behind it. */
import { RouterLink } from 'vue-router';
import UsageBar from './UsageBar.vue';

defineProps({
    label: { type: String, required: true },
    value: { type: String, required: true },
    unit: { type: String, default: '' },
    detail: { type: String, default: '' },
    /** The address of the list */
    to: { type: String, required: true },
    /** warn: a yellow tile; danger: a red number */
    level: { type: String, default: null, validator: v => v === null || v === 'warn' || v === 'danger' },
    /** 0 to 1: a bar under the number */
    progress: { type: Number, default: null }
});
</script>

<style scoped>
.kpi-tile {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-xs);
    padding: var(--ddb-spacing-md) var(--ddb-spacing-lg);
    border: var(--ddb-border-width) solid var(--ddb-border-light);
    border-radius: var(--ddb-radius-md);
    background: var(--ddb-bg-surface);
    color: var(--ddb-text);
    text-decoration: none;
}

.kpi-tile:hover {
    background: var(--ddb-bg-hover);
    color: var(--ddb-text);
}

.kpi-tile.is-warn {
    border-color: var(--ddb-warning);
    background: var(--ddb-warning-bg);
}

.kpi-label {
    display: flex;
    justify-content: space-between;
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-ui);
}

.kpi-tile.is-warn .kpi-label,
.kpi-tile.is-warn .kpi-value {
    color: var(--ddb-warning-text);
}

.kpi-value {
    font-size: var(--ddb-font-size-title);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
}

.kpi-tile.is-danger .kpi-value {
    color: var(--ddb-danger);
}

.kpi-unit {
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-base);
    font-weight: 400;
}

.kpi-detail {
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-sm);
}
</style>
