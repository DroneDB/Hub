<template>
    <MessageBox :severity="block.tone === 'warning' ? 'warn' : 'info'" class="report-note" :role="block.tone === 'warning' ? 'alert' : 'status'">
        {{ block.text }}
    </MessageBox>
</template>

<script setup>
/** A note block: a line the report says about itself ("No items match the filter"), a warning where something is wrong. */
import MessageBox from '@/components/MessageBox.vue';

defineProps({
    /** { tone: 'info' | 'warning', text } */
    block: { type: Object, required: true }
});
</script>

<style scoped>
.report-note {
    margin-bottom: var(--ddb-spacing-md);
}
</style>
