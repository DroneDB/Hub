<template>
    <component :is="viewer" v-if="viewer" :entry="entry" :dataset="dataset" :notice="blockNotice" />
    <ViewerShell v-else v-model:error="error" title-place="overlay" dark :loading="loading || checking" :load-error="loadError" loading-text="Loading model..."
                 :build="buildNotice" @build="startBuild" />
</template>

<script setup>
/**
 * ModelViewer - the route of a 3D model: reads the entry, checks that its build made the model (the
 * availability check: a build that runs, failed, is on hold or never ran is shown over the view with
 * its Build / Rebuild, useViewerBuild, and the model opens when the build ends), then opens the
 * viewer for the format its build made the model in. libddb lists the legacy Nexus model only while
 * the bm3d one is missing, so an entry that lists no Nexus model opens in the bm3d viewer. Each
 * viewer is a chunk of its own, so a bm3d model does not download the Nexus viewer, nor the other
 * way round; the shell of this page, with the way back, stays until that chunk is there, and says so
 * when it does not load.
 */
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import ddb from 'ddb';
import ViewerShell from '@/components/ViewerShell.vue';
import { useViewerEntry } from '@/composables/useViewerEntry';
import { useViewerBuild, isBuildWait } from '@/composables/useViewerBuild';
import { usesLegacyNexus } from './modelFormat';
import { useBlockNotice } from '@/composables/useBlockNotice';

defineOptions({ name: 'ModelViewer' });

const loadBm3dViewer = () => import(/* webpackChunkName: "model-bm3d" */ './Bm3dViewer.vue');
const loadLegacyNexusViewer = () => import(/* webpackChunkName: "model-legacy" */ './LegacyNexusViewer.vue');

const { entry, dataset, permissions, loading, error, loadError, entryLoaded } = useViewerEntry({
    types: [ddb.entry.type.MODEL], typeLabel: 'a 3D model', title: 'Model'
});
const { notice: buildNotice, setAvailability, build: startBuild } = useViewerBuild({
    dataset, path: () => entry.value?.path, permissions, reload: reloadAfterBuild
});

// A block of a model exported in blocks says so, and opens the whole model
const { notice: blockNotice } = useBlockNotice({ dataset, entry });

// The viewer that shows the model, once the model is there and the viewer has loaded
/** @type {import('vue').ShallowRef<import('vue').Component | null>} */
const viewer = shallowRef(null);
const checking = ref(false);
let unmounted = false;

/** Opens the viewer for the format of the model. */
async function openViewer() {
    const load = usesLegacyNexus(entry.value) ? loadLegacyNexusViewer : loadBm3dViewer;
    try {
        viewer.value = (await load()).default;
    } catch (e) {
        console.error('Cannot load the model viewer:', e);
        throw new Error('The model viewer could not be loaded. Check the connection and reload the page.', { cause: e });
    }
}

/** Whether the build of the entry made its model; else the shell shows the build state, or the error of the check. */
async function check() {
    checking.value = true;
    try {
        const { default: FileAvailabilityChecker } = await import(/* webpackChunkName: "buildcheck" */ '@/libs/build/fileAvailabilityChecker');
        const availability = await FileAvailabilityChecker.check(dataset.value, entry.value, 'model', { current: true });
        if (unmounted) return;
        if (availability.available) {
            setAvailability(null);
            await openViewer();
        } else if (isBuildWait(availability)) {
            setAvailability(availability);
        } else {
            error.value = availability.message || `${entry.value.path} is not available in the model viewer.`;
        }
    } catch (e) {
        if (!unmounted) error.value = e.message;
    } finally {
        checking.value = false;
    }
}

// The build ended: the file as listed now, and its model opens
async function reloadAfterBuild() {
    try {
        entry.value = await dataset.value.listOne(entry.value.path);
        await check();
    } catch (e) {
        error.value = e.message;
    }
}

onMounted(async () => {
    if (await entryLoaded) await check();
});

onBeforeUnmount(() => {
    unmounted = true;
});
</script>
