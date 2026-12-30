<template>
    <Window id="settings" title="Dataset Settings" modal size-class="dialog-lg" fixed-position close-modal-on-click
            :busy="saving" :confirm-disabled="!dirty" @confirm="save" @close="requestClose">
        <Message v-model="error" />

        <LoadingSpinner v-if="loading" />
        <div v-else class="settings-body">
            <section v-if="canWrite" class="settings-group" aria-labelledby="settings-general">
                <h3 id="settings-general" class="settings-group-title">General</h3>

                <!-- The display name only: the URL does not change with it -->
                <div class="settings-field">
                    <label for="settings-name" class="settings-label"><i class="fa-solid fa-signature" aria-hidden="true" />Name</label>
                    <div class="settings-control">
                        <InputText id="settings-name" v-model="name" :maxlength="nameMaxLength" autocomplete="off"
                                   placeholder="Dataset name" :invalid="!!nameError" :aria-invalid="nameError ? 'true' : undefined"
                                   :aria-describedby="nameError ? 'settings-name-error' : 'settings-name-hint'"
                                   :disabled="saving" fluid @input="nameError = ''" />
                        <FieldError id="settings-name-error" :message="nameError" />
                        <small id="settings-name-hint" class="field-hint">Shown on the dataset page and in the lists. The URL stays as it is.</small>
                    </div>
                </div>

                <div class="settings-field">
                    <label for="settings-slug" class="settings-label"><i class="fa-solid fa-link" aria-hidden="true" />URL slug</label>
                    <div class="settings-control">
                        <InputText id="settings-slug" v-model="slug" v-slug-input autocomplete="off" spellcheck="false"
                                   :invalid="!!slugError" :aria-invalid="slugError ? 'true' : undefined"
                                   :aria-describedby="slugError ? 'settings-slug-error settings-slug-hint' : 'settings-slug-hint'"
                                   :disabled="saving" fluid @input="slugError = ''" />
                        <FieldError id="settings-slug-error" :message="slugError" />
                        <small id="settings-slug-hint" class="field-hint">The dataset is at /r/{{ dataset.org }}/{{ slug.trim() || '…' }}. A slug: {{ slugRuleText }}</small>
                        <!-- A new slug breaks the links that exist: said before it is saved, and asked again on Save -->
                        <MessageBox v-if="slugChanged" severity="warn" class="slug-warning">
                            {{ slugChangeWarning }}
                        </MessageBox>
                    </div>
                </div>

                <div class="settings-field">
                    <label for="settings-tagline" class="settings-label"><i class="fa-solid fa-tag" aria-hidden="true" />Tagline</label>
                    <div class="settings-control">
                        <InputText id="settings-tagline" v-model="tagline" :maxlength="taglineMaxLength"
                                   placeholder="A short description" aria-describedby="settings-tagline-count"
                                   :disabled="saving" fluid />
                        <small id="settings-tagline-count" class="char-count">{{ tagline ? tagline.length : 0 }}/{{ taglineMaxLength }}</small>
                    </div>
                </div>
            </section>

            <section class="settings-group" aria-labelledby="settings-sharing">
                <h3 id="settings-sharing" class="settings-group-title">Sharing</h3>

                <div class="settings-field">
                    <label id="settings-visibility-label" for="settings-visibility" class="settings-label">
                        <i class="fa-solid" :class="noAuthRequired ? 'fa-unlock' : 'fa-lock'" aria-hidden="true" />Visibility
                    </label>
                    <div class="settings-control">
                        <Select v-model="visibility" input-id="settings-visibility" aria-labelledby="settings-visibility-label"
                                aria-describedby="settings-visibility-hint" :options="visibilityOptions" option-label="label"
                                option-value="value" :disabled="!canWrite || saving" class="settings-select" />
                        <small id="settings-visibility-hint" class="field-hint">{{ visibilityHint }}</small>
                    </div>
                </div>

                <div v-if="canWrite" class="settings-field">
                    <span class="settings-label"><i class="fa-solid fa-share-nodes" aria-hidden="true" />Share links</span>
                    <div class="settings-control">
                        <!-- The window opens over this one, whose changes stay as they are -->
                        <Button severity="secondary" icon="fa-solid fa-link" label="Manage share links" class="settings-select"
                                aria-describedby="settings-links-hint" :disabled="saving" @click="$emit('shareLinks')" />
                        <small id="settings-links-hint" class="field-hint">Links for clients without an account, with a password and an end date.</small>
                    </div>
                </div>

                <div class="settings-field">
                    <label id="settings-license-label" for="settings-license" class="settings-label">
                        <i class="fa-solid fa-scale-balanced" aria-hidden="true" />License
                    </label>
                    <div class="settings-control">
                        <Select v-model="license" input-id="settings-license" aria-labelledby="settings-license-label"
                                :options="licenseOptions" option-label="label" option-value="value" :disabled="!canWrite || saving"
                                class="settings-select" :title="licenseInfo.name" />
                        <small v-if="licenseInfo.url" class="field-hint">
                            <a :href="licenseInfo.url" target="_blank" rel="noopener">Read the license</a>
                        </small>
                    </div>
                </div>
            </section>

            <!-- Files of the dataset: these buttons write or delete them at once, Save is not needed -->
            <section v-if="canWrite" class="settings-group" aria-labelledby="settings-files" aria-describedby="settings-files-hint">
                <h3 id="settings-files" class="settings-group-title">Files</h3>
                <p id="settings-files-hint" class="settings-group-hint">These buttons change the files of the dataset right away.</p>

                <div class="settings-field">
                    <span id="settings-thumbnail-label" class="settings-label"><i class="fa-solid fa-image" aria-hidden="true" />Thumbnail</span>
                    <div class="settings-control">
                        <DatasetCoverField v-model="coverChange" :dataset="dataset" :current-url="coverUrl" :busy="coverSaving" :permissions="permissions"
                                           labelledby="settings-thumbnail-label" />
                    </div>
                </div>

                <div class="settings-field">
                    <span class="settings-label"><i class="fa-solid fa-book" aria-hidden="true" />Readme</span>
                    <div class="settings-control">
                        <template v-if="readme == null">
                            <Button severity="secondary" icon="fa-solid fa-plus" label="Add Readme" @click="addDocument('README.md')" />
                            <small class="field-hint">Creates README.md at the root of the dataset, a file to describe it.</small>
                        </template>
                        <template v-else>
                            <span class="settings-value">{{ readme }}</span>
                            <div class="readme-actions">
                                <Button severity="secondary" icon="fa-solid fa-book-open" label="Open" @click="leaveFor('openReadme', readme)" />
                                <Button severity="secondary" icon="fa-solid fa-pen-to-square" label="Edit" @click="leaveFor('editReadme', readme)" />
                            </div>
                        </template>
                    </div>
                </div>
            </section>

            <section v-if="canWrite" class="settings-group" aria-labelledby="settings-maintenance">
                <h3 id="settings-maintenance" class="settings-group-title">Maintenance</h3>

                <div class="settings-field">
                    <span class="settings-label"><i :class="RESCAN_ICON" aria-hidden="true" />Rescan</span>
                    <div class="settings-control">
                        <Button severity="secondary" :icon="RESCAN_ICON" label="Rescan Dataset"
                                aria-describedby="settings-rescan-hint" @click="leaveFor('rescanRequested')" />
                        <small id="settings-rescan-hint" class="field-hint">
                            Reads the metadata of every file again (GPS position, timestamps, thumbnails).
                            Use it after a DroneDB upgrade or when file metadata looks wrong.
                        </small>
                    </div>
                </div>
            </section>
        </div>

        <template #footer>
            <template v-if="canWrite">
                <span v-if="dirty" class="unsaved-note me-auto" role="status">Unsaved changes</span>
                <Button label="Cancel" severity="secondary" data-cancel :disabled="saving" @click="requestClose" />
                <Button label="Save" icon="fa-solid fa-floppy-disk" data-confirm :disabled="!dirty || saving" :loading="saving"
                        @click="save" />
            </template>
            <Button v-else label="Close" severity="secondary" data-cancel @click="$emit('close', 'close')" />
        </template>
    </Window>
</template>

<script>
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import Message from '@/components/HubMessage.vue';
import { Licenses } from '@/libs/licenses';
import Window from '@/components/HubWindow.vue';
import Button from 'primevue/button';
import Select from 'primevue/select';
import InputText from 'primevue/inputtext';
import MessageBox from '@/components/MessageBox.vue';
import FieldError from '@/components/FieldError.vue';
import DatasetCoverField from '@/components/DatasetCoverField.vue';
import ddb from 'ddb';
import { TAGLINE_MAX_LENGTH } from '@/libs/constants';
import { VISIBILITY_OPTIONS, DEFAULT_VISIBILITY, visibilityDescription } from '@/libs/visibility';
import { datasetThumbnailUrl } from '@/libs/optionalFile';
import { applyCoverChange } from '@/libs/datasetCover';
import { slugProblem, slugDescription, vSlugInput } from '@/libs/slug';
import { displayNameLimits, displayNameLengthProblem } from '@/libs/nameRules';
import { RESCAN_ICON } from '@/libs/glyphs';
import { datasetUrl } from '@/libs/dataset/datasetLinks';
import { can } from '@/libs/datasetPermissions';

/**
 * The settings Save writes, in this order: the slug is last because a new slug takes the page to the new address.
 * `write` sends the value; `what` names the setting in an error that has no field of its own.
 */
const SETTINGS = [
    { key: 'name', write: (ds, v) => ds.metaSet('name', v) },
    { key: 'tagline', what: 'tagline', write: (ds, v) => (v ? ds.metaSet('tagline', v) : ds.metaUnset('tagline')) },
    { key: 'license', what: 'license', write: (ds, v) => ds.metaSet('license', v) },
    { key: 'visibility', what: 'visibility', write: (ds, v) => ds.setVisibility(v) },
    { key: 'slug', write: (ds, v) => ds.rename(v) }
];

export default {
    // ASCII capitals typed in a slug field become lowercase
    directives: { slugInput: vSlugInput },
    components: {
        LoadingSpinner,
        Message, Window, Button, Select, InputText, MessageBox, FieldError, DatasetCoverField
    },
    props: {
        dataset: {
            required: true,
            type: Object
        },
        // The permissions of the dataset (the page's): the settings change for somebody who may edit the dataset
        permissions: {
            type: Object,
            default: null
        },
        // Asked on Save when the URL slug changed, with the old and the new slug: resolves to false when the user does not
        // agree, and nothing is saved then
        confirmSlugChange: {
            type: Function,
            default: null
        },
        // Asked on Save when the visibility changed, with the dataset's name and the old and the new visibility (every change
        // asks, as in the header): resolves to false when the user does not agree, and nothing is saved then
        confirmVisibilityChange: {
            type: Function,
            default: null
        },
        // Asked before the window closes (or opens something else) with changes that are not saved: resolves to true to
        // discard them
        confirmDiscard: {
            type: Function,
            default: null
        }
    },
    // close: the window closes ('saved' after a Save); changed: a setting was saved (the page reads the dataset again);
    // slugRenamed: the URL changed, the page goes to it; openReadme / editReadme: the README opens in its viewer / in the
    // editor; fileSaved / filesRemoved: files of the dataset were written / deleted (the thumbnail), the file list shows it;
    // shareLinks: the share links of the dataset are asked for
    emits: ['close', 'shareLinks', 'rescanRequested', 'addMarkdown', 'openReadme', 'editReadme', 'changed', 'slugRenamed', 'fileSaved', 'filesRemoved'],
    data: function () {
        return {
            taglineMaxLength: TAGLINE_MAX_LENGTH,
            error: "",
            loading: true,
            saving: false,
            // Save waits for the answer to its questions
            asking: false,
            readme: null,
            // The fields: a draft until Save
            name: "",
            slug: this.dataset.ds,
            tagline: "",
            license: "proprietary",
            visibility: DEFAULT_VISIBILITY,
            // The settings as the dataset has them (normalised as `draft`): a field that differs is a change
            saved: null,
            nameError: "",
            nameMaxLength: displayNameLimits().max,
            slugError: "",
            // The cover the dataset has (null: none), and the change the user chose, applied at once (a file button)
            coverUrl: null,
            coverChange: null,
            coverSaving: false,
            Licenses,
            RESCAN_ICON,
            visibilityOptions: VISIBILITY_OPTIONS
        }
    },
    computed: {
        canWrite: function () {
            return can('dataset.edit', this.permissions);
        },
        noAuthRequired: function () {
            return [ddb.Visibility.PUBLIC, ddb.Visibility.UNLISTED].indexOf(this.visibility) !== -1;
        },
        // What the chosen visibility means, in the words of the header's visibility menu
        visibilityHint: function () {
            return visibilityDescription(parseInt(this.visibility));
        },
        // The fields as Save sends them
        draft: function () {
            return {
                name: this.name.trim(),
                slug: this.slug.trim(),
                tagline: (this.tagline || '').trim(),
                license: this.license,
                visibility: parseInt(this.visibility)
            };
        },
        // The settings that differ from the dataset, in the order Save writes them
        changes: function () {
            if (!this.saved || !this.canWrite) return [];
            return SETTINGS.filter(s => this.draft[s.key] !== this.saved[s.key]);
        },
        dirty: function () {
            return this.changes.length > 0;
        },
        slugChanged: function () {
            return this.slug.trim() !== this.dataset.ds;
        },
        slugRuleText: function () {
            return slugDescription();
        },
        slugChangeWarning: function () {
            return `Links to ${datasetUrl({ org: this.dataset.org, ds: this.dataset.ds })} will stop working`;
        },
        licenseInfo: function () {
            return this.Licenses[this.license] ?? { name: this.license, url: null };
        },
        licenseOptions: function () {
            return Object.entries(this.Licenses).map(([k, v]) => ({
                value: k,
                label: v.name
            }));
        }
    },
    watch: {
        coverChange: function (change) {
            this.applyCover(change);
        }
    },
    mounted: async function () {
        try {
            const info = await this.dataset.info();
            const properties = info[0].properties;

            this.readme = (typeof properties.readme !== 'undefined') ? properties.readme : null;
            this.license = properties?.meta?.license?.data ?? 'proprietary';
            this.visibility = properties?.meta?.visibility?.data ?? DEFAULT_VISIBILITY;
            this.tagline = properties?.meta?.tagline?.data ?? '';
            // Without a name the dataset shows its slug
            this.name = properties?.meta?.name?.data ?? '';
            this.saved = { ...this.draft };

            // The existing dataset thumbnail, asked for only when the dataset has one (its entry says so): a request for
            // a cover that is not there logs a 404 in the console
            this.coverUrl = datasetThumbnailUrl(this.dataset, properties, 256, Date.now());

        } catch (e) {
            this.error = e.message;
        }

        this.loading = false;
    },
    methods: {
        /** The field problems of the changes, at their fields: true when there is none. */
        validate: function () {
            const changed = new Set(this.changes.map(s => s.key));
            // A name is never empty: the dataset would show its slug in its place
            this.nameError = !changed.has('name') ? ''
                : this.draft.name === '' ? 'Enter a name' : (displayNameLengthProblem(this.draft.name) || '');
            this.slugError = changed.has('slug') ? (slugProblem(this.draft.slug, { kind: 'Dataset' }) || '') : '';
            return !this.nameError && !this.slugError;
        },
        /**
         * Writes the settings that changed, the slug last. Nothing is sent while a field has a problem or when the user
         * does not agree to a new visibility or a new URL. A setting that fails stops the save: the window stays open with the error, and the
         * settings written before it are no longer changes. All saved: the window closes, or the page goes to the new URL.
         */
        save: async function () {
            if (!this.dirty || this.saving || this.asking) return;
            this.error = '';
            if (!this.validate()) return;
            const changes = this.changes;
            const draft = { ...this.draft };
            const renames = changes.some(s => s.key === 'slug');
            const revisibles = changes.some(s => s.key === 'visibility');
            this.asking = true;
            const agreed = (!(revisibles && this.confirmVisibilityChange)
                    || await this.confirmVisibilityChange(draft.name || this.dataset.ds, this.saved.visibility, draft.visibility))
                && (!(renames && this.confirmSlugChange) || await this.confirmSlugChange(this.dataset.ds, draft.slug));
            this.asking = false;
            if (!agreed) return;

            this.saving = true;
            let written = 0;
            let renamed = null;
            try {
                for (const setting of changes) {
                    const result = await setting.write(this.dataset, draft[setting.key]);
                    if (setting.key === 'slug') renamed = result?.slug || draft.slug;
                    this.saved = { ...this.saved, [setting.key]: draft[setting.key] };
                    written++;
                }
            } catch (e) {
                const failed = changes[written];
                // The Registry's words, at the field when it has one
                if (failed.key === 'name') this.nameError = e.message;
                else if (failed.key === 'slug') this.slugError = e.message;
                else this.error = `Could not save the ${failed.what}: ${e.message}`;
            }
            if (written) this.$emit('changed');
            if (written < changes.length) {
                this.saving = false;
                return;
            }

            // The fields as they were saved (trimmed)
            this.name = draft.name;
            this.tagline = draft.tagline;
            this.slug = draft.slug;
            this.$notify.success('Settings saved', { summary: 'Dataset Settings' });
            // A new URL: the page goes there, and the window stays busy until it does
            if (renamed) this.$emit('slugRenamed', renamed);
            else {
                this.saving = false;
                this.$emit('close', 'saved');
            }
        },
        /** Whether the window can go: no changes, or the user discards them. */
        canLeave: async function () {
            if (!this.dirty) return true;
            return this.confirmDiscard ? !!await this.confirmDiscard() : true;
        },
        /** Cancel, the close button, Escape and a click beside the window. */
        requestClose: async function () {
            if (this.saving) return;
            if (await this.canLeave()) this.$emit('close', 'close');
        },
        /** An action that closes the window to open something else: asked first with changes that are not saved. */
        leaveFor: async function (event, ...args) {
            if (await this.canLeave()) this.$emit(event, ...args);
        },
        /** The cover the user chose, written at once (the Files buttons do not wait for Save). */
        applyCover: async function (change) {
            if (!change || this.coverSaving) return;
            this.coverSaving = true;
            this.error = '';
            try {
                const { written, removed } = await applyCoverChange(this.dataset, change, this.permissions);
                this.coverUrl = written ? this.dataset.datasetThumbUrl(256, Date.now()) : null;
                if (removed.length) this.$emit('filesRemoved', removed);
                if (written) {
                    // The thumbnail is a file of the dataset: the toast names it
                    this.$notify.success(`Saved as ${written} in the dataset root`, { summary: 'Thumbnail Updated' });
                    this.$emit('fileSaved', written);
                } else {
                    this.$notify.success('Thumbnail removed', { summary: 'Thumbnail Removed' });
                }
            } catch (e) {
                this.error = `Could not change the thumbnail: ${e.message}`;
            }
            this.coverSaving = false;
            this.coverChange = null;
        },
        addDocument: async function (document) {
            // The new README opens in the editor and this window closes: its changes are asked about first
            if (!await this.canLeave()) return;

            this.loading = true;

            var entry;

            try {
                switch (document) {
                    case "README.md":
                        entry = await this.dataset.writeObj(document, "\n", { overwrite: true });
                        this.readme = document;
                        break;
                    default:
                        throw new Error("Invalid document: " + document);
                }

                this.$notify.success(`${document} created successfully`, { summary: 'Document Created' });
                this.$emit('addMarkdown', document, entry);
            } catch (e) {
                this.$notify.error('Failed to create document: ' + e.message);
                this.error = e.message;
            }

            this.loading = false;
        }
    }
}
</script>

<style scoped>
.settings-body {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-lg);
}

.settings-group-title {
    margin: 0 0 var(--ddb-spacing-sm);
    padding-bottom: var(--ddb-spacing-xs);
    border-bottom: var(--ddb-border-width) solid var(--ddb-border);
    font-size: var(--ddb-font-size-sm);
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--ddb-text-secondary);
}

/* A label column and a control column; stacked on a phone */
.settings-field {
    display: grid;
    grid-template-columns: 8rem minmax(0, 1fr);
    gap: var(--ddb-spacing-xs) var(--ddb-spacing-md);
    align-items: start;
    padding: var(--ddb-spacing-sm) 0;
}

.settings-label {
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    min-height: 2.5rem;
    font-weight: 600;
    color: var(--ddb-text);
}

.settings-label i {
    flex-shrink: 0;
    width: 1.25em;
    text-align: center;
    color: var(--ddb-text-secondary);
}

.settings-control {
    min-width: 0;
}

.settings-select {
    width: min(18rem, 100%);
}

.settings-value {
    display: flex;
    align-items: center;
    min-height: 2.5rem;
    color: var(--ddb-text-secondary);
}

.readme-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--ddb-spacing-sm);
}

.slug-warning {
    margin: var(--ddb-spacing-sm) 0;
}

.field-hint {
    display: block;
    margin-top: var(--ddb-spacing-xs);
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-sm);
    line-height: 1.4;
}

.unsaved-note {
    align-self: center;
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-sm);
}

.settings-group-hint {
    margin: 0 0 var(--ddb-spacing-xs);
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-sm);
}

@media only screen and (max-width: 575.98px) {
    .settings-field {
        grid-template-columns: minmax(0, 1fr);
    }

    .settings-label {
        min-height: 0;
    }
}
</style>
