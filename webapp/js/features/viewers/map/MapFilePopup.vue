<template>
    <div v-show="popup.kind" ref="element" class="image-popup" :class="{ dragging }">
        <div class="image-popup-header" title="Drag to move" @pointerdown="startDrag">
            <span class="image-popup-title">{{ popup.name }}</span>
            <div class="image-popup-actions">
                <a v-if="popup.kind === 'image'" :href="popup.openUrl" target="_blank" class="image-popup-btn"
                   title="Open in new tab" aria-label="Open in new tab">
                    <i style="margin: 0; height: auto" class="fa-solid fa-image" />
                </a>
                <a :href="popup.downloadUrl" download class="image-popup-btn" title="Download" aria-label="Download">
                    <i style="margin: 0; height: auto" class="fa-solid fa-download" />
                </a>
                <button v-if="popup.kind === 'video'" class="image-popup-btn" title="Play video" aria-label="Play video" @click="play">
                    <i style="margin: 0; height: auto" class="fa-solid fa-play" />
                </button>
                <button class="image-popup-btn image-popup-close" title="Close" aria-label="Close" @click="dismiss">
                    <i style="margin: 0; height: auto" class="fa-solid fa-xmark" />
                </button>
            </div>
        </div>
        <div v-if="popup.kind === 'image'" class="image-popup-body">
            <LoadingSpinner v-if="popup.loading" class="image-popup-loading" />
            <img v-show="!popup.loading && popup.thumbnail" :src="popup.thumbnail" :alt="popup.name"
                 class="image-popup-img" @load="onThumbnailLoad" @error="onThumbnailError">
        </div>
        <div v-else class="image-popup-body image-popup-video-info">
            <i class="fa-solid fa-film video-popup-icon" />
            <div class="video-popup-details">
                <div v-if="popup.resolution" class="video-popup-row">{{ popup.resolution }}</div>
                <div v-if="popup.date" class="video-popup-row">{{ popup.date }}</div>
            </div>
        </div>
        <div v-if="popup.coords" class="image-popup-footer">
            <span class="image-popup-coords" :title="popup.coords">{{ popup.coords }}</span>
            <button class="image-popup-btn image-popup-copy" :title="copied ? 'Copied!' : 'Copy coordinates'"
                    :aria-label="copied ? 'Copied!' : 'Copy coordinates'" @click="copy(popup.coords)">
                <i style="margin: 0" :class="copied ? 'fa-solid fa-check' : 'fa-regular fa-copy'" />
            </button>
        </div>
    </div>
</template>

<script setup>
/**
 * The popup over a clicked photo or video on the dataset map:
 * name, thumbnail or video details, open/download/play, and the coordinates with a copy
 * button. One popup at a time, on one OpenLayers overlay owned by this component.
 * Dragging the header moves the popup away from its point: the drag changes the overlay's
 * offset, so the popup still follows the point when the map pans or zooms.
 *
 *   <MapFilePopup ref="popup" :map="map" @open-item="..." @dismiss="..." />   then popup.show(file, coordinate)
 * and popup.closeUnlessIn(files) when the map shows other files.
 *
 * While it is shown (and its map tab is: a hidden tab leaves it open but takes it off the stack)
 * it is an overlay of the overlay stack (composables/useOverlay): Escape
 * closes it when it is the topmost overlay (a dialog above it closes first). `dismiss` tells
 * the map that the user closed it (Escape, the Close button), and a focus inside it goes back
 * to the map.
 */
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import { reactive, ref, nextTick, onMounted, onBeforeUnmount } from 'vue';
import Overlay from 'ol/Overlay';
import { pointLonLat } from '@/libs/ddb/pointGeom';
import ddb from 'ddb';
import { thumbs } from 'ddb';
import { canAskForThumbnail } from '@/libs/build/entryBuild';
import { thumbnailRequestSize } from '@/libs/thumbnailQueue';
import { formatDateTime, latLonText, UNKNOWN } from '@/libs/format';
import { useCopyText } from '@/composables/useCopyText';
import { useTimeout } from '@/composables/useTimers';
import { useOverlay } from '@/composables/useOverlay';
import { mapRailReserve, placeOverlay } from '@/libs/map/overlayPlacement';
import { useResizeObserver } from '@/composables/useEventListener';
import { shouldRetry, retryDelayMs, stripRetryParam } from '@/libs/build/thumbRetryPolicy';

const props = defineProps({
    /** The OpenLayers map (the overlay is added on first show) */
    map: { type: Object, default: null }
});
const emit = defineEmits(['openItem', 'dismiss']);

const element = ref(null);
const { copy, copied } = useCopyText();
const empty = () => ({
    kind: null, file: null, name: '', coords: '', downloadUrl: '',
    openUrl: '', thumbnail: null, loading: false, retry: 0,
    resolution: '', date: ''
});
const popup = reactive(empty());
let overlay = null;
let retryTimer = null;

// Whether the popup has a box: the dataset's tabs hide the map tab with display: none, and
// a popup there must not take Escape from the tab that is shown
const rendered = ref(true);
onMounted(() => useResizeObserver(element.value, entries => {
    rendered.value = entries.some(entry => entry.contentRect.width > 0 || entry.contentRect.height > 0);
}));

useOverlay({
    active: () => !!popup.kind && rendered.value,
    container: () => element.value,
    onEscape: e => { e.preventDefault(); dismiss(); },
    returnTo: () => props.map?.getTargetElement?.() || null
});

// The widest the popup gets, in CSS px, when its box cannot be measured (the largest --ddb-popup-width, 40rem)
const POPUP_FALLBACK_CSS_PX = 640;

/** The widest the popup gets, in CSS px: its max-width (--ddb-popup-width, which grows with the screen) */
function maxPopupWidth() {
    const el = element.value;
    const max = el && typeof getComputedStyle === 'function' ? parseFloat(getComputedStyle(el).maxWidth) : NaN;
    return max > 0 ? max : POPUP_FALLBACK_CSS_PX;
}

/**
 * The size to request for the photo: the popup is as wide as its max-width allows and the photo fills it, so the
 * bitmap has that CSS width times the pixel ratio, in the steps of the helper, not a fixed 512 px.
 */
function photoRequestSize() {
    return thumbnailRequestSize(maxPopupWidth());
}

// Where the popup sits from its point before it is dragged, in pixels
const DEFAULT_OFFSET = [150, -150];
const DEFAULT_PLACEMENT = { positioning: 'bottom-left', offset: DEFAULT_OFFSET };
const dragging = ref(false);
const PAN = { animation: { duration: 250 } };

/**
 * Where the popup goes for a point of the map: right of the point and above it, as far as the map has room; where it
 * would reach into the toolbar rail on the right (its Close button under the buttons of the rail, out of the click) it
 * goes to the left of the point. The width is the widest it gets, so it does not move when the photo loads. Only the
 * horizontal rule applies: the vertical one is the map's own pan (the popup grows upwards when the photo has loaded, and
 * a popup moved below its point would run out of the bottom of the map), so the point is taken to be low enough.
 * @param {number[]} coordinate
 */
function placementFor(coordinate) {
    const pixel = props.map?.getPixelFromCoordinate(coordinate);
    const mapSize = props.map?.getSize();
    if (!pixel || !mapSize) return DEFAULT_PLACEMENT;
    return placeOverlay({ pixel: [pixel[0], Infinity], size: [maxPopupWidth(), 0], mapSize, railReserve: mapRailReserve(props.map), base: DEFAULT_PLACEMENT });
}

function clearRetry() {
    if (retryTimer) retryTimer.clear();
    retryTimer = null;
}

/** "lat, lon" of a point entry, or '' */
function entryCoords(entry) {
    const coords = pointLonLat(entry.point_geom);
    return coords ? latLonText(coords[1], coords[0]) : '';
}

/**
 * Shows the popup of a GEOIMAGE or GEOVIDEO explorer item at a map coordinate.
 * @param {{ path: string, entry: any }} file
 * @param {number[]} coordinate
 */
function show(file, coordinate) {
    clearRetry();
    const [dataset, path] = ddb.utils.datasetPathFromUri(file.path);
    const props_ = file.entry.properties || {};
    const isVideo = file.entry.type === ddb.entry.type.GEOVIDEO;
    Object.assign(popup, empty(), {
        kind: isVideo ? 'video' : 'image',
        file,
        name: ddb.pathutils.basename(file.entry.path),
        coords: entryCoords(file.entry),
        downloadUrl: dataset.downloadUrl(path),
        openUrl: isVideo ? '' : dataset.downloadUrl(path, { inline: true }),
        loading: !isVideo,
        resolution: props_.width && props_.height ? `${props_.width} x ${props_.height}` : '',
        // As every date is written; a capture time that is not known (missing or 0) is "Unknown"
        date: formatDateTime(props_.captureTime, { placeholder: UNKNOWN, seconds: true })
    });
    copied.value = false;

    nextTick(() => {
        // Set after the tick so v-show hides the previous image while this one loads
        if (!isVideo) {
            if (canAskForThumbnail(file.entry)) popup.thumbnail = thumbs.fetch(file.path, photoRequestSize(), file.entry.hash);
            else popup.loading = false;
        }
        if (!overlay && props.map) {
            overlay = new Overlay({
                element: element.value,
                autoPan: PAN,
                offset: DEFAULT_OFFSET,
                positioning: DEFAULT_PLACEMENT.positioning
            });
            props.map.addOverlay(overlay);
        }
        if (overlay) {
            // The side is set before the position, so the pan that the position starts takes the popup where it will stand
            const placement = placementFor(coordinate);
            overlay.setPositioning(/** @type {any} */ (placement.positioning));
            overlay.setOffset(placement.offset);
            overlay.setPosition(coordinate);
        }
    });
}

function close() {
    clearRetry();
    Object.assign(popup, empty());
    copied.value = false;
    if (overlay) overlay.setPosition(undefined);
}

// Closed by the user: the map clears the photo's footprint
function dismiss() {
    close();
    emit('dismiss');
}

/**
 * Closes the popup unless its file is one of `files`: the map now shows other files (another
 * folder), and the popup of a photo it no longer shows stays over the map otherwise.
 * @param {{ path: string }[]} files
 * @returns {boolean} whether it closed
 */
function closeUnlessIn(files) {
    if (!popup.file || files.some(f => f.path === popup.file.path)) return false;
    close();
    return true;
}

function play() {
    const file = popup.file;
    close();
    if (file) emit('openItem', file);
}

/** A pointer position kept inside the map, so the header cannot be dragged out of reach */
function clampToMap(x, y) {
    const box = props.map.getViewport().getBoundingClientRect();
    return [Math.min(Math.max(x, box.left), box.right), Math.min(Math.max(y, box.top), box.bottom)];
}

// Header drag: the buttons in it keep their clicks
function startDrag(event) {
    if (!overlay || event.button !== 0 || event.target.closest('a, button')) return;
    event.preventDefault();
    const header = event.currentTarget;
    const [startX, startY] = clampToMap(event.clientX, event.clientY);
    const [offsetX, offsetY] = overlay.getOffset();
    dragging.value = true;

    const move = e => {
        const [x, y] = clampToMap(e.clientX, e.clientY);
        overlay.setOffset([offsetX + x - startX, offsetY + y - startY]);
    };
    const stop = e => {
        dragging.value = false;
        if (header.hasPointerCapture(e.pointerId)) header.releasePointerCapture(e.pointerId);
        header.removeEventListener('pointermove', move);
        header.removeEventListener('pointerup', stop);
        header.removeEventListener('pointercancel', stop);
    };
    header.setPointerCapture(event.pointerId);
    header.addEventListener('pointermove', move);
    header.addEventListener('pointerup', stop);
    header.addEventListener('pointercancel', stop);
}

// The thumbnail grows the popup upwards after the map panned it into view: pan again, so
// its header does not end under whatever covers the top of the map
function onThumbnailLoad() {
    popup.loading = false;
    nextTick(() => { if (overlay && overlay.getPosition()) overlay.panIntoView(PAN); });
}

// Thumbnail failed: bounded retry with the shared policy, then name and download only
function onThumbnailError() {
    if (popup.thumbnail && popup.thumbnail.startsWith('/orgs') && shouldRetry(popup.retry)) {
        clearRetry();
        const next = popup.retry + 1;
        retryTimer = useTimeout(() => {
            // A fresh &retry=N busts the browser's cache of the failed response
            popup.thumbnail = `${stripRetryParam(popup.thumbnail)}&retry=${next}`;
            popup.retry = next;
        }, retryDelayMs(popup.retry));
        return;
    }
    clearRetry();
    popup.loading = false;
    popup.thumbnail = null;
}

onBeforeUnmount(() => {
    clearRetry();
    if (overlay && props.map) props.map.removeOverlay(overlay);
    overlay = null;
});

defineExpose({ show, close, closeUnlessIn });
</script>

<style scoped>
.image-popup {
    background: var(--ddb-bg-surface);
    border-radius: var(--ddb-radius-md);
    box-shadow: var(--ddb-shadow-md);
    min-width: min(16.25rem, calc(100vw - 2rem));
    /* The width of a map popup is a token of the layout: 20rem on a phone, up to 40rem on a 4K screen */
    max-width: min(var(--ddb-popup-width), calc(100vw - 2rem));
    overflow: hidden;
    z-index: 1001;
    font-family: inherit;
}

.image-popup-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-md);
    background: var(--ddb-bg-subtle);
    border-bottom: var(--ddb-border-width) solid var(--ddb-border-separator);
    cursor: grab;
    user-select: none;
    touch-action: none;
}

.image-popup.dragging .image-popup-header {
    cursor: grabbing;
}

.image-popup-title {
    font-size: var(--ddb-font-size-base);
    font-weight: 600;
    color: var(--ddb-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 10rem;
}

.image-popup-actions {
    display: flex;
    gap: var(--ddb-spacing-xs);
    align-items: center;
}

.image-popup-btn {
    background: none;
    border: none;
    cursor: pointer;
    padding: var(--ddb-spacing-xs) var(--ddb-spacing-sm);
    border-radius: var(--ddb-radius-sm);
    color: var(--ddb-text-secondary);
    font-size: var(--ddb-font-size-base);
    display: flex;
    align-items: center;
    text-decoration: none;
}

.image-popup-btn:hover {
    background: var(--ddb-border-separator);
    color: var(--ddb-text);
}

.image-popup-close:hover {
    background: var(--ddb-danger-bg);
    color: var(--ddb-danger);
}

.image-popup-body {
    padding: var(--ddb-spacing-sm);
    display: flex;
    justify-content: center;
    align-items: center;
    min-height: 6.25rem;
}

.image-popup-img {
    max-width: 100%;
    max-height: clamp(15rem, 25vh, 28rem);
    border-radius: var(--ddb-radius-sm);
    object-fit: contain;
}

.image-popup-loading {
    display: flex;
    justify-content: center;
    align-items: center;
    height: 6.25rem;
    font-size: var(--ddb-font-size-lg);
    color: var(--ddb-text-muted);
}

.image-popup-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-md);
    border-top: var(--ddb-border-width) solid var(--ddb-border-separator);
    background: var(--ddb-bg-light);
    border-radius: 0 0 var(--ddb-radius-md) var(--ddb-radius-md);
}

.image-popup-coords {
    font-size: var(--ddb-font-size-sm);
    font-family: monospace;
    color: var(--ddb-text-secondary);
    user-select: all;
    cursor: text;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.image-popup-copy {
    flex-shrink: 0;
    margin-left: var(--ddb-spacing-sm);
}

.image-popup-copy .icon.check {
    color: var(--ddb-success-text);
}

.image-popup-video-info {
    gap: var(--ddb-spacing-sm);
    min-height: 4rem;
}

.video-popup-icon {
    font-size: 1.75rem;
    color: var(--ddb-text-muted);
    flex-shrink: 0;
}

.video-popup-details {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
}

.video-popup-row {
    font-size: var(--ddb-font-size-sm);
    color: var(--ddb-text-secondary);
}
</style>

<style>
/* OpenLayers moves the element that holds the popup with a transform, which makes it a layer of its own at the bottom of
   the controls of the map: the toolbar zones (z-index 1) stood over a popup that reached under them (the buttons at the
   top centre over its Close button) and took its clicks. The popup is above them: where it overlaps a control, the
   popup is the one that is pressed. Not scoped: the container is OpenLayers' */
.ol-overlay-container:has(> .image-popup) {
    z-index: 2;
}
</style>
