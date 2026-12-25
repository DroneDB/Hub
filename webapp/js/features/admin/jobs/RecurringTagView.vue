<template>
    <Tag :severity="view.severity" :icon="view.icon" :value="view.label" />
</template>

<script setup>
/** The tag of the outcome of the last run of a recurring job, or of the status of one that is not scheduled. */
import { computed } from 'vue';
import Tag from 'primevue/tag';
import { RECURRING_OUTCOMES, RECURRING_STATUSES } from '@/libs/jobs/recurring';

const props = defineProps({
    /** An outcome, or the status `disabled` or `not-scheduled` */
    value: { type: String, required: true }
});

const view = computed(() => RECURRING_OUTCOMES[props.value] ?? RECURRING_STATUSES[props.value]
    ?? { label: props.value, severity: 'secondary', icon: undefined });
</script>
