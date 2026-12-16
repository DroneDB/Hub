<template>
    <component :is="viewer" v-if="viewer" :entry="entry" :dataset="dataset" :notice="blockNotice" />
    <ViewerShell v-else v-model:error="error" dark :loading="loading || checking" :load-error="loadError" loading-text="Loading model..."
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
 * way round.
 */
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from 'vue';
import ddb from 'ddb';
import ViewerShell from '@/components/ViewerShell.vue';
import { useViewerEntry } from '@/composables/useViewerEntry';
import { useViewerBuild, isBuildWait } from '@/composables/useViewerBuild';
import { usesLegacyNexus } from './modelFormat';
import { useBlockNotice } from '@/composables/useBlockNotice';

defineOptions({ name: 'ModelViewer' });

const Bm3dViewer = defineAsyncComponent(() => import(/* webpackChunkName: "model-bm3d" */ './Bm3dViewer.vue'));
const LegacyNexusViewer = defineAsyncComponent(() => import(/* webpackChunkName: "model-legacy" */ './LegacyNexusViewer.vue'));

const { entry, dataset, permissions, loading, error, loadError, entryLoaded } = useViewerEntry({
    types: [ddb.entry.type.MODEL], typeLabel: 'a 3D model', title: 'Model'
});
const { notice: buildNotice, setAvailability, build: startBuild } = useViewerBuild({
    dataset, path: () => entry.value?.path, permissions, reload: reloadAfterBuild
});

// A block of a model exported in blocks says so, and opens the whole model
const { notice: blockNotice } = useBlockNotice({ dataset, entry });

// The model of the entry is there: its viewer opens
const available = ref(false);
const checking = ref(false);
let unmounted = false;

const viewer = computed(() => {
    if (!entry.value || !available.value) return null;
    return usesLegacyNexus(entry.value) ? LegacyNexusViewer : Bm3dViewer;
});

/** Whether the build of the entry made its model; else the shell shows the build state, or the error of the check. */
async function check() {
    checking.value = true;
    try {
        const { default: FileAvailabilityChecker } = await import(/* webpackChunkName: "buildcheck" */ '@/libs/build/fileAvailabilityChecker');
        const availability = await FileAvailabilityChecker.check(dataset.value, entry.value, 'model', { current: true });
        if (unmounted) return;
        if (availability.available) {
            setAvailability(null);
            available.value = true;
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
