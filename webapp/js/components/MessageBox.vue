<template>
    <!-- PrimeVue's message announces itself (role alert); what the host passes (closable, size, role, class, a listener of
         close) goes to it as it is -->
    <PrimeMessage :severity="severity" class="message-box">
        <template #icon>
            <span class="message-box-icon" aria-hidden="true"><i class="p-message-icon" :class="icon || severityIcon(severity)" /></span>
        </template>
        <slot />
    </PrimeMessage>
</template>

<script setup>
/**
 * MessageBox - the one box the Hub says something in: a tinted box with the icon of its severity and the text beside it.
 * The icon comes from the severity, so no host draws its own, and it stands on the first line of a long text. Every box
 * of a page or of a dialog is this one (lint refuses PrimeVue's own Message elsewhere).
 *
 *   <MessageBox severity="warn">All the files will be deleted.</MessageBox>
 *   <MessageBox severity="error" closable @close="error = ''">{{ error }}</MessageBox>
 *
 * HubMessage is this box bound to a text with v-model, ViewerNotice the one over a viewer, PanelNote the note of the
 * dark panels of the map.
 */
import PrimeMessage from 'primevue/message';
import { severityIcon } from '@/libs/severityIcons';

defineProps({
    severity: { type: String, default: 'info', validator: (/** @type {string} */ v) => ['success', 'info', 'warn', 'error', 'secondary', 'contrast'].includes(v) },
    /** Another icon (its class), only where it says more than the severity does */
    icon: { type: String, default: '' }
});
</script>

<style scoped>
/* The icon, the first line of the text and the close button share one line: a long text runs down beside the icon, which
   does not float to its middle. A host whose text is one row taller than a line (a button in it) centres them instead */
.message-box {
    --message-box-font: var(--p-message-text-font-size);
}

.message-box.p-message-sm {
    --message-box-font: var(--p-message-text-sm-font-size);
}

.message-box :deep(.p-message-content) {
    align-items: var(--message-box-align, flex-start);
}

.message-box-icon {
    display: flex;
    flex: none;
    align-items: center;
    height: 1lh;
    font-size: var(--message-box-font);
}

.message-box :deep(.p-message-close-button) {
    margin-block: calc((1lh - var(--p-message-close-button-height)) / 2);
    font-size: var(--message-box-font);
    line-height: inherit;
}

.message-box :deep(.p-message-text > p:first-child) {
    margin-top: 0;
}

.message-box :deep(.p-message-text > p:last-child) {
    margin-bottom: 0;
}
</style>
