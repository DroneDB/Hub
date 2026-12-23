<template>
    <!-- The shell has the title while the map loads or fails; then the map draws it, so it is there in full screen too -->
    <ViewerShell v-model:error="error" class="map-viewer" :loading="loading || preparing" :load-error="loadError"
                 :name="name || null" :title-place="mapShown ? 'viewer' : 'overlay'">
        <div v-if="mapShown" class="viewer-layout">
            <div class="viewer-map-area">
                <MapCore ref="mapCore" :files="layers.files.value" :view="state" :view-info="viewInfo" :changed-paths="layers.changedPaths.value" :saved-layers="savedLayers" :dataset="dataset"
                         standalone :can-write="canWrite" :can-delete="canDelete"
                         can-add-layers :add-layer-disabled="layers.atLimit.value" :add-layer-title="layers.addTitle.value"
                         :link-target="linkTarget" :share-note="shareNote" :can-save="canWrite && !embed" :saving="busy" :focus-item="itemOnLoad"
                         @update:view="onMapUpdate" @add-layer="layers.add"
                         @remove-layer="layers.remove" @repick="layers.repick" @save="save" @save-as-new="saveAsNew" @vue:mounted="pickOnMount" />
            </div>
        </div>
        <DialogHost :dialogs="dialogs" />
    </ViewerShell>
</template>

<script setup>
/**
 * MapViewerPage - one view on the map viewer: a saved view (/r/:org/:ds/views/:uid) or a new
 * view of a file (/r/:org/:ds/view/:encodedPath/map). useSavedView owns the working state and
 * its saving, useViewLayers the layers; MapCore shows the state and reports what the user
 * changes in it. The page loads once, for the identity of the route it was made for (see
 * MapViewer, which makes another one for another identity).
 */
import { inject, ref, shallowRef, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ViewerShell from '@/components/ViewerShell.vue';
import DialogHost from '@/components/DialogHost.vue';
import { setTitle } from '@/libs/utils';
import { useDialogs } from '@/composables/useDialogs';
import { useSavedView } from '@/composables/useSavedView';
import { useViewLayers } from '@/composables/useViewLayers';
import { can } from '@/libs/datasetPermissions';
import { notify } from '@/libs/notify';
import { notOnTheMap, tellNotOnTheMap } from '@/libs/map/notOnTheMap';
import { viewerUrl } from '@/libs/views/viewLinks';
import MapCore from './MapCore.vue';

const emit = defineEmits(['identity']);

const dialogs = useDialogs();
const router = useRouter();
// Provided by the app: true on a view embedded in another page (Viewer only)
const embed = inject('embed', false);
const route = useRoute();
const mapCore = ref(null);

// The view needs the hashes of the layers to save, the layers need the view: one is set after the other exists
const hashOf = shallowRef(null);
const {
    dataset, loading, error, loadError, permissions, state, setState, saved, dirty, shareNote, name, pageTitle, identity,
    baseEntry, busy, pickOnLoad, itemOnLoad, linkTarget, save, saveAsNew
} = useSavedView({
    route, router, dialogs, embed, hashOf,
    // The measurements on the map leave with the view: one question for the page when it is left
    measurements: {
        isDirty: () => !!mapCore.value?.hasUnsavedMeasurements,
        save: () => mapCore.value.saveMeasurements()
    }
});
// The view and its measurements are saved by whoever may edit; the saved measurements are deleted by whoever may delete
const canWrite = computed(() => can('entry.edit', permissions.value));
const canDelete = computed(() => can('entry.delete', permissions.value));
// A layer added where the map is not looking is told, with the way there
const layers = useViewLayers({
    dataset, state, setState, baseEntry, savedData: () => saved.value?.data ?? null, dialogs, embed,
    onAdded: path => mapCore.value?.announceAddedLayer?.(path)
});
hashOf.value = layers.hashOf;

// The page moves to another route of its own view (a save, another base file): the parent must
// not take that for a different page. Sync, so it is known before the route changes.
watch(identity, id => emit('identity', id), { immediate: true, flush: 'sync' });

// A point cloud with no place on the Earth opened at its address: the map draws nothing, so it says so, as Open Map of the
// dataset page does, with the 3D viewer that shows the cloud (once per file)
let toldOffMap = '';
watch(baseEntry, entry => {
    if (!notOnTheMap(entry) || toldOffMap === entry.path) return;
    toldOffMap = entry.path;
    const { org, ds } = route.params;
    tellNotOnTheMap(notify, entry, () => router.push(viewerUrl({ baseUrl: '', org: String(org), ds: String(ds), path: entry.path, view: 'pointcloud' })));
}, { immediate: true });

// The map is built once, with every layer: a layer added later does not take it down while it resolves
const shown = ref(false);
watch(() => !!state.value && !layers.pending.value, ready => { if (ready) shown.value = true; }, { immediate: true });
const preparing = computed(() => !!state.value && !shown.value);
// A page that failed to load keeps the shell's title and way back: no map, so no second one
const mapShown = computed(() => shown.value && !loadError.value);

// The title is the view's name; the router sets the route's own on a change of path, so it is set
// again after every route change. A page that failed to load keeps the route's title.
watch([pageTitle, () => route.fullPath], () => { if (pageTitle.value) setTitle(pageTitle.value); }, { immediate: true });

/**
 * The state the map reports goes to the browser history entry, which can only hold plain data
 * (the map's own state holds reactive objects).
 * @param {object} next
 */
const onMapUpdate = next => setState(JSON.parse(JSON.stringify(next)));

// The view on show, for a report made from the map: its saved view as it is, or its state saved as a new view. The saved
// data tells whether the map still shows the stop of its timeline that the view keeps
const viewInfo = computed(() => ({ uid: saved.value?.uid ?? '', name: name.value, dirty: !!dirty.value, data: saved.value?.data ?? null }));

// The layers of the saved view: the map keeps the style it records for them, none included. A base that is drawn as a raster
// and is no layer (a GeoImage) has its style in the base: it is one of them too
const savedLayers = computed(() => {
    if (!saved.value) return [];
    const { base, layers } = saved.value.data;
    const paths = layers.map(l => l.path);
    return paths.includes(base.path) ? paths : [...paths, base.path];
});

// "Compare to": the picker opens once, as soon as the map shows
function pickOnMount() {
    if (!pickOnLoad.value) return;
    pickOnLoad.value = false;
    layers.pickFirst();
}
</script>

<style scoped>
.viewer-layout {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
}

.viewer-map-area {
    flex: 1;
    min-height: 0;
    position: relative;
}
</style>
