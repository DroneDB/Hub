<template>
    <div class="bulk-actions">
        <div v-if="count" class="bulk-bar d-flex flex-wrap align-items-center gap-2 mb-2" role="group" aria-label="Actions on the selection">
            <strong class="bulk-count">{{ count }} selected</strong>
            <div class="d-flex flex-wrap gap-2 ms-auto">
                <Button v-for="item in actions" :key="item.action" size="small" :severity="BUTTONS[item.action].severity"
                        :icon="BUTTONS[item.action].icon" :label="BULK_ACTIONS[item.action].verb" :data-bulk="item.action"
                        :disabled="bulk.state.running" @click="$emit('run', item.action)" />
                <Button size="small" variant="text" label="Clear selection" data-bulk="clear" @click="$emit('clear')" />
            </div>
        </div>

        <div v-if="bulk.state.running" class="mb-2" role="status">
            <ProgressBar :value="percent" :show-value="false" style="height: 0.5rem;" aria-label="Progress of the action" />
            <small>{{ BULK_ACTIONS[bulk.state.action].verb }}: {{ bulk.state.sent }} of {{ bulk.state.total }} sent.
                Leaving this page stops the ones not yet sent.</small>
        </div>

        <MessageBox v-else-if="result" :severity="result.refused.length ? 'warn' : 'success'" closable class="bulk-result mb-2"
                    @close="bulk.dismiss()">
            <strong>{{ result.done.length }} of {{ countOf(result.total, result.noun) }} {{ BULK_ACTIONS[result.action].past }}.</strong>
            <ul v-if="result.refused.length" class="bulk-refused">
                <li v-for="refusal in result.refused" :key="refusal.id">
                    <template v-if="refusal.label">{{ refusal.label }} </template><code>{{ refusal.id }}</code>: {{ refusal.reason }}
                </li>
            </ul>
        </MessageBox>
    </div>
</template>

<script setup>
/**
 * BulkActions - what a list with a selection shows of a bulk action (useBulkJobActions): the buttons for the selected
 * rows, the progress of the batches, and then how many were done and why each of the others was refused.
 */
import { computed } from 'vue';
import Button from 'primevue/button';
import ProgressBar from 'primevue/progressbar';
import MessageBox from '@/components/MessageBox.vue';
import { BULK_ACTIONS } from '@/composables/useBulkJobActions';
import { countOf } from '@/libs/format';

defineOptions({ name: 'BulkActions' });

const props = defineProps({
    /** What useBulkJobActions returned */
    bulk: {
        type: /** @type {import('vue').PropType<ReturnType<typeof import('@/composables/useBulkJobActions').useBulkJobActions>>} */ (Object),
        required: true
    },
    /** How many rows are selected */
    count: { type: Number, default: 0 },
    /** The actions the selection offers */
    actions: {
        type: /** @type {import('vue').PropType<{ action: import('@/libs/jobs/types').JobActionName }[]>} */ (Array),
        default: () => []
    }
});
defineEmits(['run', 'clear']);

/** Red is for what destroys */
const BUTTONS = {
    cancel: { severity: 'secondary', icon: 'fa-solid fa-stop' },
    retry: { severity: 'secondary', icon: 'fa-solid fa-rotate-right' },
    requeue: { severity: 'secondary', icon: 'fa-solid fa-arrow-turn-up' },
    delete: { severity: 'danger', icon: 'fa-solid fa-trash' }
};

const result = computed(() => props.bulk.state.result);
const percent = computed(() => Math.round(100 * props.bulk.state.sent / (props.bulk.state.total || 1)));
</script>

<style scoped>
.bulk-bar {
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-md);
    border: var(--ddb-border-width) solid var(--ddb-primary-200);
    border-radius: var(--ddb-radius-md);
    background: var(--ddb-selected-bg);
}

/* A large selection can be refused row by row: the list scrolls, not the page */
.bulk-refused {
    max-height: 12rem;
    overflow-y: auto;
    margin: var(--ddb-spacing-xs) 0 0;
    overflow-wrap: anywhere;
}
</style>
