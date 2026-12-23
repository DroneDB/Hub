<template>
    <ViewerShell id="unified-viewer" v-model:error="error" v-model:settings-open="showSettings" :name="entry?.label" title-place="overlay" dark :loading="loading" :load-error="loadError"
                 :ready="ready" settings-button="bottom-right" settings-title="Display settings" settings-id="unified-settings"
                 nav-toolbar :gestures="gestures" :build="buildNotice" @home="goHome" @build="startBuild">
        <DialogHost :dialogs="dialogs" />

        <template #loading>
            <LoadingSpinner :label="loadingText" />
            <LoadProgress :progress="progress" />
        </template>

        <div ref="viewEl" class="giro3d-view" />

        <!-- Beside the title (top left): the one MeasureToolbar of the 3D, splat and point-cloud viewers, and the badge -->
        <template #tools>
            <MeasureToolbar v-if="ready" :kinds="MEASURE_KINDS" :active-kind="activeTool" :count="measureCount"
                            @measure="measure" @clear="clearMeasurements" @finish="finishMeasure" @cancel="cancelMeasure">
                <template #extra>
                    <div v-if="canSave || savedActions.length" class="tool-group" role="group" aria-label="Saved measurements" data-testid="measure-saved">
                        <button v-if="canSave" type="button" class="primary" :disabled="savingMeasurements || !!saveRefusal" :title="saveRefusal || 'Save the measurements in the dataset'"
                                aria-label="Save measurements" data-testid="measure-save" @click="saveMeasurements">
                            <i class="fa-solid fa-floppy-disk" />
                            <span v-if="!compact" class="tool-label">Save</span>
                        </button>
                        <OverlayMenu v-if="savedActions.length" label="More measurement actions" :items="savedActions" @select="onSavedAction" />
                    </div>
                </template>
            </MeasureToolbar>
            <div v-if="ready && (isLocalPointCloud || isLocalDrawing)" class="local-coords-badge"
                 :title="isLocalDrawing ? 'This drawing has no coordinate system: it is shown in its own coordinates, without a map. Add a .prj file with the same name to place it on the map.' : ''">
                <i class="fa-solid fa-unlock" /> Local coordinates<span v-if="isLocalDrawing && localUnits">&nbsp;({{ localUnits }})</span>
            </div>
        </template>

        <!-- Layer panel (top-right) -->
        <div v-if="ready && layers.length" class="layer-panel">
            <div class="layer-panel-title">Layers</div>
            <label v-for="l in layers" :key="l.id" class="layer-row">
                <input type="checkbox" :checked="l.visible" @change="toggleLayer(l)">
                <i :class="l.icon" /> <span>{{ l.name }}</span>
            </label>
        </div>

        <DeleteSavedMeasurementsDialog v-if="deleteDialogOpen" @close="onDeleteDialogClose" />
        <DeleteSavedMeasurementsDialog v-if="deleteUnplacedDialogOpen" :unplaced="unplacedCount" @close="onDeleteUnplacedDialogClose" />

        <template #settings>
            <RangeSetting v-model="settings.ambientIntensity" label="Ambient" :max="5" />
            <RangeSetting v-model="settings.directionalIntensity" label="Directional" :max="5" />
            <RangeSetting v-model="settings.hemisphereIntensity" label="Sky / ground fill" :max="5" />
            <Button label="Reset" text @click="resetSettings" />
            <Button label="Close" severity="secondary" text @click="showSettings = false" />
        </template>
    </ViewerShell>
</template>

<script setup>
/**
 * UnifiedViewer - one Giro3D scene for every DroneDB build artifact: OGC 3D Tiles (models,
 * .3tz archives, on a globe when georeferenced), COPC point clouds, georasters (server XYZ
 * tiles) and vectors (MVT, or local CAD drawings), over an OSM basemap, with point /
 * distance / area measurements (the gesture rule: click adds a point; double click, Enter or right click ends it; Escape cancels). Opt-in ("Open in 3D Viewer"); the default viewers of each
 * type are unchanged. The scene, the loaders and the measure tool are modules next
 * to this view.
 *
 * The measurements of a model, of a 3D Tiles set and of the complete model of a model in blocks are saved and loaded
 * (useModelMeasurements): Save, Delete saved and the
 * question before leaving with unsaved ones are the point-cloud viewer's. The other types keep theirs for the session.
 */
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import LoadProgress from '@/components/LoadProgress.vue';
import { ref, reactive, toRefs, computed, watch, inject, onMounted, onBeforeUnmount } from 'vue';
import { notGeneratedAlternative } from '@/libs/views/viewLinks';
import Button from 'primevue/button';
import ViewerShell from '@/components/ViewerShell.vue';
import RangeSetting from '@/components/RangeSetting.vue';
import MeasureToolbar from '@/components/MeasureToolbar.vue';
import OverlayMenu from '@/components/OverlayMenu.vue';
import DialogHost from '@/components/DialogHost.vue';
import DeleteSavedMeasurementsDialog from '@/components/measurements/DeleteSavedMeasurementsDialog.vue';
import { useViewerEntry } from '@/composables/useViewerEntry';
import { useViewerBuild, isBuildWait } from '@/composables/useViewerBuild';
import { useViewerSettings } from '@/composables/useViewerSettings';
import { useChoicePreference, usePreference } from '@/composables/usePreference';
import { useNotify } from '@/composables/useNotify';
import { useDialogs } from '@/composables/useDialogs';
import { useLeaveGuard } from '@/composables/useLeaveGuard';
import { useModelMeasurements } from '@/composables/useModelMeasurements';
import { useStackedLayout } from '@/composables/useStackedLayout';
import { can } from '@/libs/datasetPermissions';
import { savedMeasurementActions } from '@/libs/map/savedMeasurementActions';
import ddb from 'ddb';
import { PREF, PREF_DEFAULTS } from '@/libs/preferences';
import { loadGiro3dLibs } from './giro3dLibs';
import { UnifiedScene } from './unifiedScene';
import { LOADERS, viewableEntry } from './loaders';
import { MeasureTool } from './measureTool';
import { navGestures, showNavHintOnce } from './navKeys';

defineOptions({ name: 'UnifiedViewer' });

// Type checks are the viewer's own (several types; .3tz indexed as generic). The blocks of a model can be in the dataset root
const { entry, dataset, permissions, loading, error, loadError, entryLoaded } = useViewerEntry({ title: '3D Viewer', acceptsRoot: true });
// A file that is not built (yet) shows its build state with Build / Rebuild, and opens when the build ends
// A model whose 3D Tiles could not be generated is offered in the model viewer, which shows its bm3d output; from an
// embedded viewer (Viewer only) the model viewer opens as Viewer only too
const embed = inject('embed', false);
const { notice: buildNotice, setAvailability, build: startBuild } = useViewerBuild({
    dataset, path: () => entry.value?.path, permissions, reload: reloadAfterBuild,
    alternative: () => notGeneratedAlternative(dataset.value, entry.value, { viewerOnly: !!embed })
});
const { settings, resetSettings } = useViewerSettings(PREF.UNIFIED_VIEWER, PREF_DEFAULTS[PREF.UNIFIED_VIEWER]);
const notify = useNotify();

// Saving the measurements edits their file; deleting the saved ones deletes an entry
const canWrite = computed(() => can('entry.edit', permissions.value));
const canDelete = computed(() => can('entry.delete', permissions.value));
const dialogs = useDialogs();
const measurements = useModelMeasurements({ entry, dataset, canWrite, error });
const {
    attached: savesMeasurements, hasMeasurements, hasSavedMeasurements, savingMeasurements, deleteDialogOpen, isDirty, saveRefusal,
    save: saveMeasurements, requestDelete, onDeleteDialogClose,
    unplacedCount, deleteUnplacedDialogOpen, requestDeleteUnplaced, onDeleteUnplacedDialogClose
} = measurements;
// Save makes the file the same as the view (also with nothing left in it); deleting what was saved is seldom wanted and cannot be
// undone, so it is not a button: it is in the menu beside Save
const canSave = computed(() => savesMeasurements.value && (hasMeasurements.value || hasSavedMeasurements.value) && canWrite.value);
const canDeleteSaved = computed(() => savesMeasurements.value && hasSavedMeasurements.value && canDelete.value);
// Save and Delete saved are both off while either writes the file: one at a time (useModelMeasurements). Save is also off,
// its tooltip saying why, while a save would be refused (saveRefusal: the model is not placed or the file not read yet,
// or saved measurements cannot be placed); the deletes of the menu stay, as they are how those go (alone, or with all the saved ones)
const savedActions = computed(() => savedMeasurementActions({
    unplaced: unplacedCount.value > 0 && canWrite.value, saved: canDeleteSaved.value, busy: savingMeasurements.value
}));
const onSavedAction = key => (key === 'delete-unplaced' ? requestDeleteUnplaced() : requestDelete());
// On a phone (below sm) Save is its icon, as the tools beside it
const compact = useStackedLayout();
// Leaving with measurements that are not in the file asks first
useLeaveGuard({ isDirty, save: saveMeasurements, dialogs, message: 'You have unsaved measurements. Save them before you leave?' });

// What the scene reports (reactive); the Giro3D objects themselves never are
const view = reactive({
    loadingText: 'Loading 3D viewer...',
    // 0..1 while data streams in; null hides the bar
    progress: null,
    layers: [],
    activeTool: null,
    // A point cloud without CRS / a drawing without coordinate system: own coordinates, no map
    isLocalPointCloud: false,
    isLocalDrawing: false,
    localUnits: ''
});
const { loadingText, progress, layers, activeTool, isLocalPointCloud, isLocalDrawing, localUnits } = toRefs(view);
const ready = ref(false);
const measureCount = ref(0);
const showSettings = ref(false);
const viewEl = ref(null);
let scene = null;
let measureTool = null;

watch(settings, () => { if (scene) scene.updateLighting(); }, { deep: true });
// The labels of the measurements follow the units preference (changed in another view or tab)
const measureUnit = usePreference(PREF.MEASURE_UNIT, PREF_DEFAULTS[PREF.MEASURE_UNIT]);
watch(measureUnit, () => { if (measureTool) measureTool.relabel(); });

// What the navigation does (the help of the toolbar of ViewerShell, which also takes Home, H and 0)
const leftDrag = useChoicePreference(PREF.VIEWER_LEFT_DRAG);
const gestures = computed(() => navGestures(leftDrag.value));
watch(leftDrag, value => scene?.setLeftDrag(value));
// The hint that points to the keys and to that help is shown once on this device
const navHintSeen = usePreference(PREF.UNIFIED_NAV_HINT, false);

// The entries whose measurements are saved: a model, a 3D Tiles set and the folder of a model in blocks (its complete
// model, saved in the folder's measurements.geojson); the other types keep theirs for the session
const SAVED_MEASUREMENT_TYPES = new Set([ddb.entry.type.MODEL, ddb.entry.type.TILES3D, ddb.entry.type.DIRECTORY]);

// The shapes of the 3D viewer: a height is the splat viewer's
const MEASURE_KINDS = ['point', 'distance', 'area'];
// Drawing a shape again while it is drawn ends it
const measure = kind => {
    if (!measureTool) return;
    if (measureTool.activeKind === kind) measureTool.cancel();
    else measureTool.measure(kind);
};
const finishMeasure = () => measureTool && measureTool.finish();
const cancelMeasure = () => measureTool && measureTool.cancel();
const clearMeasurements = () => measureTool && measureTool.clear();
const goHome = () => scene && scene.goHome();
const toggleLayer = layer => scene && scene.toggleLayer(layer);

// Set when the component goes away: what is still loading then is not built for a viewer that is gone
let unmounted = false;

function dispose() {
    ready.value = false;
    measurements.detach();
    if (measureTool) measureTool.dispose();
    if (scene) scene.dispose();
    measureTool = scene = null;
}

async function load() {
    loading.value = true;
    try {
        const viewable = viewableEntry(entry.value);
        // The build artifact must exist (3D Tiles, COPC, COG, MVT/FGB): a clear message, not an
        // empty scene (the dataset page checks before opening; a direct URL comes here)
        // A folder (the blocks of a model) has no build: its loader says which blocks are not built yet
        const { default: FileAvailabilityChecker } = await import(/* webpackChunkName: "buildcheck" */ '@/libs/build/fileAvailabilityChecker');
        const availability = ddb.entry.isDirectory(viewable)
            ? { available: true }
            : await FileAvailabilityChecker.check(dataset.value, viewable, 'unified', { current: true });
        if (unmounted) return;
        if (!availability.available) {
            // Its build is running, on hold, failed or missing: the shell says so, the viewer opens when the build ends
            if (isBuildWait(availability)) {
                setAvailability(availability);
                return;
            }
            throw new Error(availability.message || `${viewable.path} is not available in the 3D viewer.`);
        }
        setAvailability(null);

        const libs = await loadGiro3dLibs();
        if (unmounted) return;
        scene = new UnifiedScene(libs, viewEl.value, { settings, view, notify, leftDrag: leftDrag.value });
        measureTool = new MeasureTool(scene, count => {
            measureCount.value = count;
            measurements.onCount(count);
        });
        // The saved measurements are read once the model is placed (grounded on the globe, upright in a flat scene)
        if (SAVED_MEASUREMENT_TYPES.has(viewable.type)) measurements.attach(scene, measureTool);
        await LOADERS[viewable.type](scene, viewable, dataset.value);
        // The scene went with the component while its data loaded
        if (unmounted) return;
        ready.value = true;
        showNavHintOnce(notify, navHintSeen, leftDrag.value);
    } catch (e) {
        // A loader can fail after the instance exists (an empty tileset): no render loop left behind
        dispose();
        if (!unmounted) error.value = e.message;
    } finally {
        loading.value = false;
        view.progress = null;
    }
}

// The build ended: the file as listed now, and the viewer opens it
async function reloadAfterBuild() {
    try {
        entry.value = await dataset.value.listOne(entry.value.path);
        await load();
    } catch (e) {
        error.value = e.message;
    }
}

onMounted(async () => {
    if (await entryLoaded) await load();
});

onBeforeUnmount(() => {
    unmounted = true;
    dispose();
});
</script>

<style scoped lang="scss" src="./UnifiedViewer.scss"></style>
