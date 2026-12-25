// @ts-check
/** What this browser and this computer give WebSfM. */
import { deviceMemoryGb, reportsDeviceMemory } from '@/libs/responsive';

/**
 * The features WebSfM cannot run without that are missing, by the name shown to the user. Without HTTPS the browser
 * offers none of the others, so it is the only one named then.
 * @returns {string[]}
 */
export function missingBrowserFeatures() {
    if (!window.isSecureContext) return ['HTTPS'];
    const missing = [];
    if (typeof navigator.storage?.getDirectory !== 'function') missing.push('private file storage (OPFS)');
    if (typeof WebAssembly !== 'object') missing.push('WebAssembly');
    return missing;
}

/** @type {boolean|undefined} */
let lastGpuAnswer;

/** Whether the browser gives a WebGPU adapter. */
export async function probeWebGpu() {
    try {
        lastGpuAnswer = !!await /** @type {any} */ (navigator).gpu?.requestAdapter();
    } catch {
        lastGpuAnswer = false;
    }
    return lastGpuAnswer;
}

/**
 * The same without waiting, for a click that has to open a tab: the last answer of probeWebGpu, or whether the browser
 * has the API.
 */
export const webGpuAvailable = () => lastGpuAnswer ?? !!(/** @type {any} */ (navigator).gpu);

/** The memory of the computer in GB, null when the browser does not report it. */
export const reportedMemoryGb = () => (reportsDeviceMemory() ? deviceMemoryGb() : null);

/** The storage the site can still use, null when the browser does not say. */
async function freeStorageBytes() {
    try {
        const { quota, usage } = await navigator.storage.estimate();
        return typeof quota === 'number' ? Math.max(0, quota - (usage || 0)) : null;
    } catch {
        return null;
    }
}

/** What the capacity check needs to know of this computer (libs/localProcessing/capacity.js). */
export async function probeComputer() {
    const [webgpu, freeBytes] = await Promise.all([probeWebGpu(), freeStorageBytes()]);
    // Only Chromium has userAgentData: it is the browser that reports a bounded free storage
    return { memoryGb: reportedMemoryGb(), webgpu, freeBytes, storageCapped: 'userAgentData' in navigator };
}
