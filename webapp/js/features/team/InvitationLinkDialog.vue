<template>
    <Window id="invitationLinkDialog" title="Invitations" modal size-class="dialog-lg" fixed-size @close="$emit('close')">
        <InvitationLinks :links="[{ email, link }]" />
        <template #footer>
            <Button label="Done" data-cancel @click="$emit('close')" />
        </template>
    </Window>
</template>

<script setup>
/** InvitationLinkDialog - the link of an invitation that was sent again on a server without e-mail. */
import Button from 'primevue/button';
import Window from '@/components/HubWindow.vue';
import InvitationLinks from './InvitationLinks.vue';

defineOptions({ name: 'InvitationLinkDialog' });

defineProps({
    email: { type: String, required: true },
    link: { type: String, required: true }
});
defineEmits(['close']);
</script>
