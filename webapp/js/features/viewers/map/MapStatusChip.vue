<template>
    <div class="map-chip map-status-chip" data-testid="map-status-chip">
        <LoadingSpinner inline :label="text" />
    </div>
</template>

<script setup>
/**
 * MapStatusChip - over the map while it waits for something it will draw ("Computing NDVI…"), so a map that has not
 * changed yet is seen to be working. It takes no presses: the map under it stays usable.
 */
import LoadingSpinner from '@/components/LoadingSpinner.vue';

defineProps({
    /** What the map waits for */
    text: { type: String, required: true }
});
</script>

<style scoped>
/* Top centre of the map, under the row of the top-centre zone (MapCore puts it in .map-container, which defines the
   reserves), out of the toolbar rail; under the controls and the analysis panels */
.map-status-chip {
    position: absolute;
    top: var(--map-top-reserve);
    left: 50%;
    transform: translateX(-50%);
    z-index: var(--map-layer-bottom-panel);
    max-width: calc(100% - 2 * var(--map-rail-reserve));
    padding: 0.35rem 0.85rem;
    pointer-events: none;
}

/* A narrow map has its legends in that place (RasterLegend) and, on a phone, the analysis sheet over its lower half
   (bottom at --map-bottom-reserve, at most 50% high): the chip goes between them, under the first legend */
.map-container.is-narrow .map-status-chip {
    top: max(calc(var(--map-top-reserve) + 3rem), calc(50% - var(--map-bottom-reserve) - 3.5rem));
}
</style>
