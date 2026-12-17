<template>
    <div v-if="entries.length" class="raster-legend" data-testid="raster-legend">
        <figure v-for="entry in entries" :key="entry.path" class="legend-item" role="img" :aria-label="entry.label">
            <figcaption v-if="entries.length > 1" class="legend-name" :title="entry.name">{{ entry.name }}</figcaption>
            <span class="legend-bar" :style="{ background: entry.gradient }" data-testid="raster-legend-bar" />
            <span class="legend-ends" aria-hidden="true">
                <span data-testid="raster-legend-min">{{ entry.minText }}</span>
                <span data-testid="raster-legend-max">{{ entry.maxText }}</span>
            </span>
        </figure>
    </div>
</template>

<script setup>
/**
 * RasterLegend - the colour legend of the styled rasters of the map: a colour bar with the two ends
 * of the rescale range and the unit of the raster, for every visible layer that is on the map and has a colormap and a range. It is
 * derived from the style of the layers (`vizParams`, which saved views keep), so it has no state of its own and shows in saved views
 * and embeds. The bar is the gradient of the colormap picker, with hard stops for a discrete colormap; the numbers are
 * those of the raster value formatter. A layer that is not on the map (a placeholder row: a missing file) has no legend and no
 * request. The unit of a layer without a thermal formula, and the range of one whose Min and Max are empty (the range the server
 * stretches it to), are read from its value info, once per raster.
 */
import { computed, ref, watch } from 'vue';
import { legendLayers, legendEntry, automaticRangePaths, automaticRange } from '@/libs/map/rasterLegend';
import { defaultVizParams } from '@/libs/map/defaultVizParams';

const props = defineProps({
    /** The layer list of the map, top first: { path, name, visible, placeholder } */
    rows: { type: Array, default: () => [] },
    /** The style of each layer by path (the vizParams the tiles are drawn with) */
    styles: { type: Object, default: () => ({}) },
    /** The unit of each raster by path, where the map knows it already (it read the value info for the default style) */
    units: { type: Object, default: () => ({}) },
    /** The dataset, to read the unit and the range of a raster from its value info when the map does not know them */
    dataset: { type: Object, default: null }
});

// The most legends the map shows at once: more would cover it
const MAX_LEGENDS = 3;

// What the value info of each raster the map did not know said: its unit and the range the server stretches it to (null = it has
// none); the entry is missing when it was not asked for, and its unit is null when it could not be read
const read = ref(/** @type {Record<string, { unit: string|null, range: { min: number, max: number }|null }>} */ ({}));
const asked = new Set();

const rows = computed(() => /** @type {import('@/libs/map/rasterLegend').LayerRow[]} */ (props.rows));
const automaticPaths = computed(() => automaticRangePaths(rows.value, props.styles));
const ranges = computed(() => Object.fromEntries(automaticPaths.value.map(path => [path, read.value[path]?.range ?? null])));
const layers = computed(() => legendLayers(rows.value, props.styles, ranges.value).slice(0, MAX_LEGENDS));
const unitOf = (/** @type {string} */ path) => props.units[path] ?? read.value[path]?.unit;
const entries = computed(() => layers.value.map(layer => legendEntry(layer, unitOf(layer.path))));

// A raster is read once, for its unit and its range together: the layers with a legend, and those that wait for their range
watch([layers, automaticPaths], async ([list, automatic]) => {
    const dataset = props.dataset;
    if (!dataset) return;
    const wanted = [...new Set([...list.filter(layer => !layer.formula && props.units[layer.path] === undefined).map(layer => layer.path), ...automatic])];
    for (const path of wanted) {
        if (asked.has(path)) continue;
        asked.add(path);
        try {
            const info = await dataset.getRasterValueInfo(path);
            read.value = { ...read.value, [path]: { unit: defaultVizParams(info, { path }).unit, range: automaticRange(info) } };
        } catch (e) {
            // The legend shows without a unit, and none for a range it cannot know
            console.warn(`Failed to read the value info of ${path}:`, e);
            read.value = { ...read.value, [path]: { unit: null, range: null } };
        }
    }
}, { immediate: true });
</script>

<style scoped>
/* Bottom right of the map, in the row of the bottom controls: left of the attribution button (--map-rail-reserve), right
   of the settings button and the scale bar (--map-scale-reserve), and under the line the bottom panels stand on
   (--map-bottom-reserve). The legends stand side by side, the top layer first, as many as the row holds: one that does
   not fit wraps above the row and is cut off there, so a legend never covers a panel. Over the layers and under the
   controls (--map-layer-bottom-panel); the analysis panels leave the row free for it (_analysis-panel.scss) */
.raster-legend {
    position: absolute;
    right: var(--map-rail-reserve);
    bottom: 0.5rem;
    z-index: var(--map-layer-bottom-panel);
    display: flex;
    flex-flow: row wrap-reverse;
    justify-content: flex-end;
    gap: 0.4rem 0.75rem;
    box-sizing: border-box;
    max-width: calc(100% - var(--map-rail-reserve) - var(--map-scale-reserve));
    /* One row of legends with their names: two lines of text (0.9rem each), the bar (0.6rem), two gaps (0.15rem) and
       the padding (0.5rem); with the 0.5rem under it, 0.3rem under the bottom panels */
    max-height: 3.2rem;
    overflow: hidden;
    padding: 0.25rem 0.5rem;
    border-radius: 0.375rem;
    background: rgba(var(--ddb-shade-rgb), 0.6);
    color: var(--ddb-text-on-dark);
    font-size: 0.75rem;
    line-height: 1.2;
    pointer-events: none;
}

/* A legend is 11rem wide where the row has the room; where it has not, the legends narrow to 8rem before one leaves the
   row, and those of a row that lost one share its width */
.legend-item {
    display: flex;
    flex: 1 1 8rem;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 8rem;
    width: 11rem;
    max-width: 100%;
    margin: 0;
}

/* A narrow map (a phone, a narrow pane, MapCore's .is-narrow): its bottom row has no room between the scale bar and the
   attribution button, and the bottom panel stands on that row from the left edge to the rail. The legends stand at the
   top instead, one above the other: right of the left column of controls (--map-left-reserve), below the row of buttons
   at the top centre (--map-top-reserve) and out of the rail */
.map-container.is-narrow .raster-legend {
    top: var(--map-top-reserve);
    right: auto;
    bottom: auto;
    left: var(--map-left-reserve);
    flex-flow: column;
    max-width: calc(100% - var(--map-left-reserve) - var(--map-rail-reserve));
    max-height: none;
}

.map-container.is-narrow .legend-item {
    flex: none;
}

/* ... and left of an open analysis panel, which stands beside the rail from the phone breakpoint of the Hub up (below
   it the panel is a sheet at the bottom of the map) */
@media (min-width: 768px) {
    .map-container.is-narrow:has(> .analysis-panel) .raster-legend {
        max-width: calc(100% - var(--map-left-reserve) - var(--map-rail-reserve) - var(--ddb-panel-analysis-width) - 0.5rem);
    }
}

/* The attribution opens along the bottom row, to the left of its button: the legends of that row leave it the place
   while it is open */
.map-container:not(.is-narrow):has(.ol-attribution:not(.ol-collapsed)) .raster-legend {
    visibility: hidden;
}

.legend-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: rgba(var(--ddb-glass-rgb), 0.8);
}

.legend-bar {
    display: block;
    height: 0.6rem;
    border-radius: 0.15rem;
    border: 1px solid rgba(var(--ddb-glass-rgb), 0.5);
}

.legend-ends {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}
</style>
