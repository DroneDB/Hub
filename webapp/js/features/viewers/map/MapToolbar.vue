<template>
    <Teleport :to="zones.topRight">
        <div class="ol-map-buttons ol-unselectable ol-control" style="order: -1">
            <button v-if="showBack && !embed && !mapSize.narrow" title="Back to Dataset" aria-label="Back to Dataset" @click="emit('back')">
                <i :class="BACK_ICON" />
            </button>
            <button title="Reset View (H)" aria-label="Reset View" @click="emit('reset')">
                <i :class="RESET_VIEW_ICON" />
            </button>
            <button v-if="canFullscreen" :title="fullscreen.label.value" :aria-label="fullscreen.label.value"
                    :aria-pressed="fullscreen.isFullscreen.value" @click="emit('fullscreen')">
                <i :class="fullscreen.icon.value" />
            </button>
            <!-- data-map-link-toggle: the map link panel leaves a press on this button to the button -->
            <button v-if="copyLink && !embed" title="Copy link" aria-label="Copy link" data-map-link-toggle
                    data-testid="copy-link-toolbar-btn" @click="emit('copy-link')">
                <i :class="COPY_LINK_ICON" />
            </button>
            <!-- A report of the measurements on this map (writers: a report is stored in the dataset) -->
            <button v-if="report" title="Report" aria-label="Report" data-testid="report-toolbar-btn" @click="emit('report')">
                <i :class="REPORT_ICON" />
            </button>
            <!-- The georasters of the dataset map as a saved view (writers); a map with none has nothing a view can open on -->
            <button v-if="saveView" :title="saveViewTitle" aria-label="Save as view" :aria-disabled="saveViewDisabled ? 'true' : undefined"
                    :class="{ disabled: saveViewDisabled }" data-testid="save-view-toolbar-btn" @click="!saveViewDisabled && emit('save-view')">
                <i :class="VIEWS_ICON" />
            </button>
            <!-- The map as a PNG: not on an embedded map or one narrower than `sm`, and not in split compare, which draws its own bands -->
            <button v-if="saveImage && !embed && !mapSize.narrow" :title="mapImageTitle" aria-label="Save map image"
                    :aria-disabled="splitMode ? 'true' : undefined" :aria-busy="imageBusy ? 'true' : undefined"
                    :class="{ disabled: splitMode }" data-testid="save-map-image-toolbar-btn" @click="!splitMode && !imageBusy && emit('save-image')">
                <i :class="imageBusy ? 'fa-solid fa-spinner fa-spin' : MAP_IMAGE_ICON" aria-hidden="true" />
            </button>
            <template v-if="analysisEntry">
                <button :title="analysisTitle('Raster Analysis')" aria-label="Raster Analysis"
                        data-testid="raster-analysis-toolbar-btn" @click="emit('analysis', 'rasterAnalysis')">
                    <i :class="RASTER_ANALYSIS_ICON" />
                </button>
                <button :title="analysisTitle('Stockpile Volume')" aria-label="Stockpile Volume"
                        data-testid="stockpile-toolbar-btn" @click="emit('analysis', 'stockpile')">
                    <i :class="STOCKPILE_ICON" />
                </button>
            </template>
        </div>
    </Teleport>
    <Teleport v-if="displayOptions || showCompare || timelineToggle" :to="zones.topCenter">
        <div class="ol-map-display-buttons ol-unselectable ol-control">
            <button v-if="displayOptions" title="Show direction and speed indicators" aria-label="Show direction and speed indicators"
                    :class="{ active: directionIndicators }" :aria-pressed="directionIndicators"
                    @click="emit('update:directionIndicators', !directionIndicators)">
                <i :class="DIRECTION_ICON" />
            </button>
            <button v-if="displayOptions" title="Show drone flight path" aria-label="Show drone flight path"
                    :class="{ active: flightPath }" :aria-pressed="flightPath" @click="emit('update:flightPath', !flightPath)">
                <i :class="FLIGHT_PATH_ICON" />
            </button>
            <!-- A view with more layers than the split takes keeps the button, off, with the reason in its title -->
            <button v-if="showCompare" :title="compareTitle" :aria-label="compareTitle" :aria-disabled="splitUnavailableReason ? 'true' : undefined"
                    :class="{ active: splitMode, disabled: !!splitUnavailableReason }" :aria-pressed="splitMode"
                    @click="onCompare">
                <i :class="COMPARE_ICON" />
            </button>
            <button v-if="timelineToggle" title="Timeline: show the layers one at a time, in the order of their dates" aria-label="Timeline"
                    :class="{ active: timelineOn }" :aria-pressed="timelineOn" data-testid="timeline-toolbar-btn" @click="emit('toggle-timeline')">
                <i :class="TIMELINE_ICON" />
            </button>
        </div>
    </Teleport>
</template>

<script setup>
/**
 * The dataset map's own buttons,
 * teleported into the map's toolbar zones (libs/map/controlZones):
 * - top right: Back and Copy link (single-file map; an embedded map has neither: it has no Hub
 *   to go back to and its address is the host page's; a map narrower than `sm` has no Back, its viewer bar does), Reset view, Fullscreen, Report (writers), Save as view (writers, dataset map), Save map image (not on an embedded map or one narrower than `sm`), Raster Analysis, Stockpile;
 * - top center: direction indicators and flight path (display options), compare: with two
 *   georasters or more it splits the map between them, with one (where `pickToCompare`) it asks
 *   for another to compare to, with more than the split takes it is off and says why; timeline (a view with two
 *   visible layers or more): shows the layers one at a time.
 */
import { computed, inject } from 'vue';
import { supportsFullScreen } from '@/libs/utils';
import { useFullscreen } from '@/composables/useFullscreen';
import {
    BACK_ICON, COMPARE_ICON, COPY_LINK_ICON, DIRECTION_ICON, FLIGHT_PATH_ICON, MAP_IMAGE_ICON, RASTER_ANALYSIS_ICON, REPORT_ICON, RESET_VIEW_ICON,
    STOCKPILE_ICON, TIMELINE_ICON, VIEWS_ICON
} from '@/libs/glyphs';

const props = defineProps({
    /** Zones from createControlZones */
    zones: { type: Object, required: true },
    showBack: { type: Boolean, default: false },
    /** The Copy link button (single-file map) */
    copyLink: { type: Boolean, default: false },
    /** The Report button: a report of the measurements on the map (offered to those who can write) */
    report: { type: Boolean, default: false },
    /** The Save as view button: the georasters of the dataset map as a saved view (offered to those who can write) */
    saveView: { type: Boolean, default: false },
    /** The map shows no georaster: Save as view says why it cannot save */
    saveViewDisabled: { type: Boolean, default: false },
    /** The Save map image button: the map as a PNG (the dataset map and the map viewer) */
    saveImage: { type: Boolean, default: false },
    /** A picture of the map is being made: the button shows it and takes no second click */
    imageBusy: { type: Boolean, default: false },
    /** Direction indicators and flight path (hidden on the single-file map) */
    displayOptions: { type: Boolean, default: true },
    /** The compare button, shown while the map has a georaster */
    splitToggle: { type: Boolean, default: true },
    /** An entry the analysis tools work on (the map has one to choose); null hides them */
    analysisEntry: { type: Object, default: null },
    /** The georasters on the map: the compare button needs one */
    rasterCount: { type: Number, default: 0 },
    directionIndicators: { type: Boolean, default: false },
    flightPath: { type: Boolean, default: false },
    splitMode: { type: Boolean, default: false },
    /** Two georasters or more: the button splits the map between them */
    canCompare: { type: Boolean, default: false },
    /**
     * With one georaster the button asks for another to compare to (the dataset map). Off, the
     * button is only the split toggle, from two georasters: a view adds layers in its layer panel
     */
    pickToCompare: { type: Boolean, default: true },
    /** Why the split is unavailable for the number of georasters (a view over the limit of the split): the button is off, with this as its title; '' otherwise */
    splitUnavailableReason: { type: String, default: '' },
    /** The timeline button: a view with two visible layers or more */
    timelineToggle: { type: Boolean, default: false },
    timelineOn: { type: Boolean, default: false }
});
const emit = defineEmits(['back', 'reset', 'fullscreen', 'copy-link', 'report', 'save-view', 'save-image', 'analysis', 'update:directionIndicators', 'update:flightPath', 'toggle-split', 'compare-to', 'toggle-timeline']);

const canFullscreen = supportsFullScreen();
// The button says what it does next: Fullscreen, then Exit fullscreen (Esc and the browser's controls leave it too)
const fullscreen = useFullscreen();
// Provided by the app: true on a map embedded in another page
const embed = inject('embed', false);
// The size class of the map (MapCore provides it): a map narrower than `sm` leaves its Back button out of the rail,
// which keeps 6 buttons with the Measure toggle; the bar of the viewer has the way back to the dataset
const mapSize = inject('mapSize', { narrow: false });
// No georaster: nothing to compare, no button. An embedded map only views what it was given:
// it splits the georasters it has, but does not pick another one to compare to.
const showCompare = computed(() => props.splitToggle && props.rasterCount > 0
    && (props.canCompare || !!props.splitUnavailableReason || (props.pickToCompare && !embed)));
const compareLabel = computed(() => (props.canCompare ? 'Compare georasters side by side' : 'Compare to another georaster'));
const compareTitle = computed(() => (props.splitUnavailableReason ? `Compare georasters side by side: ${props.splitUnavailableReason}` : compareLabel.value));
const onCompare = () => {
    if (props.splitUnavailableReason) return;
    emit(props.canCompare ? 'toggle-split' : 'compare-to');
};
// Split compare and the timeline draw every raster of their own, which the tools cannot work with: a tool turns it off and opens
const saveViewTitle = computed(() => (props.saveViewDisabled
    ? 'Save as view: the map shows no georaster. Open a file on the map to save a view of it.'
    : 'Save as view: keep these layers, the position and the basemap as a view of the dataset, to reuse in links and reports'));
// The picture draws the layers of the map; the bands of split compare are drawn over the map by the page, so it cannot show them
const mapImageTitle = computed(() => {
    if (props.splitMode) return 'Save map image: not available in split compare. Turn it off to save the map.';
    return props.imageBusy ? 'Saving the map image...' : 'Save map image: the map as it is on the screen, as a PNG';
});
const analysisTitle = name => {
    if (props.splitMode) return `${name} (turns off split compare)`;
    return props.timelineOn ? `${name} (turns off the timeline)` : name;
};
</script>

<style scoped>
/* A button that cannot act now keeps its tooltip, which says why: it is dimmed, not disabled */
.ol-map-buttons button.disabled,
.ol-map-display-buttons button.disabled {
    opacity: 0.5;
    cursor: not-allowed;
}
</style>
