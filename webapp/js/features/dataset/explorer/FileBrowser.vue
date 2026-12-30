<template>
    <div class="file-browser">
        <ContextMenu :items="contextMenu" />
        <div id="search-box">
            <!-- The shared search: its x and Escape empty it (clearSearch goes back to the tree) -->
            <SearchField ref="searchField" v-model="filterRaw" label="Search files" style="flex: 1; min-width: 0;" @enter="search(filterRaw)" @clear="clearSearch()" />
            <Button
                :icon="sortDescending ? 'fa-solid fa-arrow-down-z-a' : 'fa-solid fa-arrow-down-a-z'"
                :title="sortDescending ? 'Sort Z→A (click to sort A→Z)' : 'Sort A→Z (click to sort Z→A)'"
                :aria-label="sortDescending ? 'Sorted Z to A, sort A to Z' : 'Sorted A to Z, sort Z to A'"
                severity="secondary" text size="small"
                style="flex-shrink: 0;"
                @click="toggleSortDirection"
            />
        </div>
        <!-- What the search found: the number of results, and what they are for -->
        <div v-if="!loading && searchStaticPaths != null && !noResults" class="search-summary" role="status">
            {{ countOf(searchResultCount, 'result') }} for &ldquo;{{ filter }}&rdquo;
        </div>
        <TreeView v-show="!noResults" ref="treeView" :nodes="nodes" :get-children="getChildren"
                  :can-write="canMove" @selection-changed="handleSelectionChanged" @opened="handleOpen" />
        <SavedViews v-if="(views.length || canEditDataset) && dataset && !loading && searchStaticPaths == null" :views="views"
                    :dataset="dataset" :permissions="permissions" @share="v => $emit('shareView', v)" @rename="v => $emit('renameView', v)"
                    @delete="v => $emit('deleteView', v)" />
        <ReportsList v-if="(reports.length || unreadableReports.length || canEditDataset) && dataset && !loading && searchStaticPaths == null"
                     :reports="reports" :unreadable="unreadableReports" :dataset="dataset" :permissions="permissions"
                     @new="$emit('newReport')" @share="r => $emit('shareReport', r)" @edit="r => $emit('editReport', r)" @duplicate="r => $emit('duplicateReport', r)"
                     @delete="r => $emit('deleteReport', r)" />
        <LoadingSpinner v-if="loading" />
        <EmptyState v-if="!loading && noResults" title="No files found" items="files" :query="filter || ''" @clear="clearSearch(); $refs.searchField?.focus()" />
    </div>
</template>

<script>
import { markModelSet } from '@/libs/modelSet';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import TreeView from './TreeView.vue';
import SavedViews from './SavedViews.vue';
import ReportsList from './ReportsList.vue';
import ContextMenu from '@/features/dataset/explorer/ContextMenu';
import SearchField from '@/components/SearchField.vue';
import EmptyState from '@/components/EmptyState.vue';
import Button from 'primevue/button';
import ddb from 'ddb';
import icons from '@/libs/icons';
import { clone, debounce } from '@/libs/utils';
import { buildStandardContextMenu } from '@/libs/contextMenuItems';
import { runShortcut } from '@/libs/dataset/explorerActions';
import { NO_PERMISSIONS, can } from '@/libs/datasetPermissions';
import { sortEntriesDirectoriesFirst } from '@/libs/entryTypes';
import emitter from '@/libs/eventBus';
import { isPathRemoved, liveSelectionEntries } from './treeSelection';
import { deletedPathsOf } from '@/libs/dataset/deletedEntries';
import { useRequestScope, isAbort } from '@/composables/useRequestScope';
import { useLatestOnly } from '@/composables/useLatestOnly';
import { PREF, PREF_DEFAULTS } from '@/libs/preferences';
import { usePreference } from '@/composables/usePreference';
import { isUnauthorized, isForbidden } from '@/libs/ddb/apiError';
import { countOf } from '@/libs/format';
import { CAUSE, ORIGIN } from '@/composables/useFolderAddress';

const { pathutils } = ddb;

const isBlank = (text) => text == null || text.length === 0;

export default {
    components: {
        LoadingSpinner,
        TreeView, SavedViews, ReportsList, ContextMenu, SearchField, EmptyState, Button
    },
    // Listings in flight are aborted when the browser goes away
    inject: { showBuildConfirm: { default: null } },
    props: {
        rootNodes: {
            type: Function,
            required: true
        },
        // What the user may do in the dataset (libs/datasetPermissions.js)
        permissions: {
            type: Object,
            default: () => NO_PERMISSIONS
        },
        dataset: {
            type: Object,
            default: null
        },
        // The dataset's saved views, listed under the tree (not while searching)
        views: {
            type: Array,
            default: () => []
        },
        // The dataset's reports, and the stored items that cannot be read as one, listed under the saved views
        reports: {
            type: Array,
            default: () => []
        },
        unreadableReports: {
            type: Array,
            default: () => []
        },
        // Where the tree walks when it loads and nobody names a folder (it mounts, a search is cleared, the sort changes):
        // () => ({ folder, cause }), the page's walk under way or the folder of its address. Without it, the root
        walkTarget: {
            type: Function,
            default: null
        }
    },
    emits: ['upload', 'refresh', 'shareView', 'shareReport', 'renameView', 'deleteView', 'newReport', 'editReport', 'duplicateReport', 'deleteReport', 'openItem', 'openAsText', 'selectionChanged', 'openProperties', 'downloadItems', 'moveSelectedItems', 'transferSelectedItems', 'setAsCover', 'deleteSelecteditems', 'error', 'currentUriChanged', 'treeLoadStarted', 'walkEnded', 'createFolder', 'selectAll', 'shareEmbed', 'buildStarted', 'buildError', 'mergeMultispectral', 'maskBorders', 'rescanEntries', 'extractItem', 'setCrs', 'copySelectedItems', 'cutSelectedItems', 'pasteFromClipboard', 'downloadSplat', 'exportSplatTrainingData', 'runPhotogrammetry'],
    setup() {
        // The folders (their URIs) whose last listing failed: not reactive, the walk reads it right after a listing
        const unreadFolders = new Set();
        // The folders whose last listing the server refused (a plain refusal, or a session that is not accepted), by URI:
        // the error, and whether an alert said so (a folder that the page shows says it itself, in its pane)
        const refusedFolders = new Map();
        return { countOf, unreadFolders, refusedFolders, latestRefresh: useLatestOnly(), latestSelection: useLatestOnly(), requestSignal: useRequestScope().signal, sortDescending: usePreference(PREF.SORT_DESCENDING, PREF_DEFAULTS[PREF.SORT_DESCENDING]) };
    },
    data: function () {
        // Adapter: expose the tree selection to the shared context menu factory
        const self = this;
        const ctx = {
            getSelectedEntries: () => self.getTreeSelectionEntries(),
            get permissions() { return self.permissions; },
            get dataset() { return self.dataset; },
            get showBuildConfirm() { return self.showBuildConfirm; },
            emit: (event, ...args) => self.emitTreeAction(event, ...args),
            component: self
        };

        // The same menu as the file list, for the selection of the tree (a right click selects the node under the
        // pointer first); with nothing selected in the tree, the folder's (Select all selects the files of the list)
        const contextMenu = buildStandardContextMenu(ctx);

        return {
            nodes: [],
            loading: true,
            lastSelectedNode: null,
            contextMenu,
            // What is in the search box, and the query last searched (null: no search)
            filterRaw: null,
            filter: null,
            searchStaticPaths: null,
            noResults: false,
        };
    },
    computed: {
        // Moving a node of the tree by a drag
        canMove: function () {
            return can('entry.move', this.permissions);
        },
        // The saved views and the reports are kept in the dataset's meta: writing them is an edit
        canEditDataset: function () {
            return can('entry.edit', this.permissions);
        },
        // The entries the search found (searchEntries of the dataset root, folders and files)
        searchResultCount() {
            const found = this.searchStaticPaths ? Object.values(this.searchStaticPaths)[0] : null;
            return found ? found.length : 0;
        }
    },
    watch: {
        // Search as the user types; Enter may have searched this text already
        filterRaw: debounce(function (newVal) {
            if (isBlank(newVal) ? this.searchStaticPaths == null : newVal === this.filter) return;
            this.search(newVal);
        }, 500),
        sortDescending: function () {
            if (this.searchStaticPaths != null) {
                this.search(this.filter);
            } else {
                // The tree is read again: the walk goes back to the folder on show, as Refresh does
                this.walkToTarget();
            }
        }
    },
    mounted: async function () {
        // Forget a deleted/moved node so the context menu doesn't offer actions for it.
        this._onDeleteEntries = event => {
            if (this.lastSelectedNode && isPathRemoved(this.lastSelectedNode.node.entry.path, deletedPathsOf(event))) {
                this.lastSelectedNode = null;
            }
        };
        emitter.on('deleteEntries', this._onDeleteEntries);

        await this.walkToTarget();
    },
    beforeUnmount: function () {
        emitter.off('deleteEntries', this._onDeleteEntries);
        // What is still on its way (a walk, a tree load) ends here: a browser that is gone reports nothing
        this.latestSelection();
        this.latestRefresh();
    },
    methods: {

        // Node data of the nodes currently selected in the tree.
        getTreeSelectionEntries: function () {
            const tree = this.$refs.treeView;
            return liveSelectionEntries(tree ? tree.selectedNodes : null);
        },

        // The items of the folder that holds the entry at `entryPath`, as the tree lists them (a file picked in the tree
        // is listed alone, as the selection), or null while the tree has not loaded that folder
        folderFilesOf: function (entryPath) {
            const tree = /** @type {any} */ (this.$refs.treeView);
            return tree?.childrenOf(pathutils.getParentFolder(entryPath)) ?? null;
        },

        // Emits an action (context menu or keyboard) for the current tree selection: the page runs it on
        // getTreeSelectionEntries(), whatever the file list shows (a folder of the tree is listed by what it holds).
        emitTreeAction: function (event, ...args) {
            // Copy/cut carry the tree selection explicitly: the clipboard handlers
            // otherwise read the selection of the file list.
            if (event === 'copySelectedItems' || event === 'cutSelectedItems') {
                this.$emit(event, this.getTreeSelectionEntries());
                return;
            }
            this.$emit(event, ...args);
        },

        // The accelerators of the action registry typed in the tree (routed by ViewDataset), on the
        // tree selection: Ctrl/Cmd + C / X and Delete. Ctrl+V is the document paste listener's and
        // pastes into the current folder.
        handleTreeKeyDown: function (e) {
            runShortcut(e, {
                getSelectedEntries: () => this.getTreeSelectionEntries(),
                permissions: this.permissions,
                emit: (event, ...args) => this.emitTreeAction(event, ...args)
            });
        },

        // A session that is not accepted is the unauthorized handler's: it sends the user to sign in, no alert on top of it
        reportLoadError: function (e) {
            if (isUnauthorized(e)) return;
            this.$emit('error', e, "Load entries");
        },

        // Tells of the refusal of a folder that the page does not show (the caret opened it): its node stays empty, and the
        // list has no pane to say why. Once for a refusal.
        reportRefusal: function (path) {
            const refusal = this.refusedFolders.get(path);
            if (!refusal || refusal.told) return;
            refusal.told = true;
            this.reportLoadError(refusal.error);
        },

        // Whether the server did not accept the session on the last listing of the folder
        isSessionRefused: function (path) {
            const refusal = this.refusedFolders.get(path);
            return !!refusal && isUnauthorized(refusal.error);
        },

        // Whether the last listing of the folder was a plain refusal: the folder cannot be read, which the list says
        // (not the same as a folder with nothing in it)
        isRefused: function (path) {
            const refusal = this.refusedFolders.get(path);
            return !!refusal && isForbidden(refusal.error);
        },

        toggleSortDirection: function () {
            this.sortDescending = !this.sortDescending;
            // Watcher handles the refresh
        },

        // Forgets the search: the tree is the dataset again
        resetSearch: function () {
            this.filter = null;
            this.searchStaticPaths = null;
            this.filterRaw = null;
            this.noResults = false;
        },

        // Whether the last listing of the folder of this tree node failed (an error the user was told of): what the node
        // holds is not known, which is not the same as a folder with nothing in it
        listingFailed: function (treeNode) {
            return this.unreadFolders.has(treeNode.node.path);
        },

        // The folder a walk goes to when nobody names one, and why (the page's walk under way, or the folder of its address)
        targetOfWalk: function () {
            return this.walkTarget?.() ?? { folder: '', cause: CAUSE.RELOAD };
        },

        // The walk that reads the tree again and goes back to the folder the page is at: a search cleared, a sort changed,
        // the tree mounted
        walkToTarget: function () {
            const { folder, cause } = this.targetOfWalk();
            return this.refreshAndNavigate(folder, { cause });
        },

        clearSearch: async function () {
            // A search that is cleared is a reload, whatever the page was walking to
            this.resetSearch();
            await this.refreshAndNavigate(this.targetOfWalk().folder, { cause: CAUSE.RELOAD });
        },

        // Searches the tree for query (a blank one clears the search)
        search: async function (query) {

            if (isBlank(query)) {
                await this.clearSearch();
                return;
            };

            // The results are what the tree and the list show now: a walk that is still on its way stops. A newer request
            // that comes before the results (a walk for Back or Forward, a folder the user opens) stops this search the
            // same way: its results are not shown over it
            const current = this.latestSelection();
            this.filter = query;

            try {

                var rootPath = this.nodes[0].path;

                if (!query.includes('*') && !query.includes('*'))
                    query = "*" + query + "*";

                const entries = await ddb.searchEntries(rootPath, query);
                if (!current()) return;

                const res = this.nodesOf(entries, entry => pathutils.join(rootPath, entry.path));

                this.searchStaticPaths = {};
                this.searchStaticPaths[rootPath] = res;

                this.noResults = res.length === 0;

                await this.refreshNodes(CAUSE.SEARCH);

            } catch (e) {
                // The tree of a newer request is not this search's to empty
                if (!current()) return;
                console.error("Exception", clone(e));

                this.reportLoadError(e);

                this.nodes = [];

            }
        },

        // Tree nodes of listed entries: folders first, hidden entries left out
        nodesOf: function (entries, pathOf) {
            return sortEntriesDirectoriesFirst(
                entries.filter(entry => pathutils.basename(entry.path)[0] != "."),
                e => pathutils.basename(e.path),
                this.sortDescending
            ).map(entry => ({
                icon: icons.getForType(entry.type, entry.path),
                label: pathutils.basename(entry.path),
                path: pathOf(entry),
                selected: false,
                entry,
                isExpandable: ddb.entry.isDirectory(entry)
            }));
        },

        getChildren: async function (path) {

            if (this.searchStaticPaths != null && (typeof this.searchStaticPaths[path] !== 'undefined')) {
                console.log("using static path");
                return this.searchStaticPaths[path];
            }

            try {
                const entries = await ddb.fetchEntries(path, {
                    withHash: false,
                    recursive: true,
                    maxRecursionDepth: 1,
                    stopOnError: false,
                    signal: this.requestSignal
                });

                this.unreadFolders.delete(path);
                this.refusedFolders.delete(path);
                // The metadata.xml of a model exported in blocks is marked before the folder shows (libs/modelSet.js)
                return await markModelSet(this.dataset, this.nodesOf(entries, entry => pathutils.join(path, pathutils.basename(entry.path))));
            } catch (e) {
                // The browser is gone: nobody waits for this listing
                if (isAbort(e)) return [];
                console.error("Exception", clone(e));

                // The node shows no children; a walk must not take this for an empty folder (see listingFailed)
                this.unreadFolders.add(path);
                if (isForbidden(e) || isUnauthorized(e)) {
                    // Said by the page when it shows the folder, else by reportRefusal (see there)
                    this.refusedFolders.set(path, { error: e, told: false });
                } else {
                    this.reportLoadError(e);
                }
                return [];
            }

        },

        /**
         * Reads the roots of the tree again and builds its nodes (the tree's root opens itself when it mounts, which is
         * its root report). Tells the page that a tree load starts, and why: a search shows its results, any other load
         * is a walk to `folder` (a path of the dataset, '' for the root).
         * @returns {Promise<boolean>} whether this load gave the tree: a newer one replaced it when not
         */
        refreshNodes: async function (cause = CAUSE.RELOAD, folder = '') {
            // Two refreshes in a row (a rename and an upload end together) each read the roots: the newest one gives
            // the tree, built apart and set once, so the roots are never listed twice
            const current = this.latestRefresh();

            this.nodes = [];
            this.loading = true;
            this.$emit('treeLoadStarted', { cause, folder });

            const rootNodes = await this.rootNodes();
            const nodes = [];

            for (let i = 0; i < rootNodes.length; i++) {
                const n = rootNodes[i];

                try {
                    const entry = n.entry || (await ddb.fetchEntries(n.path, {
                        withHash: false,
                        signal: this.requestSignal
                    }))[0];

                    nodes.push({
                        icon: n.icon,
                        label: n.label,
                        path: n.path,
                        selected: false,
                        expanded: !!n.expanded,
                        root: true,
                        entry
                    });
                } catch (e) {
                    if (current()) this.reportLoadError(e);
                }
            }

            if (!current()) return false;
            this.nodes = nodes;
            this.loading = false;
            return true;
        },

        /**
         * Shows another name on the root of the tree, in place (the dataset was renamed): the tree is not
         * read again, so what is expanded stays expanded.
         */
        setRootLabel: function (label) {
            const root = this.nodes.find(n => n.root);
            if (root && label && root.label !== label) root.label = label;
        },

        /**
         * The one walk of the tree, for the page load, Refresh, a search that is cleared, a change of the sort, the Show
         * action and a new address: reads the tree again and expands it level by level to `targetPath` (a path of the
         * dataset, e.g. "folderA/folderB"; empty is the root). The walk goes through the real tree: a search is cleared
         * first. Only the names that the tree lists are compared with the segments of the path (the path itself is never
         * sent anywhere), and only folders are entered. It stops at the closest folder that exists; when what stops it is
         * a file that the last segment names, the file is reported with the folder. The page is told when the tree
         * load starts (treeLoadStarted) and when the walk ends (walkEnded: the folder it reached, the file, whether that
         * is the target). A walk that cannot start (the dataset cannot be read: busy, not found, no permission), that
         * cannot list a folder on its way, or that a newer request replaced reports nothing.
         *
         * It is a selection that ends late: a folder the user clicks meanwhile, a search, or a newer walk takes over, and
         * this one stops at its next step instead of putting its target over the newer choice.
         *
         * @param {string | null} targetPath
         * @param {{ cause?: 'navigation' | 'reload' | 'user' }} [options]  why the walk starts (the page decides what its end means)
         */
        refreshAndNavigate: async function (targetPath, { cause = CAUSE.RELOAD } = {}) {
            const current = this.latestSelection();
            // An active search, or one whose results are still on their way (the request above stopped it)
            if (this.searchStaticPaths != null || this.filter != null) this.resetSearch();
            const segments = targetPath ? targetPath.split('/').filter(Boolean) : [];

            const refreshed = await this.refreshNodes(cause, segments.join('/'));
            await this.$nextTick();
            if (!refreshed || !current()) return;

            const rootTreeNodes = this.$refs.treeView?.$refs?.treeNodes;
            if (!rootTreeNodes || !rootTreeNodes.length) return;

            // The single root node represents the dataset root directory.
            let currentNode = rootTreeNodes[0];

            // Ensure the root is expanded and its children are mounted. A folder that could not be listed ends the walk
            // with no end to report, as a dataset that cannot be read does: the page keeps its address and its target
            // (getChildren told the user of the error), and does not take the folder for one that is not there
            if (currentNode.isExpandable) {
                await currentNode.expand();
                await this.$nextTick();
                if (!current()) return;
                if (this.listingFailed(currentNode)) return this.stopAtRefused(currentNode, current);
            }

            let entered = 0;
            let file = null;
            for (const segment of segments) {
                const children = (currentNode.$refs && currentNode.$refs.nodes) || [];
                const next = children.find(
                    c => c.node && c.node.entry && pathutils.basename(c.node.entry.path) === segment
                );

                // Folder no longer exists: stop at the closest existing parent.
                if (!next) break;

                // A file: the walk enters folders only. As the last segment it is the file to show; before the end it is
                // a folder that is not there
                if (!next.isExpandable) {
                    if (entered === segments.length - 1) file = segment;
                    break;
                }

                await next.expand();
                await this.$nextTick();
                if (!current()) return;
                if (this.listingFailed(next)) return this.stopAtRefused(next, current);
                currentNode = next;
                entered++;
            }

            if (!await this.selectWalked(currentNode, current)) return;
            this.$emit('walkEnded', { folder: currentNode.node.root ? '' : (currentNode.node.entry.path || ''), file, reached: entered === segments.length });
        },

        // A walk that meets a folder the server refuses stops there and the list shows that folder, which says it cannot be
        // read; the walk reports no end (the page keeps its address and its target). Another failure (a network error, a
        // 5xx) ends the walk with nothing shown, as before.
        stopAtRefused: async function (node, current) {
            if (!this.isRefused(node.node.path)) return;
            await this.selectWalked(node, current);
        },

        // The folder a walk ends at is the one selected in the tree, and the list shows it
        selectWalked: async function (node, current) {
            this.$refs.treeView?.markSelected?.(node);
            this.lastSelectedNode = node;
            return this.showSelection([node], current, ORIGIN.WALK);
        },

        // What the user selects in the tree
        handleSelectionChanged: async function (selectedNodes) {
            // Folders load their children before the list follows: a later click that answers first wins, an earlier
            // answer coming after it must not put its folder over the one clicked last
            const current = this.latestSelection();

            // Keep track of nodes for "Open Item Location"
            this.lastSelectedNode = selectedNodes.length > 0 ? selectedNodes[selectedNodes.length - 1] : null;

            await this.showSelection(selectedNodes, current, ORIGIN.USER);
        },

        /**
         * Tells the page what the tree selected: a folder (one node, expandable) is shown by what it holds, anything else
         * is listed as the selection. `folderOrigin` says who chose the folder (the user, a walk). Returns false when a
         * newer request came while the folder loaded.
         */
        showSelection: async function (selectedNodes, current, folderOrigin) {
            // If a folder is expanded and we select it,
            // we select it's children instead.
            if (selectedNodes.length === 1) {
                const n = selectedNodes[0];

                if (n.isExpandable || n.expanded) {

                    // Load the children without expanding: only the caret
                    // (or the arrow keys) expands a node in the tree.
                    if (!n.loadedChildren) {
                        await n.loadChildren();
                        if (!current()) return false;
                    }

                    // A session that is not accepted shows nothing (the user is on the way to sign in); a refused folder shows
                    // the list that says so
                    if (this.isSessionRefused(n.node.path)) return true;
                    this.$emit('currentUriChanged', n.node.path, { origin: folderOrigin });
                    this.$emit('selectionChanged', n.children, { origin: folderOrigin, unreadable: this.isRefused(n.node.path) });
                    return true;
                }
            }

            if (selectedNodes.length > 0) {
                this.$emit('currentUriChanged', pathutils.getParentFolder(selectedNodes[0].node.path), { origin: ORIGIN.SELECT });
            } else {
                this.$emit('currentUriChanged', null, { origin: ORIGIN.SELECT });
            }
            // The items picked in the tree (a file, several nodes) are listed on their own, as the selection of the
            // list: the actions of the page (its header, the toolbar, the keys) act on them
            this.$emit('selectionChanged', selectedNodes.map(n => n.node), { selected: true, origin: ORIGIN.SELECT });
            return true;
        },

        handleOpen: function (component, sender) {

            const node = component.node;

            // Open file in default program
            if (!ddb.entry.isDirectory(node.entry)) {
                this.$emit("openItem", node);
                return;
            }
            if (!component.children) return;

            if (sender === 'mount') {
                // The root the tree opens after it loaded: the load's report, which the page follows only for a search
                this.$emit('currentUriChanged', node.path, { origin: ORIGIN.TREE });
                this.$emit('selectionChanged', component.children, { origin: ORIGIN.TREE });
            } else if (sender === "dblclick" || sender === "explorer") {
                // A folder opened by the user (the tree, the list, the breadcrumb) is a newer request than a walk on its way
                this.latestSelection();
                if (this.isSessionRefused(node.path)) return;
                // Select children of item
                this.$emit('currentUriChanged', node.path, { origin: ORIGIN.USER });
                this.$emit('selectionChanged', component.children, { origin: ORIGIN.USER, unreadable: this.isRefused(node.path) });
            } else {
                // Opened with no list to say what it holds (the caret, items added to it): a refusal is told by the alert
                this.reportRefusal(node.path);
            }
        }
    }
}
</script>

<style scoped>
.file-browser {
    .loading {
        margin-left: 0.25rem;
    }

    user-select: none;
    -webkit-user-select: none;

    height: 100%;
    min-width: 100%;
    min-height: 6.25rem;
    display: flex;
    flex-direction: column;
}

#search-box {

    padding: 0.5rem;
    border-bottom: var(--ddb-border-width) solid var(--ddb-border);
    display: flex;
    align-items: center;
    gap: 0.25rem;
    width: 100%;

    input {
        width: 100%;
        text-align: left;
    }


}

.search-summary {
    padding: 0.25rem 0.5rem;
    color: var(--ddb-text-muted);
    font-size: var(--ddb-font-size-sm);
}
</style>
