/**
 * useVideoTrack as the listing of the dataset changes under it: the track of a build is read once and shared, and read
 * again after the file was built again. What the player shows of each state is in MapVideoPanel.spec.js.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { effectScope, nextTick, reactive } from 'vue';
import { flushPromises } from '@vue/test-utils';
import ddb from 'ddb';
import { forgetVideoTracks, readVideoTrack } from '@/libs/map/videoTrackStore';
import { trackDocument } from '@/libs/map/videoTrack.fixtures';

vi.mock('@/libs/tasks/taskMonitor', () => ({
    default: {
        on: vi.fn(), off: vi.fn(), getTasks: vi.fn(() => []), isLoaded: vi.fn(() => true),
        acquire: vi.fn(), release: vi.fn(), forceRefresh: vi.fn(), onFilesAdded: vi.fn()
    }
}));
const { default: BuildManager } = await import('@/libs/build/buildManager');
const { useVideoTrack } = await import('./useVideoTrack');

const ARTIFACTS = [{ role: 'video.track', url: '/orgs/o/ds/d/build/h/video/track.geojson' }];
const video = () => reactive({
    path: 'ddb://hub.example.com/o/d/clip.mp4',
    entry: { path: 'clip.mp4', hash: 'h', type: ddb.entry.type.GEOVIDEO, point_geom: { type: 'Point', coordinates: [9, 45] }, artifacts: ARTIFACTS }
});
const datasetOf = read => ({
    org: 'o', ds: 'd', baseApi: '/orgs/o/ds/d', Entry: () => ({ readArtifactJson: read }),
    listOne: vi.fn(async () => ({ path: 'clip.mp4', buildStatus: 'queued' }))
});
const use = (dataset, file) => effectScope().run(() => useVideoTrack({ dataset: () => dataset, file: () => file }));

beforeEach(() => {
    BuildManager.cleanup();
    forgetVideoTracks();
});

describe('useVideoTrack', () => {
    it('reads a track once for everyone who asks, and again after the file was built again', async () => {
        const read = vi.fn(async () => trackDocument([0, 1]));
        const file = video();
        const first = use(datasetOf(read), file);
        const second = use(datasetOf(read), file);
        await flushPromises();
        expect([first.state.value, second.state.value]).toEqual(['loaded', 'loaded']);
        expect(read).toHaveBeenCalledTimes(1);

        // The listing drops the artifact while the file is built again
        delete file.entry.artifacts;
        file.entry.buildStatus = 'queued';
        await nextTick();
        expect(first.state.value).toBe('preparing');
        file.entry.artifacts = ARTIFACTS;
        delete file.entry.buildStatus;
        await flushPromises();
        expect(first.state.value).toBe('loaded');
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('takes the track when a later read of the map succeeds after its own failed', async () => {
        const read = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(trackDocument([0, 1]));
        const file = video();
        const dataset = datasetOf(read);
        const flight = use(dataset, file);
        await flushPromises();
        expect(flight.state.value).toBe('unavailable');

        await readVideoTrack(dataset, file.entry);
        expect(flight.state.value).toBe('loaded');
        expect(read).toHaveBeenCalledTimes(2);
    });

    it('drops a track that arrives after its build was dropped, also while that of the next build is read', async () => {
        const answers = [];
        const file = video();
        const flight = use(datasetOf(() => new Promise(resolve => { answers.push(resolve); })), file);
        await nextTick();
        delete file.entry.artifacts;
        file.entry.buildStatus = 'queued';
        await nextTick();
        expect(flight.state.value).toBe('preparing');
        file.entry.artifacts = ARTIFACTS;
        delete file.entry.buildStatus;
        await nextTick();
        answers[0](trackDocument([0, 1]));
        await flushPromises();
        expect(flight.state.value).toBe('loading');
        answers[1](trackDocument([0, 1, 2]));
        await flushPromises();
        expect(flight.track.value.t).toHaveLength(3);
    });
});
