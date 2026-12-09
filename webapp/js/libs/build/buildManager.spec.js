/**
 * BuildManager: the jobs give progress and failures; whether new files still need a build is
 * what their entries list, not whether a job once succeeded.
 */
import { describe, it, expect, vi } from 'vitest';
import ddb from 'ddb';
import reg from '@/libs/api/sharedRegistry';

vi.mock('@/libs/tasks/taskMonitor', () => ({ default: { on: vi.fn(), off: vi.fn(), getTasks: vi.fn(() => []), isLoaded: vi.fn(() => true), acquire: vi.fn(), release: vi.fn(), forceRefresh: vi.fn(), listRequests: vi.fn(() => 0), onFilesAdded: vi.fn() } }));
const { default: manager } = await import('./buildManager');

const T = ddb.entry.type;
const COG = { role: 'raster.cog', url: '/orgs/o/ds/d/build/h/cog/cog.tif' };
const dataset = { baseApi: '/orgs/o/ds/d' };

describe('hasNewBuildableFiles', () => {
    it('is false for entries that are not buildable', () => {
        expect(manager.hasNewBuildableFiles(dataset, [{ path: 'a.jpg', type: T.IMAGE }])).toBe(false);
    });

    it('is false when every buildable entry lists a complete build', () => {
        expect(manager.hasNewBuildableFiles(dataset, [{ path: 'a.tif', type: T.GEORASTER, artifacts: [COG] }])).toBe(false);
    });

    it('is true for a buildable entry with no build, on hold, queued or failed', () => {
        for (const extra of [{}, { buildStatus: 'queued' }, { buildStatus: 'pending' }, { buildStatus: 'failed' }, { artifacts: [COG], buildStatus: 'building' }]) {
            expect(manager.hasNewBuildableFiles(dataset, [{ path: 'a.tif', type: T.GEORASTER, ...extra }])).toBe(true);
        }
    });

    it('does not depend on a job: a job that succeeded does not make the entry built', () => {
        manager._buildByPath.set(manager.getDatasetKey(dataset), new Map([['a.tif', { path: 'a.tif', state: 'Succeeded' }]]));
        expect(manager.hasNewBuildableFiles(dataset, [{ path: 'a.tif', type: T.GEORASTER }])).toBe(true);
        manager._buildByPath.clear();
    });
});

describe('buildable types come from the server', () => {
    it('counts Tiles3D as buildable (the Hub list used to omit it) and follows a changed list', () => {
        const tiles = [{ path: 'city.3tz', type: T.TILES3D }];
        expect(manager.hasNewBuildableFiles(dataset, tiles)).toBe(true);
        reg.features.values = { entryTypes: [{ id: T.TILES3D, buildable: false, thumbnail: 'none' }] };
        expect(manager.hasNewBuildableFiles(dataset, tiles)).toBe(false);
        reg.features.clear();
    });
});

describe('the build state of a file follows the task list', async () => {
    const { computed } = await import('vue');
    const { default: taskMonitor } = await import('@/libs/tasks/taskMonitor');
    const PATH = 'odm_texturing/model.obj';
    const task = (taskId, state, createdAt, path = PATH) => ({ taskId, toolId: 'build', state, path, createdAt });
    const failed = task('5264', 'Failed', '2026-10-26T01:34:31Z');
    const succeeded = task('5296', 'Succeeded', '2026-10-26T02:03:35Z');

    // A registered dataset and the 'tasksUpdated' notification of the task monitor
    function setup(initialTasks, { loaded = true } = {}) {
        manager.cleanup();
        taskMonitor.on.mockClear();
        taskMonitor.isLoaded.mockReturnValue(loaded);
        taskMonitor.getTasks.mockReturnValue(initialTasks);
        const ds = { baseApi: `/orgs/o/ds/${Math.random()}`, listOne: vi.fn(async () => ({ path: PATH, type: T.MODEL })), build: vi.fn(async () => true) };
        manager.registerDataset(ds);
        const [, onTasksUpdated] = taskMonitor.on.mock.calls.find(([event]) => event === 'tasksUpdated');
        const [, onTasksListed] = taskMonitor.on.mock.calls.find(([event]) => event === 'tasksListed');
        const listChanges = tasks => { taskMonitor.getTasks.mockReturnValue(tasks); onTasksUpdated({ dataset: ds }); };
        // The monitor shows the list that answered request number `request` (1: the first one asked for after the build)
        const listed = (request = 1) => onTasksListed({ dataset: ds, request });
        const events = [];
        manager.on('buildStateChanged', e => events.push(e));
        return { ds, listChanges, listed, events, state: () => manager.getBuildState(ds, PATH)?.currentState ?? null };
    }

    // A dataset opened as the page does it: the task monitor has not fetched its list yet
    function setupBeforeFetch() {
        const page = setup([], { loaded: false });
        const fetched = tasks => { taskMonitor.isLoaded.mockReturnValue(true); page.listChanges(tasks); };
        return { ...page, fetched };
    }

    it('is the newest build of the file, not an older one that failed (the list is newest first)', () => {
        const { state } = setup([succeeded, failed]);
        expect(state()).toBe('Succeeded');
    });

    it('drops a failed build once its task is deleted, and says so once', () => {
        const { listChanges, events, state } = setup([failed]);
        listChanges([]);
        expect(state()).toBeNull();
        expect(events).toEqual([expect.objectContaining({ filePath: PATH, previousState: 'Failed', newState: null })]);
    });

    it('shows a new build that succeeded between two looks at the list, and says so once', () => {
        const { listChanges, events, state } = setup([failed]);
        listChanges([succeeded, failed]);
        expect(state()).toBe('Succeeded');
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({ previousState: 'Failed', newState: 'Succeeded' });
    });

    it('says which task started the build that ended', () => {
        const { listChanges, events } = setup([failed]);
        listChanges([{ ...succeeded, parentJobId: 'pg-1' }, failed]);
        expect(events[0]).toMatchObject({ newState: 'Succeeded', parentJobId: 'pg-1' });
    });

    // A build status listed before the page saw a build end is older than that end (libs/build/entryBuild): the job of a
    // build seen to end carries the moment the page saw it, on the page's one clock of reads
    it('marks the end of a build it sees, with a moment after the listings asked for before and before those after', async () => {
        const readOrder = await import('@/libs/ddb/readOrder');
        const { ds, listChanges, events } = setup([failed]);
        expect(manager.getBuildState(ds, PATH).endedMark).toBeUndefined();

        listChanges([task('6000', 'Processing', '2026-10-26T03:00:00Z'), failed]);
        expect(manager.getBuildState(ds, PATH).endedMark).toBeUndefined();
        const before = readOrder.nextReadMark();
        listChanges([task('6000', 'Failed', '2026-10-26T03:00:00Z'), failed]);
        const after = readOrder.nextReadMark();
        const { endedMark } = manager.getBuildState(ds, PATH);
        expect(endedMark).toBeGreaterThan(before);
        expect(endedMark).toBeLessThan(after);
        // The event of the end carries it too, and a later look that changes nothing keeps it
        expect(events.at(-1).buildInfo).toEqual({ path: PATH, currentState: 'Failed', endedMark });
        listChanges([task('6000', 'Failed', '2026-10-26T03:00:00Z'), failed]);
        expect(manager.getBuildState(ds, PATH).endedMark).toBe(endedMark);
    });

    it('marks no end of a build that had ended when the first list came: when it ended is not known', () => {
        const { ds } = setup([failed]);
        expect(manager.getBuildState(ds, PATH)).toEqual({ path: PATH, currentState: 'Failed' });
        const page = setupBeforeFetch();
        page.fetched([failed]);
        expect(manager.getBuildState(page.ds, PATH)).toEqual({ path: PATH, currentState: 'Failed' });
    });

    it('says nothing when the first look at the list loads it', () => {
        const { events } = setup([failed]);
        expect(events).toHaveLength(0);
    });

    it('says nothing when the list is fetched after the dataset opened: past builds did not just end', () => {
        const { fetched, events, state } = setupBeforeFetch();
        fetched([succeeded, task('7', 'Failed', '2026-10-26T01:00:00Z', 'model.gltf')]);
        expect(state()).toBe('Succeeded');
        expect(events).toHaveLength(0);
    });

    it('reports the builds that change after the first fetched list', () => {
        const { fetched, listChanges, events } = setupBeforeFetch();
        fetched([failed]);
        listChanges([succeeded, failed]);
        expect(events).toEqual([expect.objectContaining({ previousState: 'Failed', newState: 'Succeeded' })]);
    });

    it('keeps a build that was just started shown until the list has its task', async () => {
        const { ds, listChanges, events, state } = setup([failed]);
        taskMonitor.forceRefresh.mockReturnValueOnce(new Promise(() => {})); // the list asked for has not answered
        await manager.startBuild(ds, PATH, true);
        expect(state()).toBe('Enqueued');

        listChanges([failed]);
        expect(state()).toBe('Enqueued');

        listChanges([task('5296', 'Processing', '2026-10-26T02:03:35Z'), failed]);
        expect(state()).toBe('Processing');

        // The earlier failure is never reported as the outcome of the new build
        listChanges([succeeded, failed]);
        expect(events.map(e => e.newState)).toEqual(['Processing', 'Succeeded']);
    });

    // The server takes some builds without queueing a job (a .laz under ept-data): no task will ever end the "Enqueued"
    it('stops showing a build that was just started when the list asked for afterwards has no task of it', async () => {
        const { ds, events, state, listed } = setup([failed]);
        await manager.startBuild(ds, PATH, true);
        listed();

        expect(state()).toBe('Failed');
        expect(manager.hasActiveBuild(ds, PATH)).toBe(false);
        // Nothing ended: the old failure is not reported as the outcome of this build
        expect(events).toEqual([]);
    });

    it('shows no build at all once a build of a file that never had one is dropped', async () => {
        const { ds, events, state, listed } = setup([]);
        await manager.startBuild(ds, PATH, false);
        listed();

        expect(state()).toBe(null);
        expect(manager.hasActiveBuild(ds, PATH)).toBe(false);
        expect(events).toEqual([]);
    });

    it('keeps the task of the build when the list asked for afterwards has it', async () => {
        const { ds, listChanges, listed, state } = setup([failed]);
        taskMonitor.forceRefresh.mockImplementationOnce(async () => {
            listChanges([task('5296', 'Enqueued', '2026-10-26T02:03:35Z'), failed]);
            listed();
        });
        await manager.startBuild(ds, PATH, true);
        await Promise.resolve();

        expect(state()).toBe('Enqueued');
        expect(manager.hasActiveBuild(ds, PATH)).toBe(true);
    });

    // The refresh asked for after the build can fail (a network error), or answer after a later poll did
    it('keeps a build that was just started shown when the refresh shows no list, until a list asked for afterwards is shown', async () => {
        const { ds, state, listed, events } = setup([failed]);
        taskMonitor.listRequests.mockReturnValueOnce(4); // four requests were asked for before the server accepted it
        await manager.startBuild(ds, PATH, true);
        await Promise.resolve();
        await Promise.resolve();
        // The refresh is over and no list came: the build is still on its way
        expect(state()).toBe('Enqueued');
        expect(manager.hasActiveBuild(ds, PATH)).toBe(true);

        // A list that answers a request asked before the build was accepted does not decide
        listed(4);
        expect(state()).toBe('Enqueued');

        // The next poll's list, unchanged and without its task: no task will come
        listed(6);
        expect(state()).toBe('Failed');
        expect(events).toEqual([]);
    });

    it('drops a build that was just started once the refresh is over when the monitor does not follow the dataset', async () => {
        const { ds, state } = setup([failed]);
        taskMonitor.listRequests.mockReturnValueOnce(null);
        await manager.startBuild(ds, PATH, true);
        await Promise.resolve();
        expect(state()).toBe('Failed');
    });

    // The server defers the build of a file that waits for files again, and only adds a task for it
    it('starts no build of a file that waits for files, forced or not, and says what it waits for', async () => {
        const { ds, state } = setup([succeeded]);
        ds.listOne.mockResolvedValue({
            path: PATH, type: T.MODEL, buildStatus: 'pending', buildMissingDependencies: ['odm_texturing/model.mtl'], buildAwaitingFiles: true
        });
        const errors = [];
        manager.on('buildError', e => errors.push(e.error));

        for (const force of [false, true]) {
            await expect(manager.startBuild(ds, PATH, force)).rejects.toThrow(
                'Waiting for files: odm_texturing/model.mtl. Upload the missing file to this dataset and processing starts by itself.');
        }

        expect(ds.build).not.toHaveBeenCalled();
        expect(errors).toHaveLength(2);
        expect(state()).toBe('Succeeded');
    });

    it('starts the build of a file on hold for another reason (the server retries it; the user may too)', async () => {
        const { ds } = setup([succeeded]);
        ds.listOne.mockResolvedValue({ path: PATH, type: T.MODEL, buildStatus: 'pending', buildMissingDependencies: [], buildAwaitingFiles: false });

        await manager.startBuild(ds, PATH, true);

        expect(ds.build).toHaveBeenCalledWith(PATH, true);
    });

    describe('a background rebuild (the rebuilds queue serves them one at a time)', () => {
        const rebuild = (state, createdAt = '2026-10-27T00:00:00Z') => ({ ...task('9001', state, createdAt), background: true });

        it('is no build of the file while it waits, whatever its state before processing', () => {
            for (const waiting of ['Enqueued', 'Scheduled', 'Created']) {
                const { ds, state } = setup([rebuild(waiting)]);
                expect(state()).toBeNull();
                expect(manager.hasActiveBuild(ds, PATH)).toBe(false);
            }
        });

        it('is a build in progress once it processes', () => {
            const { ds, state } = setup([rebuild('Processing')]);
            expect(state()).toBe('Processing');
            expect(manager.hasActiveBuild(ds, PATH)).toBe(true);
        });

        it('is not a build that waits for a worker when somebody asked for it: a plain enqueued build is active', () => {
            const { ds, state } = setup([task('9002', 'Enqueued', '2026-10-27T00:00:00Z')]);
            expect(state()).toBe('Enqueued');
            expect(manager.hasActiveBuild(ds, PATH)).toBe(true);
        });

        it('does not bring back an older failed build while it waits', () => {
            const { state } = setup([rebuild('Enqueued'), failed]);
            expect(state()).toBeNull();
        });

        it('starts to show when its turn comes, and says so once', () => {
            const { listChanges, events, state } = setup([rebuild('Enqueued')]);
            listChanges([rebuild('Processing')]);
            expect(state()).toBe('Processing');
            listChanges([rebuild('Succeeded')]);
            expect(state()).toBe('Succeeded');
            expect(events.map(e => [e.previousState, e.newState])).toEqual([[null, 'Processing'], ['Processing', 'Succeeded']]);
        });

        it('is shown when it failed: the failure is no wait', () => {
            const { state } = setup([rebuild('Failed')]);
            expect(state()).toBe('Failed');
        });

        it('leaves the build of a user shown while a rebuild of the file waits', () => {
            const { state } = setup([rebuild('Enqueued', '2026-10-27T00:00:00Z'), task('9003', 'Processing', '2026-10-27T01:00:00Z')]);
            expect(state()).toBe('Processing');
        });

        it('is left out of the builds loadBuilds returns while it waits', async () => {
            const { ds } = setup([rebuild('Enqueued')]);
            expect(await manager.loadBuilds(ds)).toEqual([]);
        });
    });

    it('is reactive: a view that reads it renders again when the list changes', () => {
        const { ds, listChanges } = setup([failed]);
        const shown = computed(() => manager.getBuildState(ds, PATH)?.currentState ?? null);
        expect(shown.value).toBe('Failed');
        listChanges([succeeded, failed]);
        expect(shown.value).toBe('Succeeded');
    });
});

describe('latestTaskByPath', async () => {
    const { latestTaskByPath } = await import('@/libs/tasks/taskStates');
    it('keeps the task created last for each path, in any order', () => {
        const a1 = { taskId: '1', path: 'a', createdAt: '2026-01-01T00:00:00Z' };
        const a2 = { taskId: '2', path: 'a', createdAt: '2026-01-02T00:00:00Z' };
        const b = { taskId: '3', path: 'b', createdAt: '2026-01-01T00:00:00Z' };
        for (const list of [[a1, a2, b], [a2, a1, b], [b, a2, a1]])
            expect(Object.fromEntries(latestTaskByPath(list))).toEqual({ a: a2, b });
        expect(latestTaskByPath([{ taskId: '4', path: null }]).size).toBe(0);
    });
});

describe('following a dataset (registerDataset is counted)', async () => {
    const { default: taskMonitor } = await import('@/libs/tasks/taskMonitor');

    it('keeps the dataset followed until the last view lets go: a viewer opened on the page does not stop the page', () => {
        manager.cleanup();
        taskMonitor.acquire.mockClear();
        taskMonitor.release.mockClear();
        const ds = { baseApi: '/orgs/o/ds/counted' };

        manager.registerDataset(ds); // the dataset page
        manager.registerDataset(ds); // a view of it
        expect(taskMonitor.acquire).toHaveBeenCalledTimes(1);

        manager.unregisterDataset(ds);
        expect(taskMonitor.release).not.toHaveBeenCalled();
        expect(manager.datasets.has(manager.getDatasetKey(ds))).toBe(true);

        manager.unregisterDataset(ds);
        expect(taskMonitor.release).toHaveBeenCalledTimes(1);
        expect(manager.datasets.has(manager.getDatasetKey(ds))).toBe(false);
    });

    it('tells how far the shown build of a file is', () => {
        manager.cleanup();
        const ds = { baseApi: '/orgs/o/ds/progress' };
        taskMonitor.getTasks.mockReturnValue([{ taskId: '1', toolId: 'build', path: 'a.obj', state: 'Processing', progressPercent: 35, createdAt: '2026-11-01T10:00:00Z' }]);
        manager.registerDataset(ds);
        expect(manager.getBuildProgress(ds, 'a.obj')).toBe(35);
        expect(manager.getBuildProgress(ds, 'b.obj')).toBeNull();
        manager.cleanup();
    });
});

describe('event listeners', () => {
    it('removes one listener among many, and a listener that removes itself while told does not skip another', () => {
        manager.cleanup();
        const calls = [];
        const many = Array.from({ length: 1000 }, (_, i) => () => calls.push(i));
        for (const cb of many) manager.on('buildStateChanged', cb);
        manager.off('buildStateChanged', many[500]);
        expect(manager.eventListeners.buildStateChanged.size).toBe(999);

        const leaving = () => { calls.push('leaving'); manager.off('buildStateChanged', leaving); };
        manager.cleanup();
        calls.length = 0;
        const last = () => calls.push('last');
        manager.on('buildStateChanged', leaving);
        manager.on('buildStateChanged', last);
        manager.emit('buildStateChanged', {});
        manager.emit('buildStateChanged', {});
        expect(calls).toEqual(['leaving', 'last', 'last']);
        manager.cleanup();
    });
});
