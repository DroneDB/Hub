/**
 * What a computer can process: the result, the deciding limit and the largest number of photos at Medium detail for
 * the measured cases, the limits at their boundaries, and what goes into the launch record.
 */
import { describe, it, expect } from 'vitest';
import { assessCapacity, launchLimits, summarizePhotos } from './capacity';

const SIZES = { 12: [4000, 3000], 20: [5000, 4000], 48: [8000, 6000] };
const photosOf = (count, mp, size = 8e6) => Array.from({ length: count }, () => ({ size, width: SIZES[mp][0], height: SIZES[mp][1] }));
const SERVER = { maxPhotos: null, maxPhotosWithoutGpu: 50 };

const assess = (memoryGb, count, mp, detail, more = {}) =>
    assessCapacity(summarizePhotos(photosOf(count, mp)), { memoryGb, webgpu: true, freeBytes: null, ...SERVER, detail, ...more });

describe('the capacity of a computer', () => {
    // memory (null: not reported), WebGPU, photos, MP, selected detail -> result, detail to open, limit, maximum at Medium
    it.each([
        [8, true, 60, 20, 'medium', 'fits', 'medium', null, 69],
        [8, true, 60, 20, 'high', 'lower', 'medium', 'memory', 69],
        [8, true, 75, 20, 'medium', 'lower', 'low', 'memory', 69],
        [8, true, 78, 20, 'medium', 'too-large', null, 'photos', 69],
        [16, true, 218, 20, 'medium', 'fits', 'medium', null, 218],
        [16, true, 219, 20, 'medium', 'lower', 'low', 'memory', 218],
        [16, true, 54, 20, 'high', 'lower', 'medium', 'memory', 218],
        [16, true, 364, 12, 'medium', 'too-large', null, 'photos', 363],
        [32, true, 516, 20, 'high', 'fits', 'high', null, 1859],
        [32, true, 517, 20, 'high', 'lower', 'medium', 'memory', 1859],
        [32, true, 861, 48, 'medium', 'lower', 'low', 'memory', 860],
        [32, true, 860, 48, 'medium', 'fits', 'medium', null, 860],
        [32, true, 1860, 12, 'medium', 'too-large', null, 'photos', 1859],
        [32, true, 1859, 12, 'medium', 'fits', 'medium', null, 1859],
        [null, true, 60, 20, 'medium', 'fits', 'medium', null, 69],
        [32, false, 51, 12, 'medium', 'too-large', null, 'gpu', 50],
        [32, false, 50, 12, 'medium', 'fits', 'medium', null, 50],
        [64, true, 516, 20, 'high', 'fits', 'high', null, 1859],
        [4, true, 77, 12, 'medium', 'fits', 'medium', null, 77]
    ])('%s GB, WebGPU %s, %s photos of %s MP at %s: %s, opens %s, limit %s', (memory, webgpu, count, mp, detail, result, openDetail, limit, atMedium) => {
        expect(assess(memory, count, mp, detail, { webgpu })).toMatchObject({ result, openDetail, limit, maxPhotosAtMedium: atMedium });
    });

    it('names the highest detail that fits, also above the selected one', () => {
        expect(assess(32, 60, 20, 'low').highestDetail).toBe('high');
        expect(assess(16, 60, 20, 'medium').highestDetail).toBe('medium');
        expect(assess(8, 78, 20, 'medium').highestDetail).toBe(null);
    });

    it.each([
        // the administrator lowers the limit, and cannot raise the one of the class
        [{ maxPhotos: 40 }, 'too-large', 'administrator', 40],
        [{ maxPhotos: 5000 }, 'fits', null, 218]
    ])('with the settings %j: %s, limit %s', (server, result, limit, atMedium) => {
        expect(assess(16, 60, 20, 'medium', server)).toMatchObject({ result, limit, maxPhotosAtMedium: atMedium });
    });

    // 100 photos of 20 MP and 8 MB take 6.4 GB (Low), 8.1 GB (Medium) and 15.1 GB (High)
    it.each([
        [18e9, false, 'high', 'fits', null],
        [9e9, false, 'high', 'lower', 'storage'],
        [2e9, false, 'medium', 'too-large', 'storage'],
        [9.4e9, true, 'high', 'lower', 'storage'],
        [9.4e9, true, 'medium', 'fits', null]
    ])('with %s bytes free (bounded report %s) at %s: %s', (freeBytes, storageCapped, detail, result, limit) => {
        expect(assess(32, 100, 20, detail, { freeBytes, storageCapped })).toMatchObject({ result, limit });
    });

    // Complete runs at Medium detail: the photos, their bytes together and the most disk space the browser took
    it.each([
        [50, 4896, 3672, 0.36e9, 2.73e9],
        [77, 4896, 3672, 0.54e9, 4.01e9],
        [150, 4896, 3672, 1.17e9, 10.2e9],
        [248, 4896, 3672, 1.92e9, 15.43e9],
        [400, 4000, 3000, 1.58e9, 8.79e9],
        [1000, 4000, 3000, 4.15e9, 29.13e9]
    ])('asks for more than %s photos of %s x %s really took', (count, width, height, bytes, measured) => {
        const photos = summarizePhotos(Array.from({ length: count }, () => ({ size: bytes / count, width, height })));
        // 32 GB: the storage alone decides
        const needs = freeBytes => assessCapacity(photos, { memoryGb: 32, webgpu: true, ...SERVER, detail: 'medium', freeBytes });
        expect(needs(measured).limit).toBe('storage');
        expect(needs(2.5 * measured).result).toBe('fits');
    });

    it('does not limit by a bounded report of 9.5 GB or more, where it is the most a browser says', () => {
        const photos = summarizePhotos(photosOf(1000, 20));
        const computer = { memoryGb: 32, webgpu: true, ...SERVER, detail: 'medium', freeBytes: 9.5e9 };
        expect(assessCapacity(photos, { ...computer, storageCapped: true }).result).toBe('fits');
        expect(assessCapacity(photos, { ...computer, storageCapped: false })).toMatchObject({ result: 'too-large', limit: 'storage' });
    });

    it('counts a photo of unknown size as the largest known one, and none known as unknown', () => {
        const summary = summarizePhotos([{ size: 1, width: 4000, height: 3000 }, { size: 2, width: null, height: null }, { size: 3, width: 100, height: 100 }]);
        expect(summary).toEqual({ count: 3, bytes: 6, unknownSizes: 1, pixels: 2 * 12e6 + 1e4 });
        expect(summarizePhotos([{ size: 1 }]).pixels).toBe(null);
    });

    it('answers for 3,000 photos in less than a second', () => {
        const photos = photosOf(3000, 20);
        const start = performance.now();
        assessCapacity(summarizePhotos(photos), { memoryGb: 32, webgpu: true, freeBytes: 1e12, ...SERVER, detail: 'high' });
        expect(performance.now() - start).toBeLessThan(1000);
    });
});

describe('the limits of a launch', () => {
    it.each([
        [null, true, {}, { memBudgetGb: 2, maxPhotos: 77, maxGigapixels: 0.087, maxDetail: 'medium' }],
        [16, true, {}, { memBudgetGb: 4, maxPhotos: 363, maxGigapixels: 0.273, maxDetail: 'medium' }],
        [32, true, {}, { memBudgetGb: 16, maxPhotos: 1859, maxGigapixels: 2.58, maxDetail: 'high' }],
        [32, false, {}, { memBudgetGb: 16, maxPhotos: 50, maxGigapixels: 2.58, maxDetail: 'high' }],
        [32, false, { maxPhotosWithoutGpu: 0 }, { memBudgetGb: 16, maxPhotos: 0, maxGigapixels: 2.58, maxDetail: 'high' }],
        [32, false, { maxPhotos: 20 }, { memBudgetGb: 16, maxPhotos: 20, maxGigapixels: 2.58, maxDetail: 'high' }]
    ])('%s GB, WebGPU %s, %j', (memoryGb, webgpu, server, expected) => {
        expect(launchLimits({ memoryGb, webgpu }, { ...SERVER, ...server }, 'medium'))
            .toEqual({ ...expected, detail: 'medium', meshQuality: 'low' });
    });
});
