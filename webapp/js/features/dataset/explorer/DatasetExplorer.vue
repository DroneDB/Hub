<template>
    <div id="explorer-container" class="fill-column">
        <!-- The container scrolls when its toolbar and path leave the files less than their least height (fill-column,
             app.scss): on a phone turned to landscape they go up with a scroll, and a whole tile shows. The files are
             the part that takes the rest (fill-rest) -->
        <ContextMenu :items="contextMenu" />
        <Toolbar v-if="tools" :tools="tools" />
        <ExplorerLocationBar v-if="currentPath || locationTools.length" class="mt-2 mx-3"
                             :path="currentPath" root-path="/" :files="files" :loading="isLoadingFiles" :tools="locationTools" @navigate="goToPath" />
        <!-- A list of files is a listbox; an empty folder is not (its empty state has buttons of its own), the
             drop area stays -->
        <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- a listbox (bound role) while it has files; empty, its keys and clicks only clear a selection and it is the drop area -->
        <div id="explorer" ref="explorer" class="fill-rest" :class="{ loading, dropping, virtual: virtualGrid }"
             :style="{ '--grid-cell-width': gridCellWidth + 'px' }"
             :role="hasFiles ? 'listbox' : undefined" :aria-label="hasFiles ? 'Files' : undefined"
             :aria-multiselectable="hasFiles ? 'true' : undefined" :tabindex="hasFiles ? 0 : undefined" data-file-list
             :aria-activedescendant="hasFiles ? nav.activeId.value : undefined"
             @click="onClick" @contextmenu="onBackgroundContextMenu" @focus="onFocus" @keydown="onKeydown" @keydown.esc="clearSelection"
             @drop="explorerDropHandler($event)" @dragleave="explorerDragLeave($event)"
             @dragenter="explorerDragEnter($event)" @dragover.prevent>
            <div v-if="isLoadingFiles && files.length === 0" class="explorer-notice m-3">
                <LoadingSpinner />
            </div>
            <div v-else-if="files.length === 0" class="explorer-notice text-center m-3">
                <FolderEmptyState :can-write="canUpload" :unreadable="unreadable" @upload="$emit('upload')" @import-from-url="$emit('importFromUrl')" />
            </div>
            <!-- Large folders: only the rows on screen are rendered -->
            <VirtualScroller v-else-if="virtualGrid" ref="grid" v-slot="{ item: row }" class="thumbnail-grid"
                             :items="gridRows" :item-size="gridRowHeight" :min-height="0">
                <div class="thumbnail-row" :style="{ '--grid-columns': gridColumns }">
                    <div v-for="{ file: f, idx } in row.cells" :key="'E,' + f.path" class="grid-cell" role="presentation" :draggable="canMove" :class="{ 'drop-target': dropTargetPath !== null && dropTargetPath === f.entry.path }"
                         @dragstart="startDrag($event, f)" @drop="onDrop($event, f)"
                         @dragenter="itemDragEnter($event, f)" @dragover="itemDragOver($event, f)"
                         @dragleave="itemDragLeave($event, f)">
                        <Thumbnail :id="nav.idOf(idx)" ref="thumbs" :file="f" :data-idx="idx" :active="nav.active.value === idx" :lazy-load="true" :dataset="dataset" :cut="isCut(f)"
                                   :size="thumbnailSize" @clicked="handleSelection" @open="handleOpen" />
                    </div>
                </div>
            </VirtualScroller>
            <template v-else>
                <div v-for="(f, idx) in files" :key="'E,' + f.path" class="grid-cell" role="presentation" :draggable="canMove" :class="{ 'drop-target': dropTargetPath !== null && dropTargetPath === f.entry.path }"
                     @dragstart="startDrag($event, f)" @drop="onDrop($event, f)"
                     @dragenter="itemDragEnter($event, f)" @dragover="itemDragOver($event, f)"
                     @dragleave="itemDragLeave($event, f)">
                    <Thumbnail :id="nav.idOf(idx)" ref="thumbs" :file="f" :data-idx="idx" :active="nav.active.value === idx" :lazy-load="true" :dataset="dataset" :cut="isCut(f)"
                               :size="thumbnailSize" @clicked="handleSelection" @open="handleOpen" />
                </div>
            </template>
        </div>
    </div>
</template>

<script>
import Thumbnail from './EntryThumbnail.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import FolderEmptyState from './FolderEmptyState.vue';
import VirtualScroller from '@/components/VirtualScroller.vue';
import { createThumbnailLoader } from '@/libs/thumbnailQueue';
import { gridCellWidth as cellWidthOf, tileHeight, tileThumbnailSize } from './tileGeometry';

// Folders at least this large render as a virtual grid
const VIRTUAL_GRID_MIN_FILES = 200;

// A computed font size in px, or 16 where there is none (no layout)
const fontSizePx = el => {
    const px = el ? parseFloat(getComputedStyle(el).fontSize) : NaN;
    return Number.isFinite(px) && px > 0 ? px : 16;
};
import Toolbar from '@/features/dataset/explorer/HubToolbar.vue';
import Keyboard from '@/libs/keyboard';
import Mouse from '@/libs/mouse';
import emitter from '@/libs/eventBus';
import { buildStandardContextMenu } from '@/libs/contextMenuItems';
import { NO_PERMISSIONS, can, dragDropProps } from '@/libs/datasetPermissions';
import { permissionsInFolder } from './folderPermissions';
import { isBuildableFile, hasActiveBuild } from '@/libs/build/buildHelpers';

import ddb from 'ddb';
const { pathutils } = ddb;

import { entry } from 'ddb';
import ContextMenu from '@/features/dataset/explorer/ContextMenu';
import ExplorerLocationBar from '@/features/dataset/explorer/ExplorerLocationBar.vue';
import { getCurrentInstance, nextTick, useId } from 'vue';
import { useDragDrop } from '@/composables/useDragDrop';
import { useFileSelection } from '@/composables/useFileSelection';
import { useListNavigation } from '@/composables/useListNavigation';
import { useCutMarks } from '@/composables/useCutMarks';

export default {
    name: 'DatasetExplorer',
    components: {
        Thumbnail, LoadingSpinner, FolderEmptyState, Toolbar, ContextMenu, ExplorerLocationBar, VirtualScroller
    },
    // Thumbnails load as they come into view, a few at a time
    provide: function () {
        // #explorer clips the virtual grid too: one root for both layouts
        this.thumbnailLoader ??= createThumbnailLoader(() => this.$refs.explorer ?? null);
        return { thumbnailLoader: this.thumbnailLoader };
    },
    inject: { showBuildConfirm: { default: null } },
    props: {
        files: { type: Array, required: true },
        currentPath: { type: String, default: null },
        tools: { type: Array, default: null },
        // The actions on the folder shown, after its path (libs/dataset/explorerTools locationTools)
        locationTools: { type: /** @type {import('vue').PropType<import('@/libs/dataset/explorerTools').ToolDescriptor[]>} */ (Array), default: () => [] },
        dataset: { type: Object, required: true },
        // What the user may do in the dataset (libs/datasetPermissions.js): the actions of the menu and the toolbar, the drags
        permissions: { type: Object, default: () => NO_PERMISSIONS },
        isLoadingFiles: { type: Boolean, default: false },
        // The server refused the listing of the folder on show: the list says it cannot be read, and nothing is added to it
        unreadable: { type: Boolean, default: false },
        // The size of the thumbnails: 's' (128 px), 'm' (192) or 'l' (256)
        tileSize: { type: String, default: 's' }
    },
    emits: ['upload', 'importFromUrl', 'refresh', 'openItem', 'openAsText', 'moveSelectedItems', 'openProperties', 'shareEmbed', 'downloadItems', 'transferSelectedItems', 'setAsCover', 'createFolder', 'deleteSelecteditems', 'buildStarted', 'buildError', 'selectionChanged', 'mergeMultispectral', 'maskBorders', 'rescanEntries', 'alignGeoRaster', 'extractItem', 'setCrs', 'copySelectedItems', 'cutSelectedItems', 'pasteFromClipboard', 'downloadBuildArtifact', 'downloadSplat', 'exportSplatTrainingData', 'runPhotogrammetry', 'processOnComputer', 'openProject'],
    setup(props) {
        const instance = getCurrentInstance();
        // One tab stop: the list holds the focus and names its active tile (aria-activedescendant)
        const nav = useListNavigation({
            count: () => props.files.length,
            columns: () => instance.proxy.columnCount(),
            idPrefix: `${useId()}-tile`,
            move: (index, mods) => instance.proxy.moveTo(index, mods),
            open: index => instance.proxy.openAt(index),
            toggle: index => instance.proxy.toggleAt(index)
        });
        return {
            ...useDragDrop(dragDropProps({ get permissions() { return permissionsInFolder(props.permissions, props.unreadable); }, get currentPath() { return props.currentPath; } }), { selectedFiles: () => instance.proxy.selectedFiles }),
            selection: useFileSelection(() => props.files, f => f.path),
            nav,
            // Cut items are dimmed until they are pasted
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
            // Every file of the folder, rendered or not (the virtual grid renders only some)
            getFiles: () => self.files,
            selectAll: on => (on ? self.selectAll() : self.deselectAll()),
            component: self
        };

        const contextMenu = buildStandardContextMenu(ctx);

        return {
            loading: false,
            contextMenu,
            gridColumns: 6,
            // The width of the explorer, 0 until measured
            gridWidth: 0,
            // The font sizes the tiles are laid out with (the body font grows on phones)
            rootFontPx: 16,
            fontPx: 16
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
        // A list of files is the one tab stop of the files; an empty folder is no listbox
        hasFiles: function () {
            return this.files.length > 0;
        },
        selectedFiles: function () {
            return this.files.filter(f => f.selected);
        },
        virtualGrid: function () {
            return this.files.length >= VIRTUAL_GRID_MIN_FILES;
        },
        // The side of the thumbnail, in px at a 16 px root font
        thumbnailSize: function () {
            return tileThumbnailSize(this.tileSize);
        },
        // The narrowest grid column: the thumbnail and what is around it
        gridCellWidth: function () {
            return cellWidthOf(this.thumbnailSize);
        },
        // As tall as a tile: the rows are placed absolutely, a taller tile would draw into the next one
        gridRowHeight: function () {
            return tileHeight({ rootFontPx: this.rootFontPx, fontPx: this.fontPx, size: this.thumbnailSize });
        },
        // The files in rows of `gridColumns`, each with its index in `files` (range selection)
        gridRows: function () {
            const rows = [];
            const cols = this.gridColumns;
            for (let i = 0; i < this.files.length; i += cols) {
                rows.push({
                    key: i,
                    cells: this.files.slice(i, i + cols).map((file, j) => ({ file, idx: i + j }))
                });
            }
            return rows;
        },
    },
    watch: {
        // Another thumbnail size: the cells are another width
        thumbnailSize: function (size, before) {
            this.keepPlace(before, () => { this.fitColumns(); });
        },
        // Another folder: the keyboard starts again from its first tile
        files() {
            this.nav.active.value = -1;
        }
    },
    mounted: function () {
        this.measureFonts();
        // Columns of the virtual grid follow the explorer's width, its rows the font size (which
        // changes with the viewport width, so a resize reads it again)
        if (typeof ResizeObserver !== 'undefined') {
            // Another width (the window, the detail panel opened or closed) that changes the columns moves the tiles to
            // other rows: the tile the user was on stays in view. The plain grid is laid out at the new width already
            // when this is called: its columns are compared with the last ones seen
            let seenColumns = 0;
            this._resizeObserver = new ResizeObserver(entries => {
                const width = entries[0]?.contentRect?.width ?? 0;
                if (width > 0) {
                    this.keepPlace(this.thumbnailSize, () => {
                        this.gridWidth = width;
                        this.fitColumns();
                        const columns = this.columnCount();
                        const moved = seenColumns > 0 && columns !== seenColumns;
                        seenColumns = columns;
                        return moved;
                    });
                }
                this.measureFonts();
            });
            this._resizeObserver.observe(this.$refs.explorer);
        }
    },
    beforeUnmount: function () {
        this._resizeObserver?.disconnect();
        this.thumbnailLoader.visibility.disconnect();
    },
    methods: {
        // `relayout` lays the grid out again (false: it did not move a tile). The tile the keyboard or the last click is
        // on (else the first one on screen in the virtual grid, laid out at the thumbnail side `laidOutAt` until then)
        // stays in view once the grid is laid out again
        keepPlace: async function (laidOutAt, relayout) {
            const active = this.nav.active.value;
            const first = active < 0 && this.virtualGrid ? this.firstShownIndex(laidOutAt) : -1;
            if (relayout() === false || (active < 0 && first < 0)) return;
            await nextTick();
            if (active >= 0) this.reveal(active);
            else this.$refs.grid?.scrollToIndex(Math.floor(first / this.gridColumns));
        },
        // The columns of the virtual grid: as many cells as the width holds
        fitColumns: function () {
            if (this.gridWidth > 0) this.gridColumns = Math.max(1, Math.floor(this.gridWidth / this.gridCellWidth));
        },
        // The first file of the top row on screen in the virtual grid laid out at the thumbnail side `size`
        // (-1 at the top: nothing to keep in view)
        firstShownIndex: function (size) {
            const top = this.$refs.grid?.scrollElement?.scrollTop ?? 0;
            if (top <= 0) return -1;
            const row = Math.floor(top / tileHeight({ rootFontPx: this.rootFontPx, fontPx: this.fontPx, size }));
            return Math.min(this.files.length - 1, row * this.gridColumns);
        },
        // The tile names inherit the explorer's font size; the tile spacing is in rem
        measureFonts: function () {
            this.rootFontPx = fontSizePx(document.documentElement);
            this.fontPx = fontSizePx(this.$refs.explorer);
        },

        goToPath: function (path) {
            emitter.emit("folderOpened", pathutils.getTree(path));
        },

        // startDrag, onDrop and explorerDropHandler come from useDragDrop() (setup)


        onClick: function (e) {

            // Clicked an empty area
            if (e.target.id === 'explorer') {
                this.clearSelection();
            }
        },
        // A right click on the empty area clears the selection first: the menu that opens is the
        // folder's (New folder, Upload, Paste, Select all, Refresh), as in a file manager
        onBackgroundContextMenu: function (e) {
            if (!(e.target instanceof Element) || !e.target.closest('.thumbnail')) this.clearSelection();
        },
        selectAll: function () {
            this.selection.selectAll();
            this.applySelection();
        },
        deselectAll: function () {
            this.selection.clear();
            this.applySelection();
        },
        clearSelection: function () {
            this.deselectAll();
            this.$emit('selectionChanged');
        },

        // The explorer items carry the selection (the map and the file list share them)
        applySelection: function () {
            this.files.forEach(f => { f.selected = this.selection.has(f); });
        },
        handleOpen: async function (thumb) {
            const file = thumb.file;

            if (entry.isDirectory(file.entry)) {
                thumb.loading = true; // Show loading spinner
                emitter.emit("folderOpened", pathutils.getTree(file.entry.path));
            } else {
                this.$emit('openItem', file);
            }
        },
        // ---- Keyboard (useListNavigation) ----
        onKeydown: function (e) {
            // Keys of the list itself, not of something inside it
            if (e.target === e.currentTarget) this.nav.onKeydown(e);
        },
        // Focus enters on the first selected tile, else the first
        onFocus: function (e) {
            if (e.target !== e.currentTarget || this.nav.active.value >= 0) return;
            this.nav.setActive(Math.max(0, this.files.findIndex(f => f.selected)));
        },
        // Tiles per row: the columns the grid lays out (the virtual grid counts them itself)
        columnCount: function () {
            if (!this.virtualGrid && this.$refs.explorer) {
                const tracks = getComputedStyle(this.$refs.explorer).gridTemplateColumns.split(' ').filter(t => /^[\d.]+px$/.test(t)).length;
                if (tracks > 0) return tracks;
            }
            return this.gridColumns;
        },
        // The arrows move the selection with the active tile; Ctrl+arrow moves the active tile only
        moveTo: function (index, { extend, keepSelection }) {
            const file = this.files[index];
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
            const file = this.files[index];
            if (!file) return;
            this.selection.load(this.selectedFiles);
            this.selection.toggle(index, { ctrl: true });
            this.applySelection();
            this.$emit('selectionChanged', file);
        },
        openAt: function (index) {
            const file = this.files[index];
            if (file) this.handleOpen({ file });
        },
        // Scrolls the active tile into view (the virtual grid renders only the rows on screen)
        reveal: async function (index) {
            const el = () => document.getElementById(this.nav.idOf(index));
            if (!el() && this.virtualGrid) {
                this.$refs.grid?.scrollToIndex(Math.floor(index / this.columnCount()));
                await nextTick();
            }
            el()?.scrollIntoView?.({ block: 'nearest' });
        },

        /**
         * Shows the file of a dataset path to the user: it is the only selected item, the active one (the arrow keys
         * go on from it) and in view, also in the virtual grid. Returns false when the folder does not hold it. The
         * page is told as for a click (selectionChanged), so its detail panel follows the selection by its own rules.
         * @param {string} path  the dataset path of the file
         */
        revealFile: function (path) {
            return this.selectWhere(f => f.entry?.path === path);
        },
        /**
         * The files that `matches` are the selection (the files of a type of the detail panel), the first one active and
         * in view, as revealFile does for one. Returns false, and changes nothing, when none matches.
         * @param {(file: any) => boolean} matches
         */
        selectWhere: function (matches) {
            const index = this.files.findIndex(matches);
            if (index < 0) return false;
            this.selection.load(this.files.filter(matches));
            this.applySelection();
            this.nav.setActive(index);
            this.$emit('selectionChanged', this.files[index]);
            this.reveal(index);
            return true;
        },

        handleSelection: function (thumb, mouseBtn) {
            if (!thumb) return;
            const file = thumb.file;
            // A click makes its tile the active one
            this.nav.setActive(this.files.indexOf(file));
            this.selection.load(this.selectedFiles);
            this.selection.toggle(this.files.indexOf(file),
                { shift: Keyboard.isShiftPressed(), ctrl: Keyboard.isToggleSelectPressed(), right: mouseBtn === Mouse.RIGHT });
            this.applySelection();
            this.$emit('selectionChanged', file);
        },

        scrollTo: function (file) {
            if (this.virtualGrid) {
                const idx = this.files.indexOf(file);
                if (idx >= 0) this.$refs.grid?.scrollToIndex(Math.floor(idx / this.gridColumns));
                return;
            }
            const thumb = (this.$refs.thumbs || []).find(t => t.file === file);
            if (thumb) {
                // The tile element by its ref (EntryThumbnail's $el is a text node in a development build)
                this.$refs.explorer.scrollTo(0, thumb.$refs.tile.offsetTop - this.$el.offsetTop - 12);
            }
        },

        // Build management methods (delegated to shared helpers)
        isBuildableFile: function(file) {
            return isBuildableFile(this.dataset, file);
        },

        hasActiveBuild: function(file) {
            return hasActiveBuild(this.dataset, file);
        }
    }
}
</script>

<style scoped>
/* As many cells as fit at the cell width (the virtual grid counts the same). The cells keep that width and the rest
   of the row stays empty: stretched cells moved every tile by some pixels when the detail panel opened or closed */
#explorer {
    display: grid;
    grid-template-columns: repeat(auto-fill, var(--grid-cell-width));
    align-items: start;
    align-content: start;
    width: 100%;
    height: 100%;
    padding: 0.5rem;
    overflow-y: auto;
    user-select: none;
    transition: opacity 0.25s ease;

    &.loading {
        opacity: 0.5;
        pointer-events: none;
    }

    &.dropping {
        background-color: var(--ddb-bg-hover);
        box-shadow: inset 0 0 var(--ddb-spacing-sm) var(--ddb-spacing-xs) var(--ddb-text-muted);
        cursor: copy;
    }

    > .explorer-notice {
        grid-column: 1 / -1;
    }

}

/* The list holds the focus; its active tile shows the focus ring, only while the list has it */
#explorer:focus-visible {
    outline: none;
}

#explorer:focus-visible :deep(.thumbnail.active) {
    outline: var(--ddb-focus-ring-width) solid var(--ddb-focus-ring-color);
    outline-offset: calc(-1 * var(--ddb-focus-ring-width));
}

#explorer-container {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
}
#explorer.virtual {
    display: block;
    overflow: hidden;
}

.thumbnail-grid {
    height: 100%;
}

.thumbnail-row {
    display: grid;
    grid-template-columns: repeat(var(--grid-columns), var(--grid-cell-width));
    align-items: start;
}

.grid-cell {
    display: flex;
    justify-content: center;
    min-width: 0;
}

/* The cell a drag is over, in both layouts (the virtual grid nests its cells in rows) */
.grid-cell.drop-target {
    outline: 2px dashed var(--ddb-primary);
    outline-offset: -2px;
    background-color: var(--ddb-bg-hover);
    border-radius: var(--ddb-radius-sm);
}
</style>
