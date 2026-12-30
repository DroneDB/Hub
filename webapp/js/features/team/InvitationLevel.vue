<template>
    <Select :model-value="invitation.permissions" :options="options" option-label="label" option-value="value"
            option-disabled="disabled" class="level-select" :disabled="busy"
            :aria-label="`Level of ${invitation.email} in ${invitation.organization.name || invitation.organization.slug}`"
            @update:model-value="value => value !== invitation.permissions && $emit('change-level', value)" />
</template>

<script setup>
/** InvitationLevel - the level of an invitation, which can be changed. */
import Select from 'primevue/select';

defineOptions({ name: 'InvitationLevel' });

defineProps({
    invitation: { type: /** @type {import('vue').PropType<import('@/libs/team/people').Invitation>} */ (Object), required: true },
    /** The options of the level select (libs/team/limits.js levelOptions) */
    options: { type: Array, default: () => [] },
    busy: { type: Boolean, default: false }
});
defineEmits(['change-level']);
</script>

<style scoped>
.level-select {
    width: 100%;
    max-width: 15rem;
}
</style>
