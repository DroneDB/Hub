<template>
    <div v-if="breakdown" class="folder-breakdown">
        <section class="folder-breakdown-sizes" aria-label="Size by type">
            <ul>
                <li v-for="bar in breakdown.bars" :key="bar.key">
                    <button type="button" class="folder-breakdown-bar" :title="bar.title" @click="emit('select', bar.key)">
                        <span class="folder-breakdown-label">{{ bar.label }}</span>
                        <span class="folder-breakdown-size">{{ bar.sizeText }}</span>
                        <span class="folder-breakdown-track" aria-hidden="true">
                            <span class="folder-breakdown-fill" :style="{ width: bar.width, background: bar.colour }" />
                        </span>
                    </button>
                </li>
            </ul>
        </section>
        <SummaryDonut :group="breakdown.donut" aria-label="Files by type" />
    </div>
</template>

<script setup>
/**
 * FolderBreakdown - what the files of the folder on show are (libs/dataset/folderBreakdown): the size of each type as
 * bars, largest first, and the count of each type as a donut with its legend (the donut of the report summary). The
 * colours follow the scheme of the page. A bar is a button: `select` with its key (breakdownKeyOf), for the page to
 * select the files of that type.
 */
import { ref, computed, onBeforeUnmount } from 'vue';
import { folderBreakdown } from '@/libs/dataset/folderBreakdown';
import { currentScheme, onColorSchemeChange } from '@/libs/colorScheme';
import SummaryDonut from '@/features/reports/blocks/SummaryDonut.vue';

const props = defineProps({
    /** The explorer items of the folder */
    items: { type: Array, default: () => [] }
});

const emit = defineEmits(['select']);

const scheme = ref(currentScheme());
onBeforeUnmount(onColorSchemeChange(next => { scheme.value = next; }));
const breakdown = computed(() => folderBreakdown(props.items, scheme.value));
</script>

<style scoped>
.folder-breakdown {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-lg);
    container-type: inline-size;
}

ul {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    margin: 0;
    padding: 0;
    list-style: none;
}

/* The type (its count is in the donut and the tooltip), the size at the end, the bar under them; on one line where the panel is wide */
.folder-breakdown-bar {
    width: 100%;
    margin: 0;
    padding: 0.25rem var(--ddb-spacing-xs);
    border: 0;
    border-radius: var(--ddb-radius-sm);
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: var(--ddb-spacing-sm);
    row-gap: 0.25rem;
    align-items: center;
    font-size: var(--ddb-font-size-sm);
}

.folder-breakdown-bar:hover {
    background: var(--ddb-bg-hover);
}

.folder-breakdown-bar:focus-visible {
    outline: 2px solid var(--ddb-primary);
    outline-offset: 1px;
}

.folder-breakdown-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.folder-breakdown-size {
    color: var(--ddb-text-secondary);
    font-variant-numeric: tabular-nums;
    text-align: right;
}

.folder-breakdown-track {
    grid-column: 1 / -1;
    height: 0.5rem;
    border-radius: 4px;
    background: var(--ddb-bg-subtle);
    overflow: hidden;
}

.folder-breakdown-fill {
    display: block;
    height: 100%;
    border-radius: 4px;
}

/* The panel has room the report summary does not: the ring grows with the width of the panel (its number and word
   scale with it), not past the point where the legend beside it loses its line */
.folder-breakdown :deep(.report-donut-ring) {
    width: clamp(7rem, 40cqi, 12rem);
    height: auto;
    aspect-ratio: 1;
}

/* A narrow panel: the legend of the donut under its ring, so the names of the types keep their line */
@container (max-width: 19rem) {
    .folder-breakdown :deep(.report-donut) {
        grid-template-columns: 1fr;
        row-gap: var(--ddb-spacing-sm);
        justify-items: center;
    }

    .folder-breakdown :deep(.report-donut-legend) {
        justify-self: stretch;
    }
}

@container (min-width: 26rem) {
    .folder-breakdown-bar {
        grid-template-columns: minmax(7rem, 35%) minmax(0, 1fr) 5rem;
    }

    .folder-breakdown-track {
        grid-column: 2;
        grid-row: 1;
    }
}
</style>
