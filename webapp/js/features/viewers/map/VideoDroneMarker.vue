<template>
    <div hidden>
        <!-- The root stays where the parent has it: OpenLayers moves only this child into the map, at the position of the drone -->
        <div ref="element" class="drone-marker" aria-hidden="true" data-testid="drone-marker">
            <img v-if="heading !== null" class="drone-arrow" :src="ARROW" alt="" :style="{ transform: `rotate(${heading}deg) scale(${scale})` }">
            <span v-else class="drone-dot" :style="{ transform: `scale(${scale})` }" />
        </div>
    </div>
</template>

<script setup>
/**
 * VideoDroneMarker - the drone on the map while its video plays: the arrow of a photo with its direction, a dot when the
 * direction is not known; in the colour of the selection, so it stands out from the markers of the start points.
 *
 * It is an element in an OpenLayers overlay, not a feature: it moves on every frame of the video, and a layer that changes
 * makes the map draw all its layers again, the flight tracks and the rasters too. An overlay only moves its element.
 */
import { computed, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue';
import Overlay from 'ol/Overlay';
import { fromLonLat } from 'ol/proj';
import { isMobile } from '@/libs/responsive';

// The arrow of a selected photo (fileLayerStyles)
const ARROW = '/images/direction-arrow-selected.svg';

const props = defineProps({
    /** The OpenLayers map */
    map: { type: Object, default: null },
    /** Where the drone is ([lon, lat]) and where it looks (degrees from north, null when not known); null hides it */
    at: { type: /** @type {import('vue').PropType<{ position: number[], heading: number | null } | null>} */ (Object), default: null }
});

const map = /** @type {import('ol/Map').default | null} */ (toRaw(props.map));
/** @type {import('vue').Ref<HTMLElement | null>} */
const element = ref(null);
const heading = computed(() => props.at?.heading ?? null);
// Larger under a finger, as the markers of the photos
const scale = isMobile() ? 1.2 : 1;

// The map hears the pointer through it
const overlay = new Overlay({ positioning: 'center-center', stopEvent: false });
watch(() => props.at, at => overlay.setPosition(at ? fromLonLat(at.position) : undefined), { immediate: true });

onMounted(() => {
    overlay.setElement(element.value ?? undefined);
    map?.addOverlay(overlay);
});
onBeforeUnmount(() => map?.removeOverlay(overlay));
</script>

<style scoped>
.drone-marker {
    pointer-events: none;
}

.drone-arrow,
.drone-dot {
    display: block;
}

/* The dot of a photo: a disc in a ring */
.drone-dot {
    box-sizing: border-box;
    width: 18px;
    height: 18px;
    border: 2px solid var(--ddb-map-halo);
    border-radius: 50%;
    background: var(--ddb-map-shot-selected);
}
</style>
