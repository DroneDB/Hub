<template>
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- the wheel is passed on to the map under the overlay, not handled here -->
    <div ref="overlay" class="split-overlay" @wheel="forwardWheel">
        <!-- Per-band top label, with the controls of its layer -->
        <div
            v-for="(band, i) in bands"
            :key="'band-' + i"
            class="split-band-label"
            :style="bandLabelStyle(i)"
        >
            <span class="split-label-pill" :class="{ placeholder: !!band.placeholder }">
                <button v-if="i > 0" class="split-label-btn" title="Move left" aria-label="Move left" @click="$emit('move', i, i - 1)">
                    <i class="fa-solid fa-caret-left" />
                </button>
                <!-- The text of a placeholder wraps: after the _ . - and / of its file name first, inside a word only when one piece is wider than the pill -->
                <span class="split-label-text" :title="band.placeholder ? textOfPlaceholder(band.placeholder) : band.name"><template v-for="(part, k) in bandTextPieces(i)" :key="k"><wbr v-if="k > 0">{{ part }}</template></span>
                <button v-if="removable && band.placeholder && band.placeholder.kind === 'missing'" class="split-label-btn"
                        title="Pick another raster" aria-label="Pick another raster" @click="$emit('repick', i)">
                    <i class="fa-solid fa-arrows-rotate" />
                </button>
                <button v-if="removable && bands.length > 1" class="split-label-btn" title="Remove layer"
                        aria-label="Remove layer" @click="$emit('remove', i)">
                    <i class="fa-solid fa-xmark" />
                </button>
                <button v-if="i < bands.length - 1" class="split-label-btn" title="Move right" aria-label="Move right" @click="$emit('move', i, i + 1)">
                    <i class="fa-solid fa-caret-right" />
                </button>
            </span>
        </div>

        <!-- Vertical dividers (N-1): dragged with a pointer, moved with the arrow keys, Home and End -->
        <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- a focusable separator is a widget: it has its role, its value and its arrow keys -->
        <div
            v-for="(pos, i) in positions"
            :key="'handle-' + i"
            class="split-handle"
            role="separator"
            aria-orientation="vertical"
            tabindex="0"
            :aria-label="handleLabel(i)"
            :aria-valuenow="percent(pos)"
            aria-valuemin="0"
            aria-valuemax="100"
            :style="{ left: (pos * 100) + '%' }"
            @pointerdown="startDrag($event, i)"
            @keydown="onHandleKey($event, i)"
        >
            <div class="split-handle-bar" />
            <div class="split-handle-grip"><i class="fa-solid fa-grip-lines-vertical" /></div>
        </div>
    </div>
</template>

<script>
/**
 * RasterSplitOverlay - the labels and dividers of the split mode. A band label moves its layer
 * one band left or right (the band widths stay); with `removable` (the map viewer, not Viewer
 * only) it also removes it, and a missing layer's label picks another file. A divider is a
 * separator that a pointer drags and the keyboard moves: ArrowLeft and ArrowRight by 5 % (Shift:
 * 1 %), Home and End to the end of its range; it never comes closer than 5 % to its neighbours.
 * A mouse wheel over a divider or a band button zooms the map under it, as it does elsewhere on the map.
 */
import { distinctLabels } from '@/libs/format';
import { placeholderText as textOfPlaceholder } from '@/libs/map/layerPlaceholders';
import { breakInFileName } from '@/libs/responsiveColumns';

// The least width of a band, as a fraction of the map
const MIN_GAP = 0.05;
// The longest label of a band; a longer name is cut in the middle, so the part that tells the layers apart stays
const LABEL_MAX = 26;
// A key press moves a divider by this much, and by the fine step with Shift
const STEP = 0.05;
const FINE_STEP = 0.01;
export default {
    name: 'RasterSplitOverlay',
    props: {
        // [{ name, placeholder: { kind, text, shortText? } | null }], leftmost first (libs/map/layerPlaceholders)
        bands: {
            type: Array,
            required: true
        },
        positions: {
            type: Array,
            required: true
        },
        removable: {
            type: Boolean,
            default: false
        }
    },
    emits: ['update:positions', 'move', 'remove', 'repick'],
    data() {
        return {
            draggingIndex: -1,
            dragStartX: 0,
            dragStartPos: 0,
        };
    },
    computed: {
        // The part of each name that tells the layers apart (the date of two mosaics), cut in the middle if still long
        labels() {
            return distinctLabels(this.bands.map(b => b.name || ''), LABEL_MAX);
        }
    },
    methods: {
        textOfPlaceholder,
        // The box of the label of band i is the band (the last one ends at the toolbar rail: the --map-rail-reserve token of
        // the map); the label is centred in it and never wider, so it stays on its side of the dividers and in the window.
        // The box is never narrower than the label's buttons (the style: its least width): in a narrower band it reaches
        // out to the right, the last band's (held at the rail) to the left, never under the rail or past the edge of the
        // map. The label is stacked above the dividers (the style), whose grip reaches 1rem into the bands either side of
        // the line: a button at the end of a narrow band is under it
        bandLabelStyle(i) {
            const positions = /** @type {number[]} */ (this.positions);
            const leftBound = i === 0 ? 0 : positions[i - 1];
            const left = (leftBound * 100) + '%';
            if (i === positions.length) return { right: 'var(--map-rail-reserve)', width: `calc(100% - var(--map-rail-reserve) - ${left})` };
            return { left, width: ((positions[i] - leftBound) * 100) + '%' };
        },

        /** The divider as a whole percent, for the value a screen reader says */
        percent(position) {
            return Math.round(position * 100);
        },

        /**
         * What the label of band i says: the part of its name that tells it apart, or for a layer that is not drawn why,
         * with the name of its file (its path is the title: a band can be narrow, and the label then wraps)
         */
        bandText(i) {
            const band = this.bands[i];
            if (!band) return `band ${i + 1}`;
            return band.placeholder ? textOfPlaceholder(band.placeholder, { short: true }) : this.labels[i];
        },

        /**
         * The text of the label of band i as the pieces it may wrap between: a placeholder's after the _ . - and / of its
         * file name; a layer's name is one piece, kept on one line (Chromium would break a line at a <wbr> even where
         * the text does not wrap)
         */
        bandTextPieces(i) {
            const text = this.bandText(i);
            const band = /** @type {{ placeholder?: object | null } | undefined} */ (this.bands[i]);
            return band?.placeholder ? breakInFileName(text) : [text];
        },

        /** The name of divider i: the two bands it parts */
        handleLabel(i) {
            return `Divider between ${this.bandText(i)} and ${this.bandText(i + 1)}`;
        },

        /** Where divider `index` may go: not closer than MIN_GAP to the edge of the map or to its neighbour. */
        clamp(index, value) {
            const low = index === 0 ? MIN_GAP : this.positions[index - 1] + MIN_GAP;
            const high = index === this.positions.length - 1 ? 1 - MIN_GAP : this.positions[index + 1] - MIN_GAP;
            return Math.max(low, Math.min(high, value));
        },

        move(index, value) {
            const updated = [...this.positions];
            updated[index] = this.clamp(index, value);
            if (updated[index] !== this.positions[index]) this.$emit('update:positions', updated);
        },

        onHandleKey(event, index) {
            const step = event.shiftKey ? FINE_STEP : STEP;
            const current = this.positions[index];
            let target;
            if (event.key === 'ArrowLeft') target = current - step;
            else if (event.key === 'ArrowRight') target = current + step;
            else if (event.key === 'Home') target = 0;
            else if (event.key === 'End') target = 1;
            else return;
            event.preventDefault();
            this.move(index, target);
        },

        /**
         * A wheel over a divider or a band button is the map's: the overlay is not inside the map's viewport,
         * so the wheel is sent on to what is under the overlay at that point (the map zooms there). The page
         * does not scroll when what is under it took the wheel.
         * @param {WheelEvent} event
         */
        forwardWheel(event) {
            const overlay = this.$refs.overlay;
            const beneath = document.elementsFromPoint?.(event.clientX, event.clientY).find(el => !overlay.contains(el));
            if (!beneath) return;
            const forwarded = new WheelEvent('wheel', {
                bubbles: true, cancelable: true, composed: true,
                clientX: event.clientX, clientY: event.clientY, screenX: event.screenX, screenY: event.screenY,
                deltaX: event.deltaX, deltaY: event.deltaY, deltaZ: event.deltaZ, deltaMode: event.deltaMode,
                ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey, metaKey: event.metaKey,
                buttons: event.buttons
            });
            if (!beneath.dispatchEvent(forwarded)) event.preventDefault();
        },

        startDrag(event, index) {
            event.preventDefault();
            this.draggingIndex = index;
            this.dragStartX = event.clientX;
            this.dragStartPos = this.positions[index];
            event.target.setPointerCapture(event.pointerId);
            event.target.addEventListener('pointermove', this.onPointerMove);
            event.target.addEventListener('pointerup', this.stopDrag);
            event.target.addEventListener('pointercancel', this.stopDrag);
        },

        onPointerMove(event) {
            if (this.draggingIndex < 0) return;
            const overlay = this.$refs.overlay;
            if (!overlay) return;
            const rect = overlay.getBoundingClientRect();
            const newPos = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));

            // Clamp so handles don't cross each other (minimum 5% gap)
            const updated = [...this.positions];
            updated[this.draggingIndex] = this.clamp(this.draggingIndex, newPos);
            this.$emit('update:positions', updated);
        },

        stopDrag(event) {
            event.target.releasePointerCapture(event.pointerId);
            event.target.removeEventListener('pointermove', this.onPointerMove);
            event.target.removeEventListener('pointerup', this.stopDrag);
            event.target.removeEventListener('pointercancel', this.stopDrag);
            this.draggingIndex = -1;
        }
    }
};
</script>

<style scoped>
.split-overlay {
    position: absolute;
    inset: 0;
    pointer-events: none;
    /* Under the map's controls (ol-controls.css), so a divider under the toolbar leaves it its clicks */
    z-index: var(--map-layer-split);
    overflow: hidden;
}

/* Below the zoom control at the top left, and so below the row of buttons at the top centre of the
   map: the label of a band is under neither. Above the dividers, whose grip (2rem wide) reaches into the bands: the
   buttons at the ends of a label in a narrow band take their clicks, and the divider is still dragged above and below
   the label, and through the label where it lets the pointer through */
.split-band-label {
    position: absolute;
    top: var(--map-zoom-reserve);
    display: flex;
    justify-content: safe center;
    pointer-events: none;
    z-index: 4;
    /* The buttons of a label (four at most) with its padding and a little of its text: a pill held to a narrower box
       would let its buttons out past its end, under the rail */
    min-width: 6rem;
}

/* Only the buttons take clicks (and the text of a placeholder, for its title): the label itself lets them through to the map */
.split-label-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    background: rgba(var(--ddb-shade-rgb), 0.65);
    color: var(--ddb-text-on-dark);
    font-size: 0.8rem;
    font-weight: 500;
    padding: 0.2rem 0.55rem;
    border-radius: 1rem;
    white-space: nowrap;
    max-width: min(18rem, 100%);
    user-select: none;
    box-shadow: 0 1px 4px rgba(var(--ddb-shade-rgb), 0.35);

    /* A missing or unavailable file: the Hub's warning look, yellow with dark text. Its text is read whole: it wraps
       onto more lines in a narrow band instead of being cut, and it shows its title (the path) under the pointer. The
       text comes first and its buttons after it, on its line where the label holds both, else on a row of their own
       under it: the text then has the label's whole width and wraps at the _ . - / of its file name, not inside every
       word of a column beside the buttons (a band at its least width, 6rem) */
    &.placeholder {
        background: var(--ddb-warning);
        color: var(--ddb-text-on-warning);
        white-space: normal;
        border-radius: 0.75rem;
        flex-wrap: wrap;
        justify-content: center;
        row-gap: 0.15rem;
    }
}

.split-label-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
}

.split-label-pill.placeholder .split-label-text {
    order: -1;
    flex: 1 1 auto;
    text-align: center;
    overflow-wrap: anywhere;
    text-overflow: clip;
    pointer-events: auto;
}

.split-label-btn {
    flex-shrink: 0;
    pointer-events: auto;
    background: none;
    border: none;
    color: inherit;
    padding: 0 0.15rem;
    cursor: pointer;
    line-height: 1;
    font-size: 0.75rem;
    opacity: 0.8;

    &:hover {
        opacity: 1;
    }
}

/* A phone: the labels go to the bottom, above the map settings button by the measure the panels
   keep from it, so they stay clear of the zoom and tool buttons at the top */
@media (max-width: 575.98px) {
    .split-band-label {
        top: auto;
        bottom: var(--map-bottom-reserve);
    }

    .split-label-pill {
        max-width: min(45vw, 100%);
    }
}

/* Fingers: each control a touch target */
@media (pointer: coarse) {
    .split-label-btn {
        min-width: 1.75rem;
        min-height: 1.75rem;
    }

    .split-band-label {
        min-width: 9.5rem;
    }
}

/* A divider is dragged from under the row of buttons at the top centre of the map (--map-top-reserve), where Split
   compare stands at the middle: a press there is the button's, never the divider's, and the divider never stands under
   it. Its line still runs from the top of the map (the bar, which takes no press) */
.split-handle {
    position: absolute;
    top: var(--map-top-reserve);
    bottom: 0;
    width: 2rem;
    margin-left: -1rem;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: ew-resize;
    pointer-events: all;
    z-index: 3;
}

/* The grip reaches up from there to the end of the buttons of the top-centre zone (--map-top-row-end), whose box lets
   a press through: a press just below Split compare moves the divider, with no band between the button and the grip
   where a press does nothing or pans the map, and none on the button is the divider's */
.split-handle::before {
    content: '';
    position: absolute;
    top: calc(var(--map-top-row-end) - var(--map-top-reserve));
    bottom: 100%;
    left: 0;
    right: 0;
}

.split-handle:focus-visible {
    outline: var(--ddb-focus-ring-width) solid var(--ddb-focus-ring-color);
    outline-offset: calc(-1 * var(--ddb-focus-ring-width));
}

.split-handle-bar {
    position: absolute;
    top: calc(-1 * var(--map-top-reserve));
    bottom: 0;
    left: 50%;
    width: 2px;
    background: rgba(var(--ddb-glass-rgb), 0.85);
    box-shadow: 0 0 4px rgba(var(--ddb-shade-rgb), 0.5);
    pointer-events: none;
}

.split-handle-grip {
    position: relative;
    background: rgba(var(--ddb-shade-rgb), 0.6);
    color: var(--ddb-text-on-dark);
    border-radius: 0.4rem;
    padding: 0.3rem 0.35rem;
    font-size: 0.75rem;
    box-shadow: 0 1px 4px rgba(var(--ddb-shade-rgb), 0.4);
    user-select: none;
    pointer-events: none;
}
</style>
