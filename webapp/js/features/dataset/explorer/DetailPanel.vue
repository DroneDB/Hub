<template>
    <div v-if="multiple || file || folder" class="detail-panel" role="region" :aria-label="multiple ? 'Selection' : file ? 'File details' : 'Folder details'">
        <!-- One line: the icon, the name (an ellipsis in the middle keeps its extension), a small Deselect while something
             is selected (the registry's Clear selection) and a small Close -->
        <div class="detail-header">
            <h3 class="detail-title">
                <i class="detail-title-icon" :class="multiple ? 'fa-regular fa-square-check' : file ? file.icon : 'fa-regular fa-folder-open'" aria-hidden="true" />
                <span v-if="multiple" class="detail-title-text" :title="summary.summary">{{ summary.countText }} selected</span>
                <TruncatedName v-else :text="file ? file.label : folder.name" />
            </h3>
            <Button v-if="clearAction.visible && clearAction.enabled" class="detail-deselect" severity="secondary" text size="small"
                    label="Deselect" :title="clearAction.label" @click="clearAction.run()" />
            <Button class="detail-close" severity="secondary" text rounded size="small" title="Close" aria-label="Close"
                    icon="fa-solid fa-xmark" @click="handleClose" />
        </div>

        <!-- Several items selected: the summary of the selection, not the properties of one file -->
        <div v-if="multiple" ref="detailContent" class="detail-content selection-summary">
            <!-- The size under the title, not in it: the title shares its line with Deselect and Close -->
            <p class="selection-size">Total size: {{ summary.sizeText }}</p>
            <p v-if="summary.hasFolder" class="selection-note">The size does not count what is inside the folders.</p>
            <p class="selection-types">{{ summary.typesText }}</p>
            <ul class="selection-names text-selectable">
                <li v-for="name in summary.names" :key="name">{{ name }}</li>
                <li v-if="summary.more">and {{ summary.more }} more</li>
            </ul>
            <div v-if="selectionActions.length" class="actions-section">
                <div class="action-buttons">
                    <Button v-for="a in selectionActions" :key="a.id" :severity="a.danger ? 'danger' : 'secondary'" :outlined="a.danger"
                            :icon="a.icon" :label="a.label" :disabled="!a.enabled" :title="a.disabledReason || undefined" @click="a.run()" />
                </div>
            </div>
        </div>

        <div v-else-if="file" ref="detailContent" class="detail-content">
            <!-- Thumbnail section -->
            <div v-if="hasThumbnailSupport" class="thumbnail-section">
                <div ref="thumbnailContainer" class="thumbnail-container">
                    <img v-if="thumbnail && !loading && !buildLoading"
                         :src="thumbnail" alt="Preview"
                         class="detail-thumbnail"
                         @error="handleImageError">

                    <i v-else-if="file.icon && !loading && !buildSpinning"
                       class="icon massive"
                       :class="file.icon" />

                    <i v-if="buildSpinning || loading" class="fa-solid fa-circle-notch fa-spin loading massive" />

                    <div v-if="shouldShowBuildBadge" class="build-status" :class="buildBadgeClass">
                        <i class="icon" :class="buildBadgeIcon" />
                        <span>{{ buildBadgeLabel }}</span>
                    </div>
                </div>
            </div>

            <!-- Build status explanation (queued/pending/not built) -->
            <div v-if="buildExplanation" class="build-explanation-section">
                <MessageBox :severity="buildExplanation.severity">
                    {{ buildExplanation.text }}
                </MessageBox>
            </div>

            <!-- Properties section -->
            <div class="properties-section text-selectable">
                <PropsTable v-if="allProperties" :obj="allProperties" :preserve-order="true" :copyable-values="copyableValues"
                            :row-notes="rowNotes" :entry-type="file.entry.type" :grouped="!isDatasetRoot" />
            </div>

            <!-- Actions section -->
            <div class="actions-section">
                <div class="action-buttons">
                    <Button severity="secondary" :icon="openAction.icon" :label="openAction.label" @click="handleOpen" />
                    <Button v-if="canShare" severity="secondary" icon="fa-solid fa-share-nodes" label="Share/Embed" @click="handleShare" />
                    <Button v-if="canBuild" severity="secondary"
                            icon="fa-solid fa-gear" label="Build" @click="handleBuild" />
                    <Button v-if="canSetCrs" severity="secondary" icon="fa-solid fa-earth-europe" label="Set Coordinate System"
                            @click="$emit('setCrs', file)" />
                    <Button v-if="isGeoraster" severity="secondary" :icon="COMPARE_ICON" label="Compare to"
                            title="Compare this georaster with others of the dataset" @click="handleCompareTo" />
                </div>
            </div>

            <!-- Saved views that show this file -->
            <section v-if="usedInViews.length" class="views-section">
                <h4>
                    <i :class="VIEWS_ICON" aria-hidden="true" />
                    <span>Used in views</span>
                </h4>
                <ul class="views-list">
                    <li v-for="v in usedInViews" :key="v.uid">
                        <a class="view-link" :href="viewUrl(v)" target="_blank" rel="noopener" :title="`Open the view in a new tab: ${v.name}`">
                            <i class="view-icon" :class="SAVED_VIEW_ICON" aria-hidden="true" />
                            <span class="view-name">{{ v.name }}</span>
                            <i class="view-new-tab fa-solid fa-arrow-up-right-from-square" aria-hidden="true" />
                        </a>
                    </li>
                </ul>
            </section>
        </div>

        <!-- Nothing selected: the folder on show. The panel stays where it is, so the list keeps its width -->
        <div v-else class="detail-content selection-summary">
            <FolderBreakdown :items="folder.items" @select="key => $emit('selectType', key)" />
            <div v-if="folderActions.length" class="folder-actions">
                <div class="action-buttons">
                    <Button v-for="a in folderActions" :key="a.id" severity="secondary" :icon="a.icon" :label="a.label" @click="a.run()" />
                </div>
            </div>
            <p class="selection-note">Select an item to see its details.</p>
        </div>
    </div>
    <div v-else class="detail-panel-empty">
        <MessageBox severity="info">
            <strong>No Selection</strong><br>
            Select an item to view its details
        </MessageBox>
    </div>
</template>

<script>
import { thumbs } from 'ddb';
import { thumbnailRequestSize } from '@/libs/thumbnailQueue';
import BuildManager from '@/libs/build/buildManager';
import { isBuildableType, hasThumbnail } from '@/libs/entryTypeCapabilities';
import { isGeoraster as isGeorasterEntry } from '@/libs/entryTypes';
import { isAffectedEntry, canSetRasterCrs, noPositionText } from '@/libs/rasterCrs';
import { openPresentation, resolveAction } from '@/libs/dataset/explorerActions';
import { NO_PERMISSIONS, can } from '@/libs/datasetPermissions';
import { describeSelection } from '@/libs/dataset/selection';
import { canBuildFile, isFileBuilt } from '@/libs/build/buildHelpers';
import { describeEntryPendingBuild } from '@/libs/build/pendingBuild';
import { shownBuildStatus, activeBuildState, canAskForThumbnail, BUILD_WORDS, notBuiltText } from '@/libs/build/entryBuild';
import ddb from 'ddb';
import { mapState } from 'pinia';
import { useDatasetSessionStore } from '@/stores/datasetSession';
import PropsTable from '@/features/dataset/explorer/PropsTable.vue';
import FolderBreakdown from '@/features/dataset/explorer/FolderBreakdown.vue';
import { useBandNames } from '@/composables/useBandNames';
import TruncatedName from '@/components/TruncatedName.vue';
import Button from 'primevue/button';
import MessageBox from '@/components/MessageBox.vue';
import { buildAllProperties, buildCopyableValues, buildRowNotes, isDirectory, getFileTypeName, getFileSizeDisplay, formatModifiedDate } from '@/libs/propertiesUtils';
import { usePreference } from '@/composables/usePreference';
import { PREF, PREF_DEFAULTS } from '@/libs/preferences';
import { savedViewUrl, fileViewUrl, openInNewTab } from '@/libs/views/viewLinks';
import { returnFolderOf } from '@/libs/dataset/datasetLinks';
import { viewsUsing } from '@/libs/views/viewStore';
import { COMPARE_ICON, VIEWS_ICON } from '@/libs/glyphs';
import { SAVED_VIEW_ICON } from '@/libs/datasetGroupInfo';
import { isSameDataset } from '@/libs/build/datasetIdentity';

// The preview box is as wide as the panel, and as high as 18.75rem at most (css); a box that is not measured
// yet (the panel is not on the page) is taken as 400 CSS px wide
const PREVIEW_FALLBACK_CSS_PX = 400;
const PREVIEW_MAX_HEIGHT_CSS_PX = 300;

export default {
    components: { PropsTable, FolderBreakdown, TruncatedName, Button, MessageBox },
    // The page asks before rebuilding (useDatasetActions.confirmBuild)
    inject: { showBuildConfirm: { default: null } },
    props: {
        file: {
            type: Object,
            required: false,
            default: null
        },
        dataset: {
            type: Object,
            default: null
        },
        // The dataset's saved views (libs/views/viewStore listViews)
        views: {
            type: Array,
            default: () => []
        },
        // The folder on show, for when nothing is selected: { path, name, items } (items: what it holds, the types of its files
        // as charts; none while it is read). Without it the panel says that nothing is selected
        folder: {
            type: Object,
            default: null
        },
        // The items selected now (listing.selected): with several, the panel summarizes them
        selection: {
            type: Array,
            default: () => []
        },
        // What the user may do in the dataset (libs/datasetPermissions.js): Delete, Build
        permissions: {
            type: Object,
            default: () => NO_PERMISSIONS
        }
    },
    // selectType: a bar of the folder's breakdown, with its key (libs/dataset/folderBreakdown breakdownKeyOf)
    emits: ['close', 'open', 'share', 'buildStarted', 'buildError', 'downloadItems', 'deleteSelecteditems', 'selectType', 'selectAll', 'openModelSet', 'setCrs'],
    setup(props) {
        // Lengths, speeds and areas follow the measurement units preference as it changes; the bands of a raster are named
        // as Plant Health names them
        return {
            COMPARE_ICON, VIEWS_ICON, SAVED_VIEW_ICON, measureUnit: usePreference(PREF.MEASURE_UNIT, PREF_DEFAULTS[PREF.MEASURE_UNIT]),
            bandNames: useBandNames(() => props.dataset, () => props.file)
        };
    },
    data: function () {
        return {
            thumbnail: null,
            // The size the shown thumbnail was requested at (the long side, px)
            thumbnailSize: 0,
            loading: false,
            buildState: null,
            buildLoading: false,
            error: null
        }
    },
    computed: {
        ...mapState(useDatasetSessionStore, ['sharedLink']),
        multiple() {
            return this.selection.length > 1;
        },
        summary() {
            return describeSelection(this.selection);
        },
        // The context of the registry's actions in the panel: the selection, and the page's handlers
        actionContext() {
            return /** @type {import('@/libs/dataset/explorerActions').ActionContext} */ ({
                getSelectedEntries: () => this.selection,
                getFiles: () => this.folder?.items || [],
                currentPath: this.folder?.path || '',
                permissions: this.permissions,
                selectAll: on => this.$emit('selectAll', on),
                emit: (event, ...args) => this.$emit(event, ...args)
            });
        },
        // The registry's Download and Delete, as the panel shows them for the selection
        selectionActions() {
            return ['download', 'delete'].map(id => resolveAction(id, this.actionContext, 'panel')).filter(a => a.visible);
        },
        // The registry's actions on the folder on show, while nothing is selected (Open complete 3D model)
        folderActions() {
            return ['open-model-set'].map(id => resolveAction(id, this.actionContext, 'panel')).filter(a => a.visible);
        },
        // Deselect in the header (the registry's Clear selection): the panel goes back to the folder
        clearAction() {
            return resolveAction('clear-selection', this.actionContext, 'panel');
        },
        // Open says where the file opens, as the toolbar's Open does (the viewer table)
        openAction() {
            return openPresentation(this.file);
        },
        isGeoraster() {
            return !!this.dataset && !!this.file && isGeorasterEntry(this.file.entry);
        },
        usedInViews() {
            return this.isGeoraster ? viewsUsing(this.views, this.file.entry.path) : [];
        },
        isDirectory() {
            return this.file && isDirectory(this.file.entry);
        },
        // Who came by a share link shares nothing
        canShare() {
            return !this.isDirectory && !this.sharedLink;
        },
        // The dataset's own entry has readable rows of its own (name, license...), not the sections of a file
        isDatasetRoot() {
            return !!this.file && ddb.entry.isDatasetRoot(this.file.entry);
        },
        hasThumbnailSupport() {
            if (!this.file || this.isDirectory) return false;
            return hasThumbnail(this.file.entry.type);
        },
        // The file can have its thumbnail now (it needs no build, or it is built): until then the preview is the type
        // icon and nothing is asked for (the server answers 404 for a file that is not built)
        thumbnailReady() {
            return !!this.file && !this.isDirectory && canAskForThumbnail(this.file.entry);
        },
        // The file on show and whether it can have its thumbnail: the preview comes when the same file becomes ready
        thumbnailReadiness() {
            return { file: this.file, ready: this.thumbnailReady };
        },
        isBuildableFile() {
            if (!this.file || !this.dataset) return false;
            return isBuildableType(this.file.entry.type);
        },
        // Build is offered for a buildable file that is not being built and does not wait for files (the notice says
        // which to upload: its build starts by itself then)
        // Whether the BuildManager shows a build of the file that runs (reactive: its state is). A build just started is
        // shown as "Enqueued" until the task list has its task; one that queued no job goes away without a state change
        buildActiveInManager() {
            return !!(this.dataset && this.file && BuildManager.hasActiveBuild(this.dataset, this.file.entry.path));
        },
        // A user who may not build (a reader, a visitor of a public dataset) has no Build, whatever the file
        canBuild() {
            // A build of a file with no place on the map fails until its coordinate system is set: none is offered
            if (!this.file || !this.dataset || this.hasNoPosition || !can('entry.build', this.permissions)) return false;
            return canBuildFile(this.dataset, this.file);
        },
        // The file is a georaster with no coordinate system, or a local one
        hasNoPosition() {
            return !!this.file && isAffectedEntry(this.file.entry);
        },
        // Who may edit gets the tool that sets it (a reader sees the cause, without the button)
        canSetCrs() {
            return this.hasNoPosition && canSetRasterCrs(this.permissions, [this.file.entry]);
        },
        // The build job of the file as the BuildManager has it now (reactive: a queued build that starts to run shows at
        // once, and a build just started is its "Enqueued" until the task list has its task), else the one the last
        // build event told
        shownJob() {
            const managed = this.dataset && this.file ? BuildManager.getBuildState(this.dataset, this.file.entry.path) : null;
            return managed || this.buildState;
        },
        // A build of the file under way: 'building' (it runs), 'queued' (it waits for its turn) or null, by its job or by
        // the server's word (libs/build/entryBuild)
        buildPhase() {
            return activeBuildState(this.shownJob, this.file && this.file.entry);
        },
        // The spinner: a build that runs, or one just started that is not known to wait (a build that waits shows the clock)
        buildSpinning() {
            return this.buildPhase === 'building' || (this.buildLoading && this.buildPhase !== 'queued');
        },
        // Effective badge status: the job gives progress and failure, the entry says whether the
        // build exists. "ready" (built) is the default and never produces a badge - only
        // queued/processing/pending/failed/notBuilt do.
        effectiveBuildStatus() {
            if (this.buildPhase === 'building') return 'processing';
            return shownBuildStatus(this.shownJob, this.file && this.file.entry);
        },
        shouldShowBuildBadge() {
            return !!this.effectiveBuildStatus;
        },
        buildBadgeClass() {
            switch (this.effectiveBuildStatus) {
                case 'failed':
                    return 'error';
                case 'processing':
                    return 'processing';
                case 'pending':
                    return 'pending';
                case 'queued':
                    return 'queued';
                case 'notBuilt':
                    return 'not-built';
                default:
                    return '';
            }
        },
        buildBadgeIcon() {
            switch (this.effectiveBuildStatus) {
                case 'failed':
                    return 'fa-solid fa-xmark fa-circle';
                case 'processing':
                    return 'fa-solid fa-circle-notch fa-spin';
                case 'pending':
                    return 'fa-solid fa-triangle-exclamation';
                case 'queued':
                    return 'fa-solid fa-clock';
                case 'notBuilt':
                    return 'fa-solid fa-gear';
                default:
                    return '';
            }
        },
        // A job that succeeded can leave a build on hold: the entry's reason wins over the job's state. The other states
        // in the words the tiles and the table use (BUILD_WORDS), never the name of a task state
        buildBadgeLabel() {
            if (this.effectiveBuildStatus === 'pending') return this.pendingBuild.label;
            switch (this.effectiveBuildStatus) {
                case 'processing':
                    return BUILD_WORDS.building;
                case 'queued':
                    return BUILD_WORDS.queued;
                case 'failed':
                    return BUILD_WORDS.failed;
                case 'notBuilt':
                    return BUILD_WORDS.notBuilt;
                default:
                    return '';
            }
        },
        pendingBuild() {
            return describeEntryPendingBuild(this.file && this.file.entry);
        },
        // Human-readable explanation of the current build status, shown below the
        // thumbnail so the user understands why the file isn't ready yet.
        buildExplanation() {
            if (!this.isBuildableFile) return null;
            if (this.hasNoPosition) return { severity: 'warn', text: noPositionText() };

            switch (this.effectiveBuildStatus) {
                case 'pending':
                    return { severity: 'warn', text: this.pendingBuild.text };
                case 'queued':
                    return { severity: 'info', text: 'This file is queued for processing.' };
                // Nothing builds it by itself: the Build button below does, for a user who may build
                case 'notBuilt':
                    return { severity: 'info', text: notBuiltText(this.canBuild) };
                default:
                    return null;
            }
        },
        allProperties() {
            if (!this.file) return null;
            return buildAllProperties(this.file, this.measureUnit, { bandNames: this.bandNames });
        },
        copyableValues() {
            return buildCopyableValues(this.file);
        },
        rowNotes() {
            return buildRowNotes(this.file);
        }
    },
    watch: {
        // The build the spinner waits for is no longer there (a build that queued no job is dropped without an event):
        // the spinner goes with it, and the preview is shown again
        buildActiveInManager(active) {
            if (active || !this.buildLoading) return;
            this.buildLoading = false;
            if (this.file && !ddb.entry.isDirectory(this.file.entry) && !this.thumbnail) void this.loadThumbnail();
        },
        // The file on show says it is built now (its listing was read again when its build ended): its preview is asked
        // for once. Another file on show is the file watcher's (loadDetails)
        thumbnailReadiness(now, before) {
            if (now.file !== before?.file || !now.ready || before.ready) return;
            if (!this.thumbnail && !this.buildLoading) void this.loadThumbnail();
        },
        file: {
            immediate: true,
            handler(newFile) {
                // Another file starts at the top: the scroll position of the one before would show its preview cropped
                this.scrollToTop();
                if (newFile) {
                    this.loadDetails();
                } else {
                    this.resetDetails();
                }
            }
        }
    },
    mounted() {
        if (this.dataset && this.file) {
            this.setupBuildListeners();
        }
        this.observePreviewBox();
    },
    updated() {
        // The box exists once a file is selected, and is another element when the panel changes its root
        this.observePreviewBox();
    },
    beforeUnmount() {
        this.cleanupBuildListeners();
        this._boxObserver?.disconnect();
    },
    methods: {
        // The content scrolls inside the panel (.detail-content); a panel that has no content yet has nothing to reset
        scrollToTop() {
            const reset = () => { if (this.$refs.detailContent) this.$refs.detailContent.scrollTop = 0; };
            reset();
            // The element of the new file is rendered after this change: the same reset once it is there
            this.$nextTick(reset);
        },

        // The size to request for the preview: the box's width times the pixel ratio, in the steps of
        // A bitmap of the box's CSS size is soft on a 2x screen
        previewRequestSize() {
            const box = this.$refs.thumbnailContainer;
            const width = box ? box.clientWidth : 0;
            return thumbnailRequestSize(Math.max(width > 0 ? width : PREVIEW_FALLBACK_CSS_PX, PREVIEW_MAX_HEIGHT_CSS_PX));
        },

        // The panel can be dragged wider (or the window resized) after the preview came: a box that needs
        // a larger step loads that one (a smaller box keeps the bitmap it has)
        observePreviewBox() {
            const box = this.$refs.thumbnailContainer || null;
            if (box === this._observedBox) return;
            this._boxObserver?.disconnect();
            this._boxObserver = null;
            this._observedBox = box;
            if (!box || typeof ResizeObserver === 'undefined') return;
            this._boxObserver = new ResizeObserver(() => this.onPreviewBoxResize());
            this._boxObserver.observe(box);
        },

        onPreviewBoxResize() {
            if (!this.thumbnail || this.loading || !this.file || !hasThumbnail(this.file.entry.type)) return;
            const size = this.previewRequestSize();
            if (size <= this.thumbnailSize) return;
            this.thumbnailSize = size;
            this.thumbnail = thumbs.fetch(this.file.path, size, this.file.entry.hash);
        },

        async loadDetails() {
            this.resetDetails();

            if (!this.file) return;

            // Check for builds if applicable
            if (this.dataset && isBuildableType(this.file.entry.type)) {
                const buildState = BuildManager.getBuildState(this.dataset, this.file.entry.path);
                if (buildState) {
                    this.buildState = buildState;
                    // A build of the file under way, queued or running, by the one rule of the views
                    if (activeBuildState(buildState, null) !== null) {
                        this.buildLoading = true;
                    }
                }
            }

            // Load thumbnail
            if (!ddb.entry.isDirectory(this.file.entry)) {
                await this.loadThumbnail();
            }
        },

        resetDetails() {
            this.thumbnail = null;
            this.thumbnailSize = 0;
            this.loading = false;
            this.buildState = null;
            this.buildLoading = false;
            this.error = null;
        },

        async loadThumbnail() {
            // Nothing to ask for until the file can have its thumbnail: the icon shows, and the entry that says it is
            // built brings the preview (thumbnailReadiness)
            if (this.loading || !this.thumbnailReady) return;

            this.loading = true;

            try {
                // The box is on the page after a render: measure it, not the fallback
                if (!this.$refs.thumbnailContainer) await this.$nextTick();
                const size = this.previewRequestSize();
                this.thumbnail = await thumbs.fetch(this.file.path, size, this.file.entry.hash);
                this.thumbnailSize = size;
                this.buildLoading = false;
            } catch (e) {
                console.warn('Failed to load thumbnail:', e);
                this.error = e.message;
            } finally {
                this.loading = false;
            }
        },

        handleImageError(e) {
            console.warn('Image error:', e);
            this.error = 'Failed to load thumbnail';
        },

        getFileType(file) {
            return getFileTypeName(file.entry.type);
        },

        getFileSize(file) {
            return getFileSizeDisplay(file.entry);
        },

        getModifiedDate(file) {
            return formatModifiedDate(file.entry.mtime);
        },

        handleClose() {
            this.$emit('close');
        },

        handleOpen() {
            this.$emit('open', this.file);
        },

        handleCompareTo() {
            openInNewTab(fileViewUrl(this.dataset, this.file.entry.path, { pick: true }));
        },
        // The link opens in a new tab: the view goes back to the folder on show
        viewUrl(view) {
            return savedViewUrl(this.dataset, view.uid, { from: returnFolderOf(this.$route) });
        },
        handleShare() {
            this.$emit('share', this.file);
        },

        async handleBuild() {
            if (!this.dataset || !this.file) return;

            try {
                if (await isFileBuilt(this.dataset, this.file) && this.showBuildConfirm) this.showBuildConfirm(this.file, () => this.startBuild());
                else await this.startBuild();
            } catch (error) {
                this.$emit('buildError', { file: this.file, error: error.message });
            }
        },

        async startBuild() {
            if (!this.dataset || !this.file) return;
            try {
                await BuildManager.startBuild(this.dataset, this.file.entry.path, true);
                this.buildLoading = true;
            } catch (error) {
                this.$emit('buildError', { file: this.file, error: error.message });
            }
        },

        setupBuildListeners() {
            BuildManager.on('buildStateChanged', this.onBuildStateChanged);
            BuildManager.on('buildStarted', this.onBuildStarted);
        },

        cleanupBuildListeners() {
            BuildManager.off('buildStateChanged', this.onBuildStateChanged);
            BuildManager.off('buildStarted', this.onBuildStarted);
        },

        onBuildStateChanged(data) {
            if (this.file && isSameDataset(data.dataset, this.dataset) && data.filePath === this.file.entry.path) {
                this.buildState = data.buildInfo;
                this.buildLoading = false;

                if (data.newState === 'Succeeded') {
                    this.thumbnail = null;
                    this.error = null;
                    this.loadThumbnail();
                }
            }
        },

        onBuildStarted(data) {
            if (this.file && isSameDataset(data.dataset, this.dataset) && data.filePath === this.file.entry.path) {
                this.buildLoading = true;
                this.error = null;
                this.thumbnail = null;
            }
        }
    }
}
</script>

<style scoped>
.detail-panel {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    background: var(--ddb-bg-surface);
}

.detail-header {
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-sm) var(--ddb-spacing-sm) var(--ddb-spacing-lg);
    border-bottom: var(--ddb-border-width) solid var(--ddb-border-medium);
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-sm);
}

.detail-title {
    flex: 1;
    min-width: 0;
    margin: 0;
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    font-size: var(--ddb-font-size-base);
    font-weight: 600;
    line-height: 1.4;
}

.detail-title-icon {
    flex: none;
    width: 1.25em;
    text-align: center;
    color: var(--ddb-text-muted);
}

.detail-title-text {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
}

.detail-close,
.detail-deselect {
    flex: none;
}

/* Deselect is a small word beside the name, which keeps the room it needs */
.detail-deselect.p-button {
    padding: 0.125rem 0.375rem;
    font-size: var(--ddb-font-size-xs, 0.75rem);
}

.detail-content {
    /* Nothing around the content: the properties and the preview take the whole width of the panel, and each other
       part keeps this much room at its sides */
    --detail-padding: 1rem;
    flex: 1;
    min-width: 0;
    overflow-x: hidden;
    overflow-y: auto;
}

/* The preview is as wide as the panel, with room above and below it */
.thumbnail-section {
    padding: var(--detail-padding);
}

.thumbnail-container {
    width: 100%;
    min-height: 12.5rem;
    display: flex;
    align-items: center;
    justify-content: center;
    position: relative;
}

.detail-thumbnail {
    max-width: 100%;
    max-height: 18.75rem;
    object-fit: contain;
}

.thumbnail-container .icon.massive {
    font-size: var(--ddb-font-size-xl);
    color: var(--ddb-text-muted);
}

.build-status {
    position: absolute;
    top: var(--ddb-spacing-sm);
    right: var(--ddb-spacing-sm);
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-lg);
    border-radius: var(--ddb-radius-sm);
    color: var(--ddb-text-on-color);
    font-weight: bold;
    display: flex;
    gap: var(--ddb-spacing-sm);
}

.build-status.error {
    background-color: var(--ddb-danger);
}

/* Work that runs or waits its turn is the brand blue; a build that waits for files the user
   must add is the warning yellow, with dark text */
.build-status.processing,
.build-status.queued {
    background-color: var(--ddb-primary);
}

.build-status.pending {
    background-color: var(--ddb-warning);
    color: var(--ddb-text-on-warning);
}

/* A file that nothing builds is neutral: it waits for the user, not for the server */
.build-status.not-built {
    background-color: var(--ddb-text-secondary);
}

.build-explanation-section {
    margin-bottom: 1.5rem;
    padding: 0 var(--detail-padding);
}

/* The properties take the whole width of the panel, from edge to edge: the long values (a path, the coordinates) get
   all the room, and the heading bars of the sections reach the edges. Their text keeps the room of the buttons at
   the sides, so it lines up with them */
.properties-section {
    --props-edge-padding: var(--detail-padding);
    margin-bottom: 1.5rem;
}

.actions-section {
    margin-bottom: 1rem;
    padding: 0 var(--detail-padding);
}

/* The actions stand two to a row, each half of it. An action never gets narrower than its label on one line (but
   for a panel narrower than the label, where the label wraps): one that does not fit beside its neighbour takes a
   row of its own, as does the one left over by an odd number, so a narrow panel shows them in one column */
.action-buttons {
    --action-gap: 0.5rem;

    display: flex;
    flex-wrap: wrap;
    gap: var(--action-gap);
}

.action-buttons > * {
    flex: 1 1 calc(50% - var(--action-gap) / 2);
    min-width: fit-content;
}

/* The saved views that show the file: a small heading and one row per view, each row a link to the view (a new
   tab, which the arrow at its right says). Rows have the border and radius of the action buttons above */
.views-section {
    margin: 1.5rem 0 1rem;
    padding: 0 var(--detail-padding);

    h4 {
        display: flex;
        align-items: center;
        gap: var(--ddb-spacing-sm);
        margin: 0 0 var(--ddb-spacing-sm);
        color: var(--ddb-text-secondary);
        font-size: var(--ddb-font-size-sm);
        font-weight: 600;
        letter-spacing: 0.02em;
        text-transform: uppercase;
    }
}

.views-list {
    list-style: none;
    margin: 0;
    padding: 0;
    border: var(--ddb-border-width) solid var(--ddb-border-separator);
    border-radius: var(--ddb-radius-md);
    overflow: hidden;

    li + li {
        border-top: var(--ddb-border-width) solid var(--ddb-border-separator);
    }
}

.view-link {
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-md);
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-md);
    min-height: 2.5rem;
    color: var(--ddb-text);
    text-decoration: none;

    &:hover {
        background: var(--ddb-bg-hover);
        color: var(--ddb-text);
    }

    &:focus-visible {
        outline: var(--ddb-focus-ring-width) solid var(--ddb-focus-ring-color);
        outline-offset: calc(-1 * var(--ddb-focus-ring-width));
    }
}

.view-icon {
    flex: none;
    color: var(--ddb-primary);
}

/* A long name wraps; the glyphs stay centred beside it */
.view-name {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
}

.view-new-tab {
    flex: none;
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-sm);
    opacity: 0.7;
}

.view-link:hover .view-new-tab,
.view-link:focus-visible .view-new-tab {
    color: var(--ddb-primary);
    opacity: 1;
}

.selection-summary {
    padding: var(--ddb-spacing-lg);
}

.selection-size {
    margin-top: 0;
    font-weight: 600;
}

/* The actions on the folder on show, between its breakdown and the note under it: each a whole line */
.folder-actions {
    margin-block: var(--ddb-spacing-lg);
}

.folder-actions .p-button {
    flex: 1 1 100%;
}

.selection-note {
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-sm);
}

.selection-names {
    padding-left: 1.25rem;
    overflow-wrap: anywhere;
}

.detail-panel-empty {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--ddb-bg-surface);
    padding: 2rem;
}

</style>
