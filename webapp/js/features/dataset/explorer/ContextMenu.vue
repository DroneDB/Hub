<template>
    <PrimeContextMenu ref="ctxMenu" :model="menuModel">
        <template #item="{ item, props, hasSubmenu }">
            <a v-reason-tooltip="item.reason" v-bind="props.action" :class="{ 'menu-danger': item.danger, 'menu-reason': item.reason }"
               :aria-keyshortcuts="item.keyShortcuts" v-on="item.reason ? heldClick : {}">
                <span v-if="item.icon" v-bind="props.icon" />
                <span v-bind="props.label">{{ item.label }}</span>
                <span v-if="item.shortcut" class="menu-shortcut" aria-hidden="true">{{ item.shortcut }}</span>
                <i v-if="hasSubmenu" class="fa-solid fa-angle-right menu-submenu-icon" aria-hidden="true" />
            </a>
        </template>
    </PrimeContextMenu>
</template>

<script>
import PrimeContextMenu from 'primevue/contextmenu';
import Keyboard from '@/libs/keyboard';
import { acceleratorLabel, ariaKeyShortcuts } from '@/libs/dataset/explorerActions';
import { vReasonTooltip } from '@/libs/reasonTooltip';

const isShown = item => typeof item.isVisible === 'undefined' || item.isVisible();

let contextMenus = [];

// A click on a disabled item that gives its reason shows the reason: it does not reach the menu, which would close
const heldClick = { click: e => e.stopPropagation() };

/**
 * ContextMenu - Right-click context menu backed by PrimeVue ContextMenu.
 *
 * Opens on right clicks inside the element it is placed in. Manages a global stack so
 * only one menu is visible at a time. Items of different `group`s are parted by a separator;
 * an item with an `accelerator` shows its key on the right, and a `danger` item is drawn red. A disabled item
 * with a `disabledReason` says it in its tooltip.
 * Closes on Escape via the Keyboard utility.
 *
 * The items are read each time the menu opens: what an item shows (isVisible, isEnabled, its
 * label) can come from state that Vue does not track (the selection of the tree, the state of a
 * build), so a model cached between two openings would be the menu of an earlier selection. The
 * host selects the item under the pointer in a contextmenu listener of its own, on an element
 * inside its root: it has run when the event reaches the root, where the menu opens.
 *
 * Props:
 *   items - Array of PrimeVue MenuItem descriptors for the menu model.
 */
export default {
    components: {
        PrimeContextMenu
    },
    directives: { reasonTooltip: vReasonTooltip },
    props: {
        items: {
            type: Array,
            required: true
        }
    },
    setup() {
        return { heldClick };
    },
    data: function () {
        return {
            // What the menu shows: the items as they were when it opened
            menuModel: []
        };
    },

    mounted: function () {
        // The menu opens on right clicks in the element it is placed in (the host's root)
        this._target = this.$el.parentElement;
        this._target.addEventListener('contextmenu', this.openContextMenu, false);
        Keyboard.onKeyDown(this.handleKeyDown);
        contextMenus.push(this);
    },

    beforeUnmount: function () {
        this._target.removeEventListener('contextmenu', this.openContextMenu);
        Keyboard.offKeyDown(this.handleKeyDown);
        contextMenus = contextMenus.filter(cm => cm !== this);
    },

    methods: {
        // The model of the items as they are now: the visible ones, a separator between two groups
        buildModel: function () {
            const model = [];
            let group;
            for (const item of this.items) {
                // Sub-menu: visible if at least one child is visible
                if (item.items ? !item.items.some(isShown) : !isShown(item)) continue;
                const mapped = this.mapItem(item);
                if (!mapped) continue;
                if (model.length && item.group !== group && !mapped.separator) model.push({ separator: true });
                group = item.group;
                model.push(mapped);
            }
            return model;
        },

        mapItem: function (item) {
            if (item.type === 'separator') {
                return { separator: true };
            }
            if (item.items) {
                const children = item.items
                    .filter(isShown)
                    .map(child => this.mapItem(child))
                    .filter(Boolean);
                if (children.length === 0) return null;
                return {
                    label: item.label,
                    icon: item.icon,
                    items: children
                };
            }
            const disabled = item.isEnabled !== undefined ? !item.isEnabled() : false;
            return {
                label: item.label,
                icon: item.icon,
                reason: disabled ? item.disabledReason?.() || '' : '',
                shortcut: item.accelerator ? acceleratorLabel(item.accelerator) : undefined,
                keyShortcuts: item.accelerator ? ariaKeyShortcuts(item.accelerator) : undefined,
                danger: !!item.danger,
                disabled,
                command: () => {
                    if (!disabled && item.click) item.click();
                }
            };
        },

        openContextMenu: function (e) {
            e.preventDefault();
            e.stopPropagation();

            // Close others
            contextMenus.forEach(cm => {
                if (cm !== this && cm.$refs.ctxMenu) cm.$refs.ctxMenu.hide();
            });

            this.menuModel = this.buildModel();
            if (this.$refs.ctxMenu) {
                this.$refs.ctxMenu.show(e);
            }
        },

        handleKeyDown: function (e) {
            if (e.keyCode === 27) {
                if (this.$refs.ctxMenu) this.$refs.ctxMenu.hide();
            }
        }
    }
}
</script>

<style scoped>
.menu-shortcut {
    margin-left: auto;
    padding-left: 1.5rem;
    font-size: 0.85em;
    color: var(--ddb-text-muted);
}

.menu-submenu-icon {
    margin-left: auto;
    padding-left: 1rem;
    font-size: 0.75em;
}

/* A disabled item takes no pointer (PrimeVue): one with a reason does, to say it */
.menu-reason {
    pointer-events: auto !important;
}

.menu-danger,
.menu-danger .p-contextmenu-item-icon {
    color: var(--ddb-danger);
}
</style>
