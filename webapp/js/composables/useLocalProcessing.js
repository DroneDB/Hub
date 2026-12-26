// @ts-check
/**
 * useLocalProcessing - who is offered local processing (photogrammetry in the browser, with WebSfM), and what its two
 * actions do: the window that opens photos, and the opening of a project file.
 *
 *   useLocalProcessing(() => permissions.value);                        // setup
 *   offersLocalProcessing(dataset, permissions);                        // the action on photos and folders
 *   offersProjectOpening(permissions);                                  // the action on a project file
 */
import { watch } from 'vue';
import { can } from '@/libs/datasetPermissions';
import { lazyComponent } from '@/libs/lazyComponent';
import { notify } from '@/libs/notify';
import { photogrammetryOf } from '@/composables/usePhotogrammetry';
import { launchLimits } from '@/libs/localProcessing/capacity';
import { missingBrowserFeatures, probeWebGpu, reportedMemoryGb, webGpuAvailable } from '@/libs/localProcessing/browserSupport';
import { LOCAL_PROCESSING_TITLE, localProcessingSettings } from '@/libs/localProcessing/feature';
import { LAUNCH_PROBLEMS, startLaunch } from '@/libs/localProcessing/launch';
import { commonFolder } from '@/libs/localProcessing/photos';

const LocalProcessingDialog = lazyComponent(() => import(/* webpackChunkName: "dataset-dialogs" */ '@/features/dataset/dialogs/LocalProcessingDialog.vue'));

/**
 * The server offers it and the user may add files to the dataset (the results go there). A reader is offered nothing,
 * and nothing is asked for them.
 * @param {import('@/libs/datasetPermissions').Permissions|null|undefined} permissions
 */
export const offersProjectOpening = permissions => localProcessingSettings().enabled && can('entry.upload', permissions ?? undefined);

/**
 * Processing photos also needs the photogrammetry tool, whose preview says which files are photos: not one the
 * administrator disabled or hid. No processing node is needed. The catalogue is the one usePhotogrammetry reads for who
 * may build, which is who may upload.
 * @param {any} dataset
 * @param {import('@/libs/datasetPermissions').Permissions|null|undefined} permissions
 */
export function offersLocalProcessing(dataset, permissions) {
    if (!dataset || !offersProjectOpening(permissions)) return false;
    const { tool } = photogrammetryOf(dataset);
    return !!tool && !tool.hidden && !tool.disabled;
}

/**
 * Asks for the graphics processor early: the click that opens a project cannot wait for the answer.
 * @param {() => import('@/libs/datasetPermissions').Permissions|null|undefined} permissions
 */
export function useLocalProcessing(permissions) {
    watch(() => offersProjectOpening(permissions()), offered => { if (offered) probeWebGpu(); }, { immediate: true });
}

/**
 * Opens the window on the selected files and folders.
 * @param {{ dialogs: ReturnType<typeof import('./useDialogs').useDialogs>, dataset: any, files: any[],
 *   runOnNode: (() => void)|null }} options  `runOnNode` starts a run on a processing node, null when there is none
 */
export async function openLocalProcessing({ dialogs, dataset, files, runOnNode }) {
    const answer = await dialogs.open(LocalProcessingDialog, { dataset, files, offerNode: !!runOnNode });
    if (answer === 'node') runOnNode?.();
}

/**
 * Opens a project file in WebSfM, with no window: WebSfM does its own checks on the project. Called from the click, so the
 * tab opens with no wait. Only when the last answer about the graphics processor was none is it asked for again first: the
 * limits go into the project, and the browser still allows a tab shortly after the click.
 * @param {{ dataset: any, path: string }} options
 */
export async function openLocalProject({ dataset, path }) {
    const fail = (/** @type {string} */ message) => notify.error(message, { summary: LOCAL_PROCESSING_TITLE });
    const missing = missingBrowserFeatures();
    if (missing.length) return fail(`This browser cannot open the project: ${missing.join(', ')} is not available.`);
    const computer = { memoryGb: reportedMemoryGb(), webgpu: webGpuAvailable() || await probeWebGpu({ again: true }) };
    const problem = startLaunch({
        dataset, folder: commonFolder([path]), photos: [], gcpFile: null, project: path,
        limits: launchLimits(computer, localProcessingSettings(), null)
    });
    if (problem) fail(LAUNCH_PROBLEMS[problem]);
}
