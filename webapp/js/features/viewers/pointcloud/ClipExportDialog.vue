<template>
    <Window id="clipExportDialog" title="Export clipped points" modal size-class="dialog-lg" confirm-label="Export" confirm-icon="fa-solid fa-file-export"
            :confirm-disabled="!canExport" :busy="submitting" @confirm="exportNow" @close="emit('close')">
        <form class="clip-export" @submit.prevent>
            <fieldset class="clip-group" data-testid="clip-export-keep">
                <legend>Points to export</legend>
                <div v-for="choice in SIDES" :key="choice.value" class="clip-choice">
                    <RadioButton v-model="keep" :input-id="`${ids}-keep-${choice.value}`" name="clip-export-keep" :value="choice.value" :disabled="submitting" />
                    <label :for="`${ids}-keep-${choice.value}`">{{ choice.label }}</label>
                </div>
            </fieldset>

            <!-- Only when there is a choice: a server or a user with one target is told nothing about the other -->
            <fieldset v-if="targets.length > 1" class="clip-group" data-testid="clip-export-target">
                <legend>Save to</legend>
                <div v-for="option in targets" :key="option" class="clip-choice">
                    <RadioButton v-model="target" :input-id="`${ids}-target-${option}`" name="clip-export-target" :value="option" :disabled="submitting" />
                    <label :for="`${ids}-target-${option}`">{{ CLIP_TARGET_LABELS[option] }}</label>
                </div>
            </fieldset>

            <div v-if="inDataset" class="clip-field">
                <label :for="`${ids}-folder`">Folder</label>
                <div class="clip-folder-row">
                    <InputText :id="`${ids}-folder`" v-model="folder" placeholder="root folder" :disabled="submitting" :invalid="!!folderProblem"
                               :aria-describedby="folderProblem ? `${ids}-folder-error` : undefined" data-testid="clip-export-folder" fluid />
                    <Button type="button" severity="secondary" icon="fa-solid fa-folder-open" :disabled="submitting" title="Browse folders"
                            aria-label="Browse folders" data-testid="clip-export-browse" @click="pickerOpen = true" />
                </div>
                <small v-if="folderProblem" :id="`${ids}-folder-error`" class="clip-error" data-testid="clip-export-folder-error">{{ folderProblem }}</small>
            </div>

            <div class="clip-field">
                <label :for="`${ids}-name`">File name</label>
                <InputText :id="`${ids}-name`" v-model="name" :disabled="submitting" :invalid="!!nameError" autocomplete="off"
                           :aria-describedby="nameError ? `${ids}-name-error` : existing ? `${ids}-name-note` : undefined"
                           data-autofocus data-testid="clip-export-name" fluid @input="nameEdited = true" />
                <small v-if="nameError" :id="`${ids}-name-error`" class="clip-error" data-testid="clip-export-name-error">{{ nameError }}</small>
                <small v-else-if="existing" :id="`${ids}-name-note`" class="clip-warning" data-testid="clip-export-replace-note">
                    <i class="fa-solid fa-triangle-exclamation" aria-hidden="true" /> {{ REPLACE_NOTE }}
                </small>
            </div>

            <p class="clip-note" data-testid="clip-export-note">{{ exporter.fileNote.value }}</p>

            <MessageBox v-if="refusal" severity="error" data-testid="clip-export-refusal">{{ refusal }}</MessageBox>
        </form>

        <FolderPicker v-if="pickerOpen" :dataset="dataset" mode="folder" title="Select Destination Folder" :initial-path="folder" @close="onPicked" />
        <DialogHost :dialogs="dialogs" />
    </Window>
</template>

<script setup>
/**
 * ClipExportDialog - what the export of the clipped points asks: which points (inside or outside the clip volumes), where the
 * file goes (the computer of the user or a new file of the dataset) and what it is named. The clip boxes themselves are
 * the viewer's; the rules of the names are in libs/potree/clipExport, and the submit is the exporter's (composables/useClipExport).
 * The proposed name follows the target and the folder until the user types one. A name that exists in the folder is said
 * to be replaced, and the question comes with the click; the same question comes when the Registry finds the file after the
 * dialog read the folder, and a folder it finds there is read again, so that the name shows its clash. A refused submit leaves
 * the dialog open with what was typed and the reason (under the file name when the Registry names the file); an accepted one
 * closes it.
 */
import { ref, computed, watch, onMounted, useId } from 'vue';
import Window from '@/components/HubWindow.vue';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import RadioButton from 'primevue/radiobutton';
import MessageBox from '@/components/MessageBox.vue';
import FolderPicker from '@/components/FolderPicker.vue';
import DialogHost from '@/components/DialogHost.vue';
import { useDialogs } from '@/composables/useDialogs';
import { useTimerGroup } from '@/composables/useTimers';
import { useConfirmReplace, replaceConflictPath, conflictIsFolder, existingItem, namesInFolder } from '@/composables/useConfirmReplace';
import { freeName, folderPathProblem, nameClashMessage } from '@/libs/nameRules';
import { fieldErrorsOf, formMessageOf } from '@/libs/forms/serverErrors';
import {
    ClipKeep, ClipTarget, CLIP_TARGET_LABELS, REPLACE_NOTE, defaultClipTarget, proposedClipName, sourceFolderOf, completeClipName,
    clipOutputPath, clipNameProblem
} from '@/libs/potree/clipExport';
import ddb from 'ddb';

defineOptions({ name: 'ClipExportDialog' });

const props = defineProps({
    /** The exporter of the viewer (composables/useClipExport): the targets, the note on the file and the submit */
    exporter: { type: Object, required: true },
    /** The points the dialog opens with (a ClipKeep) */
    side: { type: String, default: ClipKeep.INSIDE }
});
const emit = defineEmits(['close']);

// The members of the request that are the file: the dataset path of the file, the name of a download
const NAME_MEMBERS = Object.freeze({ output: 'name', fileName: 'name' });

const SIDES = Object.freeze([
    { value: ClipKeep.INSIDE, label: 'Inside the clip volumes' },
    { value: ClipKeep.OUTSIDE, label: 'Outside the clip volumes' }
]);

const ids = useId();
const dialogs = useDialogs();
const confirmReplace = useConfirmReplace(dialogs);
const later = useTimerGroup();

const dataset = props.exporter.dataset();
const sourcePath = props.exporter.sourcePath();
const targets = computed(() => props.exporter.targets.value);

// Changing the points to export does not change what the view shows
const keep = ref(props.side);
const target = ref(defaultClipTarget(targets.value));
const folder = ref(sourceFolderOf(sourcePath));
const name = ref(proposedClipName(sourcePath));
// The name stops following the target and the folder once the user has typed one
const nameEdited = ref(false);
const submitting = ref(false);
const refusal = ref('');
// What the Registry said of the file name, until something is changed
const serverNameError = ref('');
const pickerOpen = ref(false);

const inDataset = computed(() => target.value === ClipTarget.DATASET);

// What the folder holds (the items of a file browser listing), to tell a free name and a taken one
const items = ref(/** @type {{ entry: any }[]} */ ([]));
let listings = 0;
async function loadListing() {
    if (!inDataset.value || folderProblem.value) {
        items.value = [];
        return;
    }
    const request = ++listings;
    try {
        const entries = await dataset.list(folder.value.trim() || undefined);
        if (request === listings) items.value = (entries || []).map((/** @type {any} */ entry) => ({ entry }));
    } catch {
        // A folder that is not there yet: nothing is in it
        if (request === listings) items.value = [];
    }
}
onMounted(loadListing);
watch([folder, target], () => {
    later.clear();
    later(loadListing, 400);
});

const folderProblem = computed(() => (inDataset.value ? folderPathProblem(folder.value) : null));

// A new file of the dataset gets a name that no file of its folder has; a download has no folder to clash with
const proposal = computed(() => {
    const proposed = proposedClipName(sourcePath);
    return inDataset.value ? freeName(proposed, namesInFolder(folder.value.trim().replace(/\/+$/, ''), items.value)) : proposed;
});
watch(proposal, proposed => { if (!nameEdited.value) name.value = proposed; });

// What the file will be named, with `.laz` added and a final `.copc` dropped, before it is used or looked up
const fileName = computed(() => completeClipName(name.value));
const outputPath = computed(() => clipOutputPath(folder.value, fileName.value));
const existing = computed(() => (inDataset.value && fileName.value ? existingItem(outputPath.value, items.value) : null));
const nameProblem = computed(() => clipNameProblem({
    target: target.value,
    name: fileName.value,
    path: outputPath.value,
    sourcePath,
    existing: existing.value ? { isFolder: ddb.entry.isDirectory(existing.value.entry) } : null
}));
const nameError = computed(() => nameProblem.value || serverNameError.value);
const canExport = computed(() => !nameError.value && !folderProblem.value && !submitting.value);

// A refusal was about what was typed then
watch([keep, target, folder, name], () => {
    refusal.value = '';
    serverNameError.value = '';
});

/** @param {{ path?: string } | null} result */
function onPicked(result) {
    pickerOpen.value = false;
    if (!result) return;
    folder.value = result.path || '';
    later.clear();
    loadListing();
}

/**
 * Sends the export. A file that exists is replaced only after the question, also when the Registry finds it at the submit.
 * The file keeps the path the folder has it under (the Registry writes the existing entry, whatever the letter case).
 */
async function exportNow() {
    if (!canExport.value) return;
    // Busy before the first await: a second click finds it set
    submitting.value = true;
    refusal.value = '';
    serverNameError.value = '';
    try {
        const file = { name: fileName.value, output: existing.value ? existing.value.entry.path : outputPath.value };
        const send = (/** @type {boolean} */ overwrite) => props.exporter.submit({ target: target.value, keep: keep.value, ...file, overwrite });
        let overwrite = false;
        if (existing.value) {
            if (!await confirmReplace(file.output)) return;
            overwrite = true;
        }
        let error = await send(overwrite);
        const conflict = overwrite ? null : replaceConflictPath(error);
        if (conflict) {
            // A folder is never replaced: the folder is read again, so that the name shows the clash and Export is off
            if (await conflictIsFolder(dataset, conflict, items.value)) {
                await loadListing();
                if (existingItem(conflict, items.value)) return;
                error = new Error(nameClashMessage(ddb.pathutils.basename(conflict)));
            } else {
                if (!await confirmReplace(conflict)) return;
                file.output = conflict;
                error = await send(true);
            }
        }
        if (!error) {
            emit('close');
            return;
        }
        const atName = fieldErrorsOf(error, NAME_MEMBERS).name;
        if (atName) serverNameError.value = atName;
        else refusal.value = formMessageOf(error);
    } finally {
        submitting.value = false;
    }
}
</script>

<style scoped>
.clip-export {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-md);
}

.clip-group {
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
}

.clip-group legend {
    float: none;
    width: auto;
    margin-bottom: 0.35rem;
    padding: 0;
    font-size: 1rem;
    font-weight: 600;
}

.clip-choice {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.15rem 0;
}

.clip-field {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
}

.clip-field label {
    font-weight: 600;
}

.clip-folder-row {
    display: flex;
    align-items: stretch;
    gap: 0.5rem;
}

.clip-folder-row :deep(.p-inputtext) {
    flex: 1 1 auto;
    min-width: 0;
}

.clip-error {
    color: var(--p-red-500);
    font-size: 0.8rem;
}

/* A file that will be replaced: a warning, in the colour of the warning text of the theme */
.clip-warning {
    color: var(--ddb-warning-text);
    font-size: 0.8rem;
}

.clip-note {
    margin: 0;
    color: var(--p-text-muted-color);
    font-size: 0.8rem;
}
</style>
