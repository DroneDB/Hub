<template>
    <div id="table-view-container">
        <ContextMenu :items="contextMenu" />
        <Toolbar v-if="tools" :tools="tools" />
        <ExplorerLocationBar v-if="currentPath || locationTools.length" class="my-2 mx-3"
                             :path="currentPath" root-path="/" :files="files" :loading="isLoadingFiles" :tools="locationTools" @navigate="goToPath" />
        <!-- A click on the empty area clears the selection, Escape does it from the keyboard -->
        <div id="table-view" ref="tableview" :class="{ dropping }" role="presentation"
             @keydown.esc="clearSelection"
             @drop="explorerDropHandler($event)"
             @dragleave="explorerDragLeave($event)"
             @dragenter="explorerDragEnter($event)"
             @dragover.prevent
             @click="onClick"
             @contextmenu="onBackgroundContextMenu">
            <DataTable :value="sortedFiles" :paginator="false" scrollable scroll-height="flex" size="small"
                       data-key="path" striped-rows
                       :row-class="rowClass"
                       :pt="{ bodyRow: rowPt, table: tablePt, column: { bodyCell: cellPt } }"
                       @row-click="onRowClick"
                       @row-dblclick="onRowDblClick"
                       @row-contextmenu="onRowContextMenu">
                <Column header="" style="width: 3rem; text-align: center;">
                    <template #body="{ data }">
                        <i v-if="isBuildLoading(data)" class="fa-solid fa-circle-notch fa-spin loading-icon" />
                        <template v-else-if="expandedGrid">
                            <QueuedThumbnail v-if="getThumbnail(data)" class="thumb-preview" :src="getThumbnail(data)" :alt="data.label + ' preview'" @error="onThumbError(data)" />
                            <i v-else class="icon" :class="data.icon" />
                        </template>
                        <i v-else class="icon" :class="data.icon" />
                        <i v-if="getBuildBadge(data)" class="icon badge" :class="getBuildBadge(data)" :title="getBuildBadgeTooltip(data)" />
                    </template>
                </Column>
                <Column field="label" style="min-width: 12.5rem;">
                    <template #header>
                        <SortHeader label="Name" column="name" :sort-column="sortColumn" :direction="sortDirection" @sort="sortBy" />
                    </template>
                    <template #body="{ data }">
                        <span class="file-name">{{ data.label }}</span>
                    </template>
                </Column>
                <Column style="width: 7.5rem;" v-bind="columnFrom('md')">
                    <template #header>
                        <SortHeader label="Type" column="type" :sort-column="sortColumn" :direction="sortDirection" @sort="sortBy" />
                    </template>
                    <template #body="{ data }">
                        <span class="file-type">{{ getFileType(data) }}</span>
                    </template>
                </Column>
                <Column style="width: 6.25rem;">
                    <template #header>
                        <SortHeader label="Size" column="size" :sort-column="sortColumn" :direction="sortDirection" @sort="sortBy" />
                    </template>
                    <template #body="{ data }">
                        <span class="file-size">{{ getFileSize(data) }}</span>
                    </template>
                </Column>
                <Column style="width: 12rem" v-bind="columnFrom('lg')">
                    <template #header>
                        <SortHeader label="Modified" column="modified" :sort-column="sortColumn" :direction="sortDirection" @sort="sortBy" />
                    </template>
                    <template #body="{ data }">
                        <div class="file-date">
                            <div>{{ getModifiedDate(data) }}</div>
                            <small v-show="expandedGrid" class="relative-time">{{ getFileModifiedDateRel(data) }}</small>
                        </div>
                    </template>
                </Column>
                <template #empty>
                    <LoadingSpinner v-if="isLoadingFiles" />
                    <div v-else class="text-center p-4">
                        <FolderEmptyState :can-write="canUpload" :unreadable="unreadable" @upload="$emit('upload')" @import-from-url="$emit('importFromUrl')" />
                    </div>
                </template>
            </DataTable>
        </div>
    </div>
</template>

<script>
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import FolderEmptyState from './FolderEmptyState.vue';
import Toolbar from '@/features/dataset/explorer/HubToolbar.vue';
import Keyboard from '@/libs/keyboard';
import { getFileSizeDisplay, formatModifiedDate, formatModifiedTimeAgo } from '@/libs/propertiesUtils';
import emitter from '@/libs/eventBus';
import { buildStandardContextMenu } from '@/libs/contextMenuItems';
import { NO_PERMISSIONS, can, dragDropProps } from '@/libs/datasetPermissions';
import { permissionsInFolder } from './folderPermissions';
import { isBuildableFile, hasActiveBuild, isBuildLoading, getBuildBadge, getBuildBadgeTooltip } from '@/libs/build/buildHelpers';
import { canAskForThumbnail } from '@/libs/build/entryBuild';
import { getTypeDisplayName } from '@/libs/entryTypes';
import { sortFileRows, nextSort } from '@/libs/dataset/fileSort';
import { hasThumbnail } from '@/libs/entryTypeCapabilities';
import { thumbnailRequestSize, createThumbnailLoader } from '@/libs/thumbnailQueue';
import QueuedThumbnail from '@/components/QueuedThumbnail.vue';

import ddb from 'ddb';
const { pathutils, entry, thumbs } = ddb;

import ContextMenu from '@/features/dataset/explorer/ContextMenu';
import ExplorerLocationBar from '@/features/dataset/explorer/ExplorerLocationBar.vue';
import SortHeader from '@/components/SortHeader.vue';
import DataTable from 'primevue/datatable';
import Column from 'primevue/column';
import { getCurrentInstance, nextTick, useId, useTemplateRef, provide, onMounted, onBeforeUnmount } from 'vue';
import { useDragDrop } from '@/composables/useDragDrop';
import { useFileSelection } from '@/composables/useFileSelection';
import { useListNavigation } from '@/composables/useListNavigation';
import { useCutMarks } from '@/composables/useCutMarks';
import { columnFrom } from '@/libs/responsiveColumns';

// The preview of a row is a 48 px box that `object-fit: cover` fills along the long side of a 16:9 photo:
// 48 x 16 / 9 = 85.3, so 86 CSS px of bitmap; the request adds the pixel ratio (128 at 1x, 256 at 2x)
const ROW_PREVIEW_CSS_PX = 86;

/**
 * TableView - Flat-list table view for dataset files.
 *
 * Renders dataset entries in a sortable DataTable with multi-selection,
 * drag-and-drop support, and a context menu for file operations.
 */
export default {
    components: {
        LoadingSpinner, FolderEmptyState,
        Toolbar, ContextMenu, ExplorerLocationBar, SortHeader, DataTable, Column, QueuedThumbnail
    },
    inject: { showBuildConfirm: { default: null } },
    props: {
        files: { type: Array, required: true },
        currentPath: { type: String, default: null },
        tools: { type: Array, default: null },
        // The actions on the folder shown, after its path (libs/dataset/explorerTools locationTools)
        locationTools: { type: /** @type {import('vue').PropType<import('@/libs/dataset/explorerTools').ToolDescriptor[]>} */ (Array), default: () => [] },
        dataset: { type: Object, required: true },
        expandedGrid: { type: Boolean, default: false },
        // What the user may do in the dataset (libs/datasetPermissions.js): the actions of the menu and the toolbar, the drags
        permissions: { type: Object, default: () => NO_PERMISSIONS },
        isLoadingFiles: { type: Boolean, default: false },
        // The server refused the listing of the folder on show: the list says it cannot be read, and nothing is added to it
        unreadable: { type: Boolean, default: false }
    },
    emits: ['upload', 'importFromUrl', 'refresh', 'openItem', 'openAsText', 'moveSelectedItems', 'openProperties', 'shareEmbed', 'downloadItems', 'transferSelectedItems', 'setAsCover', 'createFolder', 'deleteSelecteditems', 'selectionChanged', 'buildStarted', 'buildError', 'mergeMultispectral', 'maskBorders', 'rescanEntries', 'alignGeoRaster', 'extractItem', 'setCrs', 'copySelectedItems', 'cutSelectedItems', 'pasteFromClipboard', 'downloadBuildArtifact', 'downloadSplat', 'exportSplatTrainingData', 'runPhotogrammetry', 'processOnComputer', 'openProject'],
    setup(props) {
        const instance = getCurrentInstance();
        // One tab stop: the table holds the focus and names its active row (aria-activedescendant)
        const nav = useListNavigation({
            count: () => instance.proxy.sortedFiles.length,
            horizontal: false,
            idPrefix: `${useId()}-row`,
            move: (index, mods) => instance.proxy.moveTo(index, mods),
            open: index => instance.proxy.openAt(index),
            toggle: index => instance.proxy.toggleAt(index)
        });
        // The previews of the rows load as they come into view, a few at a time, as the tiles of the grid do (a folder of
        // a thousand photos would start every request the browser's lazy loading lets through at once). The scroller is
        // the table's own; the previews observed before the table was in place measured against the viewport
        const tableview = useTemplateRef('tableview');
        const thumbnailLoader = createThumbnailLoader(() =>
            /** @type {HTMLElement | null} */ (tableview.value)?.querySelector('.p-datatable-table-container') ?? null);
        provide('thumbnailLoader', thumbnailLoader);
        onMounted(() => thumbnailLoader.visibility.reset());
        onBeforeUnmount(() => thumbnailLoader.visibility.disconnect());
        return {
            ...useDragDrop(dragDropProps({ get permissions() { return permissionsInFolder(props.permissions, props.unreadable); }, get currentPath() { return props.currentPath; } }), { selectedFiles: () => instance.proxy.selectedFiles }),
            // Ranges follow the rows as sorted on screen
            selection: useFileSelection(() => instance.proxy.sortedFiles, f => f.path),
            nav,
            columnFrom,
            ...useCutMarks(() => props.dataset)
        };
    },
    data: function () {
        const self = this;
        const ctx = {
            getSelectedEntries: () => self.selectedFiles,
            get permissions() { return self.folderPermissions; },
            get dataset() { return self.dataset; },
            get showBuildConfirm() { return self.showBuildConfirm; },
            emit: (...args) => self.$emit(...args),
            getFiles: () => self.files,
            selectAll: on => (on ? self.selectAll() : self.deselectAll()),
            component: self
        };

        let contextMenu = buildStandardContextMenu(ctx);

        return {
            loading: false,
            contextMenu,
            sortColumn: 'name',
            sortDirection: 'asc',
            thumbnailCache: new Map(), // path -> thumbnail URL, or null if unsupported/unavailable
            // Paths whose thumbnail failed to load (e.g. build artifact missing).
            // Component-scoped (cleared on mount / dataset switch) so failures
            // stick for this list without cross-dataset poisoning (Fix 1 Q7).
            failedThumbs: new Set()
        };
    },
    computed: {
        // Moving a file by a drag, and uploading to an empty folder
        // What the user may do in the folder on show: nothing in a folder that cannot be read
        folderPermissions: function () {
            return permissionsInFolder(this.permissions, this.unreadable);
        },
        canMove: function () {
            return can('entry.move', this.folderPermissions);
        },
        canUpload: function () {
            return can('entry.upload', this.folderPermissions);
        },
        selectedFiles: function () {
            return this.files.filter(f => f.selected);
        },
        sortedFiles: function() {
            return sortFileRows(this.files, this.sortColumn, this.sortDirection);
        },
        // The row the keyboard is on
        activePath: function () {
            return this.sortedFiles[this.nav.active.value]?.path;
        },
        // The table is the list: one tab stop, an ARIA grid of rows that can be selected
        tablePt: function () {
            return {
                role: 'grid',
                'aria-label': 'Files',
                'aria-multiselectable': 'true',
                'aria-activedescendant': this.nav.activeId.value,
                tabindex: 0,
                'data-file-list': '',
                onFocus: e => {
                    if (e.target !== e.currentTarget || this.nav.active.value >= 0) return;
                    this.nav.setActive(Math.max(0, this.sortedFiles.findIndex(f => f.selected)));
                },
                // The keys of the table or of a row, not of a sort button in the header
                onKeydown: e => {
                    if (e.target === e.currentTarget || e.target.closest('tbody tr')) this.nav.onKeydown(e);
                }
            };
        },
        // Row events find their file by the row's position (the header is row 0); the row's pass-through
        // options say whether it is selected (aria-selected) and name it for aria-activedescendant
        rowPt: function () {
            const fileOf = e => this.fileOfEvent(e);
            return ({ context }) => ({
                // Not a tab stop: the table holds the focus
                tabindex: -1,
                id: this.nav.idOf(context.index),
                'aria-selected': !!this.sortedFiles[context.index]?.selected,
                onDrop: e => {
                    const file = fileOf(e);
                    if (file) this.onDrop(e, file);
                },
                onDragenter: e => {
                    const file = fileOf(e);
                    if (file) this.itemDragEnter(e, file);
                    else e.preventDefault();
                },
                onDragover: e => {
                    const file = fileOf(e);
                    if (file) this.itemDragOver(e, file);
                    else e.preventDefault();
                },
                onDragleave: e => {
                    const file = fileOf(e);
                    if (file) this.itemDragLeave(e, file);
                }
            });
        },
        // A row is dragged by its cells: the table resets the draggable of the row itself on every mousedown
        // (its own row reordering, DataTable onRowMouseDown), a cell it leaves alone. The drag starts here and goes
        // no further up: the row's own dragstart would start the table's row reordering, whose insertion lines
        // then show over the rows the drag passes (and which puts a text of its own in the drag)
        cellPt: function () {
            return {
                draggable: this.canMove,
                onDragstart: e => {
                    e.stopPropagation();
                    const file = this.fileOfEvent(e);
                    if (file) this.startDrag(e, file);
                }
            };
        }
    },
    watch: {
        files: {
            handler() {
                // Reset loading state when files change (folder opened)
                this.loading = false;
                if (this.expandedGrid) this.prepareThumbnails();
            }
        },
        expandedGrid: {
            handler(enabled) {
                if (enabled) this.prepareThumbnails();
                else this.thumbnailCache.clear();
            },
            immediate: true
        },
        dataset: {
            handler() {
                // Dataset switch: reset the failed set so entries heal on the new dataset.
                this.failedThumbs.clear();
            }
        }
    },
    mounted: function () {
        // Failed-thumbnail tracking is component-scoped: fresh set per mount.
        this.failedThumbs.clear();
    },
    methods: {
        /** The file of the row an event happened in, by the row's position (the header is row 0). @param {Event} e */
        fileOfEvent(e) {
            const row = /** @type {HTMLElement} */ (e.target).closest('tr');
            return row ? this.sortedFiles[/** @type {HTMLTableRowElement} */ (row).rowIndex - 1] : undefined;
        },

        rowClass(data) {
            const classes = [];
            if (data.selected) classes.push('row-selected');
            if (this.activePath === data.path) classes.push('row-active');
            // Cut (Ctrl+X) and not pasted yet: dimmed
            if (this.isCut(data)) classes.push('row-cut');
            if (data.entry && this.dropTargetPath === data.entry.path) classes.push('drop-target');
            return classes.join(' ');
        },

        onRowClick(event) {
            this.handleSelection(event.originalEvent, event.data);
        },

        onRowDblClick(event) {
            this.handleOpen(event.data);
        },

        onRowContextMenu(event) {
            this.handleRightClick(event.originalEvent, event.data);
        },

        goToPath: function (path) {
            emitter.emit("folderOpened", pathutils.getTree(path));
        },

        // startDrag, onDrop and explorerDropHandler come from useDragDrop() (setup)

        // The empty area: the wrapper, the empty message, or the table outside its rows
        isBackground: function (target) {
            return target.id === 'table-view' || !!target.closest('.p-datatable-empty-message') || (!target.closest('tr') && !!target.closest('.p-datatable'));
        },

        onClick: function (e) {
            if (this.isBackground(e.target)) this.clearSelection();
        },

        // A right click on the empty area clears the selection first: the menu that opens is the
        // folder's (New folder, Upload, Paste, Select all, Refresh), as in a file manager
        onBackgroundContextMenu: function (e) {
            if (this.isBackground(e.target)) this.clearSelection();
        },

        selectAll: function () {
            this.selection.selectAll();
            this.applySelection();
        },

        deselectAll: function () {
            this.selection.clear();
            this.applySelection();
        },

        // The page is told too (no file): its detail panel follows the selection, and must not stay on a file that
        // is no longer selected
        clearSelection: function () {
            this.deselectAll();
            this.$emit('selectionChanged');
        },

        // The explorer items carry the selection (the map and the file grid share them)
        applySelection: function () {
            this.files.forEach(f => { f.selected = this.selection.has(f); });
        },

        select: function (file, mods) {
            this.selection.load(this.selectedFiles);
            this.selection.toggle(this.sortedFiles.indexOf(file), mods);
            this.applySelection();
        },

        handleOpen: async function (file) {
            if (entry.isDirectory(file.entry)) {
                this.loading = true;
                emitter.emit("folderOpened", pathutils.getTree(file.entry.path));
            } else {
                this.$emit('openItem', file);
            }
        },

        // ---- Keyboard (useListNavigation) ----
        // The arrows move the selection with the active row; Ctrl+arrow moves the active row only
        moveTo: function (index, { extend, keepSelection }) {
            const file = this.sortedFiles[index];
            if (!file) return;
            if (!keepSelection) {
                this.selection.load(this.selectedFiles);
                this.selection.toggle(index, { shift: extend });
                this.applySelection();
                this.$emit('selectionChanged', file);
            }
            this.reveal(index);
        },
        toggleAt: function (index) {
            const file = this.sortedFiles[index];
            if (!file) return;
            this.selection.load(this.selectedFiles);
            this.selection.toggle(index, { ctrl: true });
            this.applySelection();
            this.$emit('selectionChanged', file);
        },
        openAt: function (index) {
            const file = this.sortedFiles[index];
            if (file) this.handleOpen(file);
        },
        reveal: async function (index) {
            await nextTick();
            document.getElementById(this.nav.idOf(index))?.scrollIntoView?.({ block: 'nearest' });
        },
        /**
         * Shows the file of a dataset path to the user: it is the only selected row, the active one (the arrow keys go on
         * from it) and in view. The rows are `sortedFiles` (the table does not page or render only some rows: every row is
         * in the document, so the row scrolls into view). Returns false when the folder does not hold it. The page is told
         * as for a click (selectionChanged), so its detail panel follows the selection by its own rules.
         * @param {string} path  the dataset path of the file
         */
        revealFile: function (path) {
            return this.selectWhere(f => f.entry?.path === path);
        },
        /**
         * The rows that `matches` are the selection (the files of a type of the detail panel), the first one in the order
         * of the table active and in view, as revealFile does for one. Returns false, and changes nothing, when none matches.
         * @param {(file: any) => boolean} matches
         */
        selectWhere: function (matches) {
            const index = this.sortedFiles.findIndex(matches);
            if (index < 0) return false;
            this.selection.load(this.sortedFiles.filter(matches));
            this.applySelection();
            this.nav.setActive(index);
            this.$emit('selectionChanged', this.sortedFiles[index]);
            this.reveal(index);
            return true;
        },
        // The row clicked is the active one, and the table has the focus (not the row)
        activate: function (file) {
            this.nav.setActive(this.sortedFiles.indexOf(file));
            this.$refs.tableview?.querySelector('table')?.focus({ preventScroll: true });
        },

        handleSelection: function (evt, file) {
            this.activate(file);
            Keyboard.updateState(evt);
            this.select(file, { shift: Keyboard.isShiftPressed(), ctrl: Keyboard.isToggleSelectPressed() });
            this.$emit('selectionChanged', file);
        },

        handleRightClick: function (evt, file) {
            this.activate(file);
            Keyboard.updateState(evt);
            this.select(file, { right: true });
        },

        sortBy: function(column) {
            const next = nextSort(this.sortColumn, this.sortDirection, column);
            this.sortColumn = next.column;
            this.sortDirection = next.direction;
        },

        getFileType: function(file) {
            return getTypeDisplayName(file.entry.type);
        },

        getFileSize: function(file) {
            return getFileSizeDisplay(file.entry);
        },

        getModifiedDate: function(file) {
            return formatModifiedDate(file.entry.mtime);
        },

        getFileModifiedDateRel: function(file) {
            return formatModifiedTimeAgo(file.entry.mtime);
        },

        // Returns the cached thumbnail URL for a file, or null if unsupported/not yet available. A file that is not built
        // has none to ask for (the server answers 404): its row shows the type icon until the entry says it is built
        // (the listing read again when its build ends), and the preview is asked for then
        getThumbnail: function(file) {
            if (!canAskForThumbnail(file.entry)) return null;
            const cached = this.thumbnailCache.get(file.entry.path);
            return cached || null;
        },

        // Thumbnail failed to load (e.g. build not ready) - fall back to icon and
        // remember the path so the next prepareThumbnails() does not re-add the
        // same failing URL (avoids an unbounded retry loop on scroll).
        onThumbError: function(file) {
            this.failedThumbs.add(file.entry.path);
            this.thumbnailCache.delete(file.entry.path);
        },

        // Populate thumbnail URLs for the current file list (synchronous URL construction for ddb:// paths)
        prepareThumbnails: function() {
            this.thumbnailCache.clear();
            if (!this.files) return;

            for (const file of this.files) {
                if (!hasThumbnail(file.entry.type)) continue;
                // Skip paths whose thumbnail already failed in this component
                // instance; they heal on remount / dataset switch.
                if (this.failedThumbs.has(file.entry.path)) continue;
                try {
                    this.thumbnailCache.set(file.entry.path, thumbs.fetch(file.path, thumbnailRequestSize(ROW_PREVIEW_CSS_PX), file.entry.hash));
                } catch {
                    // Unsupported URI scheme or fetch error - fall back to icon
                }
            }
        },

        // Build management methods (delegated to shared helpers)
        isBuildableFile: function(file) {
            return isBuildableFile(this.dataset, file);
        },

        hasActiveBuild: function(file) {
            return hasActiveBuild(this.dataset, file);
        },

        isBuildLoading: function(file) {
            return isBuildLoading(this.dataset, file);
        },

        getBuildBadge: function(file) {
            return getBuildBadge(this.dataset, file);
        },

        getBuildBadgeTooltip: function(file) {
            return getBuildBadgeTooltip(this.dataset, file);
        },

        onTabActivated: function () {
            // Called when the tab becomes active
            // Currently no specific action needed for table view
        },

        onPanelResized: function () {
            // Called when the panel is resized
            // Currently no specific action needed for table view
        }
    }
}
</script>

<style scoped lang="scss">

#table-view-container {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
}

#table-view {
    width: 100%;
    height: 100%;
    overflow-y: auto;
    user-select: none;
    flex: 1;
    min-height: 0;
}

#table-view.dropping {
    background-color: var(--ddb-bg-hover);
    box-shadow: inset 0 0 var(--ddb-spacing-sm) var(--ddb-spacing-xs) var(--ddb-text-muted);
    cursor: copy;
}

#table-view :deep(.p-datatable) {
    .p-datatable-header-cell {
        user-select: none;
    }

    .p-datatable-row-action {
        cursor: pointer;
    }


    tr {
        cursor: pointer;
    }

    /* The table holds the focus; its active row shows the focus ring, only while the table has it */
    table:focus-visible {
        outline: none;
    }

    table:focus-visible tr.row-active {
        outline: var(--ddb-focus-ring-width) solid var(--ddb-focus-ring-color);
        outline-offset: calc(-1 * var(--ddb-focus-ring-width));
    }

    /* A second cue of the selection besides the tint: a bar on its left edge */
    tr.row-selected > td:first-child {
        box-shadow: inset 0.25rem 0 0 var(--ddb-primary);
    }

    tr.row-selected {
        background-color: var(--ddb-selected-bg) !important;

        &:hover {
            background-color: var(--ddb-selected-active-bg) !important;
        }
    }

    tr.row-cut {
        opacity: 0.5;
    }

    tr.drop-target > td {
        outline: 2px dashed var(--ddb-primary);
        outline-offset: -2px;
        background-color: var(--ddb-bg-hover) !important;
    }

    .loading-icon {
        color: var(--ddb-text-muted);
    }

    .thumb-preview {
        width: 48px;
        height: 48px;
        object-fit: cover;
        border-radius: 4px;
        display: block;
        margin: 0 auto;
    }

    .file-name {
        overflow-wrap: anywhere;
    }

    /* A sort header is a tap target */
    .sort-header {
        min-height: 2rem;
    }

    .file-size, .file-date {
        text-align: right;
        display: block;
    }

    /* A type name, a size and a date stay on one line ("Gaussian Splat", "3,18 GB"): their column grows to fit
       them, the Name column wraps instead */
    .file-type, .file-size, .file-date {
        white-space: nowrap;
    }

    .file-date .relative-time {
        font-size: 0.75rem;
        color: var(--ddb-text-muted);
        display: block;
    }
}
</style>
