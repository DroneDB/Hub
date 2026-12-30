<template>
    <Window id="invitationLinkDialog" title="Invitation link" modal size-class="dialog-lg" fixed-size cancel-label="Close" close-button
            @close="$emit('close')">
        <p>This server sends no e-mail. Send this link to {{ email }} yourself: it is shown only now.</p>
        <InvitationLink :email="email" :link="link" />
    </Window>
</template>

<script setup>
/** InvitationLinkDialog - the link of an invitation that was sent again on a server without e-mail. */
import Window from '@/components/HubWindow.vue';
import InvitationLink from './InvitationLink.vue';

defineOptions({ name: 'InvitationLinkDialog' });

defineProps({
    email: { type: String, required: true },
    link: { type: String, required: true }
});
defineEmits(['close']);
</script>
