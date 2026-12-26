/**
 * Who is offered local processing: the server must offer it, the user must be able to upload, and for photos the
 * photogrammetry tool must be on (a processing node is not needed). Opening a project file starts a launch at once.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { effectScope } from 'vue';
import { permissionsOfLevel } from '@/libs/datasetPermissions';
import { offersLocalProcessing, offersProjectOpening, openLocalProject, useLocalProcessing } from './useLocalProcessing';
import { photogrammetryOf } from './usePhotogrammetry';

const features = vi.hoisted(() => ({ values: {} }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: { features: { value: name => features.values[name] ?? null } } }));
const startLaunch = vi.hoisted(() => vi.fn(() => null));
vi.mock('@/libs/localProcessing/launch', () => ({ startLaunch, LAUNCH_PROBLEMS: { popup: 'blocked' } }));
const missing = vi.hoisted(() => vi.fn(() => []));
const gpu = vi.hoisted(() => ({ available: true, probe: vi.fn(async () => true) }));
vi.mock('@/libs/localProcessing/browserSupport', () => ({
    RETRY_AFTER_MS: 30_000, missingBrowserFeatures: missing, probeWebGpu: gpu.probe, reportedMemoryGb: () => 16, webGpuAvailable: () => gpu.available
}));
const notify = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('@/libs/notify', () => ({ notify }));

const ON = { enabled: true, maxPhotos: null, maxPhotosWithoutGpu: 50 };

async function datasetWith(tool) {
    const dataset = {
        org: 'acme', ds: 'quarry', getTaskTools: vi.fn(async () => (tool ? [{ id: 'photogrammetry', ...tool }] : [])),
        registry: { sys: { processingNodes: async () => [] } }
    };
    await photogrammetryOf(dataset).loadTools();
    return dataset;
}

beforeEach(() => {
    features.values = { localProcessing: ON };
    missing.mockReturnValue([]);
    gpu.available = true;
});

describe('the offer of local processing', () => {
    // level: 0 reads only, 1 writes. An anonymous visitor has the permissions of a reader, or none
    it.each([
        ['an editor, with no processing node', ON, 1, {}, true, true],
        ['a reader', ON, 0, {}, false, false],
        ['a visitor before the permissions are known', ON, null, {}, false, false],
        ['a server that has it off', { ...ON, enabled: false }, 1, {}, false, false],
        ['a server that does not know it', null, 1, {}, false, false],
        ['a disabled photogrammetry tool', ON, 1, { disabled: true }, false, true],
        ['a hidden photogrammetry tool', ON, 1, { hidden: true }, false, true],
        ['no photogrammetry tool', ON, 1, null, false, true]
    ])('for %s', async (_, settings, level, tool, photos, project) => {
        features.values = { localProcessing: settings };
        const permissions = level === null ? null : permissionsOfLevel(level);
        const dataset = await datasetWith(tool);

        expect(offersLocalProcessing(dataset, permissions)).toBe(photos);
        expect(offersProjectOpening(permissions)).toBe(project);
    });
});

describe('the early question for a graphics processor', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it.each([[true, 1], [false, 2]])('answered with %s is asked %s time(s)', async (found, times) => {
        gpu.probe.mockReset().mockResolvedValue(found);
        const scope = effectScope();
        scope.run(() => useLocalProcessing(() => permissionsOfLevel(1)));
        await vi.advanceTimersByTimeAsync(29_000);
        expect(gpu.probe).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(120_000);
        expect(gpu.probe).toHaveBeenCalledTimes(times);
        scope.stop();
    });
});

describe('opening a project file', () => {
    const dataset = { org: 'acme', ds: 'quarry' };

    it('launches with the path of the file, no photos and no detail', () => {
        openLocalProject({ dataset, path: 'local_processing/site/site.websfm' });
        expect(startLaunch).toHaveBeenCalledWith({
            dataset, folder: 'local_processing/site', photos: [], gcpFile: null, project: 'local_processing/site/site.websfm',
            limits: { memBudgetGb: 10, maxPhotos: 363, maxGigapixels: 0.273, detail: null, meshQuality: 'low', maxDetail: 'medium' }
        });
    });

    it.each([[true, 363], [false, 50]])('launches within the click, by what is known of the graphics processor (%s)', (available, maxPhotos) => {
        gpu.available = available;
        startLaunch.mockClear();
        gpu.probe.mockClear();
        openLocalProject({ dataset, path: 'site.websfm' });
        // One that was not found is asked for again, for the next click
        expect(gpu.probe.mock.calls).toEqual(available ? [] : [[{ again: true }]]);
        expect(startLaunch.mock.calls[0][0].limits.maxPhotos).toBe(maxPhotos);
    });

    it('says why nothing opens: a browser that is not supported, or a launch that did not start', () => {
        missing.mockReturnValue(['HTTPS']);
        startLaunch.mockClear();
        openLocalProject({ dataset, path: 'site.websfm' });
        expect(startLaunch).not.toHaveBeenCalled();
        expect(notify.error.mock.calls.at(-1)[0]).toContain('HTTPS');

        missing.mockReturnValue([]);
        startLaunch.mockReturnValueOnce('popup');
        openLocalProject({ dataset, path: 'site.websfm' });
        expect(notify.error.mock.calls.at(-1)[0]).toBe('blocked');
    });
});
