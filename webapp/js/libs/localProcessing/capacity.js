// @ts-check
/**
 * What a computer can process in WebSfM, from its reported memory, its browser and the photos. The one table of the
 * limits of the Hub: WebSfM gets them with each launch and has no copy, so a new test result changes values here only.
 *
 * Two numbers limit a project: the number of photos and the working pixels, that is the pixels of the photos at the size
 * the depth maps are made (the detail). Only complete test runs raise a limit.
 */

/** The details of the depth maps, lowest first. The working size is 1/8, 1/4 and 1/2 of the photo on each side. */
export const DETAILS = Object.freeze([
    Object.freeze({ id: 'low', label: 'Low', pixelDivisor: 64 }),
    Object.freeze({ id: 'medium', label: 'Medium', pixelDivisor: 16 }),
    Object.freeze({ id: 'high', label: 'High', pixelDivisor: 4 })
]);

export const DEFAULT_DETAIL = 'medium';

/**
 * The computer classes, largest first: the class of a computer is the first whose memory it reports. Browsers report
 * 32 GB at most. `maxMegapixels` is the limit of the working pixels of all photos together.
 */
export const COMPUTER_CLASSES = Object.freeze([
    Object.freeze({ minMemoryGb: 32, memBudgetGb: 16, maxDetail: 'high', meshQuality: 'low', maxMegapixels: 2580, maxPhotos: 1859 }),
    Object.freeze({ minMemoryGb: 16, memBudgetGb: 4, maxDetail: 'medium', meshQuality: 'low', maxMegapixels: 273, maxPhotos: 363 }),
    Object.freeze({ minMemoryGb: 0, memBudgetGb: 2, maxDetail: 'medium', meshQuality: 'low', maxMegapixels: 87, maxPhotos: 77 })
]);

/** A computer with this much memory, or less, or one that does not say, is warned that it can be too small. */
export const LOW_MEMORY_GB = 8;

/**
 * The most storage a project takes at once, while the orthophoto is made (bytes, decimal units):
 *  - `photoCopies` times the photos: the project keeps them, and the browser what it downloaded;
 *  - `bytesPerPhoto`: the features and matches of a photo;
 *  - `bytesPerPixel` for each working pixel: the depth maps, the dense cloud and the elevation model;
 *  - `bytesPerPhotoPixel` for each pixel of the photos, at any detail: the decoded photos that the orthophoto keeps in
 *    temporary files.
 * Together they are at least the disk space measured in complete runs of 50 to 1,000 photos at Medium detail; `margin` is
 * for what those did not cover. Chromium never reports much more than 10 GB free, so there a report of `unlimitedFromBytes`
 * or more says nothing about the real space.
 */
export const STORAGE_MODEL = Object.freeze({
    margin: 1.1, photoCopies: 2, bytesPerPhoto: 1.6e6, bytesPerPixel: 17, bytesPerPhotoPixel: 1.75, unlimitedFromBytes: 9.5e9
});

const rank = id => DETAILS.findIndex(d => d.id === id);

/** @param {number|null|undefined} memoryGb the memory the browser reports, null when it does not */
export const computerClass = memoryGb => COMPUTER_CLASSES.find(c => (memoryGb ?? 0) >= c.minMemoryGb)
    ?? COMPUTER_CLASSES[COMPUTER_CLASSES.length - 1];

/** @param {number|null|undefined} memoryGb */
export const needsMemoryWarning = memoryGb => memoryGb === null || memoryGb === undefined || memoryGb <= LOW_MEMORY_GB;

/**
 * The count, bytes and pixels of a selection. A photo whose size the dataset does not know counts as the largest one that
 * it does; with no known size at all `pixels` is null.
 * @param {{ size?: number, width?: number|null, height?: number|null }[]} photos
 */
export function summarizePhotos(photos) {
    let bytes = 0;
    let knownPixels = 0;
    let largest = 0;
    let unknownSizes = 0;
    for (const photo of photos) {
        bytes += photo.size || 0;
        const pixels = (photo.width || 0) * (photo.height || 0);
        if (!pixels) unknownSizes++;
        knownPixels += pixels;
        if (pixels > largest) largest = pixels;
    }
    return { count: photos.length, bytes, unknownSizes, pixels: largest ? knownPixels + unknownSizes * largest : null };
}

/**
 * @typedef {'memory'|'photos'|'administrator'|'gpu'|'storage'} LimitName
 * @typedef {{ limit: LimitName, max: number }} Limit
 * @typedef {object} Computer
 * @property {number|null} memoryGb
 * @property {boolean} webgpu
 * @property {number|null} [freeBytes]  free browser storage, null when the browser does not say
 * @property {boolean} [storageCapped]  the browser reports a bounded free storage (Chromium)
 * @typedef {{ maxPhotos?: number|null, maxPhotosWithoutGpu?: number|null }} ServerLimits
 */

/** The smallest of the limits; on a tie the first one. @param {Limit[]} limits */
const binding = limits => limits.reduce((a, b) => (b.max < a.max ? b : a));

/**
 * The limits of the number of photos that do not depend on the photos or the detail: the class, the administrator, and a
 * computer with no WebGPU. The administrator can only lower the limit of the class.
 * @param {Computer} computer @param {ServerLimits} server @returns {Limit[]}
 */
function countLimits({ memoryGb, webgpu }, { maxPhotos, maxPhotosWithoutGpu }) {
    /** @type {Limit[]} */
    const limits = [{ limit: 'photos', max: computerClass(memoryGb).maxPhotos }];
    // An empty setting is no limit; 0 without WebGPU allows no photo there
    if (typeof maxPhotos === 'number') limits.push({ limit: 'administrator', max: maxPhotos });
    if (!webgpu && typeof maxPhotosWithoutGpu === 'number') limits.push({ limit: 'gpu', max: maxPhotosWithoutGpu });
    return limits;
}

/**
 * The `limits` of a launch: what WebSfM starts with, and works within at each step.
 * @param {Computer} computer @param {ServerLimits} server
 * @param {string|null} detail  the detail to start with; null for a project, which has its own
 */
export function launchLimits(computer, server, detail) {
    const cls = computerClass(computer.memoryGb);
    return {
        memBudgetGb: cls.memBudgetGb,
        maxPhotos: binding(countLimits(computer, server)).max,
        maxGigapixels: cls.maxMegapixels / 1000,
        detail,
        meshQuality: cls.meshQuality,
        maxDetail: cls.maxDetail
    };
}

/**
 * The largest number of photos like these of the browser storage.
 * @param {{ count: number, bytes: number, pixels: number }} photos @param {Computer} computer @param {number} pixelDivisor
 */
function storageLimit({ count, bytes, pixels }, { freeBytes, storageCapped }, pixelDivisor) {
    const { margin, photoCopies, bytesPerPhoto, bytesPerPixel, bytesPerPhotoPixel, unlimitedFromBytes } = STORAGE_MODEL;
    if (freeBytes === null || freeBytes === undefined || (storageCapped && freeBytes >= unlimitedFromBytes)) return Infinity;
    const all = margin * (photoCopies * bytes + bytesPerPhoto * count + (bytesPerPixel / pixelDivisor + bytesPerPhotoPixel) * pixels);
    return Math.floor(freeBytes * count / all);
}

/**
 * Whether the photos can be processed, and at which detail.
 * @param {{ count: number, bytes: number, pixels: number }} photos  summarizePhotos, with at least one photo and its pixels
 * @param {Computer & ServerLimits & { detail?: string }} options
 * @returns {{ result: 'fits'|'lower'|'too-large', openDetail: string|null, highestDetail: string|null,
 *   limit: LimitName|null, maxPhotosAtMedium: number }}  `limit` is what stops the selected detail (of a selection that
 *   does not fit at any detail: the lowest one)
 */
export function assessCapacity(photos, options) {
    const { detail = DEFAULT_DETAIL, ...computer } = options;
    const cls = computerClass(computer.memoryGb);
    const counts = countLimits(computer, computer);
    const at = DETAILS.map(({ id, pixelDivisor }) => {
        // The integer pixels first, so that a selection exactly at a limit is not lost to rounding
        const memory = Math.floor(cls.maxMegapixels * 1e6 * pixelDivisor * photos.count / photos.pixels);
        const tightest = binding([{ limit: 'memory', max: memory }, ...counts, { limit: 'storage', max: storageLimit(photos, computer, pixelDivisor) }]);
        const offered = rank(id) <= rank(cls.maxDetail);
        return { id, offered, ...tightest, fits: offered && photos.count <= tightest.max };
    });

    const selected = at[rank(detail)];
    const open = selected.fits ? selected : at.slice(0, rank(detail)).reverse().find(d => d.fits) ?? null;
    let limit = null;
    if (!selected.fits) {
        const stopped = open ? selected : at[0];
        limit = stopped.offered ? stopped.limit : 'memory';
    }
    return {
        result: selected.fits ? 'fits' : open ? 'lower' : 'too-large',
        openDetail: open?.id ?? null,
        highestDetail: [...at].reverse().find(d => d.fits)?.id ?? null,
        limit,
        maxPhotosAtMedium: at[rank('medium')].max
    };
}
