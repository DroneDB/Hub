<template>
    <div class="invitation-buttons">
        <ActionButton severity="primary" text size="small" icon="fa-solid fa-paper-plane" label="Send again" show-label
                      :disabled="busy || !!blocked" :disabled-reason="blocked" data-send-again @click="$emit('send-again')" />
        <Button severity="danger" text size="small" label="Cancel" :disabled="busy"
                :aria-label="`Cancel the invitation of ${invitation.email} to ${invitation.organization.name || invitation.organization.slug}`"
                data-cancel-invitation @click="$emit('cancel')" />
    </div>
</template>

<script setup>
/**
 * InvitationButtons - Send again and Cancel of one invitation. The parent sends the requests
 * (features/team/useInvitationActions.js).
 */
import { computed } from 'vue';
import Button from 'primevue/button';
import ActionButton from '@/components/ActionButton.vue';
import { useNow } from '@/composables/useTimers';
import { sendAgainBlock } from '@/libs/team/invitations';

defineOptions({ name: 'InvitationButtons' });

const props = defineProps({
    invitation: { type: /** @type {import('vue').PropType<import('@/libs/team/people').Invitation>} */ (Object), required: true },
    /** A request of this invitation runs */
    busy: { type: Boolean, default: false }
});
defineEmits(['send-again', 'cancel']);

const now = useNow();
const blocked = computed(() => sendAgainBlock(props.invitation, now.value));
</script>

<style scoped>
.invitation-buttons {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-xs);
}

/* In a table the two stay on one line; a phone card wraps them */
@media only screen and (min-width: 576px) {
    .invitation-buttons {
        flex-wrap: nowrap;
    }
}
</style>
