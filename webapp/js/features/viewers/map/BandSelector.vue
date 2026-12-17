<template>
    <div class="band-selector" role="group">
        <div v-for="ch in channels" :key="ch.id" class="band-channel">
            <label :for="uid + ch.id" class="channel-label" :class="`channel-label--${ch.id}`">{{ ch.label }}</label>
            <!-- The one field of the panels (css/_analysis-panel.scss), with the Hub's focus ring -->
            <select :id="uid + ch.id" v-model="selected[ch.id]" class="panel-select" @change="emitChange">
                <option v-for="b in bands" :key="b.index" :value="b.index">
                    {{ b.index }} - {{ b.name }}
                </option>
            </select>
        </div>
    </div>
</template>

<script>
/**
 * BandSelector - RGB channel-to-band selector for multispectral rasters.
 *
 * Binds three dropdowns (R, G, B) to band indices and emits an updated
 * "R,G,B" string via v-model. With no mapping chosen the dropdowns show the bands that are
 * called Red, Green and Blue (the first three bands when none is), which the map draws then (withDefaultBands): the
 * selector emits only what the user picks.
 *
 * Props:
 *   modelValue - Current band mapping string (e.g. "1,2,3").
 *   bands      - Array of { index, name } band descriptors.
 */
import { useId } from 'vue';
import { defaultRgbBands, bandsParam } from '@/libs/map/rgbBands';

export default {
    props: {
        modelValue: { type: String, default: '' },
        bands: { type: Array, default: () => [] }
    },
    emits: ['update:modelValue'],
    setup() {
        // Unique per instance: the selector can be on screen more than once
        return { uid: useId() + '-band-' };
    },
    data() {
        return {
            channels: [
                { id: 'r', label: 'R' },
                { id: 'g', label: 'G' },
                { id: 'b', label: 'B' }
            ],
            selected: defaultRgbBands(/** @type {any[]} */ (this.bands))
        };
    },
    watch: {
        modelValue: {
            handler(val) {
                if (!val) {
                    this.selected = defaultRgbBands(/** @type {any[]} */ (this.bands));
                    return;
                }
                const parts = val.split(',').map(Number);
                if (parts.length >= 3) {
                    this.selected = { r: parts[0], g: parts[1], b: parts[2] };
                }
            },
            immediate: true
        },
        bands: {
            handler(val) {
                if (!val || val.length === 0) return;
                // The bands arrive after the mapping may have been read: with none chosen, the bands named for the channels
                if (!this.modelValue && val.length >= 3) this.selected = defaultRgbBands(val);
            },
            immediate: true
        }
    },
    methods: {
        emitChange() {
            this.$emit('update:modelValue', bandsParam(this.selected));
        }
    }
};
</script>

<style scoped>
/* One channel to a row: the select has the width of the panel, so the name of the band it shows ("5 - Rededge") is whole.
   Three selects side by side were a third of the panel each and cut it ("4 - N") */
.band-selector {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
}

.band-channel {
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 0.4rem;
}

.band-channel .panel-select {
    flex: 1;
    min-width: 0;
}

.channel-label {
    flex: none;
    width: 1rem;
    font-size: 0.7rem;
    font-weight: 700;
    text-align: center;
}

.channel-label--r { color: var(--panel-channel-r); }
.channel-label--g { color: var(--panel-channel-g); }
.channel-label--b { color: var(--panel-channel-b); }
</style>
