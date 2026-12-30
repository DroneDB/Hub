<template>
    <div v-show="popup.kind" ref="element" class="image-popup" :class="{ dragging }">
        <div class="image-popup-header" title="Drag to move" @pointerdown="startDrag">
            <span class="image-popup-title">{{ popup.name }}</span>
            <div class="image-popup-actions">
                <a v-if="popup.kind === 'image' && !session.hideDownloads" :href="popup.openUrl" target="_blank" class="image-popup-btn"
                   title="Open in new tab" aria-label="Open in new tab">
                    <i style="margin: 0; height: auto" class="fa-solid fa-image" />
                </a>
                <a v-if="!session.hideDownloads" :href="popup.downloadUrl" download class="image-popup-btn" title="Download" aria-label="Download">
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
        <div v-if="popup.kind === 'image'" ref="body" class="image-popup-body">
            <LoadingSpinner v-if="popup.loading" class="image-popup-loading" />
            <img v-show="!popup.loading && popup.thumbnail" :src="popup.thumbnail" :alt="popup.name"
                 class="image-popup-img" @load="onThumbnailLoad" @error="onThumbnailError">
        </div>
        <div v-else ref="body" class="image-popup-body image-popup-video-info">
            <LoadingSpinner v-if="popup.loading" class="image-popup-loading" />
            <img v-if="popup.thumbnail" v-show="!popup.loading" :src="popup.thumbnail" :alt="popup.name"
                 class="image-popup-img" @load="onThumbnailLoad" @error="onThumbnailError">
            <i v-else-if="!popup.loading" class="fa-solid fa-film video-popup-icon" aria-hidden="true" />
            <dl class="video-popup-details">
                <template v-for="fact in popup.facts" :key="fact.key">
                    <dt>{{ fact.label }}</dt>
                    <dd>{{ fact.value }}</dd>
                </template>
            </dl>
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
 * name, thumbnail, the facts of a video, open/download/play, and the coordinates with a copy
 * button. One popup at a time, on one OpenLayers overlay owned by this component.
 * Dragging the header moves the popup away from its point: the drag changes the overlay's
 * offset, so the popup still follows the point when the map pans or zooms.
 * It is placed as the other popups of a map are (libs/map/overlayPlacement), when it opens, when its photo has loaded
 * and when the map changes size (a phone turned): in the part of the map on the screen and off the controls of the map,
 * moved there itself (the map stays, with its point where the user tapped it), and never taller than the room that part
 * leaves it (its photo shrinks, its body scrolls), so its header, with Close, is always on the screen.
 *
 *   <MapFilePopup ref="popup" :map="map" @play-video="..." @dismiss="..." />   then popup.show(file, coordinate)
 * and popup.closeUnlessIn(files) when the map shows other files.
 *
 * While it is shown (and its map tab is: a hidden tab leaves it open but takes it off the stack)
 * it is an overlay of the overlay stack (composables/useOverlay): Escape
 * closes it when it is the topmost overlay (a dialog above it closes first). `dismiss` tells
 * the map that the user closed it (Escape, the Close button), and a focus inside it goes back
 * to the map.
 */
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import { reactive, ref, nextTick, onBeforeUnmount } from 'vue';
import Overlay from 'ol/Overlay';
import { pointLonLat } from '@/libs/ddb/pointGeom';
import ddb from 'ddb';
import { thumbs } from 'ddb';
import { canAskForThumbnail } from '@/libs/build/entryBuild';
import { thumbnailRequestSize } from '@/libs/thumbnailQueue';
import { latLonText } from '@/libs/format';
import { videoFacts } from '@/libs/videoProperties';
import { useRendered } from '@/libs/map/useRendered';
import { useCopyText } from '@/composables/useCopyText';
import { useTimeout } from '@/composables/useTimers';
import { useOverlay } from '@/composables/useOverlay';
import { useDatasetSessionStore } from '@/stores/datasetSession';
import { keepOverlayInView, shiftOverlayIntoView, fitOverlayToRoom, trackPlacedSize } from '@/libs/map/overlayPlacement';
import { useListenerBag } from '@/composables/useEventListener';
import { shouldRetry, retryDelayMs, stripRetryParam } from '@/libs/build/thumbRetryPolicy';

const props = defineProps({
    /** The OpenLayers map (the overlay is added on first show) */
    map: { type: Object, default: null }
});
const emit = defineEmits(['playVideo', 'dismiss']);
/** The map, as OpenLayers' type (the prop is an Object) */
const olMap = () => /** @type {import('ol/Map').default | null} */ (props.map);

const element = ref(null);
const body = ref(null);
const listeners = useListenerBag();
const { copy, copied } = useCopyText();
const session = useDatasetSessionStore();
const empty = () => ({
    kind: null, file: null, name: '', coords: '', downloadUrl: '',
    openUrl: '', thumbnail: null, loading: false, retry: 0,
    facts: []
});
const popup = reactive(empty());
let overlay = null;
let retryTimer = null;

const rendered = useRendered(element);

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

// Where the popup sits from its point before it is dragged, in pixels: right of the point and above it; placed, it goes
// left of the point where it would reach into the toolbar rail, below it where there is no room above
const DEFAULT_OFFSET = [150, -150];
const DEFAULT_PLACEMENT = Object.freeze({ positioning: 'bottom-left', offset: DEFAULT_OFFSET });
const dragging = ref(false);
// The user dragged the popup where it is: it is no longer placed for them
let dragged = false;
// How far inside the edges of the part of the map on the screen the popup stays
const MARGIN_PX = 8;
// The size of the map when the popup was last placed: a move of the view that a change of size made places it again
let placedSize = null;

/**
 * Places the popup for where its point is now: on the side of its point that has room (keepOverlayInView), then moved,
 * as little as it takes, to be whole in the part of the map on the screen and off the controls of the map
 * (shiftOverlayIntoView); never taller than the room that part leaves it (fitOverlayToRoom: its photo shrinks to it, its
 * body scrolls). Its width for the room is the widest it gets, so the room does not change when the photo loads. A popup
 * the user dragged keeps its place.
 */
function placePopup() {
    const map = olMap();
    const el = element.value;
    if (!map || !overlay || !el || !popup.kind || !overlay.getPosition()) return;
    const room = fitOverlayToRoom(map, el, { width: maxPopupWidth(), margin: MARGIN_PX });
    fitPhotoToRoom(el, room);
    placedSize?.placed();
    if (dragged) return;
    const placed = keepOverlayInView(map, overlay, el, DEFAULT_PLACEMENT, { clearOfControls: true });
    if (placed) shiftOverlayIntoView(overlay, placed, { margin: MARGIN_PX });
}

/**
 * The photo is as tall as the room of the popup leaves it under its header and above its footer (the
 * `--image-popup-photo-room` property its style reads), so the popup shows it whole on a short map (a phone turned).
 * @param {HTMLElement} el  the popup
 * @param {number | null} room  the room of the popup (fitOverlayToRoom)
 */
function fitPhotoToRoom(el, room) {
    const photoBox = body.value;
    if (room === null || !photoBox || typeof getComputedStyle !== 'function') return;
    const style = getComputedStyle(photoBox);
    const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    // The header and the footer: all of the popup but its body
    const chrome = el.offsetHeight - photoBox.offsetHeight;
    el.style.setProperty('--image-popup-photo-room', `${Math.max(0, Math.floor(room - chrome - padding))}px`);
}

/** The view has moved: when the map changed size (a phone turned), the popup is placed again for the new size. */
function onViewMoved() {
    if (popup.kind && placedSize?.resized()) placePopup();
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
    const isVideo = file.entry.type === ddb.entry.type.GEOVIDEO;
    Object.assign(popup, empty(), {
        kind: isVideo ? 'video' : 'image',
        file,
        name: ddb.pathutils.basename(file.entry.path),
        coords: entryCoords(file.entry),
        downloadUrl: dataset.downloadUrl(path),
        openUrl: isVideo ? '' : dataset.downloadUrl(path, { inline: true }),
        // A video has a thumbnail only with a cover picture inside it (canAskForThumbnail)
        loading: canAskForThumbnail(file.entry),
        facts: isVideo ? videoFacts(file.entry) : []
    });
    copied.value = false;

    nextTick(() => {
        // Set after the tick so v-show hides the previous image while this one loads
        if (popup.loading) popup.thumbnail = thumbs.fetch(file.path, photoRequestSize(), file.entry.hash);
        if (!overlay && props.map) {
            // Placed in view by placePopup, in the part of the map on the screen (OpenLayers' autoPan measures the whole map)
            overlay = new Overlay({
                element: element.value,
                offset: DEFAULT_OFFSET,
                positioning: DEFAULT_PLACEMENT.positioning
            });
            props.map.addOverlay(overlay);
            placedSize = trackPlacedSize(olMap());
            listeners.ol(props.map.on('moveend', onViewMoved));
        }
        if (overlay) {
            dragged = false;
            overlay.setPosition(coordinate);
            placePopup();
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
    if (file) emit('playVideo', file);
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
    dragged = true;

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

// The thumbnail makes the popup taller after it was placed: it is placed again, so its header does not end under
// whatever covers the top of the map, nor its footer past the screen
function onThumbnailLoad() {
    popup.loading = false;
    nextTick(() => placePopup());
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
    /* Never taller than the room of the part of the map on the screen (fitOverlayToRoom): the header and the footer keep
       their height, the body gives way (its photo shrinks to --image-popup-photo-room, else it scrolls) */
    max-height: var(--map-overlay-room, none);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    z-index: 1001;
    font-family: inherit;
}

.image-popup-header {
    flex: none;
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
    flex: 0 1 auto;
    min-height: 0;
    overflow-y: auto;
}

.image-popup-img {
    max-width: 100%;
    max-height: min(clamp(15rem, 25vh, 28rem), var(--image-popup-photo-room, 28rem));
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
    flex: none;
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
    flex-direction: column;
    gap: var(--ddb-spacing-sm);
    min-height: 4rem;
    /* The picture and the facts of a video can be taller than the room: the body scrolls from its top */
    justify-content: safe center;
}

.video-popup-icon {
    font-size: 1.75rem;
    color: var(--ddb-text-muted);
    flex-shrink: 0;
}

.video-popup-details {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.15rem var(--ddb-spacing-md);
    margin: 0;
    font-size: var(--ddb-font-size-sm);
}

.video-popup-details dt {
    color: var(--ddb-text-secondary);
}

.video-popup-details dd {
    margin: 0;
    color: var(--ddb-text);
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
