<template>
    <span ref="box" class="queued-thumbnail">
        <img v-if="shown" :src="shown" :alt="alt" draggable="false" decoding="async" @load="settle" @error="onError">
    </span>
</template>

<script setup>
/**
 * QueuedThumbnail - a thumbnail of a list of files that loads through the list's thumbnail loader (inject
 * 'thumbnailLoader', libs/thumbnailQueue createThumbnailLoader): it asks for a slot when it comes within the margin of
 * the scroll container, takes its image when the slot is granted (at most 6 load at once, as in the grid of the
 * Explorer) and gives the slot back when the image has loaded or failed. Scrolled away before its turn, it waits no
 * more; unmounted, it gives its slot back. Without a loader it loads at once.
 *
 *   <QueuedThumbnail class="thumb-preview" :src="url" :alt="name" @error="onThumbError(file)" />
 *
 * The box is the root (the parent sizes it); the image fills it.
 */
import { inject, onBeforeUnmount, onMounted, ref, watch } from 'vue';

defineOptions({ name: 'QueuedThumbnail' });

const props = defineProps({
    src: { type: String, required: true },
    alt: { type: String, default: '' }
});
const emit = defineEmits(['error']);

/** @type {{ queue: ReturnType<typeof import('@/libs/thumbnailQueue').createThumbnailQueue>, visibility: ReturnType<typeof import('@/libs/thumbnailQueue').createVisibilityTracker> } | null} */
const loader = inject('thumbnailLoader', null);
/** @type {import('vue').Ref<HTMLElement | null>} */
const box = ref(null);
/** The URL the image shows (null before the first turn) */
const shown = ref(/** @type {string | null} */ (null));
let inView = !loader;
/** @type {{ release: () => void, cancel: () => void, readonly state: string } | null} */
let ticket = null;

function cancel() {
    ticket?.cancel();
    ticket = null;
}

// The image on show ended (loaded or failed): its slot goes to the next thumbnail
function settle() {
    if (ticket?.state === 'running') {
        ticket.release();
        ticket = null;
    }
}

function onError() {
    settle();
    emit('error');
}

// Asks for a slot for the image of `src` (none when it shows or loads it, or waits for its turn already); the URL is read
// when the slot is granted
function request() {
    if (shown.value === props.src || ticket?.state === 'waiting') return;
    cancel();
    if (!loader) {
        shown.value = props.src;
        return;
    }
    // The queue may grant the slot at once, inside enqueue()
    /** @type {{ release: () => void, cancel: () => void, readonly state: string } | null} */
    let granted = null;
    let endedAtOnce = false;
    granted = loader.queue.enqueue(() => {
        if (shown.value !== props.src) {
            shown.value = props.src;
            return;
        }
        // The image on show is the one asked for already: nothing to load, the slot goes to the next thumbnail
        if (granted) granted.release();
        else endedAtOnce = true;
    });
    if (endedAtOnce) granted.release();
    else ticket = granted;
}

watch(() => props.src, () => { if (inView) request(); });

onMounted(() => {
    if (!loader) {
        request();
        return;
    }
    loader.visibility.observe(box.value, visible => {
        inView = visible;
        if (visible) request();
        else if (ticket?.state === 'waiting') cancel();
    });
});

onBeforeUnmount(() => {
    loader?.visibility.unobserve(box.value);
    cancel();
});
</script>

<style scoped>
.queued-thumbnail {
    display: block;
    overflow: hidden;
}

.queued-thumbnail img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
}
</style>
