<template>
    <div v-if="breakdown" class="folder-breakdown">
        <section class="folder-breakdown-sizes">
            <h4 class="folder-breakdown-title">Size by type</h4>
            <ul>
                <li v-for="bar in breakdown.bars" :key="bar.key" class="folder-breakdown-bar" :title="bar.title">
                    <span class="folder-breakdown-label"><strong>{{ bar.count }}</strong> {{ bar.label }}</span>
                    <span class="folder-breakdown-size">{{ bar.sizeText }}</span>
                    <span class="folder-breakdown-track" aria-hidden="true">
                        <span class="folder-breakdown-fill" :style="{ width: bar.width, background: bar.colour }" />
                    </span>
                </li>
            </ul>
        </section>
        <SummaryDonut :group="breakdown.donut" />
    </div>
</template>

<script setup>
/**
 * FolderBreakdown - what the files of the folder on show are (libs/dataset/folderBreakdown): the size of each type as
 * bars, largest first, and the count of each type as a donut with its legend (the donut of the report summary). The
 * colours follow the scheme of the page.
 */
import { ref, computed, onBeforeUnmount } from 'vue';
import { folderBreakdown } from '@/libs/dataset/folderBreakdown';
import { currentScheme, onColorSchemeChange } from '@/libs/colorScheme';
import SummaryDonut from '@/features/reports/blocks/SummaryDonut.vue';

const props = defineProps({
    /** The explorer items of the folder */
    items: { type: Array, default: () => [] }
});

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

.folder-breakdown-title {
    margin: 0 0 var(--ddb-spacing-xs);
    font-size: var(--ddb-font-size-sm);
    font-weight: 700;
}

ul {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-sm);
    margin: 0;
    padding: 0;
    list-style: none;
}

/* The count and the type, the size at the end, the bar under them; on one line where the panel is wide */
.folder-breakdown-bar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: var(--ddb-spacing-sm);
    row-gap: 0.25rem;
    align-items: center;
    font-size: var(--ddb-font-size-sm);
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

/* A narrow panel: the legend of the donut under its ring, so the names of the types keep their line */
@container (max-width: 19rem) {
    .folder-breakdown :deep(.report-donut) {
        grid-template-columns: 1fr;
        row-gap: var(--ddb-spacing-sm);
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
