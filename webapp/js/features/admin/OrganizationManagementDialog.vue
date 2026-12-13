<template>
    <Window id="organizationManagementDialog" title="Organization Management" modal max-width="80%" fixed-size close-button cancel-label="Close" @close="$emit('close')">
        <LoadingSpinner v-if="loading" />

        <div v-else class="dialog">
            <Message v-model="error" />

            <Tabs :value="activeTab" @update:value="val => activeTab = val">
                <TabList>
                    <Tab value="list"><i class="fa-solid fa-list" aria-hidden="true" /><span class="tab-label">Organizations List</span></Tab>
                    <Tab value="create"><i class="fa-solid fa-plus" aria-hidden="true" /><span class="tab-label">Create Organization</span></Tab>
                </TabList>
                <TabPanels>
                    <TabPanel value="list">
                        <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                            <div style="flex: 1 1 12rem; max-width: 18.75rem;">
                                <SearchField ref="searchField" v-model="searchQuery" label="Search organizations" />
                            </div>
                            <Button severity="secondary" icon="fa-solid fa-arrows-rotate" label="Refresh" @click="loadOrganizations" />
                        </div>

                        <!-- The list scrolls inside the dialog under its header: fifty organizations do not push the dialog off the screen -->
                        <div v-if="filteredOrganizations.length > 0" class="org-table-scroll">
                            <table class="ui celled table stacked-table">
                                <thead>
                                    <tr>
                                        <th>Name</th>
                                        <th>Slug</th>
                                        <th :class="stackedFrom('sm')">Description</th>
                                        <th>Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr v-for="org in filteredOrganizations" :key="org.slug">
                                        <td><strong>{{ org.name || org.slug }}</strong></td>
                                        <td v-bind="stackedCell('Slug')" class="cell-slug">
                                            <code><template v-for="(part, i) in breakAfterHyphens(org.slug)" :key="i"><wbr v-if="i > 0">{{ part }}</template></code>
                                        </td>
                                        <td v-bind="stackedCell('Description', 'sm')">{{ org.description || '-' }}</td>
                                        <td class="cell-actions">
                                            <ActionButton severity="danger" size="small" label="Delete Organization"
                                                          :disabled="!!organizationDeleteBlockReason(org) || deleting === org.slug"
                                                          :disabled-reason="organizationDeleteBlockReason(org) ?? ''"
                                                          :loading="deleting === org.slug"
                                                          @click="confirmDeleteOrganization(org)">
                                                <i class="fa-solid fa-trash" aria-hidden="true" />
                                                <span class="p-button-label">Delete</span>
                                            </ActionButton>
                                        </td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>

                        <EmptyState v-else title="No organizations available" items="organizations" :query="searchQuery" @clear="searchQuery = ''; $refs.searchField?.focus()" />
                    </TabPanel>
                    <TabPanel value="create">
                        <form :class="{ error: !!createError }" @submit.prevent>
                            <div class="mb-3">
                                <label for="organization-management-dialog-organization-name" class="d-block mb-1 fw-semibold">Organization Name <span class="text-danger">*</span></label>
                                <InputText id="organization-management-dialog-organization-name" ref="txtOrgName" v-model="newOrgName" placeholder="Enter organization name"
                                           class="w-100" @keydown="clearCreateError()" @keyup.enter="createOrganization()" />
                                <small>Organization names should be descriptive and will be converted to a valid slug</small>
                            </div>

                            <div class="mb-3">
                                <label for="organization-management-dialog-organization-slug" class="d-block mb-1 fw-semibold">Organization Slug</label>
                                <InputText id="organization-management-dialog-organization-slug" :model-value="suggestedSlug" :placeholder="suggestedSlug" readonly class="w-100" />
                                <small>This is automatically generated from the name and cannot be changed later</small>
                            </div>

                            <div class="mb-3">
                                <label for="organization-management-dialog-description" class="d-block mb-1 fw-semibold">Description (Optional)</label>
                                <Textarea id="organization-management-dialog-description" v-model="newOrgDescription" placeholder="Brief description of the organization" rows="3" auto-resize class="w-100" />
                            </div>

                            <div v-if="createError" class="mb-3">
                                <PrimeMessage severity="error" :closable="false">
                                    {{ createError }}
                                </PrimeMessage>
                            </div>

                            <div class="mb-3">
                                <Button :disabled="creating || !newOrgName.trim()" :loading="creating"
                                        severity="primary" icon="fa-solid fa-plus" label="Create Organization" @click="createOrganization()" />
                            </div>
                        </form>
                    </TabPanel>
                </TabPanels>
            </Tabs>

        </div>

        <!-- Delete Organization Confirmation Dialog: the slug is typed to confirm -->
        <ConfirmDialog v-if="showDeleteDialog"
                       v-bind="deleteDialog" :busy="!!deleting"
                       @close="handleDeleteDialogClose" />
    </Window>
</template>

<script>
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import Window from '@/components/HubWindow.vue';
import Message from '@/components/HubMessage.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import Button from 'primevue/button';
import ActionButton from '@/components/ActionButton.vue';
import PrimeMessage from 'primevue/message';
import InputText from 'primevue/inputtext';
import Textarea from 'primevue/textarea';
import Tabs from 'primevue/tabs';
import TabList from '@/components/HubTabList.js';
import Tab from 'primevue/tab';
import TabPanels from 'primevue/tabpanels';
import TabPanel from 'primevue/tabpanel';
import reg from '@/libs/api/sharedRegistry';
import { stackedFrom, stackedCell, breakAfterHyphens } from '@/libs/responsiveColumns';
import SearchField from '@/components/SearchField.vue';
import EmptyState from '@/components/EmptyState.vue';
import { countOf } from '@/libs/format';
import { confirmDialogProps, namedItem } from '@/libs/deleteConfirmation';
import { organizationDeleteBlockReason } from '@/libs/deleteBlockReason';
import { slugProblem, suggestSlug } from '@/libs/slug';
import { latinNameProblem, displayNameLengthProblem } from '@/libs/nameRules';

export default {
    components: {
        LoadingSpinner,
        Window, Message, ConfirmDialog, Button, ActionButton, PrimeMessage, InputText,
        SearchField, EmptyState, Textarea, Tabs, TabList, Tab, TabPanels, TabPanel
    },
    emits: ['close'],
    setup() {
        return { stackedFrom, stackedCell, breakAfterHyphens, organizationDeleteBlockReason };
    },

    data: function () {
        return {
            loading: true,
            error: "",
            activeTab: "list",
            organizations: [],
            searchQuery: "",
            deleting: null,
            showDeleteDialog: false,
            orgToDelete: null,

            // Create form
            newOrgName: "",
            newOrgDescription: "",
            creating: false,
            createError: ""
        };
    },

    computed: {
        filteredOrganizations: function() {
            let filtered = this.organizations;

            if (this.searchQuery) {
                const query = this.searchQuery.toLowerCase();
                filtered = filtered.filter(org => {
                    const name = (org.name || '').toLowerCase();
                    const slug = (org.slug || '').toLowerCase();
                    const description = (org.description || '').toLowerCase();
                    return name.includes(query) || slug.includes(query) || description.includes(query);
                });
            }

            return filtered;
        },

        // The shared delete wording: name and slug, its datasets when known, the slug typed
        deleteDialog() {
            const org = this.orgToDelete;
            if (!org) return { message: '' };
            return confirmDialogProps({
                kind: 'organization',
                items: [namedItem(org.name, org.slug)],
                lost: Number.isFinite(org.datasetCount) ? [`${countOf(org.datasetCount, 'dataset')} and their files`] : [],
                typed: org.slug,
                warning: 'All the datasets owned by this organization will be deleted too.'
            });
        },

        // The slug of the name by the generator every form uses (accents dropped, the Registry's own rule)
        suggestedSlug: function() {
            return suggestSlug(this.newOrgName);
        }
    },

    mounted: async function () {
        await this.loadOrganizations();
    },

    methods: {
        async loadOrganizations() {
            try {
                this.loading = true;
                const orgInstances = await reg.orgs.getOrganizations();
                // Extract org data from Organization instances
                this.organizations = orgInstances.map(instance => instance.org);
            } catch (e) {
                this.error = e.message;
            }
            this.loading = false;
        },


        confirmDeleteOrganization: function(org) {
            const blocked = organizationDeleteBlockReason(org);
            if (blocked) {
                this.error = `${blocked}.`;
                return;
            }
            this.orgToDelete = org;
            this.showDeleteDialog = true;
        },

        async handleDeleteDialogClose(action) {
            if (action === 'confirm') {
                await this.deleteOrganization();
            } else {
                this.showDeleteDialog = false;
                this.orgToDelete = null;
            }
        },

        async deleteOrganization() {
            if (!this.orgToDelete || this.deleting) return;

            try {
                this.deleting = this.orgToDelete.slug;

                await reg.orgs.deleteOrganization(this.orgToDelete.slug);

                // Remove organization from list
                this.organizations = this.organizations.filter(org => org.slug !== this.orgToDelete.slug);

                this.$notify.success(`Organization "${this.orgToDelete.name || this.orgToDelete.slug}" deleted successfully`, { summary: 'Organization Deleted' });

                // Close dialog and reset state
                this.showDeleteDialog = false;
                this.orgToDelete = null;
                this.deleting = null;

            } catch (e) {
                // The question is closed, so the error shows in this window and not behind the question; it is shown
                // once, here, with no toast
                this.showDeleteDialog = false;
                this.orgToDelete = null;
                this.deleting = null;
                const prefix = 'Failed to delete organization';
                this.error = e?.message ? (e.message.startsWith(prefix) ? e.message : `${prefix}: ${e.message}`) : prefix;
            }
        },

        async createOrganization() {
            if (!this.newOrgName.trim()) return;

            const slug = this.suggestedSlug;
            const problem = displayNameLengthProblem(this.newOrgName)
                || latinNameProblem(this.newOrgName, { withSlugField: false })
                || slugProblem(slug, {
                    kind: 'Organization',
                    forbidden: this.organizations.map(org => org.slug),
                    taken: 'An organization with this slug already exists'
                });
            if (problem) {
                this.createError = problem;
                return;
            }

            this.creating = true;
            this.createError = "";

            try {
                const newOrg = await reg.orgs.createOrganization({
                    name: this.newOrgName.trim(),
                    slug: slug,
                    description: this.newOrgDescription.trim() || undefined
                });

                // Add to organizations list
                this.organizations.push(newOrg);

                this.$notify.success(`Organization "${this.newOrgName}" created successfully`, { summary: 'Organization Created' });

                // Reset form
                this.resetCreateForm();

                // Switch to list tab
                this.activeTab = "list";

            } catch (e) {
                this.$notify.error('Failed to create organization: ' + (e.message || 'Unknown error'));
                this.createError = e.message || 'Failed to create organization';
            }
            this.creating = false;
        },

        resetCreateForm: function() {
            this.newOrgName = "";
            this.newOrgDescription = "";
            this.createError = "";
        },

        clearCreateError: function() {
            this.createError = "";
        }
    }
}
</script>

<style scoped>
.dialog {
    min-width: min(25rem, var(--window-content-width, 100%));
    padding: 0.25rem;
}

/* A fixed area under a sticky header: the list scrolls here, not the dialog */
.org-table-scroll {
    max-height: min(24rem, 50vh);
    overflow: auto;
}

.org-table-scroll .ui.table {
    margin: 0;
}

.org-table-scroll :deep(th) {
    position: sticky;
    top: 0;
    z-index: 1;
}

@media only screen and (max-width: 575.98px) {
    /* The cards have no header to stay under */
    .org-table-scroll :deep(th) {
        position: static;
    }
}

code {
    background-color: var(--ddb-bg-subtle);
    padding: var(--ddb-spacing-xs) var(--ddb-spacing-xs);
    border-radius: var(--ddb-radius-sm);
    font-family: monospace;
}
</style>
