<template>
    <Window id="setRasterCrsDialog" title="Set Coordinate System" modal size-class="dialog-xl" fixed-size cancel-label="Close" confirm-label="Apply"
            confirm-icon="fa-solid fa-earth-europe" :busy="submitting" :confirm-disabled="!canApply" :enter-confirms="false"
            @confirm="apply" @close="$emit('close', 'close')">
        <div class="set-raster-crs-dialog d-flex flex-column gap-3">
            <!-- What the submit says that has no field of its own: the dataset is busy, a file is being changed by another task, a limit -->
            <MessageBox v-if="applyError" severity="error" role="alert" class="apply-error">
                {{ applyError }}
            </MessageBox>

            <MessageBox severity="info" class="raster-crs-notice">
                This changes the uploaded files themselves: the coordinate system is written into each file. The pixels do not change, and
                the files are built again afterwards.
            </MessageBox>

            <MessageBox v-if="opening === 'failed'" severity="warn" class="opening-error">
                The coordinate systems of the files could not be read: {{ openingError }} You can still preview a coordinate system.
            </MessageBox>

            <ul class="raster-crs-files" aria-label="Files">
                <li v-for="row in rows" :key="row.path" class="raster-crs-file" :data-state="row.state.kind">
                    <span class="raster-crs-file-name" :title="row.path">{{ row.label }}</span>
                    <span v-if="row.current" class="raster-crs-file-now">Now: {{ row.current }}</span>
                    <span class="raster-crs-file-state">{{ row.state.text }}</span>
                </li>
                <li v-if="!rows.length" class="raster-crs-file">No files are left in the selection.</li>
            </ul>

            <div class="d-flex flex-column gap-2">
                <div class="raster-crs-label">
                    Coordinate system
                    <Tag v-if="chosen" value="Suggested" severity="info" class="ms-2 raster-crs-suggested" />
                </div>
                <div class="d-flex flex-wrap align-items-start gap-2">
                    <CrsField class="flex-grow-1 raster-crs-field" :model-value="text" :error="fieldError" :disabled="submitting"
                              @update:model-value="typed" @keydown.enter.prevent="runPreview">
                        An EPSG code (a number is read as one), WKT or a PROJ string.
                    </CrsField>
                    <Button type="button" label="Preview" icon="fa-solid fa-eye" severity="secondary" data-preview
                            :loading="previewing" :disabled="previewing || submitting" @click="runPreview" />
                    <Button type="button" label="Auto-detect" icon="fa-solid fa-wand-magic-sparkles" severity="secondary" data-detect
                            :loading="detecting" :disabled="detecting || submitting || !!detectBlocked"
                            :aria-describedby="detectBlocked ? 'raster-crs-detect-reason' : undefined" @click="detect" />
                </div>
                <small v-if="detectBlocked" id="raster-crs-detect-reason" class="raster-crs-help">{{ detectBlocked }}</small>
                <small v-if="detectError" class="raster-crs-detect-error" role="alert">Auto-detect failed: {{ detectError }}</small>
                <small v-if="detectNote" class="raster-crs-help raster-crs-detect-note" role="status">{{ detectNote }}</small>
            </div>

            <div v-if="suggestions.length" class="raster-crs-suggestions" role="group" aria-label="Suggested coordinate systems">
                <div v-for="group in suggestions" :key="group.crs" class="raster-crs-suggestion">
                    <Button type="button" severity="secondary" size="small" data-suggestion
                            :label="group.label" :aria-pressed="chosen === group" title="Put it in the field"
                            @click="chooseSuggestion(group)" />
                    <span class="raster-crs-suggestion-files">{{ countOf(group.paths.length, 'file') }}</span>
                    <ul class="raster-crs-evidence">
                        <li v-for="reason in group.evidence" :key="reason">{{ reason }}</li>
                    </ul>
                </div>
            </div>

            <MessageBox v-if="lacking.length" severity="warn" class="raster-crs-lacking">
                <p class="m-0">
                    This coordinate system was not suggested for {{ countOf(lacking.length, 'file') }}:
                    {{ lacking.map(item => item.label || item.entry.path).join(', ') }}.
                </p>
                <div class="d-flex flex-wrap align-items-center gap-3 mt-2">
                    <span class="d-flex align-items-center gap-2">
                        <Checkbox v-model="confirmedLacking" binary input-id="rasterCrsConfirmLacking" />
                        <label for="rasterCrsConfirmLacking">Set it on {{ lacking.length === 1 ? 'this file' : 'these files' }} too</label>
                    </span>
                    <Button type="button" severity="secondary" size="small" label="Remove from the selection" data-remove-lacking
                            @click="removeFromSelection(lacking)" />
                </div>
            </MessageBox>

            <MessageBox v-if="previewError" severity="error" role="alert" class="preview-error">
                {{ previewError }}
            </MessageBox>

            <RasterCrsMap :footprints="footprints" :loading="previewing"
                          :empty-text="preview ? 'No file can be placed with this coordinate system.' : undefined" />

            <MessageBox v-if="warnings.length" severity="warn" class="raster-crs-warnings">
                <ul class="m-0 ps-3">
                    <li v-for="warning in warnings" :key="warning">{{ warning }}</li>
                </ul>
            </MessageBox>

            <p v-if="preview && leftOutCount" class="raster-crs-left-out m-0" role="status">
                {{ placeablePaths.length ? `${countOf(leftOutCount, 'file')} cannot be placed with this coordinate system and ${leftOutCount === 1 ? 'is' : 'are'} left out: Apply changes the other ${countOf(placeablePaths.length, 'file')}.` : 'No file can be placed with this coordinate system, so there is nothing to apply.' }}
            </p>
        </div>
    </Window>
</template>

<script setup>
/**
 * The Set Coordinate System dialog of rasters (.tif, .tiff, .cog): the files and the coordinate system each has now, a field for
 * the new one, a preview of where the files would be (a map and the same in words), and Auto-detect, which suggests one with
 * its evidence. Apply starts the task `set-raster-crs` for the files the preview places, and only for a text that was previewed.
 * What it does is in useRasterCrsFlow.
 *
 * `submit(paths, crs)` starts the task and resolves once the Registry took it; its refusal (the dataset is busy, a limit)
 * is shown here and the dialog stays open.
 */
import { computed } from 'vue';
import Button from 'primevue/button';
import Checkbox from 'primevue/checkbox';
import Tag from 'primevue/tag';
import Window from '@/components/HubWindow.vue';
import MessageBox from '@/components/MessageBox.vue';
import CrsField from './CrsField.vue';
import RasterCrsMap from './RasterCrsMap.vue';
import { useRasterCrsFlow } from '@/composables/useRasterCrsFlow';
import { countOf } from '@/libs/format';

const props = defineProps({
    /** The files selected: explorer items ({ entry, label }) */
    items: { type: /** @type {import('vue').PropType<{ entry: { path: string }, label?: string }[]>} */ (Array), required: true },
    dataset: { type: Object, required: true },
    submit: { type: /** @type {import('vue').PropType<(paths: string[], crs: string) => Promise<any>>} */ (Function), required: true }
});
const emit = defineEmits(['close']);

const {
    text, typed, fieldError, rows, opening, openingError, preview, previewing, previewError, runPreview,
    detecting, detectError, detectNote, detectBlocked, detect, suggestions, chosen, chooseSuggestion,
    lacking, confirmedLacking, removeFromSelection, placeablePaths, leftOutCount, footprints,
    submitting, applyError, canApply, apply: applyFlow
} = useRasterCrsFlow({ dataset: props.dataset, items: props.items, submit: props.submit });

const warnings = computed(() => rows.value.flatMap(row => row.warnings.map(message => `${row.label}: ${message}`)));

async function apply() {
    if (await applyFlow()) emit('close', 'submitted');
}
</script>

<style scoped>
.set-raster-crs-dialog {
    min-width: min(480px, var(--window-content-width, 100%));
}

.raster-crs-files {
    margin: 0;
    padding: 0;
    list-style: none;
    max-height: 11rem;
    overflow-y: auto;
    border: 1px solid var(--p-content-border-color);
    border-radius: var(--ddb-radius-md);
}

.raster-crs-file {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 2fr) minmax(0, 3fr);
    gap: var(--ddb-spacing-sm);
    padding: var(--ddb-spacing-xs) var(--ddb-spacing-sm);
    font-size: var(--ddb-font-size-sm);
}

.raster-crs-file + .raster-crs-file {
    border-top: 1px solid var(--p-content-border-color);
}

.raster-crs-file-name {
    font-weight: bold;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.raster-crs-file-state {
    color: var(--ddb-text-secondary);
}

.raster-crs-file[data-state="excluded"] .raster-crs-file-state {
    color: var(--ddb-danger);
}

.raster-crs-label {
    font-weight: 600;
}

.raster-crs-help {
    color: var(--p-text-muted-color);
    font-size: 0.8rem;
}

.raster-crs-detect-error {
    color: var(--ddb-danger);
}

.raster-crs-suggestions {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-sm);
}

.raster-crs-suggestion {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--ddb-spacing-sm);
}

.raster-crs-suggestion-files {
    font-size: var(--ddb-font-size-sm);
    color: var(--ddb-text-secondary);
}

.raster-crs-evidence {
    flex-basis: 100%;
    margin: 0;
    padding-left: 1.25rem;
    font-size: var(--ddb-font-size-sm);
    color: var(--ddb-text-secondary);
}
</style>
