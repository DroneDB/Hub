<template>
    <!-- The page scrolls when its header leaves the map, or the list and its pager, less than their least height (fill-column, app.scss) -->
    <div id="organizations" ref="page" class="fill-column">
        <!-- A customer's site: a user of no team of the customer is told where their own data is -->
        <SiteMessage v-if="siteEmpty" title="You have no organization here" icon="fa-solid fa-sitemap">
            Your account is not in a team of {{ site.name }}.<template v-if="mainHost"> Your own data is at {{ mainHost }}.</template>
            <template v-if="mainHost" #action>
                <Button as="a" :href="mainHref" :label="`Open ${mainHost}`" class="site-action" />
            </template>
        </SiteMessage>

        <template v-else>
            <!-- The list and the map take the whole width of the screen -->

            <div v-if="!loadKind" class="org-page-header">
                <div class="org-header-layout">
                    <div class="org-identity">
                        <div class="d-flex align-items-center gap-3">
                            <div class="org-icon-wrapper d-flex align-items-center justify-content-center">
                                <i class="fa-solid fa-sitemap" />
                            </div>
                            <div>
                                <div class="org-title-row">
                                    <h1 class="my-0">Organizations</h1>
                                    <Tag rounded severity="info" icon="fa-solid fa-layer-group">
                                        {{ filteredOrganizations.length }}
                                    </Tag>
                                </div>
                                <p class="org-description mt-1 mb-0">{{ description }}</p>
                            </div>
                        </div>
                    </div>
                    <div v-if="canCreate" class="org-actions">
                        <Button severity="primary" size="small" icon="fa-solid fa-plus" aria-label="Create organization" class="d-inline-flex d-sm-none"
                                :loading="creatingOrganization" :disabled="creatingOrganization" @click.stop="handleNew()" />
                        <Button severity="primary" size="small" icon="fa-solid fa-plus" label="Create Organization" class="d-none d-sm-inline-flex"
                                :loading="creatingOrganization" :disabled="creatingOrganization" @click.stop="handleNew()" />
                    </div>
                </div>
            </div>

            <!-- Which organizations, and how they are shown: the search and the switch filter the list and the map -->
            <ListToolbar v-if="!loadKind" ref="searchField" v-model:search="searchQuery" search-label="Search organizations">
                <template v-if="!site" #start>
                    <div class="d-flex align-items-center gap-2">
                        <ToggleSwitch v-model="showAll" input-id="organizations-show-all" />
                        <label for="organizations-show-all" class="show-all-label">{{ showAllLabel }}</label>
                    </div>
                </template>
                <template #end>
                    <UnlocatedDatasetsButton v-if="view === 'map'" :groups="locationGroups" show-organization />
                    <SortSelect v-if="view === 'list'" v-model:column="sortColumn" v-model:direction="sortDirection" :options="ORG_SORT_OPTIONS"
                                label="Sort organizations by" />
                    <ViewSelect v-model="view" label="Show the organizations as" />
                </template>
            </ListToolbar>

            <!-- The list did not load: sign in (a visitor without a session), or no access; no header, rows or actions -->
            <ResourceState v-if="loadKind" :kind="loadKind" resource="page" />

            <!-- Placeholder rows while the list loads -->
            <div v-else-if="showSkeleton" ref="listArea" class="org-list org-list-skeleton" aria-busy="true">
                <div v-for="i in 4" :key="i" class="org-skeleton-row">
                    <Skeleton shape="circle" size="1.75rem" />
                    <Skeleton width="14rem" height="1.25rem" />
                    <Skeleton width="5rem" height="1.5rem" border-radius="1rem" class="ms-auto" />
                </div>
            </div>

            <!-- The datasets of the filtered organizations on a map -->
            <div v-else-if="view === 'map'" class="org-map-area fill-rest">
                <!-- A reload of the list keeps the map, its zoom and its colours, and shows as loading -->
                <!-- The colours follow all the organizations listed, so a search or the order of the answers does not change them -->
                <DatasetLocationsMap :groups="locationGroups" :organizations="organizationSlugs" :loading="locationsLoading || loading" />
            </div>

            <!-- Data loaded: a table, as the datasets of an organization. The columns take the width of their content and the
                 free width goes to the name, so a row reads in one look on a wide screen; on a phone each row is a card.
                 The table and its pager take the rest of the page (fill-rest); on a phone the cards scroll with the page -->
            <div v-else class="org-list-area fill-rest">
                <div ref="listArea" class="org-list">
                    <EmptyState v-if="paginatedOrganizations.length === 0" title="No organizations found" items="organizations" :query="searchQuery"
                                @clear="searchQuery = ''; $refs.searchField?.focus()">
                        <!-- The default list holds the organizations the user owns or belongs to -->
                        <p v-if="!showAll && !site" data-org-empty-hint>You don't own or belong to any organization yet. Turn on {{ showAllLabel }} to see {{ isAdmin ? 'every organization' : 'the public ones' }}.</p>
                        <p v-else data-org-empty-hint>No organizations yet.</p>
                        <Button v-if="canCreate" severity="primary" size="small" icon="fa-solid fa-plus" label="Create Organization"
                                data-org-empty-create :loading="creatingOrganization" :disabled="creatingOrganization" @click.stop="handleNew()" />
                    </EmptyState>
                    <!-- lazy: the list is sorted by sortOrganizations before it is paged; a header only chooses the sort -->
                    <DataTable v-else :value="paginatedOrganizations" data-key="slug" lazy striped-rows row-hover
                               :class="['org-table', STACKED_TABLE_CLASS]" :row-class="() => 'org-row'"
                               :sort-field="sortColumn" :sort-order="sortDirection === 'desc' ? -1 : 1"
                               @sort="onSort" @row-click="onRowClick">
                        <Column field="name" sortable v-bind="stackedColumn(undefined, undefined, { class: 'org-name-cell' }, sortableHeaderPt(stacked))">
                            <template #header>
                                <i class="fa-solid fa-sitemap" aria-hidden="true" /> Organization
                            </template>
                            <template #body="{ data: org }">
                                <div class="org-name-block">
                                    <!-- The name beside it says it: the logo is for the eye -->
                                    <OrgLogo :org="org" decorative />
                                    <div class="org-name-text">
                                        <!-- The whole cell opens the organization (stretched link), and so does a click on the row -->
                                        <router-link :to="{ name: 'Datasets', params: { org: org.slug } }" class="org-name stretched-link" :title="org.name ? org.name : org.slug">
                                            {{ org.name ? org.name : org.slug }}
                                        </router-link>
                                        <div v-if="org.description" class="org-description-line" :title="org.description">{{ org.description }}</div>
                                    </div>
                                </div>
                            </template>
                        </Column>
                        <Column v-if="!guest && !site" header="Owner" class="col-fit" v-bind="stackedColumn('Owner', 'md', { class: 'org-col-owner' })">
                            <template #body="{ data: org }">{{ org.owner }}</template>
                        </Column>
                        <Column header="Visibility" class="col-fit" v-bind="stackedColumn('Visibility', undefined, { class: 'org-col-visibility' })">
                            <template #body="{ data: org }">
                                <VisibilityTag rounded :visibility="org.isPublic ? Visibility.PUBLIC : Visibility.PRIVATE" />
                            </template>
                        </Column>
                        <!-- Nothing for an organization the server tells no count or date of (the user is not a member) -->
                        <Column field="datasetCount" header="Datasets" sortable class="col-fit"
                                v-bind="stackedColumn('Datasets', undefined, { class: 'org-col-datasets' }, { ...sortableHeaderPt(stacked), ...ALIGN_END })" />
                        <Column field="lastModified" header="Modified" sortable class="col-fit"
                                v-bind="stackedColumn('Modified', 'lg', { class: 'org-col-modified' }, { ...sortableHeaderPt(stacked), ...ALIGN_END })">
                            <template #body="{ data: org }">
                                <span v-if="org.lastModified != null" :title="formatDateTime(org.lastModified)">{{ formatTimeAgo(org.lastModified) }}</span>
                            </template>
                        </Column>
                        <Column field="creationDate" header="Created" sortable class="col-fit"
                                v-bind="stackedColumn('Created', 'xxl', { class: 'org-col-created' }, { ...sortableHeaderPt(stacked), ...ALIGN_END })">
                            <template #body="{ data: org }">
                                <span v-if="org.creationDate != null" :title="formatDateTime(org.creationDate)">{{ formatTimeAgo(org.creationDate) }}</span>
                            </template>
                        </Column>
                        <Column header="Actions" class="col-fit"
                                v-bind="stackedColumn(undefined, undefined, { class: 'org-row-actions' }, { columnHeaderContent: { style: 'display: flex; justify-content: center' } })">
                            <template #body="{ data: org }">
                                <!-- Each action keeps its place on every row, empty where it does not apply, so the buttons line up -->
                                <div class="org-row-buttons">
                                    <RowActionSlot v-if="actionColumns.members" :shown="rowActions.members(org)">
                                        <Button severity="secondary" outlined size="small" icon="fa-solid fa-users"
                                                title="Manage Members" aria-label="Manage members" @click.stop="openMembersDialog(org)" />
                                    </RowActionSlot>
                                    <!-- Every member can look at the report settings; only an administrator edits them (the dialog says which) -->
                                    <RowActionSlot v-if="actionColumns.report" :shown="rowActions.report(org)">
                                        <Button severity="secondary" outlined size="small" icon="fa-solid fa-file-lines"
                                                title="Report settings" aria-label="Report settings" @click.stop="openReportSettings(org)" />
                                    </RowActionSlot>
                                    <!-- The nodes of the organization: its administrators, while the Registry offers stored nodes to them -->
                                    <RowActionSlot v-if="actionColumns.nodes" :shown="rowActions.nodes(org)">
                                        <Button severity="secondary" outlined size="small" icon="fa-solid fa-server"
                                                title="Processing nodes" aria-label="Processing nodes" @click.stop="processingNodesOrg = org" />
                                    </RowActionSlot>
                                    <RowActionSlot v-if="actionColumns.edit" :shown="rowActions.edit(org)">
                                        <Button severity="secondary" outlined size="small" :loading="org.editing"
                                                :disabled="org.editing || org.deleting" icon="fa-solid fa-pencil"
                                                title="Edit" aria-label="Edit organization" @click.stop="handleEdit(org)" />
                                    </RowActionSlot>
                                    <!-- Not solid: the delete of every row would dominate the list -->
                                    <RowActionSlot v-if="actionColumns.delete" :shown="rowActions.delete(org)">
                                        <Button severity="danger" text size="small" :loading="org.deleting"
                                                :disabled="org.deleting || org.editing" icon="fa-solid fa-trash"
                                                title="Delete" aria-label="Delete organization" @click.stop="handleDelete(org)" />
                                    </RowActionSlot>
                                </div>
                            </template>
                        </Column>
                    </DataTable>
                </div>

                <!-- The paginator stays at the bottom of the screen; on a phone it follows the last card (it would cover the cards) -->
                <div v-if="filteredOrganizations.length > 0" class="org-pagination">
                    <!-- On a phone the previous and next links and three page links, so that they stay on one line -->
                    <Paginator :rows="Number(itemsPerPage)" :total-records="filteredOrganizations.length" :page-link-size="stacked ? 3 : 5"
                               :template="stacked ? 'PrevPageLink PageLinks NextPageLink' : undefined"
                               :first="(currentPage - 1) * itemsPerPage" @page="onPageChange">
                        <!-- The size that fits reads "N (fit)": picking it stores no size -->
                        <template #end>
                            <Select :model-value="itemsPerPage" :options="pageSizeChoices" option-label="label" option-value="value"
                                    aria-label="Organizations per page" class="page-size-select"
                                    @update:model-value="size => onPageChange({ page: currentPage - 1, rows: size })" />
                        </template>
                    </Paginator>
                </div>
            </div>
        </template>

        <DialogHost :dialogs="dialogs" />
        <MessageDialog v-if="messageDialogOpen" :message="currentMessage" @close="handleMessageClose" />
        <OrganizationDialog v-if="orgDialogOpen" :mode="orgDialogMode" :model="orgDialogModel"
                            :forbidden-slugs="organizations.map(o => o.slug)" :save="saveOrganization"
                            :can-manage-logo="canManageDialogLogo"
                            @logo-changed="onLogoChanged" @close="handleOrganizationClose" />
        <OrganizationMembersDialog v-if="membersDialogOpen"
                                   :org-slug="selectedOrgForMembers.slug"
                                   :org-name="selectedOrgForMembers.name ?? ''"
                                   :can-manage-members="canManageMembersOf(selectedOrgForMembers)"
                                   @permissions-changed="onMembersPermissionsChanged"
                                   @close="closeMembersDialog" />
        <ReportSettingsDialog v-if="reportSettingsOrg"
                              :org-slug="reportSettingsOrg.slug"
                              :can-edit="canAdministerOrg(reportSettingsOrg)"
                              @close="reportSettingsOrg = null" />
        <ProcessingNodesDialog v-if="processingNodesOrg"
                               :org-slug="processingNodesOrg.slug" :org-name="processingNodesOrg.name || processingNodesOrg.slug"
                               @unavailable="onNodesUnavailable(processingNodesOrg)"
                               @close="processingNodesOrg = null" />

    </div>
</template>

<script>
import EmptyState from '@/components/EmptyState.vue';
import ResourceState from '@/components/ResourceState.vue';
import VisibilityTag from '@/components/VisibilityTag.vue';
import OrgLogo from '@/components/OrgLogo.vue';
import SortSelect from '@/components/SortSelect.vue';
import ViewSelect from '@/components/ViewSelect.vue';
import ListToolbar from '@/components/ListToolbar.vue';
import RowActionSlot from '@/components/RowActionSlot.vue';
import { DatasetLocationsMap } from '@/features/datasets/locationsMap';
import UnlocatedDatasetsButton from '@/features/datasets/UnlocatedDatasetsButton.vue';
import { createLocationFanOut } from '@/libs/locationFanOut';
import { ref, shallowRef } from 'vue';
import DialogHost from '@/components/DialogHost.vue';
import { useDialogs } from '@/composables/useDialogs';
import { useEntityDelete } from '@/composables/useEntityDelete';
import OrganizationDialog from './OrganizationDialog.vue';
import OrganizationMembersDialog from './OrganizationMembersDialog.vue';
import ReportSettingsDialog from './ReportSettingsDialog.vue';
import ProcessingNodesDialog from '@/features/processingNodes/ProcessingNodesDialog.vue';
import MessageDialog from '@/features/dataset/dialogs/MessageDialog.vue';
import { setTitle } from '@/libs/utils';
import { countOf, formatDateTime, formatTimeAgo } from '@/libs/format';
import { actionsOfAnyRow } from '@/libs/rowActions';
import { ADMIN_PERMISSIONS } from '@/libs/datasetPermissions';
import { currentSite, hostOf, mainAddress } from '@/libs/branding/site';
import SiteMessage from '@/components/SiteMessage.vue';
import { ORG_SORT_OPTIONS, mayDeleteOrganization, mayEditOrganization, mayManageMembers, mayManageProcessingNodes, mayOpenReportSettings, organizationRow, sortOrganizations } from '@/libs/organizationList';
import { usePageSize, visibleListHeight, heightOfFirst, averageRowHeight } from '@/composables/usePageSize';
import { useStackedLayout } from '@/composables/useStackedLayout';
import { stackedColumn, sortableHeaderPt, STACKED_TABLE_CLASS } from '@/libs/responsiveColumns';
import { pageAfterResize } from '@/libs/pageSize';
import { getOrgPageSettings, saveOrgPageSettings, followOrgPageSettings, getOrgPagePosition, saveOrgPagePosition } from '@/libs/storageUtils';
import reg from '@/libs/api/sharedRegistry';
import Button from 'primevue/button';
import DataTable from 'primevue/datatable';
import Column from 'primevue/column';
import Tag from 'primevue/tag';
import Skeleton from 'primevue/skeleton';
import ToggleSwitch from 'primevue/toggleswitch';
import Paginator from 'primevue/paginator';
import Select from 'primevue/select';
import { loadErrorKind } from '@/libs/ddb/apiError';
import { Visibility } from 'ddb';

// Typing in the search box asks the server once the user pauses
const SEARCH_DELAY_MS = 300;

// The px of a row before the rows are on the page (a name and a line of description)
const ROW_HEIGHT = 57;

// The header of a column of numbers or dates is at the end, above its values
const ALIGN_END = Object.freeze({ columnHeaderContent: { style: 'display: flex; justify-content: flex-end' } });

/**
 * Organizations - Admin panel for managing platform organizations.
 *
 * Lists all organizations in a paginated DataTable and provides dialogs
 * for creating, editing, and deleting organizations.
 */
export default {
    name: 'OrganizationsPage',
    components: {
        SiteMessage,
        EmptyState,
        ResourceState,
        SortSelect,
        ViewSelect,
        ListToolbar,
        RowActionSlot,
        DatasetLocationsMap,
        UnlocatedDatasetsButton,
        DialogHost,
        MessageDialog,
        OrganizationDialog,
        OrganizationMembersDialog,
        ReportSettingsDialog,
        ProcessingNodesDialog,
        Button,
        DataTable,
        Column,
        Tag,
        VisibilityTag,
        OrgLogo,
        Skeleton,
        ToggleSwitch,
        Paginator,
        Select
    },

    setup() {
        const dialogs = useDialogs();
        // A page holds the rows that fit the height until the user chooses a size, which the preferences keep
        const listArea = ref(null);
        const page = ref(null);
        const sizing = usePageSize({
            height: () => visibleListHeight({
                area: page.value, list: listArea.value,
                reserved: () => heightOfFirst(listArea.value, 'thead', 45) + heightOfFirst(page.value, '.org-pagination', 49)
            }),
            rowHeight: () => averageRowHeight(listArea.value, 'tbody tr', ROW_HEIGHT),
            initial: getOrgPageSettings().itemsPerPage
        });
        return { dialogs, deleteEntity: useEntityDelete(dialogs), ORG_SORT_OPTIONS, Visibility, formatDateTime, formatTimeAgo, locationGroups: shallowRef([]), ...sizing, listArea, page, stackedColumn, sortableHeaderPt, STACKED_TABLE_CLASS, ALIGN_END, stacked: useStackedLayout() };
    },
    data: function () {
        const settings = getOrgPageSettings();
        return {
            error: "",
            // The list did not load: sign in, no access (ResourceState)
            loadError: null,
            organizations: [],
            // The list is being asked; `loaded` once a first answer came
            loading: true,
            loaded: false,
            messageDialogOpen: false,
            currentMessage: null,
            userName: reg.getUsername(),
            isAdmin: false,

            orgDialogModel: null,
            orgDialogMode: null,
            orgDialogOpen: false,
            // An organization is being created: the list (or the map) stays as it is meanwhile
            creatingOrganization: false,

            membersDialogOpen: false,
            selectedOrgForMembers: null,

            // The organization whose report settings are open
            reportSettingsOrg: null,
            // The organization whose processing nodes are open, and those the Registry refused them for (a 403 of the list)
            processingNodesOrg: null,
            nodesRefusedFor: new Set(),

            showAll: !settings.ownedOnly,
            searchQuery: '',
            // The page the user left (getOrgPagePosition) is shown once the size that fits is known, in mounted
            currentPage: 1,

            sortColumn: settings.sortColumn,
            sortDirection: settings.sortDirection,

            // The table or the map of where the datasets of the filtered organizations are
            view: settings.view,
            locationsLoading: false
        }
    },

    computed: {
        // What the switch adds to the user's own organizations: the Public ones, or every one for an administrator
        showAllLabel() {
            return this.isAdmin ? 'Show all' : 'Show public';
        },
        // The Edit dialog shows the logo field to whoever administers the organization it edits
        canManageDialogLogo() {
            if (this.orgDialogMode !== 'edit') return false;
            const row = this.organizations.find(o => o.slug === this.orgDialogModel?.slug);
            return !!row && this.canAdministerOrg(row);
        },
        // The page state of a list that did not load (loadErrorKind), or null
        loadKind: function () {
            return loadErrorKind(this.loadError);
        },
        // The Create action: not on a server with read-only organizations, nor for an account without a plan. On a
        // customer's site it is the customer's: another account would make an organization the site does not have
        canCreate: function () {
            if (this.site && !this.organizations.some(org => org.owner === reg.getUsername())) return false;
            return !HubOptions.readOnlyOrgs && !this.guest;
        },
        // The brand of the customer whose site this is, null on the main address
        site: function () {
            return currentSite();
        },
        siteEmpty: function () {
            return !!this.site && this.loaded && !this.loadKind && this.organizations.length === 0 && reg.isLoggedIn();
        },
        mainHref: function () {
            return mainAddress();
        },
        mainHost: function () {
            return this.mainHref ? hostOf(this.mainHref) : '';
        },
        description: function () {
            if (this.site) return `The organizations of ${this.site.name} that you can open.`;
            return this.guest ? 'These organizations are shared with you.' : 'Organize your datasets into groups and manage team access.';
        },
        // An account without a plan: it owns no organization that is open, it works on those of others
        guest: function () {
            return !!reg.account?.value?.guest;
        },
        // Whether each action of a row, in the order of its buttons, applies to an organization: the rules of
        // libs/organizationList, which the datasets page of an organization follows too
        rowActions() {
            return {
                members: org => mayManageMembers(org),
                report: org => mayOpenReportSettings(org, this.isAdmin),
                nodes: org => mayManageProcessingNodes(org, this.isAdmin) && !this.nodesRefusedFor.has(org.slug),
                edit: org => this.canAdministerOrg(org),
                delete: org => mayDeleteOrganization(org)
            };
        },
        // The actions that some organization of the list has: every row keeps a place for each of them, so the buttons
        // stay where they are when a row lacks one, and from page to page
        actionColumns() {
            return actionsOfAnyRow(this.filteredOrganizations, this.rowActions);
        },
        filteredOrganizations() {
            const query = this.searchQuery.toLowerCase();
            const matching = !query ? this.organizations : this.organizations.filter(org => {
                const name = (org.name || org.slug).toLowerCase();
                const slug = org.slug.toLowerCase();
                const description = (org.description || '').toLowerCase();
                const owner = (org.owner || '').toLowerCase();
                return name.includes(query) || slug.includes(query) || description.includes(query) || owner.includes(query);
            });
            return sortOrganizations(matching, this.sortColumn, this.sortDirection);
        },
        // The rows wait for the list; the map, once shown, stays while the list is asked again
        showSkeleton() {
            return this.loading && (!this.loaded || this.view !== 'map');
        },
        // Rows per page: the size the user chose, else the rows that fit the height
        itemsPerPage() {
            return this.pageSize;
        },
        // The last page of the filtered list at this size
        lastPage() {
            return Math.max(1, Math.ceil(this.filteredOrganizations.length / this.itemsPerPage));
        },
        paginatedOrganizations() {
            const start = (this.currentPage - 1) * this.itemsPerPage;
            return this.filteredOrganizations.slice(start, start + this.itemsPerPage);
        },
        // The filtered organizations whose locations are asked: one known to hold no dataset has
        // nothing to ask for
        locatedOrganizations() {
            return this.filteredOrganizations.filter(org => org.datasetCount !== 0);
        },
        // Every organization listed, filtered or not
        organizationSlugs() {
            return this.organizations.map(org => org.slug);
        },
        // Which organizations are located, whatever their order: a new sort asks for nothing, and
        // an organization whose datasets come or go is asked for or dropped
        locatedKey() {
            return this.locatedOrganizations.map(org => org.slug).sort().join('\n');
        }
    },
    watch: {
        showAll: async function () {
            this.currentPage = 1;
            this.saveSettings();
            await this.fetchOrganizations();
        },
        // Another size: the page that holds the first organization shown
        itemsPerPage: function (size, previous) {
            this.currentPage = pageAfterResize(this.currentPage, previous, size);
        },
        // Only a size the user chose is a preference
        pageChoice: function () {
            this.saveSettings();
        },
        // A page the list no longer has (a position kept at another size, a list that shrank): the last one
        lastPage: function (last) {
            if (this.loaded && this.currentPage > last) this.currentPage = last;
        },
        sortColumn: function () {
            this.currentPage = 1;
            this.saveSettings();
        },
        sortDirection: function () {
            this.currentPage = 1;
            this.saveSettings();
        },
        currentPage: function () {
            this.savePosition();
        },
        searchQuery: function () {
            this.currentPage = 1;
        },
        view: function (view) {
            this.saveSettings();
            // The rows are back on the page: measure them
            if (view === 'list') this.$nextTick(() => this.measurePageSize());
            this.followLocations();
        },
        locatedKey: function () {
            this.followLocations();
        }
    },
    created() {
        // The search the locations were last asked for
        this._locationSearch = '';
        this._locations = createLocationFanOut({
            fetchLocations: (slug, opts) => reg.Organization(slug).datasetLocations(opts),
            onChange: () => this.showLocations()
        });
        // The list settings follow the Preferences page, other tabs and the account; the watchers
        // above do not store them again (saveOrgPageSettings skips the values already stored)
        this._stopFollowingSettings = followOrgPageSettings(settings => {
            this.pageChoice = settings.itemsPerPage;
            this.showAll = !settings.ownedOnly;
            this.sortColumn = settings.sortColumn;
            this.sortDirection = settings.sortDirection;
            this.view = settings.view;
        });
    },
    mounted: async function () {
        setTitle("Organizations");
        await this.fetchOrganizations();
        // The rows are on the page: their height may differ from the one expected, and so the size that fits.
        // The page the user left was counted in the rows of that size: it is shown once the size is known
        await this.$nextTick();
        this.measurePageSize();
        await this.$nextTick();
        const { currentPage, scrollTop } = getOrgPagePosition();
        if (currentPage > 1) this.currentPage = Math.min(currentPage, this.lastPage);
        if (scrollTop) {
            this.$nextTick(() => {
                if (this.listArea) {
                    this.listArea.scrollTop = scrollTop;
                }
            });
        }
    },
    beforeUnmount() {
        this._stopFollowingSettings?.();
        this.stopLocations();
        this.savePosition();
    },
    methods: {

        // A list asked while another is in flight replaces it: the older answer (or error) is
        // dropped whenever it arrives, so the list always matches the filter last chosen.
        // True when this answer became the list (not an error, not superseded).
        async fetchOrganizations() {
            // The number of the last list asked: only its answer is shown
            const request = this._organizationsRequest = (this._organizationsRequest ?? 0) + 1;
            const isLatest = () => request === this._organizationsRequest;
            this.loading = true;
            let listed = false;
            try {
                this.isAdmin = reg.isAdmin();

                // A customer's site lists all of the customer's that the user may open (reg.orgs keeps to the site)
                const tmp = await reg.orgs.getOrganizations(!this.showAll && !this.site);

                if (isLatest()) {
                    this.organizations = tmp.map(item => organizationRow(item.org));
                    this.loadError = null;
                    listed = true;
                }
            } catch (e) {
                // A 401 to a visitor without a session or a 403: the page state in place of the
                // list (with a session, a 401 has already sent the user to Login); other errors are a toast
                if (isLatest()) {
                    if (loadErrorKind(e)) this.loadError = e;
                    else this.$notify.error(e.message);
                }
            }
            if (!isLatest()) return false;
            this.loading = false;
            this.loaded = true;
            // A position kept at another size may be past the last page
            if (this.currentPage > this.lastPage) this.currentPage = this.lastPage;
            return listed;
        },

        // Only a change of the user stores the list settings, which follow the account; leaving
        // the page or turning a page stores the position alone
        saveSettings() {
            saveOrgPageSettings({
                itemsPerPage: this.pageChoice,
                ownedOnly: !this.showAll,
                sortColumn: this.sortColumn,
                sortDirection: this.sortDirection,
                view: this.view
            });
        },

        // The map shows the datasets of the filtered organizations, all pages of them. A change
        // of the filter ends the requests of the organizations it leaves out and drops their pins
        // at once, keeps those of the organizations still in it, and asks for those it brings in;
        // while the search is being typed these wait for the user to pause
        followLocations() {
            this.clearLocationTimer();
            if (this.view !== 'map') {
                this._locations.stop();
            } else if (this.searchQuery === this._locationSearch) {
                this._locations.update(this.locatedOrganizations);
            } else {
                this._locationTimer = setTimeout(() => {
                    this._locationTimer = null;
                    this._locationSearch = this.searchQuery;
                    this._locations.update(this.locatedOrganizations);
                }, SEARCH_DELAY_MS);
                this._locations.keepOnly(this.locatedOrganizations);
            }
        },

        // The pins of the answers so far; the map is loading while an answer or the pause in the
        // typing is awaited
        showLocations() {
            this.locationGroups = this._locations.groups;
            this.locationsLoading = this._locations.loading || this._locationTimer != null;
        },

        clearLocationTimer() {
            clearTimeout(this._locationTimer);
            this._locationTimer = null;
        },

        // Ends the requests in flight and drops the pins
        stopLocations() {
            this.clearLocationTimer();
            this._locations.stop();
        },

        savePosition() {
            saveOrgPagePosition(this.currentPage, this.listArea?.scrollTop ?? 0);
        },

        // The watchers store what changed, and keep the page that holds the first card shown when a size is picked
        onPageChange(event) {
            if (event.rows !== this.itemsPerPage) this.choosePageSize(event.rows);
            else this.currentPage = event.page + 1;
        },

        // A header chooses the sort the toolbar shows (and the preferences keep)
        onSort(event) {
            this.sortColumn = event.sortField;
            this.sortDirection = event.sortOrder === -1 ? 'desc' : 'asc';
        },

        // A click anywhere on a row opens the organization; the name link opens it itself (also in a new tab),
        // and the buttons stop their click
        onRowClick(event) {
            const target = event.originalEvent?.target;
            if (target instanceof Element && target.closest('a')) return;
            this.$router.push({ name: 'Datasets', params: { org: event.data.slug } });
        },

        handleDelete(org) {
            this.deleteEntity(org, {
                kind: 'organization',
                name: org.name,
                lost: org.datasetCount != null ? [`${countOf(org.datasetCount, 'dataset')} and their files`] : [],
                // One Enter must not delete an organization and all its datasets: its slug is typed
                typed: true,
                warning: 'All the datasets owned by this organization will be deleted too.',
                remove: () => reg.orgs.deleteOrganization(org.slug),
                done: () => { this.organizations = this.organizations.filter(o => o.slug !== org.slug); }
            });
        },

        editOrganization(org) {
            this.orgDialogModel = {
                slug: org.slug,
                name: org.name,
                description: org.description,
                isPublic: org.isPublic,
                logoUrl: org.logoUrl ?? null
            };
            this.orgDialogMode = "edit";
            this.orgDialogOpen = true;
        },

        newOrganization() {
            this.orgDialogMode = "new";
            this.orgDialogOpen = true;
        },

        handleNew() {
            this.newOrganization();
        },

        // The dialog is closed when the organization is saved or the user gives up; a failure of the save stays in the
        // dialog, at the field the Registry names, with the typed values
        handleOrganizationClose() {
            this.orgDialogOpen = false;
            this.orgDialogModel = null;
        },

        /**
         * The request of the dialog: creates or updates the organization and the list. A failure is thrown for the dialog
         * to show (it names the field), so the dialog stays open with what the user typed.
         */
        async saveOrganization(neworg) {
            if (this.orgDialogMode == "new") {
                this.creatingOrganization = true;

                try {
                    const ret = await reg.orgs.createOrganization({
                        slug: neworg.slug,
                        name: neworg.name,
                        description: neworg.description,
                        isPublic: neworg.isPublic
                    });
                    if (!ret) throw new Error('Failed to create organization "' + neworg.slug + '"');

                    // The organization as the server made it, with its dates; the answer carries
                    // no permissions (the creator owns it, and may do all of it)
                    const created = organizationRow(ret);
                    this.organizations.push({
                        ...created,
                        owner: created.owner || this.userName,
                        permissions: created.permissions ?? ADMIN_PERMISSIONS
                    });
                    this.$notify.success('Organization created successfully', { summary: 'Organization Created' });
                } finally {
                    this.creatingOrganization = false;
                }
            } else if (this.orgDialogMode == "edit") {
                const org = this.orgDialogModel;
                if (!org) return;
                this.loading = true;

                try {
                    const ret = await reg.orgs.updateOrganization(org.slug, neworg.name, neworg.description, neworg.isPublic);
                    if (!ret) throw new Error('Failed to update organization "' + org.slug + '"');

                    const orgitem = this.organizations.find(o => o.slug == org.slug);
                    orgitem.slug = org.slug;
                    orgitem.name = neworg.name;
                    orgitem.description = neworg.description;
                    orgitem.isPublic = neworg.isPublic;
                    this.$notify.success('Organization updated successfully', { summary: 'Organization Updated' });
                } finally {
                    this.loading = false;
                }
            }
        },

        showMessage(msg) {
            this.currentMessage = msg;
            this.messageDialogOpen = true;
        },

        handleMessageClose() {
            this.messageDialogOpen = false;
            this.currentMessage = null;
        },

        handleEdit(org) {
            this.editOrganization(org);
        },

        openMembersDialog(org) {
            this.selectedOrgForMembers = org;
            this.membersDialogOpen = true;
        },

        closeMembersDialog() {
            this.membersDialogOpen = false;
            this.selectedOrgForMembers = null;
        },

        canManageMembersOf(org) {
            return mayManageMembers(org);
        },

        // Edit organization: the Registry refuses the writes of anyone but an administrator of the organization (or of the
        // instance); the report settings and the logo are theirs too
        canAdministerOrg(org) {
            return mayEditOrganization(org, this.isAdmin);
        },

        // The logo was sent or removed in the dialog: the row shows it now, whether or not Save follows
        onLogoChanged(logoUrl) {
            const row = this.organizations.find(o => o.slug === this.orgDialogModel?.slug);
            if (row) row.logoUrl = logoUrl;
        },

        openReportSettings(org) {
            this.reportSettingsOrg = org;
        },

        // The Registry refuses the nodes of this organization to the user (they are off for it): the button goes
        onNodesUnavailable(org) {
            this.nodesRefusedFor = new Set([...this.nodesRefusedFor, org.slug]);
        },

        // The user changed their own permissions: the list says what they may do now, and the
        // open dialog follows it (read-only once they are no longer an admin)
        async onMembersPermissionsChanged() {
            const slug = this.selectedOrgForMembers?.slug;
            const listed = await this.fetchOrganizations();
            if (!this.membersDialogOpen || !this.selectedOrgForMembers) return;
            const row = listed ? this.organizations.find(o => o.slug === slug) : null;
            // No fresh answer (an error, a superseded request, or the organization left the
            // list): the rows may still hold the old permissions, so read-only, to be safe
            this.selectedOrgForMembers = row || {
                ...this.selectedOrgForMembers,
                permissions: { ...this.selectedOrgForMembers.permissions, canAdmin: false, canManageMembers: false }
            };
        },

        upload: function () {
            this.$router.push({ name: "Upload" });
        }
    }
}
</script>

<style scoped lang="scss">
#organizations {
    /* The space around the page is its padding */
    padding: 0.75rem;
    box-sizing: border-box;
    height: 100%;
    display: flex;
    flex-direction: column;

    .org-page-header {
        padding: var(--ddb-spacing-md) 0;
        flex-shrink: 0;

        .org-header-layout {
            display: flex;
            align-items: center;
            gap: var(--ddb-spacing-xl);
        }

        .org-identity {
            flex: 1;
            min-width: 0;
        }

        .org-actions {
            flex-shrink: 0;
            display: flex;
            align-items: center;
            gap: var(--ddb-spacing-sm);
        }

        .org-icon-wrapper {
            width: 3rem;
            height: 3rem;
            border-radius: var(--ddb-radius-md);
            background: var(--p-primary-50);
            color: var(--p-primary-color);
            font-size: var(--ddb-font-size-lg);
            flex-shrink: 0;
        }

        .org-title-row {
            display: flex;
            align-items: center;
            gap: var(--ddb-spacing-sm);
            flex-wrap: wrap;
        }

        .org-description {
            color: var(--ddb-text-secondary);
            font-size: var(--ddb-font-size-sm);
        }
    }

    .show-all-label {
        font-size: var(--ddb-font-size-sm);
        white-space: nowrap;
    }

    /* The rows keep their height, so the paginator is right below the last one; the area shrinks and
       scrolls its rows only when they are more than the screen holds */
    .org-list {
        flex: 0 1 auto;
        overflow-y: auto;
        min-height: 0;
    }

    .org-skeleton-row {
        display: flex;
        align-items: center;
        gap: var(--ddb-spacing-md);
        padding: var(--ddb-spacing-md);
        border-bottom: 1px solid var(--p-content-border-color);
    }

    /* Their height: fill-rest (app.scss) */
    .org-map-area,
    .org-list-area {
        display: flex;
        flex-direction: column;
    }

    /* The page size select follows the page links */
    .org-pagination :deep(.p-paginator-content-end) {
        margin-inline-start: 0;
    }

    .org-pagination {
        flex-shrink: 0;
        position: sticky;
        bottom: 0;
        z-index: 10;
        background: var(--p-content-background);
        border-top: 1px solid var(--p-content-border-color);
        padding: var(--ddb-spacing-xs) 0;

        /* A phone scrolls the cards with the page (fill-column, app.scss): the paginator comes after the last one */
        @media screen and (max-width: 575.98px) {
            position: static;
        }
    }

    .org-table {
        /* A header never wraps; the columns that do not fit leave the table instead */
        :deep(th) {
            white-space: nowrap;
        }

        :deep(tr.org-row) {
            cursor: pointer;
        }

        /* The stretched link of the name covers its cell */
        :deep(.org-name-cell) {
            position: relative;
        }

        /* Numbers and dates line up at the end of their column; a phone card has its labelled lines */
        @media screen and (min-width: 576px) {
            :deep(.org-col-datasets),
            :deep(.org-col-modified),
            :deep(.org-col-created) {
                text-align: end;
            }
        }

        :deep(.org-col-owner),
        :deep(.org-col-modified),
        :deep(.org-col-created) {
            color: var(--ddb-text-secondary);
        }

        /* The visibility tags are one width, so the column reads as one */
        :deep(.org-col-visibility .p-tag) {
            min-width: 6.5rem;
            justify-content: center;
        }
    }

    /* No underline, also on hover (the hover rule of app.scss is :where(), so this one wins) */
    /* The logo, then the name over its description; the text may shrink and wrap beside the logo */
    /* The logo and the name are apart enough to read as two things */
    .org-name-block {
        display: flex;
        align-items: center;
        gap: var(--ddb-spacing-lg);
    }

    .org-name-text {
        min-width: 0;
    }

    .org-name {
        font-weight: bold;
        color: inherit;
        text-decoration: none;
        overflow-wrap: anywhere;
    }

    /* A long description is two lines, the whole of it in the tooltip */
    .org-description-line {
        margin-top: var(--ddb-spacing-xs);
        color: var(--ddb-text-secondary);
        font-size: var(--ddb-font-size-sm);
        overflow-wrap: anywhere;
        display: -webkit-box;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        overflow: hidden;
    }

    .org-row-buttons {
        display: flex;
        justify-content: center;
        gap: var(--ddb-spacing-xs);
    }
}
.site-action {
    text-decoration: none;
}
</style>
