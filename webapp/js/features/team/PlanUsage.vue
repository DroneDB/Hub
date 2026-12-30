<template>
    <div class="plan-usage" data-usage>
        <div v-for="meter in meters" :key="meter.label" class="plan-meter">
            <div class="plan-meter-head">
                <span class="plan-meter-label">{{ meter.label }}</span>
                <span class="plan-meter-count">{{ meter.text }}</span>
            </div>
            <ProgressBar v-if="meter.percent !== null" :value="meter.percent" :show-value="false" class="plan-meter-bar"
                         :aria-label="`${meter.label} used`" :aria-valuetext="meter.text" />
        </div>
        <p class="plan-usage-hint">Viewers only view and download. Open invitations count.</p>
    </div>
</template>

<script setup>
/** PlanUsage - the use of the plan: the editors and the viewers, each with a bar when the plan limits them. */
import { computed } from 'vue';
import ProgressBar from 'primevue/progressbar';

defineOptions({ name: 'PlanUsage' });

const props = defineProps({
    limits: { type: /** @type {import('vue').PropType<import('@/libs/team/limits').Limits>} */ (Object), required: true }
});

/** @param {string} label @param {number} count @param {number|null} max */
const meterOf = (label, count, max) => ({
    label,
    text: max === null ? String(count) : `${count} of ${max}`,
    percent: max === null ? null : Math.min(100, max ? (count / max) * 100 : 0)
});

const meters = computed(() => [
    meterOf('Editors', props.limits.editors, props.limits.maxEditors),
    meterOf('Viewers', props.limits.viewers, props.limits.maxViewers)
]);
</script>

<style scoped>
.plan-usage {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-md) var(--ddb-spacing-xl);
    padding: var(--ddb-spacing-md) 0;
}

.plan-meter {
    flex: 1 1 12rem;
    max-width: 25rem;
}

.plan-meter-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: var(--ddb-spacing-xs);
}

.plan-meter-label {
    font-weight: 600;
}

.plan-meter-count,
.plan-usage-hint {
    font-size: var(--ddb-font-size-sm);
    color: var(--ddb-text-secondary);
}

.plan-meter-bar {
    height: 0.5rem;
}

.plan-usage-hint {
    margin: 0;
}

/* On a phone the bars are one under the other */
@media only screen and (max-width: 575.98px) {
    .plan-meter {
        flex-basis: 100%;
    }
}
</style>
