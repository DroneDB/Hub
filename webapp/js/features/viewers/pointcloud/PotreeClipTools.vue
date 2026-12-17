<template>
    <div class="potree-clip-tools" data-testid="potree-clip-tools">
        <div class="tool-group" role="group" aria-label="Clip volume">
            <button type="button" data-testid="clip-volume" title="Clip volume: place a box that shows, hides or highlights the points inside it" aria-label="Clip volume"
                    :class="{ active: placing }" @click="clip">
                <i class="fa-solid fa-vector-square" />
                <span v-if="!compact" class="tool-label">Clip volume</span>
            </button>
            <button type="button" data-testid="clip-remove" title="Remove the clip volumes" aria-label="Remove the clip volumes" :disabled="clipCount === 0"
                    @click="removeClips">
                <i class="fa-solid fa-eraser" />
            </button>
            <!-- What the clip volumes do to the points, once there is one -->
            <span v-if="clipCount > 0" class="tool-choice" :title="clipTaskTitle">
                <select v-model="clipTask" class="tool-select" data-testid="clip-task" aria-label="What the clip volumes do to the points">
                    <option v-for="task in clipTaskOptions" :key="task.key" :value="task.key" :title="task.title">{{ task.label }}</option>
                </select>
            </span>
            <!-- Off, not disabled: a keyboard user still reaches the button and reads why in its title -->
            <button v-if="canExport" type="button" data-testid="clip-export" :title="exportRefusal || EXPORT_TITLE" aria-label="Export clipped points"
                    :aria-disabled="exportRefusal ? 'true' : undefined" @click="openExport">
                <i class="fa-solid fa-file-export" />
                <span v-if="!compact" class="tool-label">Export</span>
            </button>
        </div>
        <div v-if="placing" class="tool-hint" role="status" data-testid="clip-hint">
            <span>{{ CLIP_HINT }}</span>
            <button type="button" class="hint-action" data-testid="clip-cancel" @click="cancelClip">Cancel</button>
        </div>
        <ClipExportDialog v-if="exportOpen && exporter" :exporter="exporter" :side="exportSide" @close="exportOpen = false" />
    </div>
</template>

<script setup>
/**
 * The clip volume of a point cloud, in the `extra` slot of the viewer's MeasureToolbar, beside the measuring tools: it
 * is a thing the user does to the cloud, as a measure is. Each button does what the icon of the Potree menu does; the
 * menu keeps the advanced settings and follows what is done here (libs/potree/potreeTools). Once there is a clip
 * volume, a choice says what the volumes do to the points (show inside, show outside, highlight): the clip task of the
 * Clipping section of the menu, which the choice follows too. While a clip box follows
 * the pointer a hint says how to place it, and Escape or Cancel drops it; the choice stays the one chosen while the
 * placing draws Show inside as Highlight (placeClipVolume). Below sm (useStackedLayout) the tool is an
 * icon; removing the clips is one at any width (the eraser beside the tool it undoes).
 *
 * With an `exporter` (composables/useClipExport) the group also has Export, which opens the dialog that exports the points
 * of the clip boxes as a LAZ file. It is there while there is a clip volume and a place the file can go, and off (it keeps its
 * place and its focus, with the reason as its title) while a box is placed, while an export of the viewer runs and while a clip
 * polygon of the menu exists, which the export does not take.
 */
import { ref, computed, watch, onBeforeUnmount, defineAsyncComponent } from 'vue';
import {
    CLIP_EVENTS, CLIP_HINT, CLIP_TASKS, CLIP_TASK_NONE, placeClipVolume, clipVolumeCount, clipPolygonCount, clipTaskKey, setClipTask
} from '@/libs/potree/potreeTools';
import { clipExportRefusal, defaultClipKeep } from '@/libs/potree/clipExport';
import { useStackedLayout } from '@/composables/useStackedLayout';

// The dialog is a part of the page that few visits open
const ClipExportDialog = defineAsyncComponent(() => import(/* webpackChunkName: "clip-export" */ './ClipExportDialog.vue'));

const props = defineProps({
    /** The Potree viewer, with its point cloud loaded */
    viewer: { type: Object, required: true },
    /** The export of the clipped points (composables/useClipExport); without it there is no Export */
    exporter: { type: Object, default: null }
});
// A measure being drawn ends before the clip volume starts (the viewer owns its measures)
const emit = defineEmits(['before-clip']);

const compact = useStackedLayout();
const scene = props.viewer.scene;

const clipCount = ref(clipVolumeCount(scene));
const polygonCount = ref(clipPolygonCount(scene));
const onClipsChanged = () => {
    clipCount.value = clipVolumeCount(scene);
    polygonCount.value = clipPolygonCount(scene);
};
for (const type of CLIP_EVENTS) scene.addEventListener(type, onClipsChanged);

// What the clip volumes do: the viewer's clip task, which the menu changes too
const clipTask = ref(clipTaskKey(props.viewer));
const onClipTaskChanged = () => { clipTask.value = clipTaskKey(props.viewer); };
props.viewer.addEventListener('cliptask_changed', onClipTaskChanged);
watch(clipTask, key => { if (key !== clipTaskKey(props.viewer)) setClipTask(props.viewer, key); });
// None, chosen in the menu, stays shown
const clipTaskOptions = computed(() => (clipTask.value === CLIP_TASK_NONE.key ? [...CLIP_TASKS, CLIP_TASK_NONE] : CLIP_TASKS));
const clipTaskTitle = computed(() => clipTaskOptions.value.find(task => task.key === clipTask.value)?.title ?? '');

// The clip box being placed (it follows the pointer until a click drops it)
const placing = ref(false);
/** @type {ReturnType<typeof placeClipVolume>} */
let placement = null;

onBeforeUnmount(() => {
    placement?.stop();
    for (const type of CLIP_EVENTS) scene.removeEventListener(type, onClipsChanged);
    props.viewer.removeEventListener('cliptask_changed', onClipTaskChanged);
});

// Export: there is something to export and a place for it; what turns it off says so in its title
const EXPORT_TITLE = 'Export the points of the clip boxes as a LAZ file';
const canExport = computed(() => !!props.exporter && clipCount.value > 0 && props.exporter.targets.value.length > 0);
const exportRefusal = computed(() => clipExportRefusal({ placing: placing.value, running: !!props.exporter?.running.value, polygons: polygonCount.value }));
const exportOpen = ref(false);
// The points the view shows, when the dialog opens
const exportSide = ref(defaultClipKeep(clipTaskKey(props.viewer)));
function openExport() {
    if (exportRefusal.value) return;
    exportSide.value = defaultClipKeep(clipTaskKey(props.viewer));
    exportOpen.value = true;
}

function clip() {
    emit('before-clip');
    const started = placeClipVolume(props.viewer, {
        onEnd: () => {
            if (placement !== started) return;
            placement = null;
            placing.value = false;
        }
    });
    placement = started;
    placing.value = !!started;
}
const cancelClip = () => placement?.cancel();
const removeClips = () => scene.removeAllClipVolumes();
</script>

<style scoped lang="scss">
// Its group and its hint stand in the toolbar as the toolbar's own children do
.potree-clip-tools {
    display: contents;
}
</style>
