<template>
    <div class="invitation-links">
        <MessageBox severity="warn" class="mb-3">
            This server sends no e-mail. Copy each link now and send it yourself: it is not shown again.
        </MessageBox>
        <div v-for="item in links" :key="item.email" class="invitation-link">
            <strong class="invitation-link-address">{{ item.email }}</strong>
            <div class="invitation-link-row">
                <InputText :model-value="item.link" readonly class="invitation-link-text" :aria-label="`Invitation link for ${item.email}`"
                           @focus="$event.target.select()" />
                <Button severity="secondary" outlined size="small" icon="fa-solid fa-copy" label="Copy link"
                        :aria-label="`Copy link for ${item.email}`" data-copy-link @click="copy(item.link)" />
            </div>
        </div>
    </div>
</template>

<script setup>
/** InvitationLinks - the links of invitations, each with Copy link, for a server that sends no e-mail. */
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import MessageBox from '@/components/MessageBox.vue';
import { copyLinkWithNotice } from '@/composables/useCopyText';
import { notify } from '@/libs/notify';

defineOptions({ name: 'InvitationLinks' });

defineProps({
    links: { type: /** @type {import('vue').PropType<{ email: string, link: string }[]>} */ (Array), required: true }
});

const copy = link => copyLinkWithNotice(link, notify);
</script>

<style scoped>
.invitation-link {
    margin-bottom: var(--ddb-spacing-md);
}

.invitation-link-address {
    display: block;
    margin-bottom: var(--ddb-spacing-xs);
    overflow-wrap: anywhere;
}

.invitation-link-row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--ddb-spacing-sm);
}

.invitation-link-text {
    flex: 1 1 12rem;
    min-width: 0;
}
</style>
