<template>
    <div class="invitation-link">
        <InputText :model-value="link" readonly class="invitation-link-text" :aria-label="`Invitation link for ${email}`"
                   @focus="$event.target.select()" />
        <Button severity="secondary" size="small" icon="fa-solid fa-copy" label="Copy link" :aria-label="`Copy link for ${email}`"
                data-copy-link @click="copy" />
    </div>
</template>

<script setup>
/** InvitationLink - the link of an invitation and its Copy link button, for a server that sends no e-mail. */
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import { copyLinkWithNotice } from '@/composables/useCopyText';
import { notify } from '@/libs/notify';

defineOptions({ name: 'InvitationLink' });

const props = defineProps({
    email: { type: String, required: true },
    link: { type: String, required: true }
});

const copy = () => copyLinkWithNotice(props.link, notify);
</script>

<style scoped>
.invitation-link {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-sm);
}

.invitation-link-text {
    flex: 1 1 12rem;
    min-width: 0;
}
</style>
