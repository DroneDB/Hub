<template>
    <section class="jobs-card">
        <header v-if="title || $slots.actions" class="jobs-card-head">
            <h2 v-if="title">{{ title }} <Tag v-if="count !== null" severity="secondary" :value="formatNumber(count, 0)" rounded /></h2>
            <div v-if="$slots.actions" class="jobs-card-actions">
                <slot name="actions" />
            </div>
        </header>
        <Message :model-value="error" severity="error" no-dismiss />
        <LoadingSpinner v-if="loading" />
        <slot v-else />
    </section>
</template>

<script setup>
/** JobsCard - a titled box of the Jobs console, with the loading and error states of what it shows. */
import Tag from 'primevue/tag';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import Message from '@/components/HubMessage.vue';
import { formatNumber } from '@/libs/format';

defineProps({
    title: { type: String, default: '' },
    /** A number beside the title */
    count: { type: Number, default: null },
    error: { type: String, default: '' },
    loading: { type: Boolean, default: false }
});
</script>

<style scoped>
.jobs-card {
    min-width: 0;
    margin-bottom: var(--ddb-spacing-lg);
    border: var(--ddb-border-width) solid var(--ddb-border-light);
    border-radius: var(--ddb-radius-md);
    background: var(--ddb-bg-surface);
}

.jobs-card-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--ddb-spacing-sm);
    padding: var(--ddb-spacing-md) var(--ddb-spacing-lg);
    border-bottom: var(--ddb-border-width) solid var(--ddb-border-light);
}

.jobs-card-head h2 {
    margin: 0;
    font-size: var(--ddb-font-size-base);
    font-weight: 700;
}

.jobs-card-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-sm);
}

/* A table fills its card, whose border is its own */
.jobs-card :deep(.ui.table) {
    margin: 0;
    border: 0;
}

/* What a cell says below its value */
.jobs-card :deep(.cell-note) {
    display: block;
    /* On a phone a cell is a wrapping row: the note keeps its own line */
    flex-basis: 100%;
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-ui);
}
</style>
