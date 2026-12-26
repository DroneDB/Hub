<template>
    <Window id="local-processing" modal :title="LOCAL_PROCESSING_TITLE" size-class="dialog-lg" :confirm-disabled="!canOpen"
            @confirm="open" @close="$emit('close')">
        <MessageBox v-if="unsupported" severity="error" data-test="unsupported">{{ unsupported }}</MessageBox>
        <div v-else-if="loading" role="status" class="muted" data-test="loading">
            <i class="fa-solid fa-circle-notch fa-spin" aria-hidden="true" /> Reading the photos...
        </div>
        <MessageBox v-else-if="error" severity="error" data-test="load-error">
            The photos could not be listed: {{ error }}
            <Button size="small" severity="secondary" label="Try again" class="ms-2" data-test="retry" @click="load" />
        </MessageBox>
        <MessageBox v-else-if="!summary.count && withoutHash" severity="error" data-test="no-hashes">
            {{ countOf(withoutHash, 'photo') }} selected. The dataset has no checksum for any of them, so their download cannot
            be checked and they cannot be processed on this computer.
        </MessageBox>
        <MessageBox v-else-if="!summary.count" severity="warn" data-test="no-photos">
            There are no photos in this selection.
        </MessageBox>
        <MessageBox v-else-if="!summary.pixels" severity="error" data-test="no-sizes">
            {{ countOf(summary.count, 'photo') }} selected. The dataset has no size in pixels for any of them, so it cannot be
            checked whether this computer can process them.
            <template v-if="withoutHash">{{ leftOut }}</template>
        </MessageBox>
        <template v-else>
            <p class="lp-facts" data-test="facts">
                {{ countOf(summary.count, 'photo') }}, {{ megapixels }} MP each on average, {{ formatBytes(summary.bytes) }} to download.
            </p>
            <MessageBox v-if="withoutHash" severity="warn" class="mb-2" data-test="without-hash">{{ leftOut }}</MessageBox>
            <MessageBox v-if="summary.unknownSizes" severity="warn" class="mb-2" data-test="unknown-sizes">
                {{ countOf(summary.unknownSizes, 'photo') }} with no size in the dataset, counted as the largest known one.
            </MessageBox>

            <label id="local-processing-detail-label" for="local-processing-detail" class="d-block mb-1"><strong>Detail</strong></label>
            <Select v-model="detail" input-id="local-processing-detail" aria-labelledby="local-processing-detail-label"
                    :options="detailOptions" option-label="label" option-value="id" class="w-100 mb-2" />

            <MessageBox :severity="RESULTS[capacity.result].severity" class="mb-2" role="status" data-test="result" :data-result="capacity.result">
                <strong>{{ RESULTS[capacity.result].title }}</strong>
                <span v-if="capacity.limit"> Limit: {{ LIMIT_NAMES[capacity.limit] }}.</span>
                <span v-if="capacity.result === 'lower'"> The photos open at {{ labelOf(capacity.openDetail) }} detail.</span>
                <span v-if="capacity.result === 'too-large'">
                    Select fewer photos or a smaller folder<template v-if="offerNode">, or run photogrammetry on a processing node</template>.
                </span>
            </MessageBox>
            <p class="lp-facts" data-test="maximum">
                Highest detail that fits: {{ capacity.highestDetail ? labelOf(capacity.highestDetail) : 'none' }}.
                Maximum number of photos of this size on this computer at Medium detail: {{ formatNumber(capacity.maxPhotosAtMedium, 0) }}.
            </p>

            <MessageBox v-if="!computer.webgpu" severity="warn" class="mb-2" data-test="no-webgpu">
                {{ computer.webgpuApi ? 'WebGPU finds no graphics processor on this computer' : 'This browser has no WebGPU' }}:
                the depth maps run on the processor and are much slower.
            </MessageBox>
            <template v-if="asksConfirmation">
                <MessageBox severity="warn" class="mb-2" data-test="low-memory">
                    The memory of this computer can be too small. Close the other programs before you continue.
                </MessageBox>
                <div class="d-flex align-items-center gap-2 mb-2">
                    <Checkbox v-model="confirmed" :binary="true" input-id="local-processing-confirm" />
                    <label for="local-processing-confirm">I closed the other programs and want to continue</label>
                </div>
            </template>

            <template v-if="capacity.openDetail && gcpFiles.length > 1">
                <label id="local-processing-gcp-label" for="local-processing-gcp" class="d-block mb-1"><strong>Ground control points</strong></label>
                <Select v-model="gcpChoice" input-id="local-processing-gcp" aria-labelledby="local-processing-gcp-label"
                        :options="gcpOptions" option-label="label" option-value="value" placeholder="Choose a file, or none" class="w-100 mb-2" />
            </template>
        </template>
        <MessageBox v-if="problem" severity="error" class="mt-2" role="alert" data-test="problem">{{ problem }}</MessageBox>

        <template #footer>
            <Button label="Cancel" severity="secondary" data-cancel @click="$emit('close')" />
            <Button v-if="offerNode && capacity?.result === 'too-large'" label="Run photogrammetry" icon="fa-solid fa-camera"
                    severity="secondary" data-test="run-on-node" @click="$emit('close', 'node')" />
            <Button label="Open" icon="fa-solid fa-up-right-from-square" data-confirm :disabled="!canOpen" @click="open" />
        </template>
    </Window>
</template>

<script setup>
/**
 * The window before photos open in WebSfM: how many they are, what has to be downloaded, and whether this computer can
 * process them. Open leaves the launch record and opens the new tab (libs/localProcessing/launch.js). It emits `close`,
 * with 'node' when the user chooses a run on a processing node instead.
 */
import { computed, ref, shallowRef } from 'vue';
import Button from 'primevue/button';
import Checkbox from 'primevue/checkbox';
import Select from 'primevue/select';
import Window from '@/components/HubWindow.vue';
import MessageBox from '@/components/MessageBox.vue';
import { isAbort, useRequestScope } from '@/composables/useRequestScope';
import { countOf, formatBytes, formatNumber } from '@/libs/format';
import {
    DEFAULT_DETAIL, DETAILS, assessCapacity, launchLimits, needsMemoryWarning, summarizePhotos
} from '@/libs/localProcessing/capacity';
import { missingBrowserFeatures, probeComputer } from '@/libs/localProcessing/browserSupport';
import { LOCAL_PROCESSING_TITLE, localProcessingSettings } from '@/libs/localProcessing/feature';
import { LAUNCH_PROBLEMS, startLaunch } from '@/libs/localProcessing/launch';
import { collectPhotos, commonFolder } from '@/libs/localProcessing/photos';

const props = defineProps({
    dataset: { type: Object, required: true },
    /** The selected items of the explorer */
    files: { type: Array, required: true },
    /** A processing node can take these photos instead */
    offerNode: { type: Boolean, default: false }
});
const emit = defineEmits(['close']);

const RESULTS = Object.freeze({
    fits: { severity: 'success', title: 'Fits.' },
    lower: { severity: 'warn', title: 'Fits with lower detail.' },
    'too-large': { severity: 'error', title: 'Too large for this computer.' }
});
const LIMIT_NAMES = Object.freeze({
    memory: 'memory', photos: 'number of photos', storage: 'browser storage', gpu: 'graphics processor',
    administrator: 'limit of the administrator'
});
const labelOf = id => DETAILS.find(d => d.id === id).label;
const detailOptions = [...DETAILS];

const signal = useRequestScope().signal;
const server = localProcessingSettings();
const missing = missingBrowserFeatures();
const unsupported = !missing.length ? ''
    : missing.includes('HTTPS') ? 'This function needs HTTPS. Ask the administrator of this server to serve it over HTTPS.'
        : `This browser is not supported: ${missing.join(', ')} is not available.`;

const loading = ref(false);
const error = ref('');
const problem = ref('');
const photos = shallowRef([]);
/** How many photos of the selection cannot be used, as the dataset has no hash of them */
const withoutHash = ref(0);
const gcpFiles = shallowRef([]);
const computer = shallowRef(null);
const detail = ref(DEFAULT_DETAIL);
const confirmed = ref(false);
/** The file chosen among several ('' is none), null until the user chooses */
const gcpChoice = ref(null);

const summary = computed(() => summarizePhotos(photos.value));
const leftOut = computed(() => `${countOf(withoutHash.value, 'photo')} with no checksum in the dataset, left out: the download cannot be checked.`);
const megapixels = computed(() => formatNumber(summary.value.pixels / summary.value.count / 1e6, 1, { trim: true }));
const capacity = computed(() => (computer.value && summary.value.pixels
    ? assessCapacity(summary.value, { ...computer.value, ...server, detail: detail.value })
    : null));
const asksConfirmation = computed(() => !!capacity.value?.openDetail && needsMemoryWarning(computer.value.memoryGb));
const gcpOptions = computed(() => [{ label: 'None', value: '' }, ...gcpFiles.value.map(path => ({ label: path, value: path }))]);
const gcpFile = computed(() => (gcpFiles.value.length > 1 ? gcpChoice.value : gcpFiles.value[0] ?? ''));
const canOpen = computed(() => !!capacity.value?.openDetail && (!asksConfirmation.value || confirmed.value) && gcpFile.value !== null);

async function load() {
    loading.value = true;
    error.value = '';
    try {
        const [selection, probed] = await Promise.all([collectPhotos(props.dataset, props.files, { signal }), probeComputer()]);
        photos.value = selection.photos;
        withoutHash.value = selection.withoutHash;
        gcpFiles.value = selection.gcpFiles;
        computer.value = probed;
    } catch (e) {
        if (!isAbort(e)) error.value = e.message || 'the request failed.';
    }
    loading.value = false;
}

// No wait in here: the browser opens a tab only while it handles the click
function open() {
    if (!canOpen.value) return;
    const failure = startLaunch({
        dataset: props.dataset,
        folder: commonFolder(photos.value.map(p => p.path)),
        photos: photos.value,
        gcpFile: gcpFile.value || null,
        project: null,
        limits: launchLimits(computer.value, server, capacity.value.openDetail)
    });
    if (failure) problem.value = LAUNCH_PROBLEMS[failure];
    else emit('close');
}

if (!unsupported) load();
</script>

<style scoped>
.lp-facts {
    margin: 0 0 0.5rem;
}
</style>
