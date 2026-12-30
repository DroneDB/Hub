<template>
    <div class="video-error" :class="`video-error--${variant}`" role="alert">
        <p class="video-error-text">
            <i class="fa-solid fa-triangle-exclamation" aria-hidden="true" />
            {{ message || failureMessage }}
        </p>
        <div class="video-error-actions">
            <button v-if="canShowOnMap" type="button" class="btn-reset video-error-button video-error-map" @click="$emit('showOnMap')">
                <i class="fa-solid fa-route" aria-hidden="true" /> Show flight on the map
            </button>
            <button v-if="canRetry && errorCode === MEDIA_ERR_NETWORK" type="button" class="btn-reset video-error-button" @click="$emit('retry')">
                <i class="fa-solid fa-rotate-right" aria-hidden="true" /> Try again
            </button>
            <button v-if="dataset && entry && !session.hideDownloads" type="button" class="btn-reset video-error-button video-error-download"
                    :disabled="downloading" @click="download">
                <i class="fa-solid fa-download" aria-hidden="true" /> Download
            </button>
            <a v-if="errorCode !== MEDIA_ERR_SRC_NOT_SUPPORTED && !session.hideDownloads" class="video-error-button video-error-open" :href="src" target="_blank" rel="noopener">
                <i class="fa-solid fa-up-right-from-square" aria-hidden="true" /> Open in new tab
            </a>
        </div>
    </div>
</template>

<script>
// MediaError codes: the network failed (2), no source the browser can play (4)
export const MEDIA_ERR_NETWORK = 2;
export const MEDIA_ERR_SRC_NOT_SUPPORTED = 4;
</script>

<script setup>
/**
 * VideoErrorNotice - what a player shows in place of a video that does not play: why, the download of the file, the
 * file in a new tab (not for a format this browser cannot play: the tab cannot either) and, where the page has one, the
 * way to the flight of the video on the map. A share link that hides the download buttons hides both ways to the file. The
 * video lightbox and the player of the map share it.
 */
import { computed, ref } from 'vue';
import { notifyDownloadError } from '@/libs/datasetDownloads';
import { useDatasetSessionStore } from '@/stores/datasetSession';

const props = defineProps({
    /** The MediaError code of the failure (MediaError.MEDIA_ERR_*), 0 when unknown */
    errorCode: { type: Number, default: 0 },
    /** Said instead of what the code means */
    message: { type: String, default: '' },
    src: { type: String, default: '' },
    entry: { type: Object, default: null },
    /** The dataset of the video: with it the box offers the Download of the file */
    dataset: { type: Object, default: null },
    /** Offers to load the video again after a network error (`retry`) */
    canRetry: { type: Boolean, default: false },
    /** Offers the flight of the video on the map (`showOnMap`) */
    canShowOnMap: { type: Boolean, default: false },
    /** 'danger' over the dark lightbox, 'warning' in a panel of the page */
    variant: { type: String, default: 'danger', validator: /** @param {string} v */ v => ['danger', 'warning'].includes(v) }
});

defineEmits(['retry', 'showOnMap']);

const session = useDatasetSessionStore();

const failureMessage = computed(() => {
    if (props.errorCode === MEDIA_ERR_SRC_NOT_SUPPORTED) {
        // The codec, when the entry says it (the video properties of the index)
        const p = props.entry?.properties || {};
        const name = p.codec || p.videoCodec || p.codecName;
        const codec = typeof name === 'string' && name ? ` (codec ${name})` : '';
        return `This video format is not supported by this browser${codec}. `
            + 'Videos in H.265/HEVC may not play in this browser.'
            + (session.hideDownloads ? '' : ' Download the file to play it with another player.');
    }
    if (props.errorCode === MEDIA_ERR_NETWORK) return 'Network error: the video could not be loaded. Check the connection and try again.';
    return 'Could not play this video.';
});

// The whole file as a download, with the download slot check of the dataset page
const downloading = ref(false);
async function download() {
    if (!props.dataset || !props.entry || downloading.value) return;
    downloading.value = true;
    try {
        await props.dataset.downloadWithCheck([props.entry.path]);
    } catch (error) {
        // The download limit (429) has its own message
        notifyDownloadError(error);
    } finally {
        downloading.value = false;
    }
}
</script>

<style scoped>
.video-error {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    max-width: min(560px, 100%);
    padding: 14px 18px;
    border-radius: 6px;
    font-size: 0.95rem;
    text-align: center;
}

.video-error--danger {
    color: var(--ddb-text-on-dark);
    background: var(--ddb-viewer-btn-danger);
}

.video-error--warning {
    color: var(--ddb-warning-text);
    background: var(--ddb-warning-bg);
}

.video-error-text {
    margin: 0;
}

.video-error i {
    margin-right: 6px;
}

.video-error-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
}

/* No button to show: no gap under the text */
.video-error-actions:empty {
    display: none;
}

.video-error-button {
    border: 1px solid currentColor;
    border-radius: 4px;
    padding: 6px 12px;
    cursor: pointer;
    text-decoration: none;
    color: inherit;
}

.video-error--danger .video-error-button {
    color: var(--ddb-text-on-dark);
    background: rgba(var(--ddb-shade-rgb), 0.35);
    border-color: rgba(var(--ddb-glass-rgb), 0.5);
}

.video-error--danger .video-error-button:hover:not(:disabled) {
    background: rgba(var(--ddb-shade-rgb), 0.55);
}

.video-error-button:disabled {
    opacity: 0.6;
    cursor: default;
}
</style>
