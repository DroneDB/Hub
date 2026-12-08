<template>
    <Window id="importFromUrlDialog" title="Import from URL" modal max-width="640px" fixed-size @close="close('close')">
        <div class="import-url-dialog">
            <form @submit.prevent="importing ? undefined : runImport()">

                <!-- Error -->
                <PrimeMessage v-if="errorMessage" severity="error" :closable="false">
                    {{ errorMessage }}
                </PrimeMessage>

                <!-- URL input row -->
                <div class="mb-3">
                    <label for="import-from-url-dialog-file-url" class="d-block mb-1 fw-semibold">File URL <span class="text-danger">*</span></label>
                    <div class="url-row">
                        <InputText id="import-from-url-dialog-file-url" v-model="url" placeholder="https://example.com/file.tif" :disabled="importing"
                                   :invalid="urlTouched && !urlValid" fluid @input="onUrlInput" />
                        <Button type="button" severity="secondary" icon="fa-solid fa-magnifying-glass"
                                label="Verify" :loading="verifying" :disabled="importing || verifying || !urlValid"
                                @click="verify" />
                    </div>
                    <small v-if="urlTouched && !urlValid" class="text-danger">Enter a valid http/https URL.</small>
                </div>

                <!-- Verification result -->
                <div v-if="verifyResult" class="verify-result mb-3">
                    <PrimeMessage v-if="!verifyResult.reachable" severity="error" :closable="false">
                        <i class="fa-solid fa-circle-xmark" /> URL not reachable<span v-if="verifyResult.note"> - {{ verifyResult.note }}</span>
                    </PrimeMessage>
                    <PrimeMessage v-else-if="verifyResult.blocked" severity="warn" :closable="false">
                        <i class="fa-solid fa-ban" /> This file type is not allowed for import.
                    </PrimeMessage>
                    <PrimeMessage v-else-if="verifyResult.sizeExceedsLimit" severity="warn" :closable="false">
                        <i class="fa-solid fa-triangle-exclamation" /> File too large<span v-if="verifyResult.note"> - {{ verifyResult.note }}</span>
                    </PrimeMessage>
                    <PrimeMessage v-else severity="success" :closable="false">
                        <i class="fa-solid fa-circle-check" />
                        Reachable
                        <span v-if="verifyResult.sizeBytes"> - {{ humanSize(verifyResult.sizeBytes) }}</span>
                        <span v-if="verifyResult.note" class="verify-note"> - {{ verifyResult.note }}</span>
                    </PrimeMessage>
                </div>

                <!-- File name -->
                <div class="mb-3">
                    <label for="import-from-url-dialog-file-name" class="d-block mb-1 fw-semibold">File name</label>
                    <InputText id="import-from-url-dialog-file-name" v-model="fileName" :placeholder="derivedFileName || 'Derived from URL after verify'" fluid
                               :disabled="importing" />
                    <small class="help-text">Leave empty to use the name from the URL.</small>
                </div>

                <!-- Destination folder -->
                <div class="mb-3">
                    <label for="import-from-url-dialog-destination-folder" class="d-block mb-1 fw-semibold">Destination folder</label>
                    <div class="url-row">
                        <InputText id="import-from-url-dialog-destination-folder" v-model="folder" placeholder="root folder" fluid :disabled="importing" />
                        <Button type="button" severity="secondary" icon="fa-solid fa-folder-open"
                                :disabled="importing" title="Browse folders" aria-label="Browse folders" @click="folderPickerOpen = true" />
                    </div>
                    <small class="help-text">Destination folder inside the dataset (empty = root).</small>
                </div>

                <!-- Overwrite -->
                <div class="mb-3">
                    <div class="d-flex align-items-center gap-2">
                        <Checkbox v-model="overwrite" :binary="true" input-id="importOverwrite" :disabled="importing" />
                        <label for="importOverwrite">Overwrite existing file</label>
                    </div>
                </div>

                <!-- Advanced: basic-auth -->
                <div class="mb-3">
                    <button type="button" class="btn-reset advanced-toggle" :aria-expanded="showAuth" @click="showAuth = !showAuth">
                        <i :class="showAuth ? 'fa-solid fa-chevron-down' : 'fa-solid fa-chevron-right'" aria-hidden="true" />
                        Authentication (optional)
                    </button>
                    <div v-if="showAuth" class="auth-fields mt-2">
                        <div class="d-flex gap-2">
                            <InputText v-model="username" placeholder="Username" aria-label="Username" fluid :disabled="importing" />
                            <InputText v-model="password" type="password" placeholder="Password" aria-label="Password" fluid :disabled="importing" />
                        </div>
                    </div>
                </div>

                <!-- Progress -->
                <div v-if="importing" class="progress-section mb-2">
                    <ProgressBar :value="importProgress" :show-value="true" />
                    <div class="progress-label">{{ importStatus }}</div>
                </div>

                <!-- Success -->
                <PrimeMessage v-if="importDone" severity="success" :closable="false">
                    <i class="fa-solid fa-circle-check" /> Import completed. The file will appear in the dataset shortly.
                </PrimeMessage>

            </form>

            <!-- Action buttons -->
            <div class="d-flex flex-wrap justify-content-end gap-2 mt-3 w-100">
                <Button severity="secondary" label="Close" @click="close('close')" />
                <Button :disabled="!canImport" :loading="importing" severity="primary"
                        icon="fa-solid fa-cloud-arrow-down" label="Import" @click="runImport" />
            </div>
        </div>

        <FolderPicker v-if="folderPickerOpen" :dataset="dataset" mode="folder" title="Select Destination Folder" :initial-path="folder"
                      @close="handleFolderPickerClose" />
    </Window>
</template>

<script>
/**
 * ImportFromUrlDialog - Single-file URL import dialog.
 *
 * Workflow:
 *   1. User enters an http/https URL and optionally clicks "Verify" to probe
 *      reachability, size and file-type policy without downloading.
 *   2. User confirms the destination folder, file name and overwrite flag.
 *   3. On "Import" the frontend calls POST /import/url (via dataset.importFromUrl)
 *      which returns a taskId for the `import-file` heavy task.
 *   4. The dialog polls the task inline (useHeavyTask.trackHeavyTask) so the user
 *      sees progress. The dialog can be closed and the task continues running in
 *      the Tasks tab.
 *   5. On successful completion the parent is notified via close('imported') so
 *      it can refresh the file browser.
 *   6. Closed while the import runs (also while the submit is still on its way), the dialog
 *      hands the task to the store of the app (libs/tasks/taskMonitor, which outlives it)
 *      and closes with 'background', { taskId, folder }: taskId is a promise of the id of
 *      the task (null when the submit fails), resolved before the store follows the task,
 *      so the page knows the id before the store can tell the end. The page reads the
 *      folder again and the app says how the import ended when the store reports the end.
 *      A submit that fails once the dialog is closed (a refused URL, the quota, a busy
 *      dataset) is told by the app's notice, with the text the dialog would have shown.
 */
import Window from '@/components/HubWindow.vue';
import Button from 'primevue/button';
import PrimeMessage from 'primevue/message';
import InputText from 'primevue/inputtext';
import Checkbox from 'primevue/checkbox';
import ProgressBar from 'primevue/progressbar';
import FolderPicker from '@/components/FolderPicker.vue';
import { useHeavyTask } from '@/composables/useHeavyTask';
import taskMonitor, { URL_IMPORT_KIND } from '@/libs/tasks/taskMonitor';
import { bytesToSize } from '@/libs/utils';
import { isHttpUrl } from '@/libs/dragDropUtils';
import { notify } from '@/libs/notify';

export default {
    /** ImportFromUrlDialog - Single-file URL import dialog. */
    components: { Window, Button, PrimeMessage, InputText, Checkbox, ProgressBar, FolderPicker },

    props: {
        /** ddb Dataset instance for the target dataset. */
        dataset: { type: Object, required: true },
        /** Pre-filled URL (e.g. from OS clipboard paste). */
        initialUrl: { type: String, default: '' },
        /** Default destination folder (matches current browser path). */
        initialFolder: { type: String, default: '' }
    },
    emits: ['close'],

    setup() {
        const { trackHeavyTask } = useHeavyTask();
        return { trackHeavyTask };
    },
    data() {
        return {
            url: this.initialUrl || '',
            urlTouched: !!this.initialUrl,

            // Verification state
            verifying: false,
            verifyResult: null,

            // Import params
            fileName: '',
            folder: this.initialFolder || '',
            overwrite: false,

            // Auth
            showAuth: false,
            username: '',
            password: '',

            // Import progress
            importing: false,
            importProgress: 0,
            importStatus: 'Starting...',
            importDone: false,
            // The task of the import that is running here (the dialog waits for it), null before and after
            runningTaskId: null,
            // The dialog was closed (or taken away): what is still on its way, the submit, goes to the store of the app
            dialogClosed: false,
            // The id of the task of the import that runs, once the Registry has answered its submit (null when it failed)
            taskIdAnswer: /** @type {Promise<string | null> | null} */ (null),

            // Error
            errorMessage: null,

            // Folder picker
            folderPickerOpen: false
        };
    },

    computed: {
        urlValid() {
            return isHttpUrl(this.url);
        },

        /** File name derived from verification result, shown as placeholder. */
        derivedFileName() {
            return (this.verifyResult && this.verifyResult.fileName) || '';
        },

        canImport() {
            if (!this.urlValid || this.importing || this.verifying) return false;
            if (this.verifyResult) {
                if (!this.verifyResult.reachable) return false;
                if (this.verifyResult.blocked) return false;
                if (this.verifyResult.sizeExceedsLimit) return false;
            }
            return true;
        }
    },

    beforeUnmount() {
        // Gone with the page (not through close): the app still says how the import ended
        if (this.runningTaskId && !this.dialogClosed) this.followInStore(this.runningTaskId);
        this.dialogClosed = true;
    },

    methods: {
        onUrlInput() {
            this.urlTouched = true;
            // Clear stale verify result when the URL changes.
            this.verifyResult = null;
            this.errorMessage = null;
        },

        async verify() {
            if (!this.urlValid || this.verifying) return;
            this.verifying = true;
            this.verifyResult = null;
            this.errorMessage = null;
            try {
                const result = await this.dataset.verifyUrlImport(this.url.trim(), {
                    username: this.username || undefined,
                    password: this.password || undefined
                });
                this.verifyResult = result;
                // Pre-fill the file name if the user hasn't typed one yet.
                if (!this.fileName && result.fileName) {
                    this.fileName = result.fileName;
                }
            } catch (e) {
                this.errorMessage = (e && e.message) ? e.message : String(e);
            } finally {
                this.verifying = false;
            }
        },

        async runImport() {
            if (!this.canImport || this.importing) return;
            this.importing = true;
            this.importDone = false;
            this.importProgress = 0;
            this.importStatus = 'Submitting...';
            this.errorMessage = null;
            /** @type {(taskId: string | null) => void} */
            let answer = () => {};
            this.taskIdAnswer = new Promise(resolve => { answer = resolve; });
            // The Registry answered the submit with a task: a failure after it is the task's, which whoever follows it tells
            let submitted = false;

            try {
                const result = await this.dataset.importFromUrl({
                    url: this.url.trim(),
                    fileName: this.fileName.trim() || undefined,
                    folder: this.folder.trim() || undefined,
                    overwrite: this.overwrite,
                    username: this.username || undefined,
                    password: this.password || undefined,
                    sizeBytes: this.verifyResult ? this.verifyResult.sizeBytes : undefined
                });

                const taskId = result.taskId;
                submitted = true;
                // Told before the store follows the task: whoever waits for its end knows which task it is first
                answer(taskId);
                // The dialog was closed while the request was on its way: nothing here waits for the task, the store follows it
                if (this.dialogClosed) {
                    this.followInStore(taskId);
                    return;
                }
                this.runningTaskId = taskId;

                // Poll the import-file task inline. The dialog stays open so the user
                // can see progress; if they close it the task keeps running in the Tasks
                // tab (trackHeavyTask resolves/rejects without cancelling on unmount).
                this.importStatus = 'Downloading...';

                await this.trackHeavyTask(this.dataset, taskId, {
                    notify: false,
                    onProgress: (t) => {
                        this.importProgress = t.percent || 0;
                        this.importStatus = this.phaseLabel(t.phase);
                    }
                });

                this.runningTaskId = null;
                this.importProgress = 100;
                this.importStatus = 'Done';
                this.importDone = true;
                this.$emit('close', 'imported', { folder: this.folder.trim() || '' });

            } catch (e) {
                // A submit that failed has no task to wait for (a no-op once the id was told)
                answer(null);
                this.runningTaskId = null;
                this.errorMessage = (e && e.message) ? e.message : String(e);
                // The dialog that would show why the submit failed was closed while it was on its way: the app tells it
                if (!submitted && this.dialogClosed) notify.error(this.errorMessage, { summary: 'Import failed', life: 'long' });
            } finally {
                this.importing = false;
            }
        },

        /** The store of the app follows the import and says when it ends, as long as the app runs (the dialog does not) */
        followInStore(taskId) {
            taskMonitor.trackBusy(this.dataset, taskId, URL_IMPORT_KIND);
        },

        phaseLabel(phase) {
            switch (phase) {
                case 'downloading': return 'Downloading file...';
                case 'indexing': return 'Indexing file...';
                case 'building': return 'Building derivatives...';
                case 'done': return 'Finishing...';
                default: return 'Processing...';
            }
        },

        humanSize(bytes) {
            return bytesToSize(bytes);
        },

        // FolderPicker: { path, entry }, or null when cancelled
        handleFolderPickerClose(result) {
            this.folderPickerOpen = false;
            if (result) {
                this.folder = result.path || '';
            }
        },

        close(id) {
            this.dialogClosed = true;
            // Allow closing even while importing: the task goes on, and the page is told which one to wait for. Before the
            // submit has answered, the id is not known yet: the page gets the promise of it, and runImport hands the task
            // to the store when the answer comes
            if (this.importing && this.taskIdAnswer) {
                if (this.runningTaskId) this.followInStore(this.runningTaskId);
                this.$emit('close', 'background', { taskId: this.taskIdAnswer, folder: this.folder.trim() || '' });
                return;
            }
            this.$emit('close', id || 'close');
        }
    }
};
</script>

<style scoped>
.import-url-dialog {
    display: flex;
    flex-direction: column;
    min-width: min(28rem, var(--window-content-width, 100%));
}

.url-row {
    display: flex;
    gap: var(--ddb-spacing-sm);
    align-items: flex-start;
}

.url-row .p-inputtext {
    flex: 1;
}

.verify-note {
    font-size: 0.85em;
    opacity: 0.85;
}

.auth-fields {
    border-left: 2px solid var(--ddb-border);
    padding-left: var(--ddb-spacing-md);
}

.advanced-toggle {
    cursor: pointer;
    font-size: 0.9em;
    color: var(--p-text-muted-color);
    user-select: none;
}

.advanced-toggle i {
    width: 0.9em;
}

.help-text {
    color: var(--p-text-muted-color);
    font-size: 0.82em;
}

.progress-section {
    margin-top: var(--ddb-spacing-sm);
}

.progress-label {
    font-size: 0.82em;
    color: var(--p-text-muted-color);
    margin-top: 4px;
}
</style>
