<template>
    <SelectButton :model-value="kind" :options="KINDS" option-label="label" option-value="value" :allow-empty="false"
                  aria-label="Kind of job" class="kind-switch" @update:model-value="show" />
</template>

<script setup>
/**
 * JobKindSwitch - the switch between the two lists of the Tasks tab, at the start of the toolbar of each. The tasks and the
 * system jobs have their own filters: the address of the other list has none of these.
 */
import SelectButton from 'primevue/selectbutton';
import { useJobsConsole } from '@/libs/jobs/context';

defineOptions({ name: 'JobKindSwitch' });

const KINDS = [{ label: 'Tasks', value: 'tasks' }, { label: 'System jobs', value: 'system' }];

defineProps({
    /** The list shown: 'tasks' or 'system' */
    kind: { type: String, required: true }
});

const { goToTab } = useJobsConsole();

/** @param {string} kind */
const show = kind => goToTab('tasks', kind === 'system' ? { kind } : {});
</script>
