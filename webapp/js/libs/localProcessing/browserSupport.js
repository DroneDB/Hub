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

/*
 * The graphics processor, by the rules WebSfM goes by: an empty answer is asked again (three requests within 3 s, as the
 * browser's GPU process may still be starting), then stands for 30 s, after which one request asks again. A renderer that
 * runs on the processor is no graphics processor.
 */
const SOFTWARE_RENDERERS = [/swiftshader/i, /llvmpipe/i, /lavapipe/i, /softpipe/i, /microsoft basic render/i, /\bwarp\b/i];
const PAUSES_MS = [500, 1500];
export const RETRY_AFTER_MS = 30_000;

/** What the last adapter received said, kept for good. @type {boolean|undefined} */
let adapterAnswer;
/** @type {boolean|undefined} */
let lastGpuAnswer;
/** When the last requests all came back empty, null if they did not. @type {number|null} */
let missedAt = null;
/** @type {Promise<boolean>|null} */
let probing = null;

/** @param {any} adapter */
function isSoftwareRenderer(adapter) {
    const info = adapter.info ?? {};
    // The flag is on the adapter itself in older browsers
    if (info.isFallbackAdapter || adapter.isFallbackAdapter) return true;
    return [info.vendor, info.architecture, info.device, info.description, info.driver]
        .some(text => SOFTWARE_RENDERERS.some(name => name.test(text ?? '')));
}

/** @param {boolean} again  ask also while the last empty answer stands */
async function askForGpu(again) {
    const gpu = /** @type {any} */ (navigator).gpu;
    if (!gpu || (!again && missedAt !== null && Date.now() - missedAt < RETRY_AFTER_MS)) return false;
    const pauses = missedAt === null ? PAUSES_MS : [];
    for (let i = 0; i <= pauses.length; i++) {
        if (i) await new Promise(resolve => setTimeout(resolve, pauses[i - 1]));
        try {
            const adapter = await gpu.requestAdapter();
            if (adapter) {
                missedAt = null;
                adapterAnswer = !isSoftwareRenderer(adapter);
                return adapterAnswer;
            }
        } catch {
            // The same as an empty answer
        }
    }
    missedAt = Date.now();
    return false;
}

/**
 * Whether WebGPU gives a graphics processor. Calls made while it is being asked for get the same promise.
 * @param {{ again?: boolean }} [options]  `again` asks once more also within the 30 s of an empty answer
 * @returns {Promise<boolean>}
 */
export function probeWebGpu({ again = false } = {}) {
    if (adapterAnswer !== undefined) return Promise.resolve(adapterAnswer);
    probing ??= askForGpu(again).then(answer => {
        probing = null;
        lastGpuAnswer = answer;
        return answer;
    });
    return probing;
}

/** Whether the browser has WebGPU at all, with or without a graphics processor behind it. */
export const hasWebGpuApi = () => !!(/** @type {any} */ (navigator).gpu);

/** The same as probeWebGpu without waiting: its last answer, or whether the browser has the API before the first one. */
export const webGpuAvailable = () => lastGpuAnswer ?? hasWebGpuApi();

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

/**
 * What the capacity check needs to know of this computer (libs/localProcessing/capacity.js), for a window that opens: a
 * graphics processor that was not found is asked for again.
 */
export async function probeComputer() {
    const [webgpu, freeBytes] = await Promise.all([probeWebGpu({ again: true }), freeStorageBytes()]);
    // Only Chromium has userAgentData: it is the browser that reports a bounded free storage
    return { memoryGb: reportedMemoryGb(), webgpu, webgpuApi: hasWebGpuApi(), freeBytes, storageCapped: 'userAgentData' in navigator };
}
