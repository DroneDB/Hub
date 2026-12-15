<template>
    <div v-if="text || buttons.length" class="drawing-alternatives" role="status">
        <p v-if="text" class="drawing-alternatives-text">{{ text }}</p>
        <p v-if="buttons.length" class="drawing-alternatives-lead">Other ways to open this file</p>
        <div class="drawing-alternatives-buttons">
            <Button v-for="button in buttons" :key="button.id" as="router-link" :to="button.to" :label="button.label" :icon="button.icon"
                    severity="secondary" size="small" class="drawing-alternatives-link" />
        </div>
    </div>
</template>

<script setup>
/**
 * DrawingAlternatives - what the drawing viewer shows over its empty view when it cannot show the file: the message (a
 * drawing over the size limit; a failure is the error of the viewer's shell, so it has none here) and a button for each
 * other viewer that opens the file.
 */
import Button from 'primevue/button';

defineProps({
    /** libs/drawing/drawingAlternatives: one for each other viewer */
    buttons: { type: /** @type {import('vue').PropType<ReturnType<typeof import('@/libs/drawing/drawingAlternatives').otherViewers>>} */ (Array), default: () => [] },
    text: { type: String, default: '' }
});
</script>

<style scoped>
.drawing-alternatives {
    position: absolute;
    inset: 0;
    z-index: 50;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--ddb-spacing-sm);
    padding: var(--ddb-spacing-md);
    text-align: center;
    color: var(--ddb-text-on-dark);
    background: var(--ddb-viewer-bg);
}

.drawing-alternatives-text {
    margin: 0;
    font-weight: 600;
    font-size: var(--ddb-font-size-lg, 1.1rem);
}

.drawing-alternatives-lead {
    margin: 0;
    opacity: 0.85;
}

.drawing-alternatives-buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--ddb-spacing-sm);
}

.drawing-alternatives-link {
    text-decoration: none;
}
</style>
