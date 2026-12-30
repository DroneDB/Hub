<template>
    <Tag :severity="status.severity" :value="status.text" :icon="status.icon" class="invitation-state" />
</template>

<script setup>
/** InvitationState - the state of an invitation as a tag: the days it has left, "Not sent" or "Ended". */
import { computed } from 'vue';
import Tag from 'primevue/tag';
import { useNow } from '@/composables/useTimers';
import { invitationStatus } from '@/libs/team/invitations';

defineOptions({ name: 'InvitationState' });

const props = defineProps({
    invitation: { type: /** @type {import('vue').PropType<import('@/libs/team/people').Invitation>} */ (Object), required: true }
});

const now = useNow();
const status = computed(() => invitationStatus(props.invitation, now.value));
</script>
