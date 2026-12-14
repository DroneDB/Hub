<template>
    <div ref="root" class="viewer-notice" data-testid="viewer-notice">
        <!-- PrimeVue's message announces itself (role alert) -->
        <MessageBox :severity="severity" :closable="!!dismiss" @close="dismiss?.()">
            <span class="viewer-notice-text">{{ text }}</span>
            <Button v-if="action" :label="action.label" severity="secondary" size="small" class="viewer-notice-action" @click="action.run()" />
        </MessageBox>
    </div>
</template>

<script setup>
/**
 * ViewerNotice - a short message over the top of a viewer that does not block it: the view stays
 * under it and keeps taking the mouse, only the message (its one action, its close button) is clickable. For
 * what the viewer did on its own and the user should know (the model was restored at a lower
 * detail), not for a viewer that cannot open (that is the error of ViewerShell). Put it in the
 * viewer area, over the canvas: the area takes the focus when the button that had it goes (the action or
 * the close button takes the notice away), so the keyboard stays in the viewer.
 *
 *   <ViewerNotice severity="warn" text="Detail reduced on this device" :action="{ label: 'Back to High', run: goBack }" />
 */
import { onBeforeUnmount, onBeforeUpdate, onUnmounted, onUpdated, ref } from 'vue';
import Button from 'primevue/button';
import MessageBox from '@/components/MessageBox.vue';
import { focusable, focusLeftToPage } from '@/composables/useOverlay';

/** @typedef {{ label: string, run: () => void }} NoticeAction */

defineProps({
    /** info for what happens, warn (yellow) for what was given up, error for what failed */
    severity: { type: String, default: 'info', validator: (/** @type {string} */ v) => ['info', 'warn', 'error'].includes(v) },
    text: { type: String, required: true },
    /** One button: `run` is called on a click */
    action: { type: /** @type {import('vue').PropType<NoticeAction | null>} */ (Object), default: null },
    /** The notice can be closed: called on its close button, and the host takes the notice away */
    dismiss: { type: /** @type {import('vue').PropType<(() => void) | null>} */ (Function), default: null }
});

/** @type {import('vue').Ref<HTMLElement | null>} */
const root = ref(null);
/** The viewer area, while the notice that held the focus is being changed or taken away. @type {HTMLElement | null} */
let areaToFocus = null;

function beforeChange() {
    areaToFocus = root.value?.contains(document.activeElement) ? root.value.parentElement : null;
}
function afterChange() {
    if (areaToFocus && focusLeftToPage()) focusable(areaToFocus)?.focus({ preventScroll: true });
    areaToFocus = null;
}
onBeforeUpdate(beforeChange);
onUpdated(afterChange);
onBeforeUnmount(beforeChange);
onUnmounted(afterChange);
</script>

<style scoped>
.viewer-notice {
    position: absolute;
    top: var(--ddb-spacing-md);
    right: var(--ddb-spacing-md);
    left: var(--ddb-spacing-md);
    z-index: 150;
    display: flex;
    justify-content: center;
    /* The view under the notice stays usable: only the message takes the pointer */
    pointer-events: none;
}

.viewer-notice :deep(.p-message) {
    /* The button of the action is taller than a line: the icon and the close button are centred on it */
    --message-box-align: center;
    pointer-events: auto;
}

.viewer-notice :deep(.p-message-text) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-sm);
}
</style>
