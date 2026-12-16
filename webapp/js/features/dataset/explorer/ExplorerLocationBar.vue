<template>
    <div class="explorer-location">
        <div class="explorer-location-row">
            <PathBreadcrumb :path="path" :root-path="rootPath" show-root class="explorer-location-path" @navigate="$emit('navigate', $event)" />
            <span class="explorer-location-summary">{{ summary }}</span>
            <div v-if="tools.length" class="explorer-location-tools">
                <ActionButton v-for="tool in tools" :key="tool.id" :label="tool.title || ''" :icon="tool.icon"
                              :disabled="!!tool.disabled" :disabled-reason="tool.disabledReason || ''" :show-label="!!tool.showLabel"
                              severity="secondary" text size="small" :data-tool="tool.id" @click="tool.onClick?.()" />
            </div>
        </div>
    </div>
</template>

<script setup>
/**
 * ExplorerLocationBar - the row above a file list: the path of the folder shown and, at its end, what the list holds
 * ("173 files (1.2 GB) and 2 folders") and the actions on that folder (Refresh). The row is there in every folder, the
 * root too, so its buttons keep their place.
 *
 *   <ExplorerLocationBar :path="currentPath" root-path="/" :files="files" :loading="isLoadingFiles"
 *                        :tools="locationTools" @navigate="goTo" />
 *
 * `tools` are descriptors of libs/dataset/explorerTools (locationTools): { id, title, icon, disabled,
 * disabledReason, showLabel, onClick }. A tool with showLabel shows its name next to its icon where the row has room.
 */
import { computed } from 'vue';
import PathBreadcrumb from '@/components/PathBreadcrumb.vue';
import ActionButton from '@/components/ActionButton.vue';
import { itemKindsText } from '@/libs/dataset/selection';

const props = defineProps({
    /** Current folder, '' or null at the root */
    path: { type: String, default: '' },
    /** Path emitted by the home crumb */
    rootPath: { type: String, default: '' },
    /** The explorer items of the list below */
    files: { type: Array, default: () => [] },
    /** The folder is being read: `files` can still be those of the folder left */
    loading: { type: Boolean, default: false },
    tools: { type: /** @type {import('vue').PropType<import('@/libs/dataset/explorerTools').ToolDescriptor[]>} */ (Array), default: () => [] }
});

defineEmits(['navigate']);

// Nothing while the folder is read, nor for an empty list: the empty state below says it
const summary = computed(() => (props.loading || !props.files.length ? '' : itemKindsText(props.files, { size: true })));
</script>

<style scoped lang="scss">
// What the row holds depends on its own width: the tree and the detail panel take theirs from the page
.explorer-location {
    container: explorer-location / inline-size;
}

.explorer-location-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.5rem;
}

.explorer-location-path {
    flex: 1 1 auto;
    min-width: 0;
}

.explorer-location-summary {
    flex: 0 0 auto;
    color: var(--ddb-text-muted);
    font-size: 0.875rem;
    white-space: nowrap;
}

.explorer-location-tools {
    display: flex;
    flex: 0 0 auto;
}

// A row with little room: the name of a labelled tool goes, so the path keeps its room; the icon stays, with the name as its
// title
@container explorer-location (width < 44rem) {
    .explorer-location-tools :deep(.p-button-label) {
        display: none;
    }
}

// A narrow list (a phone): a line of its own under the path, which keeps the width. The line is there without a text
// too, so the list does not move when a folder has been read
@container explorer-location (width < 30rem) {
    .explorer-location-row {
        flex-wrap: wrap;
        row-gap: 0;
    }

    .explorer-location-path {
        flex-basis: 0;
    }

    .explorer-location-summary {
        order: 1;
        flex-basis: 100%;
        min-height: 1.5em;
        white-space: normal;
    }
}
</style>
