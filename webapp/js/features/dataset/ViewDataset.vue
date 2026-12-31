<template>
    <div id="browser" class="cui app">
        <Message v-model="error" />
        <!-- The dataset is not there, not for this user, or needs a sign-in, or is busy (an import or a rescan runs): the page
             state in place of the panels. The panels come back, and load again, when the busy task ends -->
        <ResourceState v-if="pageState" :kind="pageState" resource="dataset" :name="params.ds" :busy="datasetBusy.busy.value"
                       v-bind="loadKind ? {} : BACK_TO_DATASETS" :actions="loadKind ? [] : datasetBusy.actions.value" />
        <!-- One layout decision, from the window's width (phoneLayout, below sm): the panel hides its first pane and the
             tabs get Browser and Properties; the tabs (the second pane) are never rendered again when it changes -->
        <Panel v-else split="vertical" class="main" amount="23.6%" first-size="var(--ddb-panel-tree-width)" tablet-amount="30%" storage-key="dataset" :mobile-collapsed="phoneLayout">
            <template #first>
                <div class="sidebar">
                    <FileBrowser ref="fileBrowser" v-bind="treeProps" v-on="sidebarTreeEvents" />
                </div>
            </template>
            <template #second>
                <!-- The heading of the page, for screen readers: the header of the Hub shows the name, the visibility and
                     the tagline of the dataset, so the tabs start at the top -->
                <DatasetHeader :entry="rootEntry" />
                <TabSwitcher ref="tabs" :tabs="mainTabs" :selected-tab="mainTabs[0].key" position="top"
                             :hide-single="false" bottom-nav-phone @tab-change="onTabChange">
                    <template v-if="phoneLayout" #filebrowser>
                        <FileBrowser ref="mobileFileBrowser" v-bind="treeProps" v-on="phoneTreeEvents" />
                    </template>
                    <template #map>
                        <Map v-if="openedTabs.map" ref="mapViewer" lazyload :files="listing.files.value" :dataset="dataset"
                             :current-path="listing.currentPath.value" :loading="listing.isLoading.value" :active="activeTab === 'map'"
                             :can-write="canWrite" :can-delete="canDelete" @scroll-to="file => explorer && explorer.scrollTo && explorer.scrollTo(file)"
                             @show-folder="showFolder" @open-item="openItem" @vue:mounted="onMapMounted"
                             @file-written="onMapFileWritten" @file-removed="path => listing.removed([path])"
                             @view-saved="loadViews({ fresh: true })" />
                    </template>
                    <template #explorer>
                        <div class="explorer-tab">
                            <div class="detail-layout">
                                <div class="detail-main" :class="{ 'with-detail': showDetail }">
                                    <Explorer v-if="viewMode === 'grid'" ref="explorer" v-bind="explorerProps" :tile-size="tileSize" v-on="fileEvents" />
                                    <TableView v-else ref="explorer" v-bind="explorerProps" :expanded-grid="expandedGrid" v-on="fileEvents" />
                                </div>
                                <div v-if="showDetail" id="dataset-detail-side" ref="detailSide" class="detail-side">
                                    <DetailPanel :file="shownFile" :folder="shownFolder" :selection="listing.selected.value" :permissions="permissions" :dataset="dataset" :views="views" v-on="detailEvents" />
                                </div>
                            </div>
                            <!-- The README of the dataset under the files of its root -->
                            <DatasetReadme v-if="readmePath && readmeEntry" :dataset="dataset" :path="readmePath" :entry="readmeEntry" :version="readmeVersion" @open="openReadme" />
                        </div>
                    </template>
                    <template v-if="tasksReadable" #tasks>
                        <TaskHistory v-if="openedTabs.tasks" :dataset="dataset" :permissions="permissions" />
                    </template>
                    <template v-if="phoneLayout" #properties>
                        <DetailPanel :file="shownFile" :folder="shownFolder" :selection="listing.selected.value" :permissions="permissions" :dataset="dataset" :views="views" v-on="detailEvents" />
                    </template>
                </TabSwitcher>
            </template>
        </Panel>
        <DialogHost :dialogs="dialogs" />
        <ClipboardPanel />
        <Loader v-if="busy" />
        <DatasetLightbox ref="lightbox" :dataset="dataset" @show-on-map="showVideoOnMap" />
    </div>
</template>

<script setup>
/**
 * ViewDataset - the dataset page: the folder tree, the file list (grid or table) with its
 * detail panel, the Map and Tasks tabs. The page composes; what it does lives in
 * useDatasetListing (the folder on show), useDatasetActions (every file operation through
 * its dialog, on the dialog registry), useDatasetClipboard, useOpenItem and
 * useDatasetShortcuts; the toolbar and the location bar (Refresh) are libs/dataset/explorerTools, from the action registry
 * (libs/dataset/explorerActions) that the menus and the shortcuts read too; the lightbox is a component.
 */
import { ref, shallowRef, reactive, computed, watch, provide, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ddb from 'ddb';
import reg from '@/libs/api/sharedRegistry';
import icons from '@/libs/icons';
import { setTitle } from '@/libs/utils';
import { lazyComponent } from '@/libs/lazyComponent';
import { Features } from '@/libs/features';
import { PREF, DEVICE_PREF_DEFAULTS } from '@/libs/preferences';
import { sameDatasetPage } from '@/libs/dataset/datasetLinks';
import { can, permissionsOf } from '@/libs/datasetPermissions';
import { NESTED_DATASET_DOWNLOAD_REASON, hasNestedDataset } from '@/libs/dataset/nestedDatasets';
import { loadErrorKind, datasetBusyOf, LoadErrorKind } from '@/libs/ddb/apiError';
import { isFileBuilt } from '@/libs/build/buildHelpers';
import { buildDownloadNote } from '@/libs/build/buildDownloads';
import BuildManager from '@/libs/build/buildManager';
import taskMonitor, { datasetKey } from '@/libs/tasks/taskMonitor';
import { useDatasetBusy } from '@/composables/useDatasetBusy';
import emitter from '@/libs/eventBus';
import { deletedPathsOf } from '@/libs/dataset/deletedEntries';
import { downloadFromDataset, downloadBuildArtifact, notifyDownloadError, needsConfirm, confirmMessage } from '@/libs/datasetDownloads';
import { describeSelection, selectionSize } from '@/libs/dataset/selection';
import { breakdownKeyOf } from '@/libs/dataset/folderBreakdown';
import { useSplatDownloads } from '@/features/viewers/splat/useSplatDownloads';
import { splatDownloadsOf, splatExportOffered } from '@/features/viewers/splat/splatDownloads';
import { explorerTools, locationTools } from '@/libs/dataset/explorerTools';
import { useDatasetSessionStore } from '@/stores/datasetSession';
import { usePageRoot } from '@/composables/usePageRoot';
import { useUploadsStore } from '@/stores/uploads';
import { useRequestScope, isAbort } from '@/composables/useRequestScope';
import { useBuildEvents } from '@/composables/useBuildEvents';
import { useHeavyTask } from '@/composables/useHeavyTask';
import { usePreference } from '@/composables/usePreference';
import { useNotify } from '@/composables/useNotify';
import { useTimerGroup } from '@/composables/useTimers';
import { useDialogs } from '@/composables/useDialogs';
import { useLeaveGuard } from '@/composables/useLeaveGuard';
import { useFolderAddress, CAUSE, ORIGIN } from '@/composables/useFolderAddress';
import { useDatasetListing } from '@/composables/useDatasetListing';
import { permissionsInFolder } from '@/features/dataset/explorer/folderPermissions';
import { useDatasetActions } from '@/composables/useDatasetActions';
import { usePhotogrammetry } from '@/composables/usePhotogrammetry';
import { useDatasetClipboard } from '@/composables/useDatasetClipboard';
import { useOpenItem } from '@/composables/useOpenItem';
import { useDatasetShortcuts } from '@/composables/useDatasetShortcuts';
import { useViewActions } from '@/composables/useViewActions';
import { useEventListener } from '@/composables/useEventListener';
import { useStackedLayout, useMediaMatch } from '@/composables/useStackedLayout';
import { hasOpenModalOverlay, useOverlay } from '@/composables/useOverlay';
import { TABLET_MEDIA_QUERY, XWIDE_MEDIA_QUERY } from '@/libs/responsiveColumns';
import { tileSizeChoice } from './explorer/tileGeometry';
import { listViews } from '@/libs/views/viewStore';
import { listReports } from '@/libs/reports/reportStore';
import { useReportActions } from '@/features/reports/useReportActions';
import Message from '@/components/HubMessage.vue';
import ResourceState from '@/components/ResourceState.vue';
import Panel from '@/features/dataset/HubPanel.vue';
import TabSwitcher from '@/features/dataset/TabSwitcher.vue';
import Loader from '@/components/HubLoader.vue';
import DialogHost from '@/components/DialogHost.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import ClipboardPanel from '@/features/dataset/ClipboardPanel.vue';
import FileBrowser from './explorer/FileBrowser.vue';
import Explorer from './explorer/DatasetExplorer.vue';
import TableView from './explorer/TableView.vue';
import DetailPanel from './explorer/DetailPanel.vue';
import DatasetLightbox from './DatasetLightbox.vue';
import DatasetHeader from './DatasetHeader.vue';
import DatasetReadme from './DatasetReadme.vue';
import { openModelSet as openModelSetTab } from '@/libs/modelSet';

// The Map tab mounts on first activation (prefetched: instant on a warm connection)
const Map = lazyComponent(() => import(/* webpackChunkName: "dataset-map", webpackPrefetch: true */ '@/features/viewers/map/DatasetMap.vue'), { showLoader: false });
const TaskHistory = lazyComponent(() => import(/* webpackChunkName: "dataset-tasks" */ './TaskHistory.vue'), { showLoader: false });

defineOptions({ name: 'ViewDataset' });

const route = useRoute();
const router = useRouter();
const params = { org: String(route.params.org), ds: String(route.params.ds) };
const dataset = reg.Organization(params.org).Dataset(params.ds);
const session = useDatasetSessionStore();
const notify = useNotify();
const later = useTimerGroup();
const requestSignal = useRequestScope().signal;
const { runHeavyTask } = useHeavyTask();
const splatDownloads = useSplatDownloads(() => dataset);
const { watchBuildEvents, handleBuildStarted, handleBuildError } = useBuildEvents();

const error = ref('');
const busy = ref(false);
// The dataset did not load (not found, no access, sign in): ResourceState replaces the panels
const loadError = shallowRef(null);
const loadKind = computed(() => loadErrorKind(loadError.value));
const DATASETS_LIST = Object.freeze({ name: 'Datasets', params: { org: params.org } });
const BACK_TO_DATASETS = Object.freeze({ backTo: DATASETS_LIST, backLabel: 'Back to datasets' });
// A dataset opened after one that did not load starts with the toolbar's actions
session.setUnavailable(false);
// Nor does it start with the root entry of the page before it (a viewer of another dataset, whose answer came late): the
// breadcrumb would name that dataset until this one's own root entry arrives
session.setRootEntry(null);
const { readRoot } = usePageRoot(dataset);
// The phone layout: a window below `sm`, the breakpoint of libs/responsiveColumns.js (as the bottom
// navigation), not the screen of libs/responsive's isMobile. It follows the window (a phone that rotates, a window
// resized): there the tree is the Browser tab and the detail of a file the Properties tab, and the splitter hides its
// first pane (HubPanel mobile-collapsed). The tabs change around the ones they keep, which are not rendered again.
const phoneLayout = useStackedLayout();
const mainTabs = computed(() => [
    ...(phoneLayout.value ? [{ label: 'Browser', icon: 'fa-solid fa-sitemap', key: 'filebrowser' }] : []),
    { label: 'Files', icon: 'fa-solid fa-folder-open', key: 'explorer' },
    ...(phoneLayout.value ? [{ label: 'Properties', icon: 'fa-solid fa-circle-info', key: 'properties' }] : []),
    { label: 'Map', icon: 'fa-solid fa-map', key: 'map' },
    // The tasks of a dataset are for the members of its organization (task.read): the store says once it knows
    ...(tasksReadable.value ? [{ label: 'Tasks', icon: 'fa-solid fa-list-check', key: 'tasks' }] : [])
]);
// The link of the task e-mail opens the Tasks tab: `?tab=tasks`; any other query leaves the first tab.
// It is read once the store says whether the user may read the tasks (the tab is there then); the route is followed
// afterwards (watch below), and the query goes once the user switches to another tab (onTabChange), so a reload or a
// shared address does not bring the old tab back.
const TASKS_TAB_QUERY = 'tasks';
// The tab on show
const activeTab = ref(null);
// Tabs whose code loads on first use stay mounted once opened
const openedTabs = reactive({ map: false, tasks: false });
const viewMode = usePreference(PREF.FILE_VIEW_MODE, 'grid');
// Table view: thumbnails and relative times, or icons and dates
const expandedGrid = usePreference(PREF.TABLE_EXPANDED_GRID, true);
// The size of the grid's thumbnails: S, M or L as the user chose, else M on a 4K screen and S below it
const tileSizePref = usePreference(PREF.TILE_SIZE, '');
const xwide = useMediaMatch(XWIDE_MEDIA_QUERY);
const tileSize = computed(() => tileSizeChoice(tileSizePref.value, xwide.value));
// The file the user asked the detail panel to show (a click on it, the tree opening it); shownFile, below, is what it shows
const detailFile = ref(null);
// From lg the detail panel is a column beside the list that the user opens and closes (the toolbar's Details, its
// Close), kept on the device: a selection changes what it shows, never whether it is there, so the list keeps its
// width and its tiles their rows. With nothing selected it shows the folder on show.
// Below lg (and from sm) it is a drawer over the list that a selection opens and a click away closes ('auto'). The
// toolbar's Details opens it ('open': with nothing selected it shows the folder) and closes it, as its Close and
// Escape do ('closed': a selection does not open it again).
const belowLg = useMediaMatch(TABLET_MEDIA_QUERY);
const drawerMode = computed(() => belowLg.value && !phoneLayout.value);
const columnMode = computed(() => !belowLg.value && !phoneLayout.value);
const detailColumnOpen = usePreference(PREF.DETAIL_PANEL_OPEN, DEVICE_PREF_DEFAULTS[PREF.DETAIL_PANEL_OPEN]);
/** @type {import('vue').Ref<'auto' | 'open' | 'closed'>} */
const drawer = ref('auto');
const drawerShown = computed(() => drawer.value === 'open' || (drawer.value === 'auto' && !!shownFile.value));
const showDetail = computed(() => (columnMode.value ? !!detailColumnOpen.value : drawerMode.value && drawerShown.value));

// Permissions are on the dataset's root entry
const rootEntry = ref(null);
const permissions = computed(() => permissionsOf(rootEntry.value));
// The surfaces of the explorer take `permissions` and ask can() for each action. The booleans below go to the consumers that
// take a flag (the map and the session store): what can() answers for the dataset's write and delete
const canWrite = computed(() => can('entry.edit', permissions.value));
const canDelete = computed(() => can('entry.delete', permissions.value));
// The photogrammetry tool and nodes, read for who may build: the context menu of the files offers the run by them
usePhotogrammetry(dataset, () => permissions.value);
// The saved views of the dataset, sorted by name (read with meta/get/views, not from the info)
const views = ref([]);
// The reports of the dataset (sorted by name), and the stored items that cannot be read as one (meta key `reports`)
const reports = ref([]);
const unreadableReports = ref([]);

const tabs = ref(null);
// Whether the user may read the tasks of the dataset (null until the task store knows): the Tasks tab is shown then
const tasksAccess = ref(null);
const tasksReadable = computed(() => tasksAccess.value === true);
const explorer = ref(null);
const fileBrowser = ref(null);
const mobileFileBrowser = ref(null);
const mapViewer = ref(null);
const lightbox = ref(null);
const detailSide = ref(null);

// The folder on show that leaves the dataset (deleted, renamed, moved by the user) is replaced in the address, not added to it
const listing = useDatasetListing(dataset, { onFolderLeft: folder => address.folderLeft(folder) });
// What the user may do in the folder on show: nothing in a folder the server refuses to list (no Upload, New folder or Paste)
const folderPermissions = computed(() => permissionsInFolder(permissions.value, listing.unreadable.value));
// What the panel shows: that file as the list holds it now. A file that left the list (deleted, moved, the archive
// that an extraction deleted) is not shown any more: the panel shows the first item that is still selected, else it
// closes; a file the list replaces by a newer item keeps its panel.
const shownFile = computed(() => {
    const asked = detailFile.value;
    if (!asked) return null;
    const path = asked.entry?.path;
    return listing.files.value.find(f => f.entry?.path === path) ?? listing.selected.value[0] ?? null;
});
// A panel that closed because its file is gone does not open again for a file that comes back at that path
watch(shownFile, file => { if (!file) detailFile.value = null; });
// What the panel shows with nothing selected: the name of the folder on show (the dataset at its root) and its items, for
// the types of its files (none while it is read: the list can still be the folder left). The count and the size of the
// folder are in the location bar above the list, not there again
const shownFolder = computed(() => ({
    path: listing.currentPath.value || '',
    name: listing.currentPath.value ? ddb.pathutils.basename(listing.currentPath.value) : (rootEntry.value ? ddb.utils.entryLabel(rootEntry.value) : ''),
    items: listing.isLoading.value || listing.unreadable.value ? [] : listing.files.value
}));
// An upload that ends while this dataset is open shows in its listing, also one that the user started on another page
// and that went on in the background
const stopHearingUploads = useUploadsStore().subscribe(params.org, params.ds, { added: entries => listing.uploaded(entries) });
onBeforeUnmount(stopHearingUploads);
const dialogs = useDialogs();
// Measurements drawn on the Map tab that are not saved yet: leaving the page (another dataset, a reload, closing the tab) asks first
useLeaveGuard({
    isDirty: () => canWrite.value && !!mapViewer.value?.hasUnsavedMeasurements?.(),
    save: () => mapViewer.value.saveMeasurements(),
    dialogs,
    // A change of folder, of the query or of the hash keeps this page (and its map): only another dataset or page is a leave
    ignore: sameDatasetPage,
    title: 'Unsaved measurements',
    message: 'The measurements on the map are not saved. Save them before you leave?'
});
// The tree that is on the page: the sidebar's, or on a phone the Browser tab's
const activeTree = () => (phoneLayout.value ? mobileFileBrowser.value : fileBrowser.value) || fileBrowser.value || mobileFileBrowser.value;
// The file to select once the list shows its folder (the viewer's back arrow, an address that ends in a file)
const pendingReveal = ref(null);
// The address and the folder on show follow each other (composables/useFolderAddress): it asks the tree that is on the page
// to walk, and every push or replace of the address for a folder is its
const address = useFolderAddress({
    route, router, dataset: params, notify,
    walk: (folder, cause) => activeTree()?.refreshAndNavigate(folder, { cause }),
    reveal: path => { pendingReveal.value = path; }
});
const refresh = () => address.reload();
// The layout changes while a walk is under way: the tree of the phone layout goes with the layout (its walk with it), the
// sidebar's stays once it is there. A tree that is already there walks on for the page (one that mounts walks from its
// walkTarget); the refs are read before the render that mounts or unmounts a tree.
// With no walk under way, a tree that mounts for the new layout (the Browser tab's on a phone, the sidebar's the first
// time the window is wide: HubPanel renders its first pane once shown) reads again the folder the page shows: it is
// adopted, and what its walk reports is not heard, so the list, its selection (a file picked in the other tree) and the
// map stay as they are when a phone rotates. Its walk ends the adoption, or anything the user does in it.
/** The layout of the tree being adopted (true: the phone's), or null. @type {boolean | null} */
let adoptedTree = null;
watch(phoneLayout, phone => {
    adoptedTree = null;
    if (phone ? mobileFileBrowser.value : fileBrowser.value) address.treeChanged();
    else if (!address.following()) adoptedTree = phone;
});
/**
 * Whether a report of the tree of a layout is the walk of the tree being adopted (see above): its load and walk reports
 * are not heard, and its end, or a report of anything else (the user's choice), ends the adoption.
 * @param {boolean} phone  the layout of the tree
 * @param {string} name  the event
 * @param {any} details  its details ({ origin } of a report, { cause } of a load)
 */
function adoptionTakes(phone, name, details) {
    if (adoptedTree !== phone) return false;
    if (name === 'walkEnded') {
        adoptedTree = null;
        return true;
    }
    if (name === 'treeLoadStarted' ? details?.cause === CAUSE.RELOAD : [ORIGIN.WALK, ORIGIN.TREE].includes(details?.origin)) return true;
    adoptedTree = null;
    return false;
}
// The Map tab's "Photos are in images - Show", and the folder an extracted archive went to: the tree opens that folder,
// and the map shows what it holds
const showFolder = path => address.show(path);
const actions = useDatasetActions({
    dataset, listing, dialogs, busy, permissions, route: params, addressFolder: address.folder, refresh, showFolder, rootChanged: reloadRoot, openItem: node => openItem(node)
});
const clipboard = useDatasetClipboard({ dataset, listing, dialogs, busy, permissions, showError: actions.showError });

// The file the page arrived to select (pendingReveal): selected alone, active for the keys, in view. The list has to show
// it, so this runs once the list is on screen with its folder (after the render, when the folder was read and the list
// component has the files); a file that is not in the folder is let go, with no notice
watch([pendingReveal, () => listing.files.value, explorer], () => {
    const path = pendingReveal.value;
    if (!path || listing.isLoading.value || !explorer.value) return;
    pendingReveal.value = null;
    if (listing.files.value.some(f => f.entry?.path === path)) explorer.value.revealFile?.(path);
}, { flush: 'post' });

// ---- Map tab ---------------------------------------------------------------------------

let pendingMapActions = [];

/** Runs `action` with the map viewer, once its code has loaded. */
function withMap(action) {
    if (mapViewer.value) action(mapViewer.value);
    else pendingMapActions.push(action);
}

// A lazily loaded tab mounts after its activation: forward it now
function onMapMounted() {
    nextTick(() => {
        const map = mapViewer.value;
        if (!map) return;
        if (tabs.value && tabs.value.activeTab === 'map') map.onTabActivated();
        pendingMapActions.splice(0).forEach(action => action(map));
    });
}

/** Plays a video in the player of the map, which looks at its flight. */
function showVideoOnMap(path) {
    tabs.value.activateTab('map');
    withMap(map => map.showVideo(path));
}

// A file the map saved (the measurements) joins the list and the tree, or replaces its old entry
function onMapFileWritten(path) {
    listing.addEntry(path).catch(e => console.warn(`Could not show ${path} in the file list:`, e));
}

// The user left the tab that `?tab=` names: the address stops saying so (replace: no history entry for a tab switch). The
// location is the address as the page writes it (the canonical path of its folder, the hash of the address bar): one
// without a path would have the router build the path from the route, in its own spelling of a folder name
function dropTabQuery(key) {
    // Not before the access is known: the Tasks tab the address names comes then
    if (tasksAccess.value === null || route.query?.tab !== TASKS_TAB_QUERY || key === TASKS_TAB_QUERY) return;
    void router.replace(address.addressLocation({ tab: null }));
}

// `?tab=tasks` arriving while the page is open (back/forward, a link to the same dataset) shows the Tasks tab
watch(() => route.query?.tab, tab => {
    if (tab === TASKS_TAB_QUERY) tabs.value?.activateTab(TASKS_TAB_QUERY);
});

function onTabChange(key) {
    activeTab.value = key;
    dropTabQuery(key);
    if (key in openedTabs) openedTabs[key] = true;
    // The header gates Download / Share on the Files tab
    session.setActiveTab(key);
}

/**
 * Asks the task store whether the user may read the tasks of the dataset (again when the store changed: a list the
 * Registry refused hides the tab). The first answer opens the Tasks tab the address names, or drops the query of a tab
 * that is not there.
 */
async function readTasksAccess() {
    const first = tasksAccess.value === null;
    tasksAccess.value = await taskMonitor.listReadable(dataset);
    if (!first) return;
    await nextTick();
    if (tasksAccess.value && route.query?.tab === TASKS_TAB_QUERY) tabs.value?.activateTab(TASKS_TAB_QUERY);
    else dropTabQuery(activeTab.value);
}
const onTasksUpdated = ({ dataset: changed }) => {
    if (changed && datasetKey(changed) === datasetKey(dataset) && tasksAccess.value) readTasksAccess();
};

// The photos that go with a photo in the lightbox are those of its folder. The listing is not always that folder: a file
// picked in the tree is listed alone, as the selection, so the folder is read from the tree (the listing stays the answer
// for a folder the tree does not hold)
const folderFilesOf = node => activeTree()?.folderFilesOf?.(node.entry.path) ?? listing.files.value;

const { openItem } = useOpenItem({
    dataset, route: params, permissions, dialogs, actions,
    showInLightbox: node => lightbox.value.supports(node.entry) && (lightbox.value.open(node, folderFilesOf(node)), true),
    openPlantHealth: (node, options) => {
        tabs.value.activateTab('map');
        withMap(map => map.openPlantHealth(node, options));
    }
});

// A dialog, or a modal overlay over the page (the photo or video lightbox, a modal window), takes
// the keys; a non-modal one (the draggable map popup) leaves them to the page
useDatasetShortcuts({
    blocked: () => dialogs.stack.value.length > 0 || hasOpenModalOverlay(),
    permissions: folderPermissions,
    selected: () => listing.selected.value,
    files: () => listing.files.value,
    selectAll: on => selectAll(on),
    treeFor: target => (target.closest && target.closest('.tree-view')
        ? [fileBrowser.value, mobileFileBrowser.value].find(fb => fb && fb.$el && fb.$el.contains(target)) || null
        : null),
    actions,
    clipboard
});

provide('showBuildConfirm', actions.confirmBuild);
// Drag and drop from the explorer, the table and the tree (libs/dragDropUtils)
provide('datasetDrop', { upload: files => actions.upload(files), move: actions.move });

// ---- Downloads -------------------------------------------------------------------------

async function downloadItems(picked) {
    if (!picked || !picked.length) return;
    // The archive of a nested dataset fails (its row is a folder, which the Registry opens as a file): the menus and the
    // toolbar disable it, and the other ways here (the detail panel, a shortcut) say why it does not start
    if (hasNestedDataset(picked)) {
        notify.warn(NESTED_DATASET_DOWNLOAD_REASON, { summary: 'Download' });
        return;
    }
    // The dataset itself (the root of the tree) is the whole dataset, as the header's Download with nothing selected
    const files = picked.some(f => ddb.entry.isDatasetRoot(f.entry)) ? [] : picked;
    // One archive at a time per dataset
    if (session.activeBulkDownload) {
        notify.warn('A download archive is already being prepared. Please wait for it to complete.', { summary: 'Download in progress' });
        return;
    }
    // A single file downloads at once, like the header's Download; several items or a folder ask
    if (needsConfirm(files) && !await askDownload(files)) return;
    const paths = files.length ? files.map(f => (f.entry && f.entry.path !== undefined ? f.entry.path : ddb.utils.parseUri(f.path).path)) : undefined;
    try {
        await downloadFromDataset({
            dataset, paths, files, signedIn: reg.isLoggedIn(), runTask: runHeavyTask,
            thresholdBytes: reg.features.value(Features.BULK_DOWNLOAD_ASYNC_THRESHOLD_BYTES)
        });
    } catch (e) {
        notifyDownloadError(e);
    }
}

/**
 * The question before an archive download, with the count and the total size (the dataset's, from its root entry,
 * for the whole dataset: no files). A folder's size is read from the server meanwhile ("Calculating size…"), as the
 * delete question does; the user can answer before it arrives.
 */
async function askDownload(files) {
    const size = ref(null);
    const failed = ref(false);
    const reading = new AbortController();
    if (describeSelection(files).hasFolder) {
        selectionSize(dataset, files, { signal: reading.signal })
            .then(total => { size.value = total; })
            .catch(e => { if (!reading.signal.aborted) { failed.value = true; console.warn('Cannot read the size of the selection:', e); } });
    }
    const answer = await dialogs.open(ConfirmDialog, () => ({
        title: 'Download', confirmText: 'Download', cancelText: 'Cancel', confirmButtonClass: 'primary',
        message: confirmMessage(describeSelection(files), { count: rootEntry.value?.properties?.entries, size: rootEntry.value?.size },
            { size: size.value, failed: failed.value })
    }));
    reading.abort();
    return answer === 'confirm';
}

// Build output: re-checks that the build exists (the entry's artifacts), then downloads its artifact of `role`
async function downloadArtifact(file, role) {
    if (!file || !file.entry) return;
    if (!await isFileBuilt(dataset, file)) {
        notify.warn('This file has not been built yet. Run Build first.', { summary: 'Not available' });
        return;
    }
    const note = buildDownloadNote(file.entry, role);
    if (note) notify.info(note, { summary: 'Download' });
    await downloadBuildArtifact(dataset, file.entry.path, role).catch(notifyDownloadError);
}

// A download of a splat other than the original: its artifact, or the .spz made for other tools
function downloadSplat(file, downloadId) {
    if (!file || !file.entry) return;
    const row = splatDownloadsOf(file.entry, { canExport: splatExportOffered() }).find(d => d.id === downloadId);
    if (row) splatDownloads.download(row, file.entry, () => downloadItems([file]));
}

// ---- Selection and the detail panel ----------------------------------------------------

// Select all, or none (Clear selection of the toolbar, of the panel, Ctrl+A): the panel follows as for a click, so with
// nothing selected it shows the folder again
function selectAll(on) {
    listing.files.value.forEach(f => { f.selected = on; });
    onSelectionChanged();
}


// The detail panel follows the clicked file. A drawer opens after a moment, so it does not come over the list under
// the pointer of a double click; the column is there or not whatever is selected, so it follows at once
function onSelectionChanged(file) {
    const selected = listing.selected.value;
    const next = selected.length ? (file && file.selected ? file : selected[0]) : null;
    later.clear();
    if (detailFile.value || !next || columnMode.value) detailFile.value = next;
    else later(() => { detailFile.value = next; }, 250);
}

// The column stays closed until the user opens it again (and keeps following the selection meanwhile). On a phone the
// panel is the Properties tab, which cannot close: its Close goes back to the files
function closeDetail() {
    later.clear();
    if (columnMode.value) detailColumnOpen.value = false;
    else if (drawerMode.value) closeDrawer();
    else tabs.value?.activateTab('explorer');
}

// The drawer keeps following the selection while it is closed, for the toolbar's Details
function closeDrawer() {
    const hadFocus = !!detailSide.value && detailSide.value.contains(document.activeElement);
    drawer.value = 'closed';
    // The focus was in the drawer and had nowhere to go back to (the overlay stack gave it to the page): Details, or
    // More when the toolbar has no room for it
    nextTick(() => {
        const active = document.activeElement;
        const lost = !active || active === document.body || active.matches('h1, main');
        if (hadFocus && lost) explorer.value?.$el?.querySelector?.('[data-tool="details"], [data-tool="more"]')?.focus();
    });
}

// The drawer is a non-modal overlay (composables/useOverlay): Escape closes it, the page keeps its shortcuts. Only
// while the Files tab is on show, so a drawer on a hidden tab never takes the key.
useOverlay({
    active: () => drawerMode.value && showDetail.value && activeTab.value === 'explorer',
    container: () => detailSide.value,
    onEscape: e => { e.preventDefault(); closeDrawer(); }
});

function onOpenItem(node, view, options) {
    later.clear();
    openItem(node, view, options);
}

// The tree shows another folder (what it holds, nothing selected) or the items picked in it (a file, several nodes):
// those are listed as the selection, so the header's Download and Share/Embed, the toolbar and the keys act on them
// `unreadable`: the server refused the listing of that folder, so the list is empty because it cannot be read
function onTreeSelection(files, { selected = false, origin = ORIGIN.SELECT, unreadable = false } = {}) {
    // What the tree reports while it loads (its root) is not a folder the page shows
    if (!address.accepts(origin)) return;
    listing.unreadable.value = unreadable;
    listing.files.value.forEach(f => { f.selected = false; });
    files.forEach(f => { f.selected = selected; });
    listing.files.value = files;
    listing.isLoading.value = false;
    detailFile.value = files.length === 1 && files[0].entry && !ddb.entry.isDirectory(files[0].entry) ? files[0] : null;
}

function onCurrentUriChanged(uri, { origin = ORIGIN.SELECT } = {}) {
    const folder = uri != null ? ddb.utils.pathFromUri(uri).replace(/^\//, '') : null;
    if (!address.folderReported(folder, origin)) return;
    listing.currentPath.value = folder;
    listing.unreadable.value = false;
    listing.isLoading.value = true;
}

// A tree load starts (mount, Refresh, a new address, the sort): until its walk ends the list is loading, with nothing of
// the root or of a folder on the way. The load of a search shows its results as they come.
function onTreeLoadStarted(load) {
    address.treeLoadStarted(load);
    if (load.cause === CAUSE.SEARCH) return;
    listing.files.value = [];
    listing.unreadable.value = false;
    listing.isLoading.value = true;
}

// The root entry of the dataset, which readRoot has put in the session (the name, visibility and tagline of the header): its
// permissions, the README, the page title
function applyRootEntry(entry) {
    rootEntry.value = entry;
    syncReadme(entry);
    // A new name shows on the root of the tree at once, the tree stays as it is
    const label = entry ? ddb.utils.entryLabel(entry) : '';
    for (const tree of [fileBrowser.value, mobileFileBrowser.value]) tree?.setRootLabel?.(label);
    const name = entry?.properties?.meta?.name;
    if (name) setTitle(name.data);
}

// The README of the dataset, under the files at its root
const readmePath = computed(() => {
    const readme = rootEntry.value?.properties?.readme;
    return !listing.currentPath.value && typeof readme === 'string' && readme ? readme : '';
});
// The README as the dataset lists it (its size, hash and time), null until it is known
const readmeEntry = ref(null);
// Raised when the README file changed (its hash or time), so the README panel reads the file again: not on every read of the
// root entry (a setting, the cover, an upload)
const readmeVersion = ref(0);
const readmeStamp = entry => (entry ? `${entry.hash ?? ''}|${entry.mtime ?? ''}` : '');
let readmeReads = 0;

/** Looks up the README entry of the root entry; the panel reads the file again only when that entry changed. */
async function syncReadme(root) {
    const path = root?.properties?.readme;
    const read = ++readmeReads;
    if (typeof path !== 'string' || !path) {
        readmeEntry.value = null;
        return;
    }
    let found;
    try {
        found = await dataset.listOne(path);
    } catch (e) {
        if (isAbort(e)) return;
        // Not found in the list: the panel tries the file itself, as it does not know its size
        found = { path };
    }
    if (read !== readmeReads) return;
    const changed = readmeStamp(found) !== readmeStamp(readmeEntry.value) || readmeEntry.value?.path !== found.path;
    readmeEntry.value = found;
    if (changed) readmeVersion.value++;
}

/**
 * Reads the root entry again, after a change to it: a setting saved in the Settings window, the README written, added,
 * moved or deleted. A read that fails keeps what the page has.
 */
async function reloadRoot() {
    try {
        const entries = await readRoot({ signal: requestSignal });
        if (entries?.length) applyRootEntry(entries[0]);
    } catch (e) {
        if (isAbort(e)) return;
        const busy = datasetBusyOf(e);
        if (busy) datasetBusy.enter(busy);
        // The page never had the dataset (its first read failed), so there is nothing to keep
        else if (!rootEntry.value && loadErrorKind(e)) showUnavailable(e);
        else console.warn('Could not read the dataset again:', e);
    }
}

// The README comes and goes with the list: an item of that path that the list or the tree gets, or loses
const READMES = ['README.md'];
const touchesReadme = paths => paths.some(path => READMES.includes(path));
const onItemsAdded = items => { if (touchesReadme((items || []).map(i => i.entry?.path))) reloadRoot(); };
const onEntriesDeleted = event => { if (touchesReadme(deletedPathsOf(event))) reloadRoot(); };
emitter.on('addItems', onItemsAdded);
emitter.on('deleteEntries', onEntriesDeleted);
onBeforeUnmount(() => {
    emitter.off('addItems', onItemsAdded);
    emitter.off('deleteEntries', onEntriesDeleted);
});

// The README panel's Open: the Markdown viewer, as a double click on the file
async function openReadme(path) {
    try {
        const entry = listing.files.value.find(f => f.entry.path === path)?.entry ?? await dataset.listOne(path);
        openItem({ label: ddb.pathutils.basename(entry.path), entry, path: dataset.remoteUri(entry.path) });
    } catch (e) {
        actions.showError(e, 'Readme');
    }
}

/** The page state in place of the panels, and nothing on the dataset in the header. @param {unknown} e */
function showUnavailable(e) {
    loadError.value = e;
    session.setUnavailable(true);
}

// The dataset's root entries (and its permissions and title) for the tree
async function rootNodes() {
    try {
        const entries = await readRoot({ signal: requestSignal });
        // The page is leaving for the share link of the dataset: it shows nothing of it
        if (!entries) return [];
        if (entries.length) applyRootEntry(entries[0]);
        loadViewsWhenOpen();
        return entries.map(e => ({
            icon: icons.getForType(e.type, e.path), label: ddb.utils.entryLabel(e), path: e.path,
            expanded: true, entry: e, isExpandable: ddb.entry.isDirectory(e)
        }));
    } catch (e) {
        // Left while loading
        if (isAbort(e)) return [];
        // An import or a rescan runs: the busy state, until it ends
        const busy = datasetBusyOf(e);
        if (busy) {
            datasetBusy.enter(busy);
            return [];
        }
        // Not there, not for this user, or sign in (with a session, a 401 has already sent the user
        // to Login): the page state, and the header offers nothing on the dataset
        if (loadErrorKind(e)) {
            showUnavailable(e);
        } else {
            actions.showError(e, 'Dataset');
        }
        return [];
    }
}

// ---- Saved views -----------------------------------------------------------------------

// Reads started later win: an answer that arrives after a newer read began is dropped
let viewsRead = 0;

/**
 * Loads the saved views. `fresh` skips the request cache, for a list that may have changed since
 * it was read. A failed read keeps the list the page has: none on the first read (the page works
 * without them), the last one read on a read again (a network blip on focus does not empty it).
 */
async function loadViews({ fresh = false } = {}) {
    const read = ++viewsRead;
    try {
        const loaded = await listViews(dataset, { fresh });
        if (read === viewsRead) views.value = loaded;
    } catch (e) {
        console.error('Cannot load the saved views:', e);
    }
}

// Reports are read like the views: reads started later win, and a failed read keeps the list the page has
let reportsRead = 0;
async function loadReports({ fresh = false } = {}) {
    const read = ++reportsRead;
    try {
        const loaded = await listReports(dataset, { fresh });
        if (read !== reportsRead) return;
        reports.value = loaded.reports;
        unreadableReports.value = loaded.unreadable;
    } catch (e) {
        console.error('Cannot load the reports:', e);
    }
}

// The views are read once the dataset answered (a busy one refuses them), and again when it opens after its busy state:
// what the next read of the root asks for, null once asked
let viewsWanted = { fresh: false };
function loadViewsWhenOpen() {
    if (!viewsWanted) return;
    loadViews(viewsWanted);
    loadReports(viewsWanted);
    viewsWanted = null;
}

// Views are saved in the map, another tab: the list catches up when this tab is back (not while the dataset is not open)
useEventListener(window, 'focus', () => {
    if (viewsWanted || pageState.value) return;
    loadViews({ fresh: true });
    loadReports({ fresh: true });
});
const viewActions = useViewActions({ dataset, dialogs, onChanged: () => loadViews({ fresh: true }) });
const reportActions = useReportActions({ dataset, org: String(route.params.org), ds: String(route.params.ds), dialogs, router, onChanged: () => loadReports({ fresh: true }) });

// ---- Bindings --------------------------------------------------------------------------

/** Events of the file list, the tree and the detail panel; `items` is what they act on. */
const commonEvents = items => ({
    openItem: onOpenItem,
    createFolder: actions.newFolder,
    upload: () => actions.upload(),
    importFromUrl: () => actions.importFromUrl(''),
    refresh,
    deleteSelecteditems: () => actions.remove(items()),
    moveSelectedItems: () => items().length === 1 && actions.rename(items()[0]),
    transferSelectedItems: () => actions.transfer(items()),
    openProperties: () => actions.properties(items()),
    setAsCover: actions.setAsCover,
    shareEmbed: actions.share,
    downloadItems,
    downloadBuildArtifact: downloadArtifact,
    downloadSplat,
    exportSplatTrainingData: actions.exportSplatTrainingData,
    runPhotogrammetry: actions.runPhotogrammetry,
    openAsText: node => actions.editText(node.entry),
    mergeMultispectral: actions.mergeMultispectral,
    maskBorders: actions.maskBorders,
    rescanEntries: actions.rescanEntries,
    alignGeoRaster: actions.align,
    extractItem: actions.extract,
    setCrs: actions.setCrs,
    copySelectedItems: clipboard.copy,
    cutSelectedItems: clipboard.cut,
    pasteFromClipboard: clipboard.paste,
    buildStarted: handleBuildStarted,
    buildError: handleBuildError
});
// The tree's operations act on what is selected in it, whatever the list shows (a folder of the tree is listed by what
// it holds)
const treeEvents = {
    ...commonEvents(() => activeTree()?.getTreeSelectionEntries() ?? []),
    selectAll: () => selectAll(true),
    error: e => actions.showError(e, 'Error'),
    shareView: viewActions.share,
    shareReport: reportActions.share,
    renameView: viewActions.rename,
    deleteView: viewActions.remove,
    newReport: () => reportActions.create(),
    editReport: reportActions.edit,
    duplicateReport: reportActions.duplicate,
    deleteReport: reportActions.remove
};
// Only the tree that is on the page drives the folder (the sidebar's, or on a phone the Browser tab's): what the other
// one reports is not heard
const folderEvents = { selectionChanged: onTreeSelection, currentUriChanged: onCurrentUriChanged, treeLoadStarted: onTreeLoadStarted, walkEnded: address.walkEnded };
const eventsOfTree = phone => ({
    ...treeEvents,
    ...Object.fromEntries(Object.entries(folderEvents).map(([name, handler]) => [name, (...args) => {
        if (phoneLayout.value !== phone || adoptionTakes(phone, name, name === 'treeLoadStarted' || name === 'walkEnded' ? args[0] : args[1])) return undefined;
        return handler(...args);
    }]))
});
const sidebarTreeEvents = eventsOfTree(false);
const phoneTreeEvents = eventsOfTree(true);
const fileEvents = { ...commonEvents(() => listing.selected.value), selectionChanged: onSelectionChanged };
// The blocks of the model in the folder shown, as one model in the 3D viewer: the detail panel's Open complete 3D model
const openModelSet = folder => openModelSetTab(params, folder);
const detailEvents = {
    close: closeDetail, open: file => onOpenItem(file), share: actions.share,
    // The summary of a selection of several items: the registry's Download and Delete
    downloadItems, deleteSelecteditems: () => actions.remove(listing.selected.value),
    buildStarted: handleBuildStarted, buildError: handleBuildError, selectAll, openModelSet, setCrs: actions.setCrs,
    // A bar of the folder's breakdown: its files are the selection of the list (which tells the page, as for a click), the
    // first in view
    selectType: key => explorer.value?.selectWhere?.(f => !!f.entry && !ddb.entry.isDirectory(f.entry) && breakdownKeyOf(f.entry) === key)
};

const treeProps = computed(() => ({ rootNodes, walkTarget: address.walkTarget, permissions: permissions.value, dataset, views: views.value, reports: reports.value, unreadableReports: unreadableReports.value }));
// The toolbar runs the actions of the registry with the handlers of the file list
const toolbarEvents = {
    ...fileEvents,
    toggleExpandedGrid: () => { expandedGrid.value = !expandedGrid.value; },
    setTileSize: size => { tileSizePref.value = size; },
    toggleDetails: () => {
        if (columnMode.value) detailColumnOpen.value = !detailColumnOpen.value;
        else if (drawerShown.value) closeDrawer();
        else drawer.value = 'open';
    },
    setViewMode: mode => {
        // Close any open context menu first
        window.dispatchEvent(new MouseEvent('click'));
        viewMode.value = mode;
    }
};
const toolbarContext = {
    getSelectedEntries: () => listing.selected.value,
    getFiles: () => listing.files.value,
    get permissions() { return folderPermissions.value; },
    dataset,
    get viewMode() { return viewMode.value; },
    get expandedGrid() { return expandedGrid.value; },
    get tileSize() { return tileSize.value; },
    // The toolbar's Details where the panel is a column or a drawer (the phone has its tab)
    get detailsOpen() { return phoneLayout.value ? undefined : showDetail.value; },
    selectAll,
    emit: (event, ...args) => toolbarEvents[event]?.(...args)
};
const tools = computed(() => explorerTools(toolbarContext));
const folderTools = computed(() => locationTools(toolbarContext));
const explorerProps = computed(() => ({
    files: listing.files.value, tools: tools.value, locationTools: folderTools.value, currentPath: listing.currentPath.value, dataset,
    permissions: permissions.value, isLoadingFiles: listing.isLoading.value, unreadable: listing.unreadable.value
}));

// ---- Session and lifecycle -------------------------------------------------------------

// The header reads the selection and the permissions, and asks for the settings
watch(listing.files, () => session.setSelectedFiles(listing.selected.value), { deep: true });
watch(canWrite, value => session.setCanWrite(value), { immediate: true });
watch(() => session.settingsRequests, () => actions.settings());

// The dataset was deleted while the page is open (an import that was cancelled or failed rolled
// back and deleted the dataset it created): the same page state as a dataset that
// is not there when it is opened. The Hub deletes nothing itself.
function onDatasetGone({ dataset: gone, error: e }) {
    if (datasetKey(gone) !== datasetKey(dataset) || loadError.value) return;
    loadError.value = e;
    session.setUnavailable(true);
}

// ---- Busy dataset ----------------------------------------------------------------------

// The dataset is busy (an import or a rescan runs): the 409 of its root said so, or the task store lists a task that
// keeps it busy (a rescan just started from Settings, one another user started). The panels go and the header offers
// nothing on the dataset until the task ends; then the panels come back and read the dataset again (the tree asks for
// its root, which reads the views again, and the builds are read). An import that did not succeed has its dataset
// deleted: the page goes back to the list, and the notice of the import says how it ended
const datasetBusy = useDatasetBusy({
    dataset: () => dataset,
    dialogs,
    enterFromStore: () => !loadKind.value,
    onChange: state => session.setUnavailable(!!state || !!loadKind.value),
    onEnded: ({ rolledBack }) => {
        if (rolledBack) {
            void router.replace(DATASETS_LIST);
            return;
        }
        if (loadKind.value) return;
        viewsWanted = { fresh: true };
        BuildManager.loadBuilds(dataset).catch(e => console.warn('Error loading builds:', e));
    }
});
// The page state in place of the panels: a dataset that did not load (it wins: one deleted while busy is not there), else busy
const pageState = computed(() => loadKind.value ?? (datasetBusy.busy.value ? LoadErrorKind.BUSY : null));

onMounted(() => {
    taskMonitor.on('datasetGone', onDatasetGone);
    taskMonitor.on('tasksUpdated', onTasksUpdated);
    document.getElementById('app').classList.add('fullpage');
    setTitle(params.ds);
    loadCreationDate();
    BuildManager.registerDataset(dataset);
    readTasksAccess();
    BuildManager.loadBuilds(dataset).catch(e => console.warn('Error loading builds:', e));
    watchBuildEvents(() => dataset, (message, title) => actions.showError(message, title));
});

/** When the dataset was created: the Registry's dataset list has it, the root entry does not. Read once. */
async function loadCreationDate() {
    try {
        // The list of the organization's datasets: only for a user who may read the organization (a visitor of a shared
        // dataset cannot; the date is left out, and the request the Registry would refuse is not sent)
        const organization = reg.Organization(params.org);
        if (!await organization.readableInfo({ skipUnauthorized: true })) return;
        const list = await organization.datasets({ slugs: [params.ds] });
        const mine = Array.isArray(list) ? list.find(d => d.slug === params.ds) : null;
        session.setCreationDate(mine?.creationDate ?? null);
    } catch (e) {
        if (!isAbort(e)) console.warn('Could not read when the dataset was created:', e);
    }
}

onBeforeUnmount(() => {
    taskMonitor.off('datasetGone', onDatasetGone);
    taskMonitor.off('tasksUpdated', onTasksUpdated);
    document.getElementById('app').classList.remove('fullpage');
    BuildManager.unregisterDataset(dataset);
    session.setUnavailable(false);
    session.setCreationDate(null);
});
</script>

<style scoped>
/* The Files tab: the list and the detail panel, the README under them */
.explorer-tab {
    display: flex;
    flex-direction: column;
    height: 100%;
}

.explorer-tab > .detail-layout {
    flex: 1 1 0;
    min-height: 0;
    height: auto;
}

.detail-layout {
    display: flex;
    height: 100%;
    overflow: hidden;
}

/* The file list keeps a width of its own: the panel gives way before it (below) */
.detail-main {
    flex: 1;
    min-width: 12rem;
    overflow: auto;
}

/* The width of the panel is a width token: it grows with the window up to 45rem, and the file list takes the
   rest; in a narrow row it shrinks, to 15rem at the least */
.detail-side {
    flex: 0 1 var(--ddb-panel-detail-width);
    min-width: 15rem;
    overflow-x: hidden;
    overflow-y: auto;
    border-left: var(--ddb-border-width) solid var(--ddb-border-medium);
}

/* What the panel holds wraps inside it: a value never makes the panel wider than its column */
.detail-side > * {
    min-width: 0;
    max-width: 100%;
}

/* Below lg (992px, libs/responsiveColumns.js) the panel does not share a narrow row with the file list (the values
   of the file clipped there): it opens over the list as a drawer */
@media (max-width: 991.98px) {
    .detail-layout {
        position: relative;
    }

    .detail-main.with-detail {
        flex: 1;
    }

    .detail-side {
        position: absolute;
        inset-block: 0;
        inset-inline-end: 0;
        z-index: 3;
        width: min(26rem, 100%);
        max-width: 100%;
        background: var(--ddb-bg-surface);
        box-shadow: var(--ddb-shadow-md);
    }
}
</style>
