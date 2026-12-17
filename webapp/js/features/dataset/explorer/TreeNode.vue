<template>
    <div class="tree-node">
        <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events -- the tree owns the keyboard (arrows, Enter) and points at this item with aria-activedescendant -->
        <div :id="domId" class="entry" role="treeitem" tabindex="-1"
             :aria-selected="selected" :aria-expanded="isExpandable ? expanded : undefined"
             :draggable="!node.root && canWrite"
             :class="{ selected: selected, 'drop-target': dropTargetPath === node.entry.path }"
             @dragstart="onDragStart($event, node)"
             @drop="onItemDrop($event, node)"
             @dragover="itemDragOver($event, node)"
             @dragenter="itemDragEnter($event, node)"
             @dragleave="itemDragLeave($event, node)" @click="onClick" @dblclick="handleOpenDblClick"
             @contextmenu="onRightClick">
            <i v-if="loading" class="fa-solid fa-circle-notch fa-spin" />
            <i v-if="isExpandable && !loading && (children.length > 0 || !loadedChildren)" class="icon" :class="expanded ? 'fa-solid fa-caret-down' : 'fa-solid fa-caret-right'"
               aria-hidden="true" @click="handleOpenCaret" />
            <i v-if="!isExpandable || (children.length === 0 && loadedChildren)" class="icon nonexistent" />

            <i class="icon" :class="node.icon" />
            <div class="text">{{ node.label }}</div>
        </div>
        <div v-show="expanded" class="children" role="group">
            <TreeNode v-for="(child, index) in children" :key="'N,' + child.path + ',' + index" ref="nodes" :node="child"
                      :get-children="getChildren" :can-write="canWrite" @selected="(n, btn) => $emit('selected', n, btn)"
                      @opened="(n, sender) => $emit('opened', n, sender)" />
        </div>
    </div>
</template>

<script>
import { computed, getCurrentInstance } from 'vue';
import Keyboard from '@/libs/keyboard';
import Mouse from '@/libs/mouse';
import { startInternalDrag, isInternalDrag } from '@/libs/dragDropUtils';
import ddb from 'ddb';
import { useItemDragDrop } from '@/composables/useDragDrop';
const { pathutils } = ddb;

export default {
    // The node names itself in its template for its children: they render in the same pass as the list that holds them,
    // so a walk that waits one render has the children it goes down to (an async component would resolve later)
    name: 'TreeNode',
    inject: { treeRegistry: { default: null } },
    props: {
        node: {
            type: Object,
            required: true
        },
        getChildren: {
            type: Function,
            required: true
        },
        // Gates internal drops (useItemDragDrop)
        canWrite: {
            type: Boolean,
            default: true
        }
    },
    emits: ['opened', 'selected'],
    // What the node works out is made here, not in a `computed` option: Vue defines each computed option as a getter on
    // the render context of the instance, and V8 keeps the getter of one such context in the shape it shares with the
    // contexts made after it, so one closed dataset page (its file tree and grid, about 750 nodes) stayed reachable
    // for the life of the page
    setup(props) {
        return {
            ...useItemDragDrop(props),
            // Target of the tree's aria-activedescendant
            domId: 'tree-node-' + getCurrentInstance().uid,
            isExpandable: computed(() => ddb.entry.isDirectory(props.node.entry))
        };
    },
    data: function () {
        return {
            children: [],
            loading: false,
            loadedChildren: false,
            selected: false,
            expanded: false,
        }
    },
    mounted: async function () {
        // The root opens itself when the tree loads: that is the load's report, not a folder the user opened
        if (this.node.expanded) {
            await this.expand();
            this.$emit('opened', this, 'mount');
        }

        this.treeRegistry?.add(this);
    },
    beforeUnmount: function () {
        this.treeRegistry?.remove(this);
    },
    methods: {
        // ---- called by TreeView, which listens to the file-system events once for all nodes ----

        removeChildren: function (deleted) {
            if (!this.children.some(item => deleted.includes(item.entry.path))) return;
            this.children = this.children.filter(item => !deleted.includes(item.entry.path));
        },

        // Whether this node is at `path`, a path of a 'folderOpened' chain ("/" is the root of the tree)
        isAt: function (path) {
            return path === this.node.entry.path || (path === "/" && !!this.node.root);
        },

        // `tree` lists the folders from the root to the one just opened (pathutils.getTree)
        openFromTree: async function (tree) {
            if (tree.length === 0) return;
            if (tree.includes(this.node.entry.path)) await this.expand();
            if (this.isAt(tree[tree.length - 1])) {
                this.$emit('opened', this, "explorer");
            }
        },

        addItems: async function (items) {
            if (items.length == 0 || !this.isExpandable) return;

            const parentPath = pathutils.getParentFolder(items[0].entry.path);
            if (parentPath == null ? !this.node.root : parentPath != this.node.entry.path) return;

            // Replace duplicates, then add
            this.children = this.children.filter(ch => !items.find(i => i.entry.path === ch.entry.path));
            this.children.push(...items);

            if (!this.expanded) {
                await this.expand();
                this.$emit('opened', this, "addItems");
            }

            this.sortChildren();
        },

        onClick: function (e) {
            Keyboard.updateState(e);
            this.$emit('selected', this, Mouse.LEFT);
        },
        onRightClick: function (e) {
            Keyboard.updateState(e);
            this.$emit('selected', this, Mouse.RIGHT);
        },
        handleOpenDblClick: async function (e) {
            e.preventDefault();
            return this._handleOpen(e, "dblclick");
        },
        handleOpenCaret: async function (e) {
            return this._handleOpen(e, "caret");
        },

        /**
         * Drag start on a TreeNode entry. Stop propagation so a parent
         * TreeNode does not also try to start a drag, then delegate
         * dataTransfer setup to the shared helper. The selection is left as it
         * is: a node dragged outside it moves alone (TreeView.moveSelected).
         */
        onDragStart(evt, item) {
            evt.stopPropagation();
            startInternalDrag(evt, item);
        },

        /**
         * Drop on a TreeNode entry. Reuses useDragDrop's `onDrop` (validates
         * internal drag, gates on canWrite, asks the page to move) and then has
         * the tree move the other selected nodes too (multi-selection drag).
         */
        onItemDrop(evt, item) {
            // Capture source path before useDragDrop clears state.
            let primaryPath = null;
            if (isInternalDrag(evt)) {
                try {
                    const src = JSON.parse(evt.dataTransfer.getData('item'));
                    primaryPath = src && src.entry ? src.entry.path : null;
                } catch { /* ignore */ }
            }

            this.onDrop(evt, item);

            // The other selected nodes of the tree move with it
            if (primaryPath != null) this.treeRegistry?.moveSelected(item, primaryPath);
        },

        sortChildren: function () {
            this.children = this.children.sort((n1, n2) => {

                var a = n1.entry;
                var b = n2.entry;

                // Folders first
                let aDir = ddb.entry.isDirectory(a);
                let bDir = ddb.entry.isDirectory(b);

                if (aDir && !bDir) return -1;
                else if (!aDir && bDir) return 1;
                else {

                    // then filename ascending
                    return pathutils.basename(a.path.toLowerCase()) > pathutils.basename(b.path.toLowerCase()) ? 1 : -1

                }
            });
        },

        // One listing at a time: a node that is asked for its children again while they are read (the root opens itself
        // when it mounts, and the walk expands it) waits for that listing instead of listing the folder twice
        loadChildren: function () {
            this._reading ??= (async () => {
                this.loading = true;
                try {
                    this.children = await this.getChildren(this.node.path);
                    this.loadedChildren = true;
                } finally {
                    this.loading = false;
                    this._reading = null;
                }
            })();
            return this._reading;
        },

        expand: async function () {

            if (!this.isExpandable) {
                console.log("Only folders can be expanded");
                return;
            }

            if (!this.loadedChildren)
                await this.loadChildren();

            this.expanded = true;

        },

        _handleOpen: async function (e, sender) {

            e.stopPropagation();
            if (Keyboard.isModifierPressed()) return; // We are selecting

            if (sender == "caret") {
                if (!this.expanded) {
                    await this.expand();
                    this.$emit('opened', this, sender);
                } else {
                    this.expanded = false;
                }
            } else {
                await this.expand(sender);
                this.$emit('opened', this, sender);
            }


        }
    }
}
</script>

<style scoped>
.tree-node {
    .entry {
        padding: 0.25rem;
        display: inline-block;
        white-space: nowrap;
        min-width: 100%;
        user-select: none;

        &:hover {
            background: var(--ddb-bg-hover);
            cursor: pointer;
        }

        &:focus,
        &:active {
            background: var(--ddb-border);
        }

        &.selected {
            background: var(--ddb-border);
        }

        &.drop-target {
            outline: 2px dashed var(--ddb-primary);
            outline-offset: -2px;
            background: var(--ddb-bg-hover);
        }
    }

    @media only screen and (max-width: 767px) {
        .entry {
            padding: 0.25rem;
        }
    }

    i {
        display: inline-block;
        margin-top: var(--ddb-border-width);
        margin-right: var(--ddb-spacing-xs);
        width: 1.3rem;
        text-align: center;
    }

    i.nonexistent {
        width: 1rem;
    }

    .text {
        display: inline-block;
        margin-left: 0.25rem;
        white-space: nowrap;
        word-break: keep-all;
    }

    .circle.notch {
        margin-left: -0.25rem;
        margin-top: var(--ddb-spacing-xs);
    }

    .children {
        margin-left: 1rem;
    }
}
</style>
