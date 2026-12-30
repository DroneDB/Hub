<template>
    <Window :title="name" size-class="dialog-md" fixed-size in-place :away="!rendered" :leaves-escape="leavesEscape" :enter-confirms="false"
            class="map-video-panel" data-testid="map-video-panel" @show="place" @dragstart="onDragStart" @close="$emit('close')">
        <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- the keys of the video and of the slider stay in the window; it has no action of its own -->
        <div ref="root" class="video-panel-body" @keydown="keepKeys">
            <!-- eslint-disable-next-line vuejs-accessibility/media-has-caption -- uploaded footage comes without caption files -->
            <video v-show="!unplayable" ref="videoEl" class="video-panel-player" :src="unplayable ? undefined : src" controls playsinline data-autofocus
                   preload="metadata" @loadedmetadata="onMetadata" @seeked="readTime" @timeupdate="onTimeUpdate" @error="onError" />
            <VideoErrorNotice v-if="unplayable" variant="warning" :message="hevcMessage" :error-code="hevcMessage ? MEDIA_ERR_SRC_NOT_SUPPORTED : errorCode ?? 0" :src="src"
                              :entry="file.entry" :dataset="dataset" can-retry @retry="play()" />
            <!-- Without a picture the slider stands in for the player: it moves the drone along the track -->
            <input v-if="unplayable && range" class="video-panel-slider" type="range" :min="range[0]" :max="range[1]" step="0.1"
                   :value="time" aria-label="Time in the flight" :aria-valuetext="formatVideoDuration(time)" @input="onSlide">
            <p v-if="stateText" class="video-panel-state" role="status">{{ stateText }}</p>
            <dl v-if="rows.length" class="video-panel-values">
                <template v-for="row in rows" :key="row.label">
                    <dt>{{ row.label }}</dt>
                    <dd>{{ row.value }}</dd>
                </template>
            </dl>
            <VideoDroneMarker :map="map" :at="marker" />
        </div>
    </Window>
</template>

<script setup>
/**
 * MapVideoPanel - the player of a video in a window over the map, with the drone on the map at the time of the video: a marker that follows the flight track, turned as the camera looked, and what the track recorded there
 * (composables/useVideoTrack). A click on the track seeks (the map asks `seekToPosition`).
 *
 * The video plays whatever the state of its track, which the panel says. Where the browser cannot play it, a slider over
 * the time of the flight moves the drone instead.
 *
 * The window (components/HubWindow) is not modal and opens at the bottom left of the map, clear of its buttons; on a
 * narrow map it takes the bottom over the whole width. It stays there when the map changes size, until the user drags it.
 * Escape closes it when nothing above it and no tool of the map takes the key.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import ddb from 'ddb';
import VideoErrorNotice, { MEDIA_ERR_NETWORK, MEDIA_ERR_SRC_NOT_SUPPORTED } from '@/components/VideoErrorNotice.vue';
import { useDatasetSessionStore } from '@/stores/datasetSession';
import { useVideoTrack } from '@/composables/useVideoTrack';
import { useResizeObserver } from '@/composables/useEventListener';
import Window from '@/components/HubWindow.vue';
import { mapBottomReserve, mapLeftReserve } from '@/libs/map/overlayPlacement';
import { useRendered } from '@/libs/map/useRendered';
import { formatVideoDuration, isHevc } from '@/libs/videoProperties';
import { fixedLengthParts, formatNumber, formatSpeed } from '@/libs/format';
import { isTypingTarget } from '@/libs/typingTarget';
import VideoDroneMarker from './VideoDroneMarker.vue';

const HEVC_CODEC = 'video/mp4; codecs="hvc1"';
const HEVC_MESSAGE = 'This browser cannot play HEVC; download the file to watch it.';
// Where the download buttons are hidden
const HEVC_MESSAGE_NO_DOWNLOAD = 'This browser cannot play HEVC.';
const STATE_TEXTS = Object.freeze({
    preparing: 'The flight track is being prepared',
    unavailable: 'The flight track is not available',
    unmatched: 'The flight track cannot be matched to the video'
});
// The part of a narrow map the window may take, and the space it leaves over it elsewhere
const NARROW_HEIGHT = 0.7;
const EDGE_PX = 8;
// The keys the player and the slider use: the map under the window must not pan or zoom with them
const PANEL_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', '+', '-', '=']);

const props = defineProps({
    /** The OpenLayers map the drone is drawn on */
    map: { type: Object, default: null },
    dataset: { type: Object, default: null },
    /** The explorer item of the video */
    file: { type: Object, required: true },
    /** The time (s) the video starts at; null for its start */
    startAt: { type: Number, default: null },
    /** The measurement units */
    units: { type: String, default: 'metric' },
    /** Whether a tool of the map was at work when Escape was pressed: the key was for it */
    toolHasEscape: { type: Function, default: () => false }
});
defineEmits(['close']);

/** @type {import('vue').Ref<HTMLElement | null>} */
const root = ref(null);
/** @type {import('vue').Ref<HTMLVideoElement | null>} */
const videoEl = ref(null);

const name = computed(() => ddb.pathutils.basename(props.file.entry.path));
const src = computed(() => {
    const [dataset, path] = ddb.utils.datasetPathFromUri(props.file.path);
    return dataset.downloadUrl(path, { inline: true });
});

const flight = useVideoTrack({ dataset: () => props.dataset, file: () => props.file });
const { state, time, values, marker, range } = flight;

// The MediaError code of a video that failed, null while it did not
const errorCode = ref(/** @type {number | null} */ (null));
// A browser that says it cannot play HEVC is not given the file to try
const hevcUnsupported = isHevc(props.file.entry) && document.createElement('video').canPlayType(HEVC_CODEC) === '';
const unplayable = computed(() => hevcUnsupported || errorCode.value !== null);
const session = useDatasetSessionStore();
const hevcMessage = computed(() => {
    if (!isHevc(props.file.entry) || errorCode.value === MEDIA_ERR_NETWORK) return '';
    return session.hideDownloads ? HEVC_MESSAGE_NO_DOWNLOAD : HEVC_MESSAGE;
});

const stateText = computed(() => STATE_TEXTS[state.value] ?? '');

const rows = computed(() => {
    const v = values.value;
    if (!v) return [];
    const list = [];
    if (v.altitude) list.push({ label: 'Altitude', value: `${fixedLengthParts(v.altitude.value, props.units, 1).text} ${v.altitude.label}` });
    if (v.speed !== null) list.push({ label: 'Speed', value: formatSpeed(v.speed, props.units) });
    if (v.gimbalPitch !== null) list.push({ label: 'Gimbal pitch', value: `${formatNumber(v.gimbalPitch, 1)}\u00B0` });
    return list;
});

/* ---- the time of the video ---- */

// A seek asked for before the video knows its length, applied when it does
let pendingSeek = null;
// Where a video that failed goes on: its own time, or where the user went since. Not `time`, which the slider moves to
// the start of the flight
let resumeAt = 0;
let frame = 0;

/** @param {number} seconds */
function seek(seconds) {
    time.value = seconds;
    resumeAt = seconds;
    const video = videoEl.value;
    if (!video || unplayable.value) return;
    pendingSeek = video.readyState ? null : seconds;
    video.currentTime = seconds;
}

function onMetadata() {
    if (pendingSeek !== null && videoEl.value) videoEl.value.currentTime = pendingSeek;
    pendingSeek = null;
}

function readTime() {
    if (videoEl.value && !unplayable.value) time.value = videoEl.value.currentTime;
}

// The frames give the time where the browser says when it draws one; elsewhere the slower event of the player does
function onTimeUpdate() {
    if (!videoEl.value?.requestVideoFrameCallback) readTime();
}

/** @param {HTMLVideoElement} video */
function followFrames(video) {
    if (!video.requestVideoFrameCallback) return;
    frame = video.requestVideoFrameCallback((_now, metadata) => {
        time.value = metadata.mediaTime;
        followFrames(video);
    });
}

function onError() {
    resumeAt = pendingSeek ?? videoEl.value?.currentTime ?? 0;
    time.value = resumeAt;
    errorCode.value = videoEl.value?.error?.code ?? 0;
}

// The slider starts at the first sample: a track can begin a while after the video does
watch([unplayable, range], ([still, span]) => {
    if (still && span && time.value < span[0]) time.value = span[0];
}, { immediate: true });

/** @param {Event} event */
function onSlide(event) {
    seek(Number(/** @type {HTMLInputElement} */ (event.target).value));
}

/**
 * Plays the video, from `at` seconds when given. One that failed (the network) is loaded again, and goes on where it was;
 * a track that could not be read is asked for again.
 * @param {number | null} [at]
 */
async function play(at = null) {
    flight.readAgain();
    if (errorCode.value !== null) {
        at ??= resumeAt;
        errorCode.value = null;
        // The player gets its source back, which loads the file anew
        await nextTick();
    }
    if (at !== null) seek(at);
    if (!unplayable.value) videoEl.value?.play()?.catch(() => { /* autoplay blocked by the browser */ });
}

/**
 * Seeks to the sample of the track nearest to a position of the map.
 * @param {number[]} lonLat
 * @returns {boolean} false when the track does not drive the video
 */
function seekToPosition(lonLat) {
    const at = flight.timeAt(lonLat);
    if (at === null) return false;
    seek(at);
    return true;
}

defineExpose({ play, seekToPosition });

/* ---- the life of the panel ---- */

const rendered = useRendered(root);
watch(rendered, on => { if (!on) videoEl.value?.pause(); });

/**
 * An Escape that is not for the player: a field elsewhere on the page or a tool of the map has it.
 * @param {KeyboardEvent} event
 */
function leavesEscape(event) {
    const elsewhere = isTypingTarget(event.target) && !root.value?.contains(/** @type {Node} */ (event.target));
    return event.defaultPrevented || elsewhere || props.toolHasEscape();
}

/* ---- the place of the window ---- */

/** @returns {HTMLElement | null | undefined} */
const windowElement = () => root.value?.closest('[role="dialog"]');
/** @returns {HTMLElement | null | undefined} the map with its buttons */
const container = () => root.value?.closest('.map-container');
let dragged = false;

// At the bottom left of the map, held by its bottom edge: a window that grows (the video tells its shape) grows upwards
function place() {
    const element = windowElement();
    const over = container();
    const box = over?.getBoundingClientRect();
    if (dragged || !element || !over || !box?.width || !box.height) return;
    const olMap = /** @type {import('ol/Map').default} */ (props.map);
    const narrow = over.classList.contains('is-narrow');
    const left = narrow ? 0 : mapLeftReserve(olMap);
    const bottom = narrow ? 0 : mapBottomReserve(olMap);
    Object.assign(element.style, {
        position: 'fixed',
        left: `${box.left + left}px`,
        bottom: `${window.innerHeight - box.bottom + bottom}px`,
        width: narrow ? `${box.width}px` : '',
        maxWidth: narrow ? 'none' : '',
        maxHeight: `${narrow ? box.height * NARROW_HEIGHT : box.height - bottom - EDGE_PX}px`
    });
}

// The user takes the window: from now on it is held by its top left corner, which the drag moves
function onDragStart() {
    const element = windowElement();
    if (!element || dragged) return;
    dragged = true;
    element.style.top = `${element.getBoundingClientRect().top}px`;
    element.style.bottom = 'auto';
}

onMounted(() => useResizeObserver(container(), place));

/** @param {KeyboardEvent} event */
function keepKeys(event) {
    if (PANEL_KEYS.has(event.key)) event.stopPropagation();
}

onMounted(() => {
    if (videoEl.value) followFrames(videoEl.value);
    play(props.startAt);
});

onBeforeUnmount(() => {
    const video = videoEl.value;
    if (!video) return;
    if (frame) video.cancelVideoFrameCallback?.(frame);
    video.pause();
    // Without its source the browser stops reading the file
    video.removeAttribute('src');
    video.load();
});
</script>

<style scoped>
.video-panel-body {
    display: flex;
    flex-direction: column;
    gap: var(--ddb-spacing-sm);
}

.video-panel-player {
    flex: none;
    width: 100%;
    max-height: min(35vh, 24rem);
    background: rgb(var(--ddb-shade-rgb));
}

.video-panel-slider {
    flex: none;
    margin: var(--ddb-spacing-sm) 0;
    accent-color: var(--ddb-primary-500);
}

@media (pointer: coarse) {
    .video-panel-slider {
        min-height: 2rem;
    }
}

.video-panel-state {
    margin: 0;
    font-size: var(--ddb-font-size-sm);
    color: var(--ddb-text-secondary);
}

.video-panel-values {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.15rem var(--ddb-spacing-md);
    margin: 0;
    font-size: var(--ddb-font-size-sm);
}

.video-panel-values dt {
    color: var(--ddb-text-secondary);
}

.video-panel-values dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
}
</style>
