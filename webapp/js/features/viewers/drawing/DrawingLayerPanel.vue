<template>
    <section class="drawing-layers" aria-label="Layers">
        <button type="button" class="drawing-layers-toggle" :title="toggleLabel" :aria-label="toggleLabel"
                :aria-expanded="open" :aria-controls="listId" @click="open = !open">
            <i class="fa-solid fa-layer-group" />
            <span class="drawing-layers-count">{{ layers.length }}</span>
        </button>
        <ul v-if="open" :id="listId" class="drawing-layers-list">
            <li v-for="layer in layers" :key="layer.name">
                <!-- The name is the drawing's: it is text here, never markup -->
                <label class="drawing-layer">
                    <input type="checkbox" :checked="layer.visible" @change="onToggle(layer.name, $event)">
                    <span class="drawing-layer-swatch" :style="{ background: layer.color }" aria-hidden="true" />
                    <span class="drawing-layer-name">{{ layer.label }}</span>
                </label>
            </li>
        </ul>
    </section>
</template>

<script setup>
/**
 * DrawingLayerPanel - the layers of the drawing that have entities, each with its colour and a checkbox that shows or hides
 * it. On a narrow screen (under 600 CSS px) the panel starts closed and opens from its button, so it does not cover the
 * drawing.
 */
import { computed, ref, useId } from 'vue';
import { useMediaMatch } from '@/composables/useStackedLayout';

defineProps({
    /** The rows of libs/drawing/drawingLayers */
    layers: { type: /** @type {import('vue').PropType<import('@/libs/drawing/drawingLayers').LayerRow[]>} */ (Array), required: true }
});
const emit = defineEmits(['toggle']);

const narrow = useMediaMatch('(max-width: 599.98px)');
const open = ref(!narrow.value);
const listId = useId();

/**
 * @param {string} name
 * @param {Event} event  the change of the checkbox
 */
function onToggle(name, event) {
    emit('toggle', name, /** @type {HTMLInputElement} */ (event.target).checked);
}
const toggleLabel = computed(() => (open.value ? 'Hide layers' : 'Show layers'));
</script>

<style scoped>
.drawing-layers {
    position: absolute;
    top: var(--ddb-spacing-md);
    right: var(--ddb-spacing-md);
    z-index: 100;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.25rem;
    max-width: calc(100% - 2 * var(--ddb-spacing-md));
    max-height: calc(100% - 2 * var(--ddb-spacing-md));
    color: var(--ddb-text-on-dark);
}

.drawing-layers-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-height: 2.25rem;
    padding: 0 0.7rem;
    border: var(--ddb-border-width) solid rgba(var(--ddb-glass-rgb), 0.25);
    border-radius: var(--ddb-border-radius, 4px);
    background: var(--ddb-overlay-bg);
    color: inherit;
    cursor: pointer;
}

.drawing-layers-toggle:hover {
    background: rgba(var(--ddb-shade-rgb), 0.85);
    border-color: rgba(var(--ddb-glass-rgb), 0.5);
}

.drawing-layers-list {
    margin: 0;
    padding: 0.25rem;
    min-height: 0;
    width: 15rem;
    max-width: 100%;
    overflow-y: auto;
    list-style: none;
    border: var(--ddb-border-width) solid rgba(var(--ddb-glass-rgb), 0.25);
    border-radius: var(--ddb-border-radius, 4px);
    background: var(--ddb-overlay-bg);
}

.drawing-layer {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.25rem 0.4rem;
    border-radius: var(--ddb-radius-sm);
    cursor: pointer;
}

.drawing-layer:hover {
    background: rgba(var(--ddb-glass-rgb), 0.12);
}

.drawing-layer-swatch {
    flex-shrink: 0;
    width: 0.9rem;
    height: 0.9rem;
    border: 1px solid rgba(var(--ddb-glass-rgb), 0.6);
    border-radius: 2px;
}

.drawing-layer-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
</style>
