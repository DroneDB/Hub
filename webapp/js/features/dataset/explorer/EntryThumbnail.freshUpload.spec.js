/**
 * A raster just uploaded has no thumbnail until its build has finished: the Registry draws it from the build (the COG)
 * and answers 404 before. The tile of the file list shows the type icon and asks for nothing while the file waits for its
 * build and while it builds; when the build ends, the listing reads the entry again, the entry says it is built, and
 * the tile asks for its thumbnail once.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { thumbs, entry as ddbEntry } from 'ddb';

vi.mock('@/libs/tasks/taskMonitor', () => ({
    default: {
        on: vi.fn(), off: vi.fn(), getTasks: vi.fn(() => []), isLoaded: vi.fn(() => true),
        acquire: vi.fn(), release: vi.fn(), forceRefresh: vi.fn(), onFilesAdded: vi.fn(), listRequests: vi.fn(() => null)
    }
}));
const { default: taskMonitor } = await import('@/libs/tasks/taskMonitor');
const { default: BuildManager } = await import('@/libs/build/buildManager');
const { useDatasetListing } = await import('@/composables/useDatasetListing');
const EntryThumbnail = (await import('./EntryThumbnail.vue')).default;

const PATH = 'ortho.tif';
const THUMB = `/orgs/acme/ds/site/thumb?path=${PATH}&size=128&v=h1`;
const uploaded = Object.freeze({ path: PATH, type: ddbEntry.type.GEORASTER, hash: 'h1', size: 1000, mtime: 1 });
// The entry as the Registry lists it once its build has finished
const built = () => ({ ...uploaded, artifacts: [{ role: 'raster.cog', url: `/orgs/acme/ds/site/build/${PATH}` }] });
const build = state => ({ taskId: 't1', toolId: 'build', path: PATH, state, createdAt: '2026-12-09T10:00:00Z' });

function makeDataset(listed) {
    return {
        org: 'acme', ds: 'site', baseApi: '/orgs/acme/ds/site', getTasks: async () => [],
        remoteUri: path => `ddb://hub.test/acme/site/${path}`,
        listOne: vi.fn(async () => listed())
    };
}

/** The task monitor tells the BuildManager that the list of tasks changed. */
function listChanges(dataset, tasks) {
    taskMonitor.getTasks.mockReturnValue(tasks);
    for (const [event, listener] of taskMonitor.on.mock.calls) if (event === 'tasksUpdated') listener({ dataset });
}

/** The listing of the dataset with the file just uploaded, and its tile. */
function uploadAndShow(dataset, entry) {
    const listing = useDatasetListing(dataset);
    listing.uploaded([{ ...entry }]);
    const tile = mount(EntryThumbnail, { props: { file: listing.files.value[0], size: 128, dataset } });
    return { listing, tile };
}

describe('the tile of a raster just uploaded', () => {
    beforeEach(() => {
        BuildManager.cleanup();
        taskMonitor.on.mockClear();
        taskMonitor.getTasks.mockReturnValue([]);
        vi.spyOn(thumbs, 'fetch').mockReturnValue(THUMB);
    });
    afterEach(() => {
        BuildManager.cleanup();
        vi.restoreAllMocks();
    });

    it('asks for no thumbnail until its build has finished, then for one', async () => {
        const dataset = makeDataset(built);
        const { tile } = uploadAndShow(dataset, uploaded);
        await flushPromises();
        expect(thumbs.fetch).not.toHaveBeenCalled();
        expect(tile.find('img').exists()).toBe(false);
        expect(tile.find('i.icon-file').exists()).toBe(true);

        listChanges(dataset, [build('Enqueued')]);
        await flushPromises();
        listChanges(dataset, [build('Processing')]);
        await flushPromises();
        expect(thumbs.fetch).not.toHaveBeenCalled();
        expect(tile.find('img').exists()).toBe(false);

        listChanges(dataset, [build('Succeeded')]);
        await flushPromises();
        expect(dataset.listOne).toHaveBeenCalledWith(PATH);
        expect(thumbs.fetch).toHaveBeenCalledTimes(1);
        expect(tile.find('img').attributes('src')).toBe(THUMB);

        // Later polls of the same list ask for nothing more
        listChanges(dataset, [build('Succeeded')]);
        await flushPromises();
        expect(thumbs.fetch).toHaveBeenCalledTimes(1);
        tile.unmount();
    });

    it('asks for none while the listing still says the build has not finished', async () => {
        // The entry read again after the build ended is not built (the build made no artifact)
        const dataset = makeDataset(() => ({ ...uploaded, buildStatus: 'failed' }));
        const { tile } = uploadAndShow(dataset, uploaded);
        await flushPromises();

        listChanges(dataset, [build('Processing')]);
        await flushPromises();
        listChanges(dataset, [build('Succeeded')]);
        await flushPromises();

        expect(dataset.listOne).toHaveBeenCalledWith(PATH);
        expect(thumbs.fetch).not.toHaveBeenCalled();
        expect(tile.find('img').exists()).toBe(false);
        expect(tile.find('i.icon-file').exists()).toBe(true);
        tile.unmount();
    });

    // A reader opens the folder while the build of a raster waits for a worker: the listing says it is queued
    it('asks for none when the folder is opened while its build waits, and for one once it is built', async () => {
        const dataset = makeDataset(built);
        const { tile } = uploadAndShow(dataset, { ...uploaded, buildStatus: 'queued' });
        await flushPromises();
        expect(thumbs.fetch).not.toHaveBeenCalled();
        expect(tile.find('.build-badge.queued').exists()).toBe(true);

        listChanges(dataset, [build('Succeeded')]);
        await flushPromises();
        expect(thumbs.fetch).toHaveBeenCalledTimes(1);
        expect(tile.find('img').attributes('src')).toBe(THUMB);
        tile.unmount();
    });

    it('asks at once for the thumbnail of a photo, which needs no build', async () => {
        const dataset = makeDataset(() => null);
        const { tile } = uploadAndShow(dataset, { path: 'a.jpg', type: ddbEntry.type.GEOIMAGE, hash: 'p1', size: 10, mtime: 1 });
        await flushPromises();
        expect(thumbs.fetch).toHaveBeenCalledTimes(1);
        expect(tile.find('img').exists()).toBe(true);
        tile.unmount();
    });
});
