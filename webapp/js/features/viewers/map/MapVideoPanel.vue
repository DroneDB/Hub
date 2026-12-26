<template>
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- the keys of the video and of the slider stay in the panel; it has no action of its own -->
    <section ref="root" class="map-video-panel" :aria-label="`Video ${name}`" data-testid="map-video-panel" @keydown="keepKeys">
        <div class="video-panel-header">
            <span class="video-panel-title" :title="name">{{ name }}</span>
            <button type="button" class="btn-reset video-panel-close" title="Close" aria-label="Close" @click="$emit('close')">
                <i class="fa-solid fa-xmark" aria-hidden="true" />
            </button>
        </div>
        <!-- eslint-disable-next-line vuejs-accessibility/media-has-caption -- uploaded footage comes without caption files -->
        <video v-show="!unplayable" ref="videoEl" class="video-panel-player" :src="unplayable ? undefined : src" controls playsinline
               preload="metadata" @loadedmetadata="onMetadata" @seeked="readTime" @timeupdate="onTimeUpdate" @error="onError" />
        <VideoErrorNotice v-if="unplayable" variant="warning" :message="hevcMessage" :error-code="errorCode ?? 0" :src="src"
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
    </section>
</template>

<script setup>
/**
 * MapVideoPanel - the player of a video over the map, docked at the bottom, with the drone on the map at the time of the
 * video: a marker that follows the flight track, turned as the camera looked, and what the track recorded there
 * (composables/useVideoTrack). A click on the track seeks (the map asks `seekToPosition`).
 *
 * The video plays whatever the state of its track, which the panel says. Where the browser cannot play it, a slider over
 * the time of the flight moves the drone instead.
 *
 * It is an overlay of the overlay stack (composables/useOverlay), not a modal one: Escape closes it when nothing above
 * it and no tool of the map takes the key.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import ddb from 'ddb';
import VideoErrorNotice, { MEDIA_ERR_NETWORK } from '@/components/VideoErrorNotice.vue';
import { useVideoTrack } from '@/composables/useVideoTrack';
import { useOverlay } from '@/composables/useOverlay';
import { useRendered } from '@/libs/map/useRendered';
import { formatVideoDuration, isHevc } from '@/libs/videoProperties';
import { fixedLengthParts, formatNumber, formatSpeed } from '@/libs/format';
import { isTypingTarget } from '@/libs/typingTarget';
import VideoDroneMarker from './VideoDroneMarker.vue';

const HEVC_CODEC = 'video/mp4; codecs="hvc1"';
const HEVC_MESSAGE = 'This browser cannot play HEVC; download the file to watch it.';
const STATE_TEXTS = Object.freeze({
    preparing: 'The flight track is being prepared',
    unavailable: 'The flight track is not available',
    unmatched: 'The flight track cannot be matched to the video'
});
// The keys the player and the slider use: the map under the panel must not pan or zoom with them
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
const emit = defineEmits(['close']);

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
const hevcMessage = computed(() => (isHevc(props.file.entry) && errorCode.value !== MEDIA_ERR_NETWORK ? HEVC_MESSAGE : ''));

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

useOverlay({
    active: () => rendered.value,
    container: () => root.value,
    onEscape: event => {
        // A field elsewhere on the page keeps its Escape
        const elsewhere = isTypingTarget(event.target) && !root.value?.contains(/** @type {Node} */ (event.target));
        if (event.defaultPrevented || elsewhere || props.toolHasEscape()) return;
        event.preventDefault();
        emit('close');
    },
    returnTo: () => props.map?.getTargetElement?.() || null
});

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
.map-video-panel {
    position: absolute;
    left: var(--map-left-reserve);
    bottom: var(--map-bottom-reserve);
    z-index: var(--map-layer-panel);
    width: min(var(--ddb-popup-width), calc(100% - var(--map-left-reserve) - var(--map-rail-reserve)));
    max-height: calc(100% - var(--map-bottom-reserve) - 0.5rem);
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    background: var(--ddb-bg-surface);
    color: var(--ddb-text);
    border-radius: var(--ddb-radius-md);
    box-shadow: var(--ddb-shadow-md);
}

/* A narrow map (a phone): along the bottom, over its whole width */
.map-container.is-narrow .map-video-panel {
    left: 0;
    right: 0;
    bottom: 0;
    width: auto;
    max-height: 70%;
    border-radius: var(--ddb-radius-md) var(--ddb-radius-md) 0 0;
}

.video-panel-header {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--ddb-spacing-sm);
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-md);
    background: var(--ddb-bg-subtle);
    border-bottom: var(--ddb-border-width) solid var(--ddb-border-separator);
}

.video-panel-title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 600;
}

.video-panel-close {
    min-width: 2rem;
    min-height: 2rem;
    border-radius: var(--ddb-radius-sm);
    color: var(--ddb-text-secondary);
    cursor: pointer;
}

.video-panel-close:hover {
    background: var(--ddb-danger-bg);
    color: var(--ddb-danger);
}

.video-panel-player {
    flex: none;
    width: 100%;
    max-height: min(35vh, 24rem);
    background: rgb(var(--ddb-shade-rgb));
}

.video-panel-slider {
    flex: none;
    margin: var(--ddb-spacing-sm) var(--ddb-spacing-md);
    accent-color: var(--ddb-primary-500);
}

@media (pointer: coarse) {
    .video-panel-slider {
        min-height: 2rem;
    }
}

.video-panel-state {
    margin: 0;
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-md);
    font-size: var(--ddb-font-size-sm);
    color: var(--ddb-text-secondary);
}

.video-panel-values {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.15rem var(--ddb-spacing-md);
    margin: 0;
    padding: var(--ddb-spacing-sm) var(--ddb-spacing-md);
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
