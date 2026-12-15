<template>
    <!-- The bar is a strip across the top of the map, between the zoom control and the toolbar rail, below the buttons of the
         top-centre zone: it never covers the attribution (bottom right) or the rail -->
    <div class="timeline-strip">
        <div class="timeline-bar" role="group" aria-label="Timeline" data-testid="timeline-bar">
            <div class="timeline-title" aria-live="polite" data-testid="timeline-title">
                <span class="timeline-date">{{ dateText }}</span>
                <span class="timeline-name" :title="stop ? stop.name : ''">{{ stop ? stop.name : '' }}</span>
            </div>
            <!-- A layer that cannot be drawn keeps its stop and says why, or how far its build is -->
            <p v-if="status" class="timeline-status" data-testid="timeline-status">{{ status }}</p>
            <div class="timeline-controls">
                <button type="button" class="timeline-btn" title="Previous" aria-label="Previous" :disabled="index <= 0"
                        data-testid="timeline-previous" @click="emit('previous')">
                    <i class="fa-solid fa-backward-step" />
                </button>
                <button type="button" class="timeline-btn" :title="playing ? 'Pause' : 'Play'" :aria-label="playing ? 'Pause' : 'Play'"
                        data-testid="timeline-play" @click="emit('toggle-play')">
                    <i class="fa-solid" :class="playing ? 'fa-pause' : 'fa-play'" />
                </button>
                <button type="button" class="timeline-btn" title="Next" aria-label="Next" :disabled="index < 0 || index >= stops.length - 1"
                        data-testid="timeline-next" @click="emit('next')">
                    <i class="fa-solid fa-forward-step" />
                </button>
                <!-- One position for each stop. The arrows, Home and End are handled here (a range input does as much in a browser) -->
                <input type="range" class="timeline-slider" min="0" :max="Math.max(0, stops.length - 1)" step="1" :value="Math.max(0, index)"
                       aria-label="Stop of the timeline" :aria-valuetext="valueText" data-testid="timeline-slider"
                       @input="onInput" @keydown="onKeydown">
            </div>
        </div>
    </div>
</template>

<script setup>
/**
 * MapTimelineBar - the controls of the timeline of a map view: the date and the name of the layer on the map, a slider with
 * one position for each stop, Previous, Next and Play or Pause. A stop that cannot be drawn shows its placeholder text.
 * It only says what the user did (`select`, `previous`, `next`, `toggle-play`): useMapTimeline owns the state.
 */
import { computed } from 'vue';

const NO_DATE = 'No date';

/** @typedef {{ path: string, name: string, date: string|null, drawable: boolean }} Stop */

const props = defineProps({
    /** The stops, in order: { path, name, date (YYYY-MM-DD or null), drawable } */
    stops: { type: /** @type {import('vue').PropType<Stop[]>} */ (Array), default: () => [] },
    /** The path of the stop on the map */
    current: { type: String, default: null },
    playing: { type: Boolean, default: false },
    /** What the stop on the map says when it cannot be drawn; '' otherwise */
    status: { type: String, default: '' }
});
const emit = defineEmits(['select', 'previous', 'next', 'toggle-play']);

const index = computed(() => props.stops.findIndex(s => s.path === props.current));
const stop = computed(() => props.stops[index.value] ?? null);
const dateText = computed(() => stop.value?.date || NO_DATE);
// What a screen reader says for the position: the date and the name
const valueText = computed(() => (stop.value ? `${dateText.value}, ${stop.value.name}` : ''));

/** @param {number} i */
const selectIndex = i => {
    const target = props.stops[Math.min(Math.max(i, 0), props.stops.length - 1)];
    if (target && target.path !== props.current) emit('select', target.path);
};

/** @param {Event} event */
const onInput = event => selectIndex(Number(/** @type {HTMLInputElement} */ (event.target).value));

/** @param {KeyboardEvent} event */
function onKeydown(event) {
    const at = Math.max(0, index.value);
    const target = {
        ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, Home: 0, End: props.stops.length - 1
    }[event.key];
    if (target === undefined) return;
    // The key is handled: the browser's own move of the slider would repeat it
    event.preventDefault();
    selectIndex(target);
}
</script>

<style scoped>
/* From the zoom control at the left to the rail at the right, and below the top-centre buttons: the strip lets the pointer through */
.timeline-strip {
    position: absolute;
    top: calc(var(--map-top-row-end) + 0.5rem);
    left: var(--map-left-reserve);
    right: var(--map-rail-reserve);
    z-index: var(--map-layer-bottom-panel);
    display: flex;
    justify-content: center;
    pointer-events: none;
}

.timeline-bar {
    pointer-events: auto;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    box-sizing: border-box;
    width: 26rem;
    max-width: 100%;
    padding: 0.4rem 0.6rem;
    border-radius: 0.75rem;
    background: rgba(var(--ddb-shade-rgb), 0.6);
    color: var(--ddb-text-on-dark);
    font-size: 0.75rem;
    user-select: none;
    /* Dark in both themes: the ring of the dark surfaces */
    --ddb-focus-ring-color: var(--ddb-focus-ring-on-dark);
}

.timeline-title {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    min-width: 0;
}

.timeline-date {
    flex: 0 0 auto;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
}

.timeline-name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    opacity: 0.85;
}

/* Warning on a dark panel: the colour of the placeholder text of the layer panel */
.timeline-status {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--ddb-warning);
}

.timeline-controls {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
}

.timeline-slider {
    flex: 1 1 0;
    min-width: 2.5rem;
    cursor: pointer;
}

.timeline-btn {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.75rem;
    height: 1.75rem;
    background: none;
    border: none;
    color: rgba(var(--ddb-glass-rgb), 0.85);
    cursor: pointer;
    border-radius: 0.2rem;
    padding: 0 0.25rem;
}

.timeline-btn:hover:not(:disabled) {
    color: var(--ddb-text-on-dark);
    background: rgba(var(--ddb-glass-rgb), 0.15);
}

.timeline-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
}

/* Fingers: the buttons and the slider are as tall as the map buttons are wide */
@media (pointer: coarse) {
    .timeline-btn {
        min-width: 2rem;
        height: 2rem;
    }

    .timeline-slider {
        min-height: 2rem;
    }
}
</style>
