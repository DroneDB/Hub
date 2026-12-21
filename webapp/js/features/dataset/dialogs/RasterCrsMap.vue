<template>
    <div class="raster-crs-map" role="region" aria-label="Map of where the files will be">
        <div ref="mapEl" class="raster-crs-map-canvas" />
        <div v-if="loading" class="raster-crs-map-status" role="status">
            <i class="fa-solid fa-spinner fa-spin" aria-hidden="true" /> Loading the preview&hellip;
        </div>
        <div v-else-if="!footprints.length" class="raster-crs-map-status">
            {{ emptyText }}
        </div>
    </div>
</template>

<script setup>
/**
 * RasterCrsMap - the outlines of the files where a coordinate system would put them, over the basemap of the user, and the
 * view moved to show them all. The text of the dialog says the same in words: the map adds the picture of it, and a basemap
 * that does not load takes nothing from the outlines.
 */
import 'ol/ol.css';
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { Map, View } from 'ol';
import Feature from 'ol/Feature';
import Polygon from 'ol/geom/Polygon';
import { Vector as VectorLayer } from 'ol/layer';
import VectorSource from 'ol/source/Vector';
import { Fill, Stroke, Style } from 'ol/style';
import { fromLonLat } from 'ol/proj';
import { isEmpty as isEmptyExtent } from 'ol/extent';
import { hasArea } from 'ol/size';
import { appliedPixelRatio } from '@/libs/pixelRatio';
import { useMapBasemap } from '@/composables/useMapBasemap';
import { defaultMapControls } from '@/libs/map/controls/defaultControls';
import { FILE_FIT_OPTIONS } from '@/libs/map/mapUtils';
import { FILE_COLORS } from '@/libs/map/fileLayerStyles';
import { tokenRgba } from '@/libs/colorScheme';

defineOptions({ name: 'RasterCrsMap' });

const props = defineProps({
    /** The outlines: [{ path, ring }], a closed ring of [longitude, latitude] */
    footprints: { type: Array, default: () => [] },
    /** The preview is on its way */
    loading: { type: Boolean, default: false },
    /** What the map says while it has no outline to draw */
    emptyText: { type: String, default: 'Preview a coordinate system to see where the files will be.' }
});

const mapEl = ref(null);
const map = shallowRef(null);
const { createBasemapLayer } = useMapBasemap(map);
const source = new VectorSource();
const outline = new Style({
    stroke: new Stroke({ color: FILE_COLORS.shot, width: 2 }),
    fill: new Fill({ color: tokenRgba('--ddb-glass-rgb', 0.15) })
});
let resizeObserver = null;
/** The outlines the view was last moved to, as text: the same outlines drawn again keep the view of the user */
let fittedOutlines = null;
/** The outlines changed and the view has not been moved to them yet (the map had no size) */
let fitPending = false;

/** Draws the outlines, and moves the view to them when they are not the ones it was moved to. */
function draw() {
    source.clear(true);
    source.addFeatures(props.footprints.map(({ path, ring }) => {
        const feature = new Feature(new Polygon([ring.map(([lon, lat]) => fromLonLat([lon, lat]))]));
        feature.set('path', path);
        return feature;
    }));
    const outlines = JSON.stringify(props.footprints.map(({ path, ring }) => [path, ring]));
    if (outlines !== fittedOutlines) {
        fittedOutlines = outlines;
        fitPending = true;
    }
    fitWhenSized();
}

/**
 * Moves the view to the outlines once the map has a size. A later change of the size of the box (a warning shown, a scroll
 * bar) only resizes the map: the zoom of the user stays.
 */
function fitWhenSized() {
    const size = map.value?.getSize();
    if (!fitPending || !size || !hasArea(size)) return;
    fitPending = false;
    const extent = source.getExtent();
    if (isEmptyExtent(extent)) return;
    map.value.getView().fit(extent, { ...FILE_FIT_OPTIONS, duration: 0 });
}

watch(() => props.footprints, draw);

onMounted(() => {
    map.value = new Map({
        target: mapEl.value,
        // The basemap must be layer 0 (useMapBasemap replaces it)
        layers: [createBasemapLayer(), new VectorLayer({ source, style: outline })],
        view: new View({ center: [0, 0], zoom: 1 }),
        controls: defaultMapControls(),
        pixelRatio: appliedPixelRatio()
    });
    // The dialog shows with an animation: the map has its size when the box has
    resizeObserver = new ResizeObserver(() => {
        map.value?.updateSize();
        fitWhenSized();
    });
    resizeObserver.observe(mapEl.value);
    draw();
});

onBeforeUnmount(() => {
    resizeObserver?.disconnect();
    if (map.value) {
        map.value.setTarget(null);
        map.value.dispose();
    }
    map.value = null;
});
</script>

<style scoped>
.raster-crs-map {
    position: relative;
    height: 15rem;
    border-radius: var(--ddb-radius-md);
    overflow: hidden;
    border: 1px solid var(--p-content-border-color);
}

.raster-crs-map-canvas {
    position: absolute;
    inset: 0;
}

.raster-crs-map-status {
    position: absolute;
    top: var(--ddb-spacing-sm);
    left: 50%;
    transform: translateX(-50%);
    max-width: 90%;
    padding: var(--ddb-spacing-xs) var(--ddb-spacing-md);
    border-radius: var(--ddb-radius-md);
    background: var(--p-content-background);
    box-shadow: 0 0.125rem 0.5rem rgba(var(--ddb-shade-rgb), 0.25);
    font-size: var(--ddb-font-size-sm);
    text-align: center;
    pointer-events: none;
}
</style>
