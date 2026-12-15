<template>
    <ViewerShell id="drawing" v-model:error="error" v-model:settings-open="settingsOpen" dark :loading="loading || working"
                 :load-error="loadError" :loading-text="loadingText" :ready="drawing.ready.value" :build="buildWait.notice.value"
                 settings-button="bottom-right" settings-title="Drawing settings" settings-id="drawing-settings"
                 nav-toolbar :gestures="GESTURES" @home="drawing.fit" @build="buildWait.build">
        <div ref="container" class="drawing-canvas" :class="{ light: background === 'light' }" />
        <DrawingLayerPanel v-if="drawing.ready.value" :layers="drawing.layers.value" @toggle="drawing.showLayer" />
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
 * shell's toolbar); the settings hold the background. Tools that work on the drawing (measuring, export) add their
 * buttons to the shell's `nav` slot and their entries to its `settings` slot, and read the viewer from `drawing.viewer`.
 */
import { computed, inject, onBeforeUnmount, onMounted, ref, useId } from 'vue';
import ddb from 'ddb';
import SelectButton from 'primevue/selectbutton';
import ViewerShell from '@/components/ViewerShell.vue';
import DrawingLayerPanel from './DrawingLayerPanel.vue';
import DrawingAlternatives from './DrawingAlternatives.vue';
import { useDrawingViewer } from './useDrawingViewer';
import { useViewerEntry } from '@/composables/useViewerEntry';
import { useViewerBuild, isBuildWait } from '@/composables/useViewerBuild';
import { useChoicePreference } from '@/composables/usePreference';
import { PREF, prefOptions } from '@/libs/preferences';
import { isCadDrawing } from '@/libs/cadCrs';
import { formatNumber } from '@/libs/format';
import keyboard from '@/libs/keyboard';
import { isTypingTarget } from '@/libs/typingTarget';
import { inModalDialog } from '@/libs/views/modalFocus';
import { isDrawingTooLarge } from '@/libs/drawing/drawingSize';
import { drawingSourceOf } from '@/libs/drawing/drawingSource';
import { downloadDrawing, drawingByteLength } from '@/libs/drawing/drawingDownload';
import { otherViewers } from '@/libs/drawing/drawingAlternatives';
import { failureMessage, phaseText, TOO_LARGE_TEXT } from '@/libs/drawing/drawingMessages';
import { unitsOf } from '@/libs/drawing/drawingView';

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
// A drawing is a vector entry (the type lists of ViewerEntry are typed as text, the entry types are numbers)
const DRAWING_TYPES = /** @type {any[]} */ ([ddb.entry.type.VECTOR]);

const { entry, dataset, permissions, loading, error, loadError, entryLoaded } = useViewerEntry({
    types: DRAWING_TYPES, accepts: isCadDrawing, typeLabel: 'a drawing', title: 'Drawing'
});
const embed = inject('embed', false);
const background = useChoicePreference(PREF.DRAWING_BACKGROUND);
const container = ref(null);
const settingsOpen = ref(false);
const backgroundLabelId = useId();

const drawing = useDrawingViewer({
    container,
    background: () => background.value,
    onContextLost: message => { error.value = message; },
    onContextRestored: () => { error.value = ''; }
});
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
    return { x: number(at.x), y: number(at.y), units: unitsOf(entry.value) };
});

/** The file as the registry serves it: with the session of the page. */
const fetchRaw = (url, init) => dataset.value.registry.fetchRaw(url, init);

async function load() {
    working.value = true;
    tooLarge.value = false;
    failed.value = false;
    error.value = '';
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
        error.value = failureMessage(ddb.pathutils.basename(entry.value.path), e);
        failed.value = true;
    } finally {
        working.value = false;
    }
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

// + and - zoom and the arrows pan, unless a field or a dialog has the keys
function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || isTypingTarget(e.target) || inModalDialog(e.target)) return;
    if (drawing.moveByKey(e.key)) e.preventDefault();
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

.drawing-canvas.light {
    background: var(--ddb-paper);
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
</style>
