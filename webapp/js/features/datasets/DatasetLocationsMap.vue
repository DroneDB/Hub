<template>
    <div class="dlm">
        <!-- map-container defines the reserves (--map-rail-reserve, --map-bottom-reserve) the fit keeps clear -->
        <div class="dlm-map-wrap map-container">
            <div ref="mapEl" class="dlm-map" />

            <div class="ol-map-buttons ol-unselectable ol-control dlm-tools">
                <button type="button" title="Reset view" aria-label="Reset view" @click="resetView">
                    <i :class="RESET_VIEW_ICON" aria-hidden="true" />
                </button>
                <button type="button" title="Show the names of the datasets" aria-label="Show the names of the datasets"
                        :class="{ active: showNames }" :aria-pressed="showNames" @click="showNames = !showNames">
                    <i class="fa-solid fa-tags" aria-hidden="true" />
                </button>
            </div>

            <div v-if="loading" class="dlm-status" role="status">
                <i class="fa-solid fa-spinner fa-spin" aria-hidden="true" /> Loading locations&hellip;
            </div>

            <div v-if="empty" class="dlm-empty">
                <EmptyState title="No datasets to show on the map">
                    <p>Datasets with images that have a GPS position, orthophotos, point clouds or other georeferenced data appear here.</p>
                </EmptyState>
            </div>

            <ul v-if="multiOrg" class="dlm-legend" aria-label="Organizations">
                <li v-for="entry in legend" :key="entry.org">
                    <span class="dlm-swatch" :style="{ background: entry.colour }" aria-hidden="true" />
                    <!-- Only a logo: the swatch is the colour of the organization on the map, which initials would not match -->
                    <OrgLogo v-if="entry.logoUrl" :org="{ slug: entry.org, name: entry.orgName, logoUrl: entry.logoUrl }" size="sm" decorative />
                    <span class="dlm-legend-name">{{ entry.orgName }}</span>
                </li>
            </ul>

            <!-- Moved into the map by the overlay; the content is rendered here -->
            <!-- Kept off the controls of the map (keepPopupClear): moved sideways or below its pin, its arrow still points at the pin -->
            <div ref="popupEl" class="dlm-popup" :class="{ 'dlm-popup-below': popupBelow }" :style="{ '--dlm-popup-arrow-shift': `${popupArrowShift}px` }"
                 role="dialog" aria-label="Dataset">
                <template v-if="popup">
                    <button type="button" class="dlm-popup-close" title="Close" aria-label="Close" @click="closePopup">
                        <i class="fa-solid fa-xmark" aria-hidden="true" />
                    </button>
                    <ul class="dlm-popup-list">
                        <li v-for="pin in popup.pins" :key="pin.org + '/' + pin.slug" class="dlm-popup-item">
                            <div class="dlm-popup-text">
                                <div class="dlm-popup-name">{{ pin.name }}</div>
                                <div class="dlm-popup-org">
                                    <OrgLogo v-if="pin.logoUrl" :org="{ slug: pin.org, name: pin.orgName, logoUrl: pin.logoUrl }" size="sm" decorative />
                                    <span class="dlm-popup-org-name">{{ pin.orgName }}</span>
                                </div>
                            </div>
                            <Button size="small" label="Open" icon="fa-regular fa-folder-open" @click="openDataset(pin)" />
                        </li>
                    </ul>
                </template>
            </div>
        </div>
    </div>
</template>

<script setup>
/**
 * DatasetLocationsMap - a map of where datasets are: one pin per dataset at the point the server gives
 * (a position of its data) or the centre of its bounding box, grouped into counted clusters when they crowd. The datasets that have no
 * location are not on it: the page lists them (UnlocatedDatasetsButton).
 *
 * The pins are the `groups` it is given, `{ org, orgName, datasets: [{ slug, name, bbox }] }` per
 * organization, and follow them as groups are added, so the page can show an answer as it
 * arrives. While the user has not moved the map it keeps every pin in view. Pointing at a pin (or
 * opening it) draws the box of its dataset; a cluster zooms in; a pin opens a popup with the
 * dataset and a button to open it. Two buttons over the map bring back the view of every pin and
 * show the names of the datasets under their pins (a preference of the account); names that would
 * overlap are left out until the map is zoomed in. With more than one organization the pins take a colour each,
 * explained by a legend: the colour of an organization is given by its place among `organizations`
 * sorted, so it is the same on every load whatever order the groups arrive in. The popup never covers the controls of the
 * map (the zoom buttons, the two buttons): it is moved beside them or below its pin, or the map centres the pin when
 * neither leaves room, and the map moves to show it whole when it opens or the map changes size; it closes when a move
 * of the user takes its pin out of the map, never when a change of the map's size does (a phone turned). It is placed in the part of the map on the screen: when it opens or the map
 * changes size (a phone turned) the page is first scrolled to show the whole map, if it is not.
 *
 * The page gives the map its height (the fill-column rule of app.scss): the rest of a column that scrolls, at least
 * 20rem and never more than the column, so all of the map can be brought on the screen.
 */
import 'ol/ol.css';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Map, View } from 'ol';
import Feature from 'ol/Feature';
import Overlay from 'ol/Overlay';
import { Vector as VectorLayer } from 'ol/layer';
import { Vector as VectorSource, Cluster } from 'ol/source';
import { fromExtent } from 'ol/geom/Polygon';
import { createEmpty, extend as extendExtent, isEmpty as isEmptyExtent } from 'ol/extent';
import Button from 'primevue/button';
import { appliedPixelRatio, watchPixelRatio } from '@/libs/pixelRatio';
import EmptyState from '@/components/EmptyState.vue';
import OrgLogo from '@/components/OrgLogo.vue';
import { useMapBasemap } from '@/composables/useMapBasemap';
import { useListenerBag } from '@/composables/useEventListener';
import { buildLocations, organizationColours } from '@/libs/map/datasetLocations';
import { bboxExtent } from '@/libs/map/mapUtils';
import { createLocationStyles } from '@/libs/map/locationStyles';
import { FIT_OPTIONS, overviewFitPadding } from '@/libs/map/mapUtils';
import { mapRailReserve, mapBottomReserve, keepOverlayInView, panOverlayIntoView, revealMap, trackPlacedSize } from '@/libs/map/overlayPlacement';
import { defaultMapControls } from '@/libs/map/controls/defaultControls';
import { RESET_VIEW_ICON } from '@/libs/glyphs';
import { usePreference } from '@/composables/usePreference';
import { datasetLocation } from '@/libs/dataset/datasetLinks';
import { PREF, PREF_DEFAULTS } from '@/libs/preferences';

defineOptions({ name: 'DatasetLocationsMap' });

const props = defineProps({
    /** The datasets by organization: [{ org, orgName, datasets: [{ slug, name, bbox, point }] }] */
    groups: { type: Array, default: () => [] },
    /** More groups are still coming */
    loading: { type: Boolean, default: false },
    /**
     * The slugs of all the organizations the page may show, which give the colours: an organization
     * keeps its colour while the groups shown are a subset of them (a search). By default, those
     * of the groups.
     */
    organizations: { type: Array, default: null }
});

// Pins closer than this many pixels make a cluster
const CLUSTER_DISTANCE = 40;
// Zoom for one place (a single pin, or pins all at one point)
const SINGLE_PLACE_ZOOM = 13;
// The popup is above its pin, its arrow on the pin; it goes elsewhere when it would leave the map or cover a control
const POPUP_PLACEMENT = Object.freeze({ positioning: 'bottom-center', offset: [0, -14] });
// How the map moves to bring the popup into view
const POPUP_PAN = Object.freeze({ duration: 200, margin: 20 });

const router = useRouter();
const listeners = useListenerBag();
const mapEl = ref(null);
const popupEl = ref(null);
const map = shallowRef(null);
const { createBasemapLayer } = useMapBasemap(map);

// Organization -> colour, from the organizations the page knows rather than the groups so far
const colours = computed(() => organizationColours(props.organizations ?? props.groups.map(group => group.org)));
const built = computed(() => buildLocations(props.groups, colours.value));
const legend = computed(() => built.value.legend);
const multiOrg = computed(() => legend.value.length > 1);
const empty = computed(() => !props.loading && built.value.features.length === 0);

const showNames = usePreference(PREF.LOCATIONS_MAP_NAMES, PREF_DEFAULTS[PREF.LOCATIONS_MAP_NAMES]);

const styles = createLocationStyles({ coloured: () => multiOrg.value });
const pinSource = new VectorSource();
const clusters = new Cluster({ distance: CLUSTER_DISTANCE, source: pinSource });
const pinLayer = new VectorLayer({ source: clusters, style: styles.pin });
// The names, over the boxes; a name that would cover another is left out
const labelLayer = new VectorLayer({ source: clusters, style: styles.label, declutter: true, visible: showNames.value });
watch(showNames, visible => labelLayer.setVisible(visible));
const boxSource = new VectorSource();
const boxLayer = new VectorLayer({ source: boxSource, style: styles.box });

/** The popup: the pins it lists. @type {import('vue').ShallowRef<{ pins: object[] }|null>} */
const popup = shallowRef(null);
const hovered = shallowRef(null);
// Where the popup is now: below its pin (its arrow points up), and how far it was moved sideways (its arrow moves back)
const popupBelow = ref(false);
const popupArrowShift = ref(0);
let overlay = null;
// The size of the map when the popup was last placed: a move of the view that a change of size made is not the user's
let placedSize = null;
let resizeObserver = null;
let stopPixelRatio = () => {};
// True until the user moves the map: the view then follows the pins
let followPins = true;

/** The data of a pin feature. @param {Feature} feature */
function pinData(feature) {
    const { org, orgName, logoUrl, slug, name, bbox, colour } = feature.getProperties();
    return { org, orgName, logoUrl, slug, name, bbox, colour };
}

/** The box shown: that of the dataset in the popup, else of the pin under the pointer. */
const highlighted = computed(() => (popup.value ? (popup.value.pins.length === 1 ? popup.value.pins[0] : null) : hovered.value));

watch(highlighted, pin => {
    boxSource.clear(true);
    if (!pin) return;
    const box = new Feature(fromExtent(bboxExtent(pin.bbox)));
    box.set('colour', pin.colour);
    boxSource.addFeature(box);
});

/**
 * How the view fits the pins: 10% of the map around them plus the room of the toolbar rail and the bottom controls,
 * read from the tokens of the map, so no pin sits at the edge or under a control
 * @param {number} duration
 */
function fitOptions(duration) {
    const current = map.value;
    const size = current?.getSize?.();
    if (!current || !size) return { ...FIT_OPTIONS, duration };
    const padding = overviewFitPadding(size, { rail: mapRailReserve(current), bottom: mapBottomReserve(current) });
    return { ...FIT_OPTIONS, padding, duration };
}

/** Moves the view to show every pin. @param {boolean} animate */
function fitToPins(animate) {
    const view = map.value?.getView();
    const extent = pinSource.getExtent();
    if (!view || isEmptyExtent(extent)) return;
    const duration = animate ? FIT_OPTIONS.duration : 0;
    if (extent[0] === extent[2] && extent[1] === extent[3]) {
        view.animate({ center: [extent[0], extent[1]], zoom: SINGLE_PLACE_ZOOM, duration });
    } else {
        view.fit(extent, fitOptions(duration));
    }
}

watch(built, ({ features }) => {
    pinSource.clear(true);
    pinSource.addFeatures(features);
    // Pins the popup lists may have gone (a new set of groups); one that is still there stays open
    if (popup.value && !popup.value.pins.every(pin => pinSource.getFeatureById(`${pin.org}/${pin.slug}`))) closePopup();
    if (hovered.value && !pinSource.getFeatureById(`${hovered.value.org}/${hovered.value.slug}`)) hovered.value = null;
    // A new set of groups begins again
    if (props.groups.length === 0) followPins = true;
    if (followPins) fitToPins(false);
}, { immediate: true });

watch(() => props.loading, loading => {
    if (!loading && followPins) fitToPins(true);
});

/** The cluster (one or more pins) drawn at `pixel`, at its pin or its name. */
const clusterAt = pixel => map.value.forEachFeatureAtPixel(pixel, feature => feature,
    { layerFilter: layer => layer === pinLayer || layer === labelLayer, hitTolerance: 4 });

function onPointerMove(event) {
    if (event.dragging) return;
    const cluster = clusterAt(event.pixel);
    map.value.getTargetElement().style.cursor = cluster ? 'pointer' : '';
    const pins = cluster?.get('features');
    hovered.value = pins?.length === 1 ? pinData(pins[0]) : null;
}

function onMapClick(event) {
    const cluster = clusterAt(event.pixel);
    if (!cluster) {
        closePopup();
        return;
    }
    const members = cluster.get('features');
    const extent = createEmpty();
    members.forEach(pin => extendExtent(extent, pin.getGeometry().getExtent()));
    const span = Math.max(extent[2] - extent[0], extent[3] - extent[1]);
    const view = map.value.getView();
    // Pins that zooming cannot tell apart are listed. The fit stops at the closest zoom it
    // allows, and a cluster holds pins up to twice its distance apart (each one within the
    // distance of the pin it gathered around): a cluster no wider than that at the closest zoom,
    // or any cluster once the view is there, would still be one after the fit, which would not
    // move the view at all.
    const atClosestZoom = view.getResolution() <= FIT_OPTIONS.minResolution;
    if (members.length === 1 || atClosestZoom || span <= 2 * CLUSTER_DISTANCE * FIT_OPTIONS.minResolution) {
        openPopup(members.map(pinData), [(extent[0] + extent[2]) / 2, (extent[1] + extent[3]) / 2]);
    } else {
        view.fit(extent, FIT_OPTIONS);
    }
}

async function openPopup(pins, coordinate) {
    popup.value = { pins };
    // The content is in the document before the overlay measures it to keep it in view
    await nextTick();
    if (!overlay || popup.value?.pins !== pins) return;
    overlay.setPosition(coordinate);
    keepPopupClear(true);
}

/**
 * Places the open popup off the controls of the map and inside the part of it on the screen (keepOverlayInView). With
 * `pan` (it opens, or the map changed size: a phone turned) the page is first scrolled to show the whole map (revealMap),
 * and the map then moves: to centre its pin when no place beside the pin keeps the controls free, else as little as
 * brings the whole popup into the part on the screen (panOverlayIntoView). Placed again, without moving the map or the
 * page, whenever the view has moved (onViewMoved: the user's own move is not undone).
 * @param {boolean} pan
 */
function keepPopupClear(pan) {
    const current = map.value;
    const position = overlay?.getPosition();
    if (!current || !popup.value || !position) return;
    if (pan) revealMap(current);
    const placement = keepOverlayInView(current, overlay, popupEl.value, POPUP_PLACEMENT, { clearOfControls: true });
    if (!placement) return;
    placedSize?.placed();
    popupBelow.value = placement.positioning.startsWith('top');
    popupArrowShift.value = -(placement.shift ?? 0);
    if (!pan) return;
    if (placement.covers) current.getView().animate({ center: position, duration: POPUP_PAN.duration });
    else panOverlayIntoView(current, placement, POPUP_PAN);
}

/**
 * The view has moved, and what to do depends on what moved it. The map changed size (a phone turned): OpenLayers kept
 * the centre, so a pin near an edge may be out of the map now, through no move of the user; the popup is placed again
 * and brought into view (keepPopupClear with pan), never closed. Any other move is the user's (a drag, a zoom) or the
 * one the popup asked for: the popup is placed again where it keeps off the controls, without moving the map back, and
 * when the move took its pin out of the map it closes: hanging from a pin that is not shown, it would sit at the edge of
 * the map, where the controls are.
 */
function onViewMoved() {
    const current = map.value;
    const position = overlay?.getPosition();
    if (!current || !popup.value || !position) return;
    if (placedSize?.resized()) {
        keepPopupClear(true);
        return;
    }
    const pixel = current.getPixelFromCoordinate(position);
    const size = current.getSize();
    if (pixel && size && (pixel[0] < 0 || pixel[1] < 0 || pixel[0] > size[0] || pixel[1] > size[1])) {
        closePopup();
        return;
    }
    keepPopupClear(false);
}

function closePopup() {
    popup.value = null;
    overlay?.setPosition(undefined);
}

function openDataset(pin) {
    router.push(datasetLocation({ org: pin.org, ds: pin.slug }));
}

/** Back to the view of every pin, which follows the pins again as more arrive. */
function resetView() {
    closePopup();
    followPins = true;
    fitToPins(true);
}

/** The user moves the map: it stops following the pins. */
function stopFollowing() {
    followPins = false;
}

onMounted(() => {
    map.value = new Map({
        target: mapEl.value,
        // The basemap must be layer 0 (useMapBasemap replaces it)
        layers: [createBasemapLayer(), pinLayer, boxLayer, labelLayer],
        view: new View({ center: [0, 0], zoom: 2 }),
        controls: defaultMapControls(),
        // The canvas is the CSS size x the applied ratio
        pixelRatio: appliedPixelRatio()
    });
    stopPixelRatio = watchPixelRatio(() => map.value?.setPixelRatio(appliedPixelRatio()));
    overlay = new Overlay({
        element: popupEl.value,
        positioning: POPUP_PLACEMENT.positioning,
        offset: POPUP_PLACEMENT.offset,
        stopEvent: true,
        // After the controls in their container, so drawn over them: the zoom buttons covered the first name of the list.
        // Where it is keeps it off them (keepPopupClear)
        insertFirst: false
    });
    map.value.addOverlay(overlay);
    placedSize = trackPlacedSize(map.value);

    listeners.ol([
        map.value.on('pointermove', onPointerMove),
        map.value.on('click', onMapClick),
        map.value.on('moveend', onViewMoved)
    ]);
    // Escape closes the popup, from the button inside it
    listeners.add(popupEl.value, 'keydown', event => { if (event.key === 'Escape') closePopup(); });
    for (const type of ['pointerdown', 'wheel']) listeners.add(mapEl.value, type, stopFollowing, { passive: true });

    // The container changes size with the window
    resizeObserver = new ResizeObserver(() => {
        map.value?.updateSize();
        if (followPins) fitToPins(false);
        if (!popup.value) return;
        // The pixel of the pin is that of the new size once the map has drawn at it. That draw ends a move of the view,
        // which places the popup for the new size (onViewMoved); when it did not (the view was still moving), here
        map.value?.renderSync();
        if (placedSize?.resized()) keepPopupClear(true);
    });
    resizeObserver.observe(mapEl.value);
    fitToPins(false);
});

onBeforeUnmount(() => {
    resizeObserver?.disconnect();
    stopPixelRatio();
    stopPixelRatio = () => {};
    listeners.dispose();
    if (map.value) {
        map.value.removeOverlay(overlay);
        map.value.setTarget(null);
        map.value.dispose();
    }
    overlay = null;
    placedSize = null;
    map.value = null;
});
</script>

<style scoped>
.dlm {
    flex: 1;
    min-height: 0;
    display: flex;
}

/* Its height is the one the page gives (no least height of its own: one taller than the screen could not be reached) */
.dlm-map-wrap {
    position: relative;
    flex: 1;
    min-width: 0;
    border-radius: var(--ddb-radius-md);
    overflow: hidden;
    border: 1px solid var(--p-content-border-color);
}

.dlm-map {
    position: absolute;
    inset: 0;
}

.dlm-tools {
    top: var(--ddb-spacing-sm);
    right: var(--ddb-spacing-sm);
}

.dlm-status {
    position: absolute;
    top: var(--ddb-spacing-sm);
    left: 50%;
    transform: translateX(-50%);
    padding: var(--ddb-spacing-xs) var(--ddb-spacing-md);
    border-radius: var(--ddb-radius-md);
    background: var(--p-content-background);
    box-shadow: 0 0.125rem 0.5rem rgba(var(--ddb-shade-rgb), 0.25);
    font-size: var(--ddb-font-size-sm);
    pointer-events: none;
}

.dlm-empty {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: color-mix(in srgb, var(--p-content-background) 85%, transparent);
    pointer-events: none;
}

.dlm-legend {
    position: absolute;
    left: var(--ddb-spacing-sm);
    bottom: var(--ddb-spacing-lg);
    margin: 0;
    padding: var(--ddb-spacing-xs) var(--ddb-spacing-sm);
    list-style: none;
    max-width: 14rem;
    max-height: 40%;
    overflow-y: auto;
    border-radius: var(--ddb-radius-md);
    background: var(--p-content-background);
    box-shadow: 0 0.125rem 0.5rem rgba(var(--ddb-shade-rgb), 0.25);
    font-size: var(--ddb-font-size-sm);
}

.dlm-legend li {
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-xs);
}

.dlm-legend li + li {
    margin-top: var(--ddb-spacing-xs);
}

.dlm-swatch {
    flex-shrink: 0;
    width: 0.75rem;
    height: 0.75rem;
    border-radius: 50%;
}

.dlm-legend-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.dlm-popup {
    position: relative;
    min-width: 14rem;
    max-width: 20rem;
    padding: var(--ddb-spacing-sm);
    border-radius: var(--ddb-radius-md);
    background: var(--p-content-background);
    color: var(--p-text-color);
    box-shadow: 0 0.25rem 1rem rgba(var(--ddb-shade-rgb), 0.3);
}

.dlm-popup::after {
    content: "";
    position: absolute;
    left: clamp(1rem, calc(50% + var(--dlm-popup-arrow-shift, 0px)), calc(100% - 1rem));
    bottom: -0.5rem;
    margin-left: -0.5rem;
    border-left: 0.5rem solid transparent;
    border-right: 0.5rem solid transparent;
    border-top: 0.5rem solid var(--p-content-background);
}

/* Below its pin: the arrow is on top, pointing up */
.dlm-popup-below::after {
    top: -0.5rem;
    bottom: auto;
    border-top: 0;
    border-bottom: 0.5rem solid var(--p-content-background);
}

.dlm-popup-close {
    position: absolute;
    top: 0.125rem;
    right: 0.125rem;
    width: 1.5rem;
    height: 1.5rem;
    border: 0;
    background: transparent;
    color: inherit;
    cursor: pointer;
}

.dlm-popup-list {
    margin: 0;
    padding: 0;
    list-style: none;
    max-height: 14rem;
    overflow-y: auto;
}

.dlm-popup-item {
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-sm);
    padding: var(--ddb-spacing-xs) 1.25rem var(--ddb-spacing-xs) 0;
}

.dlm-popup-text {
    min-width: 0;
    flex: 1;
}

.dlm-popup-name {
    font-weight: bold;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.dlm-popup-org {
    display: flex;
    align-items: center;
    gap: var(--ddb-spacing-xs);
    color: var(--ddb-text-secondary);
    font-size: var(--ddb-font-size-sm);
}

.dlm-popup-org-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
</style>
