<template>
    <ol class="job-timeline">
        <li v-for="(step, i) in steps" :key="`${step.state}:${step.at}:${i}`" :data-state="step.state">
            <span class="dot" :class="DOTS[step.state]" aria-hidden="true" />
            <span class="step-state">{{ LABELS[step.state] ?? stateLabel(step.state) }}</span>
            <span class="step-duration">{{ durationOf(step, i) }}</span>
            <small class="step-at">{{ formatDateTime(step.at, { seconds: true }) }}</small>
        </li>
    </ol>
</template>

<script setup>
/** JobTimeline - the states a job went through, with when it entered each and how long it stayed. */
import { formatDateTime, formatDurationSeconds } from '@/libs/format';

defineOptions({ name: 'JobTimeline' });
const props = defineProps({
    /** `timeline` of GET /sys/jobs/{id} */
    steps: { type: /** @type {import('vue').PropType<import('@/libs/jobs/types').JobDetail['timeline']>} */ (Array), required: true },
    /** The job has not ended: its last state lasts still */
    active: { type: Boolean, default: false },
    /** The words of a state */
    stateLabel: { type: /** @type {import('vue').PropType<(state: string) => string>} */ (Function), default: state => state }
});

const LABELS = { Waiting: 'Waiting for a slot' };
const DOTS = { Processing: 'is-running', Waiting: 'is-waiting', Succeeded: 'is-done', Failed: 'is-failed' };

function durationOf(step, index) {
    if (step.durationSeconds !== null && step.durationSeconds !== undefined) return formatDurationSeconds(step.durationSeconds);
    return props.active && index === props.steps.length - 1 ? 'now' : '';
}
</script>

<style scoped>
.job-timeline {
    list-style: none;
    margin: 0;
    padding: 0;
}

.job-timeline li {
    display: grid;
    grid-template-columns: auto 1fr auto;
    column-gap: var(--ddb-spacing-sm);
    align-items: center;
    padding-block: var(--ddb-spacing-xs);
}

.dot {
    width: 0.75rem;
    height: 0.75rem;
    border-radius: 50%;
    background: var(--ddb-border-medium);
}

.dot.is-running {
    background: var(--ddb-primary);
}

.dot.is-waiting {
    background: var(--ddb-warning);
}

.dot.is-done {
    background: var(--ddb-success);
}

.dot.is-failed {
    background: var(--ddb-danger);
}

.step-state {
    font-weight: 600;
}

.step-duration {
    font-variant-numeric: tabular-nums;
}

.step-at {
    grid-column: 2 / -1;
    color: var(--ddb-text-muted);
}
</style>
