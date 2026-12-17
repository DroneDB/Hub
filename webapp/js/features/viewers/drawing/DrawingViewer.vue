<template>
    <ViewerShell id="drawing" v-model:error="error" v-model:settings-open="settingsOpen" dark :loading="loading || working"
                 :load-error="loadError" :loading-text="loadingText" :ready="drawing.ready.value" :build="buildWait.notice.value"
                 settings-button="bottom-right" settings-title="Drawing settings" settings-id="drawing-settings"
                 nav-toolbar :gestures="GESTURES" @home="drawing.fit" @build="buildWait.build">
        <!-- The drawing surface takes the keyboard focus (Tab, or a press on it), so + - and the arrows belong to the drawing -->
        <div ref="container" class="drawing-canvas" :class="{ light: background === 'light' }" tabindex="0" role="application"
             aria-label="Drawing. Plus and minus zoom, the arrow keys pan." @pointerdown.capture="focusSurface" />
        <!-- The measurements, over the view: the pointer goes through it to the view -->
        <canvas ref="overlay" class="drawing-overlay" aria-hidden="true" />
        <DrawingLayerPanel v-if="drawing.ready.value" :layers="drawing.layers.value" @toggle="drawing.showLayer" />
        <!-- The tools, top left: the one measure toolbar of the viewers, with the snap toggle after its tools. They wait for the drawing -->
        <div v-if="drawing.ready.value" class="drawing-tools">
            <MeasureToolbar :active-kind="measure.kind.value" :kinds="MEASURE_KINDS" :count="measure.count.value" :metric="units.known"
                            :unavailable="units.degrees ? NO_LENGTH_TEXT : ''" :show-clear="!units.degrees" labelled
                            @measure="measure.start" @finish="measure.finish" @cancel="measure.cancel" @clear="measure.clear">
                <template #extra>
                    <button v-if="!units.degrees" type="button" :class="{ active: measure.snapEnabled.value }" :aria-pressed="measure.snapEnabled.value"
                            title="Snap to the end points, vertices and centres of the drawing" aria-label="Snap to points"
                            data-testid="drawing-snap" @click="measure.toggleSnap">
                        <i class="fa-solid fa-magnet" />
                        <span v-if="!compact" class="tool-label">Snap</span>
                    </button>
                </template>
            </MeasureToolbar>
        </div>
        <!-- What the last measurement says, for a screen reader (the numbers are painted on the canvas) -->
        <p class="drawing-measure-result" role="status" aria-live="polite" data-testid="drawing-measure-result">{{ measure.result.value }}</p>
        <div v-if="readout" class="drawing-readout" data-testid="drawing-cursor">
            <span>X {{ readout.x }}</span>
            <span>Y {{ readout.y }}</span>
            <span>{{ readout.units }}</span>
        </div>
        <DrawingAlternatives v-if="tooLarge || failed" :buttons="alternatives" :text="tooLarge ? TOO_LARGE_TEXT : ''" />
        <template #settings>
            <div class="drawing-setting">
                <span :id="backgroundLabelId">Background</span>
                <SelectButton v-model="background" :options="BACKGROUNDS" option-label="label" option-value="value"
                              :allow-empty="false" size="small" :aria-labelledby="backgroundLabelId" />
            </div>
            <div class="drawing-setting">
                <span>Export the view</span>
                <div class="drawing-export">
                    <Button label="Export PNG" icon="fa-solid fa-image" severity="secondary" size="small" :disabled="!drawing.ready.value || exporter.busy.value"
                            data-testid="drawing-export-png" @click="exporter.exportPng" />
                    <Button label="Export PDF" icon="fa-solid fa-file-pdf" severity="secondary" size="small" :disabled="!drawing.ready.value || exporter.busy.value"
                            data-testid="drawing-export-pdf" @click="exporter.exportPdf" />
                </div>
            </div>
        </template>
    </ViewerShell>
</template>

<script setup>
/**
 * DrawingViewer - the route of a drawing (.dxf, .dwg): reads the entry, checks the build when the drawing is a DWG (the
 * availability check: the build state is shown over the view with its Build / Rebuild, useViewerBuild, and the drawing
 * opens when the build ends), refuses a file over the size limit, downloads the DXF (the original, or the one the build
 * made of a DWG) and shows it with dxf-viewer, in a worker, on useDrawingViewer.
 *
 * A drawing that is too large, or that cannot be shown, says so and offers the other viewers of the file. The view has
 * the layer panel (top right), the cursor position (bottom right), and Home, fullscreen and help (bottom left, the
 * shell's toolbar); the settings hold the background and the exports. The measuring tools (top left, snapping to the
 * points of the drawing) paint over the view (useDrawingMeasure); Export PNG and Export PDF save the view as it is, with the
 * measurements (useDrawingExport). Enter finishes and Esc cancels a measurement; they never leave the page.
 */
import { computed, inject, onBeforeUnmount, onMounted, ref, useId } from 'vue';
import ddb from 'ddb';
import Button from 'primevue/button';
import SelectButton from 'primevue/selectbutton';
import ViewerShell from '@/components/ViewerShell.vue';
import MeasureToolbar from '@/components/MeasureToolbar.vue';
import DrawingLayerPanel from './DrawingLayerPanel.vue';
import DrawingAlternatives from './DrawingAlternatives.vue';
import { useDrawingViewer } from './useDrawingViewer';
import { useDrawingMeasure } from './useDrawingMeasure';
import { useDrawingExport } from './useDrawingExport';
import { useViewerEntry } from '@/composables/useViewerEntry';
import { useViewerBuild, isBuildWait } from '@/composables/useViewerBuild';
import { useChoicePreference } from '@/composables/usePreference';
import { useStackedLayout } from '@/composables/useStackedLayout';
import { PREF, prefOptions } from '@/libs/preferences';
import { isCadDrawing } from '@/libs/cadCrs';
import { formatNumber } from '@/libs/format';
import keyboard from '@/libs/keyboard';
import { isTypingTarget } from '@/libs/typingTarget';
import { inModalDialog } from '@/libs/views/modalFocus';
import { DrawingTooLargeError, isDrawingTooLarge } from '@/libs/drawing/drawingSize';
import { drawingSourceOf } from '@/libs/drawing/drawingSource';
import { downloadDrawing, drawingByteLength } from '@/libs/drawing/drawingDownload';
import { otherViewers } from '@/libs/drawing/drawingAlternatives';
import { failureMessage, phaseText, TOO_LARGE_TEXT } from '@/libs/drawing/drawingMessages';
import { NO_LENGTH_TEXT, unitsOf } from '@/libs/drawing/drawingUnits';
import { KIND } from '@/libs/drawing/drawingMeasure';

defineOptions({ name: 'DrawingViewer' });

// What the navigation does (the help of the toolbar of ViewerShell, which adds Home)
const GESTURES = [
    { input: 'Drag', action: 'Pan' },
    { input: 'Wheel or pinch', action: 'Zoom' },
    { input: '+ and -', action: 'Zoom in and out' },
    { input: 'Arrow keys', action: 'Pan' }
];
// SelectButton takes a mutable list
const BACKGROUNDS = [...prefOptions(PREF.DRAWING_BACKGROUND, { dark: 'Dark', light: 'Light' })];
// The tools of the measure toolbar
const MEASURE_KINDS = [KIND.DISTANCE, KIND.AREA];
// A drawing is a vector entry (the type lists of ViewerEntry are typed as text, the entry types are numbers)
const DRAWING_TYPES = /** @type {any[]} */ ([ddb.entry.type.VECTOR]);

const { entry, dataset, permissions, loading, error, loadError, entryLoaded } = useViewerEntry({
    types: DRAWING_TYPES, accepts: isCadDrawing, typeLabel: 'a drawing', title: 'Drawing'
});
const embed = inject('embed', false);
const background = useChoicePreference(PREF.DRAWING_BACKGROUND);
const container = ref(null);
const overlay = ref(null);
const compact = useStackedLayout();
const settingsOpen = ref(false);
const backgroundLabelId = useId();

const drawing = useDrawingViewer({
    container,
    background: () => background.value,
    // The snapping reads the points of the parsed drawing
    retainParsedDxf: true,
    onContextLost: message => { error.value = message; },
    onContextRestored: () => { error.value = ''; }
});
// The units of the coordinates, for the readout, the measurements and what the exports paint of them
const units = computed(() => unitsOf(entry.value));
const measure = useDrawingMeasure({ drawing, overlay, units: () => units.value.name });
const exporter = useDrawingExport({ drawing, measure, path: () => entry.value?.path ?? '', onError: message => { error.value = message; } });
const buildWait = useViewerBuild({ dataset, path: () => entry.value?.path, permissions, reload: reloadAfterBuild });

// The drawing is being checked, downloaded and read
const working = ref(false);
const tooLarge = ref(false);
const failed = ref(false);
let gone = false;
const abort = new AbortController();

const loadingText = computed(() => phaseText(drawing.phase.value?.phase ?? null, drawing.phase.value?.done, drawing.phase.value?.total));
const alternatives = computed(() => (dataset.value && entry.value ? otherViewers(dataset.value, entry.value, { viewerOnly: !!embed }) : []));

const readout = computed(() => {
    const at = drawing.cursor.value;
    if (!at) return null;
    // A coordinate has no group separators; the digits follow the zoom, so a pixel of the cursor is a step of the number
    const number = value => formatNumber(value, at.digits, { trim: true, grouping: false });
    return { x: number(at.x), y: number(at.y), units: units.value.name };
});

/** The file as the registry serves it: with the session of the page. */
const fetchRaw = (url, init) => dataset.value.registry.fetchRaw(url, init);

async function load() {
    working.value = true;
    tooLarge.value = false;
    failed.value = false;
    error.value = '';
    // Measurements are of the drawing that was shown: a drawing loaded again (after its build) starts without them
    measure.clear();
    try {
        const { default: FileAvailabilityChecker } = await import(/* webpackChunkName: "buildcheck" */ '@/libs/build/fileAvailabilityChecker');
        const availability = await FileAvailabilityChecker.check(dataset.value, entry.value, 'drawing', { current: true });
        if (gone) return;
        if (!availability.available) {
            // A DWG whose build is running, on hold or failed: the shell says so, the drawing opens when the build ends
            if (isBuildWait(availability)) buildWait.setAvailability(availability);
            else error.value = availability.message || `${entry.value.path} is not available in the drawing viewer.`;
            return;
        }
        buildWait.setAvailability(null);

        const source = drawingSourceOf(dataset.value, entry.value);
        const byteLength = await drawingByteLength(source, fetchRaw, abort.signal);
        if (gone) return;
        if (isDrawingTooLarge(byteLength)) {
            tooLarge.value = true;
            return;
        }
        if (!drawing.viewer.value) drawing.create();
        drawing.setPhase('download');
        const { blob } = await downloadDrawing(fetchRaw, source.url, {
            signal: abort.signal,
            onProgress: (done, total) => drawing.setPhase('download', done, total)
        });
        if (gone) return;
        await drawing.load(blob);
    } catch (e) {
        if (gone || /** @type {any} */ (e)?.name === 'AbortError') return;
        // A file whose length nobody said turned out to be above the limit: the same answer as a known size
        if (e instanceof DrawingTooLargeError) {
            tooLarge.value = true;
            return;
        }
        error.value = failureMessage(ddb.pathutils.basename(entry.value.path), e);
        failed.value = true;
    } finally {
        working.value = false;
    }
    // The loading row has gone and the canvas has its final size: the first view fits to it
    if (drawing.ready.value) await drawing.fitWhenSettled();
}

// The build ended: the file as listed now, and the drawing opens
async function reloadAfterBuild() {
    try {
        entry.value = await dataset.value.listOne(entry.value.path);
        await load();
    } catch (e) {
        error.value = e.message;
    }
}

/**
 * A press on the drawing takes the focus from the panel control that had it (a layer checkbox clicked before): the canvas
 * is not focusable, so the browser would leave the focus on that control and the keys would stay with it.
 */
function focusSurface() {
    container.value?.focus({ preventScroll: true });
}

/** The keys of the view (+ - and the arrows) are the drawing's when the focus is on it or on no control (the page body) */
function viewKeysFree(target) {
    return target === document.body || target === document.documentElement
        || (target instanceof Node && !!container.value?.contains(target));
}

// + and - zoom, the arrows pan, Esc and Enter end a measurement, unless a field or a dialog has the keys
function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || isTypingTarget(e.target) || inModalDialog(e.target)) return;
    // Esc and Enter belong to the measurement under way, also when a button of the toolbar has the focus; the keys of the
    // view only when a control of a panel (the settings, the toolbar, the layers) does not have the focus
    if (measure.onKey(e) || (viewKeysFree(e.target) && drawing.moveByKey(e.key))) e.preventDefault();
}

onMounted(async () => {
    keyboard.onKeyDown(onKey);
    if (await entryLoaded) await load();
});

onBeforeUnmount(() => {
    gone = true;
    keyboard.offKeyDown(onKey);
    // The download in flight stops; the viewer (and with it the worker and the WebGL context) goes with the scope
    abort.abort();
    drawing.dispose();
});
</script>

<style scoped>
.drawing-canvas {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--ddb-viewer-canvas-bg);
}

/* The Hub's ring, inside the view (the shell clips it outside) */
.drawing-canvas:focus-visible {
    outline: var(--ddb-focus-ring-width) solid var(--ddb-focus-ring-color);
    outline-offset: calc(-1 * var(--ddb-focus-ring-width));
}

.drawing-canvas.light {
    background: var(--ddb-paper);
}

/* Over the view, under the tools and panels; it never takes the pointer */
.drawing-overlay {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    z-index: 50;
    pointer-events: none;
}

/* Top left, as far as the layers button of the top right allows */
.drawing-tools {
    position: absolute;
    top: var(--ddb-spacing-md);
    left: var(--ddb-spacing-md);
    z-index: 100;
    max-width: calc(100% - 2 * var(--ddb-spacing-md) - 5rem);
}

.drawing-measure-result {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
}

/* Left of the settings button, which has the corner */
.drawing-readout {
    position: absolute;
    bottom: var(--ddb-spacing-md);
    right: calc(var(--ddb-spacing-md) + 2.25rem + 0.5rem);
    z-index: 100;
    display: flex;
    gap: 0.75rem;
    padding: 0.35rem 0.6rem;
    border: var(--ddb-border-width) solid rgba(var(--ddb-glass-rgb), 0.25);
    border-radius: var(--ddb-border-radius, 4px);
    background: var(--ddb-overlay-bg);
    color: var(--ddb-text-on-dark);
    font-variant-numeric: tabular-nums;
    pointer-events: none;
}

.drawing-setting {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
}

.drawing-export {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
}
</style>
