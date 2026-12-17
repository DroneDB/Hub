<template>
    <div class="measure-toolbar" :class="{ labelled: showLabels }" data-testid="measure-toolbar">
        <OverlayToolbar label="Measure">
            <button v-for="tool in shownTools" :key="tool.kind" type="button" :class="{ active: activeKind === tool.kind }" :title="unavailable || tool.title"
                    :aria-label="tool.title" :aria-pressed="activeKind === tool.kind" :aria-disabled="unavailable ? 'true' : undefined"
                    :aria-describedby="unavailable ? reasonId : undefined" :data-testid="`measure-${tool.kind}`" @click="unavailable || emit('measure', tool.kind)">
                <i :class="tool.icon" />
                <span v-if="showLabels" class="tool-label">{{ tool.label }}</span>
            </button>
            <button v-if="showClear" type="button" :disabled="!canClear" title="Clear measurements" aria-label="Clear measurements" data-testid="measure-clear"
                    @click="emit('clear')">
                <i :class="CLEAR_ALL_ICON" />
                <span v-if="showLabels" class="tool-label">Clear</span>
            </button>
            <button v-if="canSetScale" type="button" :class="{ active: activeKind === 'scale' }" title="Set the scale: pick two points on something of a known length"
                    aria-label="Set the scale" :aria-pressed="activeKind === 'scale'" @click="emit('measure', 'scale')">
                <i class="fa-solid fa-arrows-left-right-to-line" />
            </button>
            <button v-if="coordinateMode" type="button" class="coordinate-mode" :title="`Coordinates are shown in ${coordinateMode}: click to change`"
                    :aria-label="`Coordinates are shown in ${coordinateMode}: click to change`" @click="emit('toggle-coordinates')">
                <span class="tool-label">{{ coordinateMode }}</span>
            </button>
            <!-- What a viewer adds to the tools: the point cloud's clip volume, its undo and Save -->
            <slot name="extra" />
        </OverlayToolbar>
        <div v-if="activeKind" class="measure-hint" role="status" data-testid="measure-hint">
            <span>{{ hint }}</span>
            <button type="button" class="hint-action" data-testid="measure-done" @click="emit('finish')">Done</button>
            <button type="button" class="hint-action" data-testid="measure-cancel" @click="emit('cancel')">Cancel</button>
        </div>
        <small v-else-if="unavailable" :id="reasonId" class="measure-hint" data-testid="measure-unavailable">{{ unavailable }}</small>
        <small v-else-if="!metric && count > 0" class="measure-hint scale-hint">
            Values are in the units of the file.<template v-if="canSetScale"> Set the scale to read metres.</template>
        </small>
    </div>
</template>

<script setup>
/**
 * The measurement toolbar of the 3D, splat and point-cloud viewers: the tools it is
 * given (point, distance, height, area), Clear, and (for a user who can save it, on a scene with no scale)
 * setting the scale. A georeferenced scene also has a button for the coordinates of a point: in its CRS or in
 * WGS84. While a shape is drawn it says how to end it (the one hint text of libs/measureHints), with Done and
 * Cancel for a screen that has no right click, Enter or Escape. Clear is on while a shape is drawn, and
 * cancels it. A viewer puts its own tools in the `extra` slot, after the measuring ones: the bar is an
 * OverlayToolbar, which says what such a tool looks like. With `labelled` the tools show their name beside the
 * icon (a button keeps its aria-label either way); below sm (useStackedLayout, a phone) they are icons again, so
 * the toolbar does not cover the view.
 */
import { computed, useId } from 'vue';
import OverlayToolbar from '@/components/OverlayToolbar.vue';
import { drawingHint } from '@/libs/measureHints';
import { useStackedLayout } from '@/composables/useStackedLayout';
import { AREA_ICON, CLEAR_ALL_ICON, HEIGHT_ICON, LENGTH_ICON, POINT_ICON } from '@/libs/glyphs';

const ALL_TOOLS = [
    { kind: 'point', label: 'Point', title: 'Measure a point', icon: POINT_ICON },
    { kind: 'distance', label: 'Distance', title: 'Measure a distance', icon: LENGTH_ICON },
    { kind: 'height', label: 'Height', title: 'Measure a height', icon: HEIGHT_ICON },
    { kind: 'area', label: 'Area', title: 'Measure an area', icon: AREA_ICON }
];

const props = defineProps({
    /** The kind being drawn or picked: 'point' | 'distance' | 'height' | 'area' | 'scale' | 'pin' | 'other' (a measure with no button) | null */
    activeKind: { type: String, default: null },
    /** The tools offered, in this order: any of 'point', 'distance', 'height', 'area' */
    kinds: { type: Array, default: () => ['point', 'distance', 'height', 'area'] },
    /** How many shapes are shown */
    count: { type: Number, default: 0 },
    /** The values are in metres (a georeferenced scene, or one with a scale) */
    metric: { type: Boolean, default: true },
    /** The scale can be set: the user can save it and the scene has none */
    canSetScale: { type: Boolean, default: false },
    /** What the coordinates of a point are shown in ("EPSG:32632", "WGS84"), empty when the scene has no choice to offer */
    coordinateMode: { type: String, default: '' },
    /** Whether the toolbar has a Clear button (the point-cloud viewer has its own delete tool and Delete saved) */
    showClear: { type: Boolean, default: true },
    /** The tools say their name beside the icon (the point-cloud viewer's panel), except below sm; a tool of the `extra` slot does the same by its own markup */
    labelled: { type: Boolean, default: false },
    /** Why nothing can be measured here (a drawing in degrees): the tools are off and the reason stands under them; empty when they work */
    unavailable: { type: String, default: '' }
});
const emit = defineEmits(['measure', 'clear', 'finish', 'cancel', 'toggle-coordinates']);
const reasonId = useId();

// Names beside the icons, but not on a phone
const compact = useStackedLayout();
const showLabels = computed(() => props.labelled && !compact.value);

const shownTools = computed(() => props.kinds.map(kind => ALL_TOOLS.find(t => t.kind === kind)).filter(Boolean));
// Clear takes the shapes and the one being drawn
const canClear = computed(() => props.count > 0 || !!props.activeKind);

const HINTS = {
    point: drawingHint('point'),
    distance: drawingHint('line'),
    height: drawingHint('height'),
    area: drawingHint('area'),
    // A measure of a kind the toolbar has no button for (the point cloud's angle, circle, azimuth from its own menu)
    other: drawingHint('measure'),
    scale: 'Click the two ends of something whose length you know. Esc cancels.',
    pin: 'Click where the pin goes. Esc cancels.'
};
const hint = computed(() => HINTS[props.activeKind] ?? '');
</script>

<style scoped lang="scss">
@use '../../css/overlay-button' as *;

.measure-toolbar {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.35rem;
    pointer-events: none;
}

.measure-hint {
    @include overlay-surface;

    pointer-events: auto;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.4rem;
    max-width: 22rem;
    padding: 0.3rem 0.5rem;
    font-size: var(--ddb-font-size-sm, 0.8rem);
}

.hint-action {
    @include overlay-text-action;
}
</style>
