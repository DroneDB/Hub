<template>
    <Window id="transferDialog" :title="mode.title" modal max-width="70%" fixed-size cancel-label="Close" :confirm-label="mode.confirmLabel" :confirm-icon="mode.confirmIcon" :confirm-disabled="!canTransfer" :busy="isTransferring" @confirm="transfer" @close="close('close')">
        <div class="transfer-dialog">
            <form :class="{ error: hasError }" @submit.prevent>

                <!-- Error Message -->
                <PrimeMessage v-if="errorMessage" severity="error" :closable="false">
                    {{ errorMessage }}
                </PrimeMessage>
                <PrimeMessage v-if="sameNameError" severity="error" :closable="false" data-same-name>
                    {{ sameNameError }}
                </PrimeMessage>

                <!-- Source Info -->
                <PrimeMessage severity="info" :closable="false">
                    <strong>Source:</strong> {{ sourceInfo }}
                    <div class="mt-1" data-transfer-note>{{ mode.note }}</div>
                </PrimeMessage>

                <!-- Destination Organization -->
                <div class="my-3">
                    <label id="transfer-dialog-destination-organization-label" for="transfer-dialog-destination-organization" class="d-block mb-1 fw-semibold">Destination Organization</label>
                    <OrgSelect v-model="destOrg" input-id="transfer-dialog-destination-organization" aria-labelledby="transfer-dialog-destination-organization-label" :organizations="organizations"
                               placeholder="Select organization" class="w-100" data-autofocus @change="onOrgChange" />
                </div>

                <!-- Destination Dataset -->
                <div class="mb-3">
                    <label id="transfer-dialog-destination-dataset-label" for="transfer-dialog-destination-dataset" class="d-block mb-1 fw-semibold">Destination Dataset</label>
                    <Select v-model="destDs" input-id="transfer-dialog-destination-dataset" aria-labelledby="transfer-dialog-destination-dataset-label" :disabled="!destOrg" :options="datasetOptions" option-label="label"
                            option-value="value" option-disabled="disabled" placeholder="Select dataset" class="w-100" />
                </div>

                <!-- Destination Path -->
                <div class="mb-3">
                    <label for="transfer-dialog-destination-path" class="d-block mb-1 fw-semibold">Destination Path (optional)</label>
                    <div class="dest-path-row">
                        <InputText id="transfer-dialog-destination-path" v-model="destPath" placeholder="Leave empty for root folder" fluid />
                        <Button type="button" severity="secondary" icon="fa-solid fa-folder-open" :disabled="!destDataset || isTransferring"
                                title="Browse folders" aria-label="Browse folders" data-browse @click="folderPickerOpen = true" />
                    </div>
                    <small class="help-text">A folder of the destination dataset: browse it, or type folder/subfolder</small>
                </div>

                <!-- Overwrite Checkbox -->
                <div class="mb-3">
                    <div class="d-flex align-items-center gap-2">
                        <Checkbox v-model="overwrite" :binary="true" input-id="overwriteCheckbox" />
                        <label for="overwriteCheckbox">Overwrite existing files</label>
                    </div>
                </div>

                <!-- Delete source: only for a user who may delete in the source dataset -->
                <div v-if="mayDeleteSource" class="mb-3" data-delete-source>
                    <div class="d-flex align-items-center gap-2">
                        <Checkbox v-model="deleteSource" :binary="true" input-id="deleteSourceCheckbox" :disabled="deleteSourceLocked" />
                        <label for="deleteSourceCheckbox">Delete source</label>
                    </div>
                </div>

                <!-- Progress Bar -->
                <div v-if="isTransferring" class="progress-section">
                    <ProgressBar :value="progress" :show-value="true" />
                    <div class="progress-label">{{ statusMessage }}</div>
                </div>

            </form>

            <!-- Buttons -->
        </div>

        <FolderPicker v-if="folderPickerOpen && destDataset" :dataset="destDataset" mode="folder" title="Select Destination Folder"
                      :initial-path="destPath" @close="onFolderPicked" />
    </Window>
</template>

<script>
import Window from '@/components/HubWindow.vue';
import FolderPicker from '@/components/FolderPicker.vue';
import Button from 'primevue/button';
import PrimeMessage from 'primevue/message';
import Select from 'primevue/select';
import OrgSelect from '@/components/OrgSelect.vue';
import InputText from 'primevue/inputtext';
import Checkbox from 'primevue/checkbox';
import ProgressBar from 'primevue/progressbar';
import reg from '@/libs/api/sharedRegistry';
import { useTimerGroup } from '@/composables/useTimers';
import { transferModeOf, canDeleteSource, sourcePermissionsOf, sourceEntryIsGone } from '@/libs/dataset/transferMode';
import { can } from '@/libs/datasetPermissions';
import { isNotFound } from '@/libs/ddb/apiError';
import { destFor } from '@/composables/usePasteStrategy';
import { outermostItems, sameNameGroups, sameNameMessage } from '@/libs/dataset/transferTargets';


export default {
    components: {
        Window, FolderPicker, Button, PrimeMessage, Select, OrgSelect, InputText, Checkbox, ProgressBar
    },

    props: {
        files: {
            type: Array,
            required: true
        },
        sourceOrg: {
            type: String,
            required: true
        },
        sourceDs: {
            type: String,
            required: true
        },
    },
    emits: ['close'],

    setup() {
        return { later: useTimerGroup() };
    },
    data: function () {
        return {
            organizations: [],
            datasets: [],
            destOrg: null,
            destDs: null,
            destPath: "",
            overwrite: false,
            // Whether the files are removed from the source after the copy: unchecked each time the dialog opens
            deleteSource: false,
            // What the user may do in the source dataset, read when the dialog opens (none until then)
            sourcePermissions: null,
            isTransferring: false,
            progress: 0,
            statusMessage: "",
            errorMessage: null,
            transferredCount: 0,
            sent: [],
            folderPickerOpen: false
        };
    },

    computed: {
        sourceDataset: function () {
            return reg.Organization(this.sourceOrg).Dataset(this.sourceDs);
        },

        // The checkbox is for a user who may delete in the source dataset: the rule the server applies to the transfer
        mayDeleteSource: function () {
            return canDeleteSource(this.sourcePermissions);
        },

        // What is sent: the files are removed from the source only when the user chose it and may
        keepSource: function () {
            return !(this.deleteSource && this.mayDeleteSource);
        },

        // Once part of the files went, the choice is kept: the rest follows the same rule
        deleteSourceLocked: function () {
            return this.isTransferring || this.sent.length > 0;
        },

        mode: function () {
            return transferModeOf(this.keepSource);
        },

        // What is sent: an item inside another selected folder goes with that folder
        toSend: function () {
            return outermostItems(/** @type {{ entry: { path: string } }[]} */ (this.files), f => f.entry.path);
        },

        // Every item lands in one folder under its own name: two with one name would replace each other
        sameNameError: function () {
            const groups = sameNameGroups(this.toSend, f => f.entry.path);
            return groups.length ? sameNameMessage(groups) : null;
        },

        sourceInfo: function () {
            if (this.toSend.length === 1) {
                return `${this.sourceOrg}/${this.sourceDs}/${this.toSend[0].entry.path}`;
            } else {
                return `${this.toSend.length} items from ${this.sourceOrg}/${this.sourceDs}`;
            }
        },

        datasetOptions: function () {
            return this.datasets.map(ds => ({
                label: ds.name || ds.slug,
                value: ds.slug,
                disabled: this.isCurrentDataset(ds.slug)
            }));
        },

        // The chosen destination dataset, whose folders the picker browses
        destDataset: function () {
            return this.destOrg && this.destDs ? reg.Organization(this.destOrg).Dataset(this.destDs) : null;
        },

        canTransfer: function () {
            return !this.isTransferring && this.destOrg && this.destDs && !this.sameNameError;
        },

        hasError: function () {
            return !!this.errorMessage;
        }
    },

    // The destination starts in the current organization: its datasets load with the list of
    // organizations, and it is dropped if the user may not write it
    mounted: async function () {
        this.destOrg = this.sourceOrg;
        const datasets = this.loadDatasets(this.sourceOrg);
        this.loadSourcePermissions();
        try {
            // Load organizations - getOrganizations returns Organization instances
            const orgInstances = await reg.orgs.getOrganizations();
            // Extract the org data from each Organization instance. Only the organizations the user may write
            // are destinations: the list also holds the Public ones they can only read
            this.organizations = orgInstances
                .map(orgInstance => orgInstance.org)
                .filter(org => can('dataset.create', org.permissions));
            if (this.destOrg === this.sourceOrg && !this.organizations.some(org => org.slug === this.sourceOrg)) {
                this.destOrg = null;
                this.destDs = null;
                this.datasets = [];
            }
        } catch (e) {
            console.error("Error loading organizations:", e);
            this.errorMessage = "Failed to load organizations: " + e.message;
        }
        await datasets;
    },

    methods: {
        // Without the answer the files are copied and stay: Delete source is not offered
        async loadSourcePermissions() {
            try {
                this.sourcePermissions = await sourcePermissionsOf(this.sourceDataset);
            } catch (e) {
                console.warn("Could not read the permissions of the source dataset:", e);
            }
        },

        async onOrgChange() {
            this.destDs = null;
            this.datasets = [];
            if (this.destOrg) {
                await this.loadDatasets(this.destOrg);
            }
        },

        isCurrentDataset(dsSlug) {
            // Disable the current dataset if we're in the same organization
            return this.destOrg === this.sourceOrg && dsSlug === this.sourceDs;
        },

        async loadDatasets(orgSlug) {
            try {
                const org = reg.Organization(orgSlug);
                const datasetsRaw = await org.datasets();
                // Another organization was chosen meanwhile
                if (this.destOrg !== orgSlug) return;

                // Map datasets to extract the display name from properties.meta.name.data or use slug
                this.datasets = datasetsRaw.map(ds => ({
                    slug: ds.slug,
                    name: ds.properties?.meta?.name?.data || ds.slug
                }));
            } catch (e) {
                console.error("Error loading datasets:", e);
                this.errorMessage = "Failed to load datasets: " + e.message;
            }
        },

        async transfer() {
            if (!this.canTransfer) return;

            this.isTransferring = true;
            this.progress = Math.round((this.sent.length / this.toSend.length) * 100);
            this.transferredCount = this.sent.length;
            this.errorMessage = null;

            const sourceDataset = this.sourceDataset;
            const keepSource = this.keepSource;
            const mode = this.mode;
            /** @type {{ entry: { path: string } } | null} */
            let current = null;

            try {
                // A retry after a partial failure sends only what is still to go: the files that moved are gone
                // from the source (and the ones that were copied are already there)
                for (const file of this.toSend.filter(f => !this.sent.includes(f))) {
                    const sourcePath = file.entry.path;
                    current = file;

                    this.statusMessage = `${mode.working} ${sourcePath}...`;

                    await sourceDataset.transferObj(
                        sourcePath,
                        this.destOrg,
                        this.destDs,
                        this.destPathOf(sourcePath),
                        this.overwrite,
                        keepSource
                    );

                    this.sent.push(file);
                    this.transferredCount = this.sent.length;
                    this.progress = Math.round((this.transferredCount / this.toSend.length) * 100);
                }

                this.statusMessage = mode.summary;

                // Close dialog after a short delay
                this.later(() => this.$emit('close', 'transferred', this.sent, keepSource), 1500);

            } catch (e) {
                console.error(`${mode.failed}:`, e);
                // A file that is gone from its folder moved or was deleted after the list loaded (a second tab, another
                // user): the page says so and shows the folder as it is; the raw answer of the server would not help.
                // The dialog stays busy while the folder is read, so neither a second copy nor Close can start before
                // the check has decided
                if (current && isNotFound(e) && await sourceEntryIsGone(sourceDataset, current.entry.path)) {
                    this.$emit('close', 'stale', this.sent, keepSource);
                    return;
                }
                this.isTransferring = false;
                this.errorMessage = `${mode.failed}: ${e.message}`;
                this.statusMessage = mode.failed;
            }
        },

        // The server takes the destination as the full path the entry gets, so the chosen folder is joined with the
        // name of the source; no folder leaves the choice to the server (the name, in the root)
        destPathOf(sourcePath) {
            const folder = (this.destPath || '').trim();
            return folder ? destFor({ path: sourcePath }, { basePath: folder }) : '';
        },

        // FolderPicker: { path, entry }, or null when cancelled
        onFolderPicked(result) {
            this.folderPickerOpen = false;
            if (result) this.destPath = result.path || '';
        },

        close: function (buttonId) {
            if (this.isTransferring) return; // Prevent closing during transfer
            // What moved before a failure is reported too: the source list must not keep it
            this.$emit('close', this.sent.length ? 'transferred' : buttonId, this.sent, this.keepSource);
        }
    }
}
</script>

<style scoped>
.transfer-dialog {
    min-width: min(31.25rem, var(--window-content-width, 100%));
}

.dest-path-row {
    display: flex;
    align-items: stretch;
    gap: 0.5rem;
}

.dest-path-row :deep(.p-inputtext) {
    flex: 1 1 auto;
}

.help-text {
    color: var(--ddb-text-muted);
    font-style: italic;
    display: block;
    margin-top: 0.25rem;
}

.progress-section {
    margin-top: 1rem;
    margin-bottom: 1rem;
}

.progress-label {
    margin-top: var(--ddb-spacing-xs);
    font-size: var(--ddb-font-size-base);
    color: var(--ddb-text-secondary);
}
</style>
