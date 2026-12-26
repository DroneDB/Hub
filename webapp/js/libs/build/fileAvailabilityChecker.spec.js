/**
 * FileAvailabilityChecker: whether an entry can be opened in a viewer comes from the artifacts
 * the entry lists (libddb's build manifest through Registry), never from a probe.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ddb from 'ddb';
import reg from '@/libs/api/sharedRegistry';
import { markListed, nextReadMark } from '@/libs/ddb/readOrder';

const buildManager = vi.hoisted(() => ({ getBuildState: vi.fn() }));
const taskMonitor = vi.hoisted(() => ({ getTasks: vi.fn(), listReadable: vi.fn(async () => true) }));
vi.mock('@/libs/build/buildManager', () => ({ default: buildManager }));
vi.mock('@/libs/tasks/taskMonitor', () => ({ default: taskMonitor }));

const { default: checker } = await import('./fileAvailabilityChecker');
const T = ddb.entry.type;

const COG = { role: 'raster.cog', url: 'http://localhost:5000/orgs/o/ds/d/build/h/cog/cog.tif', mediaType: 'image/tiff' };
const TILES = { role: 'model.3dtiles', url: '/orgs/o/ds/d/build/m/3dtiles/tileset.json', mediaType: 'application/json' };
const raster = (extra = {}) => ({ path: 'ortho.tif', hash: 'h', type: T.GEORASTER, properties: { projection: 'EPSG:32632' }, ...extra });
const model = (extra = {}) => ({ path: 'house.obj', hash: 'm', type: T.MODEL, ...extra });

/** A dataset whose listing answers `current`, and that fails the test on any probe. */
function datasetListing(current) {
    return {
        listOne: vi.fn(async () => current),
        registry: { headRequest: vi.fn(() => { throw new Error('no probing'); }) },
        Entry: vi.fn(() => { throw new Error('no entry objects needed'); })
    };
}

beforeEach(() => {
    buildManager.getBuildState.mockReset().mockReturnValue(null);
    taskMonitor.getTasks.mockReset().mockReturnValue([]);
});

describe('unified viewer gate', () => {
    it('is ready when the entry lists the artifact its type needs: no request', async () => {
        const dataset = datasetListing(null);
        const result = await checker.check(dataset, raster({ artifacts: [COG] }), 'unified');
        expect(result).toMatchObject({ available: true, status: 'ready' });
        expect(dataset.listOne).not.toHaveBeenCalled();
    });

    it('lists the entry again when its snapshot has no artifact: a build may have finished since the listing', async () => {
        const dataset = datasetListing(model({ artifacts: [TILES] }));
        const result = await checker.check(dataset, model(), 'unified');
        expect(result).toMatchObject({ available: true, status: 'ready' });
        expect(dataset.listOne).toHaveBeenCalledTimes(1);
    });

    it('says the file was never built when the fresh listing has no output and no build is known', async () => {
        const dataset = datasetListing(model());
        const result = await checker.check(dataset, model(), 'unified');
        expect(result).toMatchObject({ available: false, status: 'notBuilt', actions: expect.arrayContaining(['start-build']) });
        expect(result.message).not.toContain('may need to be (re)built');
        expect(dataset.listOne).toHaveBeenCalledTimes(1);
    });

    it('trusts an entry the viewer just listed: no second listing', async () => {
        const dataset = datasetListing(model({ artifacts: [TILES] }));
        const result = await checker.check(dataset, model(), 'unified', { current: true });
        expect(result).toMatchObject({ available: false, status: 'notBuilt' });
        expect(dataset.listOne).not.toHaveBeenCalled();
    });

    // A missing artifact does not give a fixed message: the build state says why (running, on hold, failed)
    describe('a model without its 3D Tiles output', () => {
        const current = { current: true };

        it('is building while a build job runs', async () => {
            buildManager.getBuildState.mockReturnValue({ path: 'house.obj', currentState: 'Processing' });
            const result = await checker.check(datasetListing(null), model(), 'unified', current);
            expect(result).toMatchObject({ available: false, status: 'building', buildState: { currentState: 'Processing' } });
        });

        it('is queued, not building, while the build waits for its turn', async () => {
            taskMonitor.getTasks.mockReturnValue([{ toolId: 'build', path: 'house.obj', state: 'Enqueued' }]);
            const result = await checker.check(datasetListing(null), model(), 'unified', current);
            expect(result).toMatchObject({ available: false, status: 'queued', title: 'File Queued for Processing', actions: ['cancel', 'wait-and-open'] });
            expect(result.message).toContain('Status: Queued');
            expect(result.message).not.toContain('Enqueued');
            expect(result.message).not.toContain('being processed');
        });

        it('is failed after a build that failed', async () => {
            buildManager.getBuildState.mockReturnValue({ path: 'house.obj', currentState: 'Failed' });
            const result = await checker.check(datasetListing(null), model(), 'unified', current);
            expect(result).toMatchObject({ available: false, status: 'failed', actions: expect.arrayContaining(['retry-build']) });
        });

        it('is on hold when the entry says its build waits for files', async () => {
            const held = model({ buildStatus: 'pending', buildMissingDependencies: ['house.mtl'] });
            const result = await checker.check(datasetListing(held), held, 'unified', current);
            expect(result).toMatchObject({ available: false, status: 'blocked' });
        });

        it('is ready once the artifact is listed, though an older job failed', async () => {
            buildManager.getBuildState.mockReturnValue({ path: 'house.obj', currentState: 'Failed' });
            const result = await checker.check(datasetListing(null), model({ artifacts: [TILES] }), 'unified', current);
            expect(result).toMatchObject({ available: true, status: 'ready' });
        });
    });

    // A legacy build (Nexus only) is complete for libddb: a build that is not forced does nothing, so it is a rebuild
    it('a model that has only the Nexus output needs a rebuild for the unified viewer, not a first build', async () => {
        const nxz = { role: 'model.nexus', url: '/orgs/o/ds/d/build/m/nxs/model.nxz' };
        const result = await checker.check(datasetListing(model({ artifacts: [nxz] })), model({ artifacts: [nxz] }), 'unified', { current: true });
        expect(result).toMatchObject({ available: false, status: 'rebuild', title: 'Rebuild Needed', actions: ['cancel', 'retry-build'] });
        expect(result.message).toBe("The file 'house.obj' was built before this viewer could show it: its build has no output for this viewer.\n\nRebuild it to open it here.");
    });

    it('a Nexus-only model whose last build job succeeded is a rebuild too', async () => {
        buildManager.getBuildState.mockReturnValue({ path: 'house.obj', currentState: 'Succeeded' });
        const nxz = { role: 'model.nexus', url: '/orgs/o/ds/d/build/m/nxs/model.nxz' };
        const result = await checker.check(datasetListing(null), model({ artifacts: [nxz] }), 'unified', { current: true });
        expect(result).toMatchObject({ available: false, status: 'rebuild' });
    });

    describe('a model whose 3D Tiles the build could not generate', () => {
        const BM3D = { role: 'model.bm3d', url: '/orgs/o/ds/d/build/m/bm3d/model.bm3d' };
        const SKIPPED = '[19:39:51] [ddb] 3D Tiles generation skipped for house.obj: Could not build 3D Tiles for /srv/house.obj: Obj2Tiles exited with code 1: \n !> Exception: Index was out of range.\n';
        const buildTask = (state = 'Succeeded') => ({ taskId: 't9', toolId: 'build', path: 'house.obj', state, createdAt: '2026-11-17T19:39:15Z' });
        const withLog = (lines, tasks = []) => ({
            ...datasetListing(null),
            getTasks: vi.fn(async () => tasks),
            getTaskLog: vi.fn(async () => ({ cursor: lines.length, lines }))
        });

        it('says so, with the reason from the build log, instead of asking for a rebuild that fails the same way', async () => {
            taskMonitor.getTasks.mockReturnValue([buildTask()]);
            const dataset = withLog(['[19:39:51] model', SKIPPED, '[19:39:51] Done build']);
            const result = await checker.check(dataset, model({ artifacts: [BM3D] }), 'unified', { current: true });
            expect(result).toMatchObject({
                available: false, status: 'not-generated', output: '3D Tiles', reason: 'Index was out of range.', actions: ['close']
            });
            expect(result.message).toBe("The 3D Tiles of 'house.obj' could not be generated: Index was out of range.");
            expect(dataset.getTaskLog).toHaveBeenCalledWith('t9');
        });

        it('finds the build task in the task list of the dataset when the page has none', async () => {
            const dataset = withLog([SKIPPED], [buildTask()]);
            const result = await checker.check(dataset, model({ artifacts: [BM3D] }), 'unified', { current: true });
            expect(result).toMatchObject({ status: 'not-generated' });
            expect(dataset.getTasks).toHaveBeenCalledWith(expect.objectContaining({ toolId: 'build' }));
        });

        // A visitor or a user who is not a member of the organization: the Registry refuses them the task list
        it('asks for no task list when the user may not read the tasks of the dataset', async () => {
            taskMonitor.getTasks.mockReturnValue([]);
            taskMonitor.listReadable.mockResolvedValueOnce(false);
            const dataset = withLog([SKIPPED], [buildTask()]);
            const result = await checker.check(dataset, model({ artifacts: [BM3D] }), 'unified', { current: true });
            expect(dataset.getTasks).not.toHaveBeenCalled();
            expect(dataset.getTaskLog).not.toHaveBeenCalled();
            expect(result).toMatchObject({ status: 'rebuild' });
        });

        it('still asks for a rebuild when the log names no skipped output (a build older than 3D Tiles)', async () => {
            taskMonitor.getTasks.mockReturnValue([buildTask()]);
            const result = await checker.check(withLog(['[19:39:51] Done build']), model({ artifacts: [BM3D] }), 'unified', { current: true });
            expect(result).toMatchObject({ status: 'rebuild' });
        });

        // libddb 2.8 records the failure on the entry: no task log is read, and the reason is the tiler's
        const recorded = (warning, code = '3dtiles-not-generated') => model({ artifacts: [BM3D], properties: { warning, warningCode: code } });

        it('says so from the warning of the entry, without reading the build log', async () => {
            taskMonitor.getTasks.mockReturnValue([buildTask()]);
            const dataset = withLog(['[19:39:51] Done build']);
            const entry = recorded('3D Tiles not generated: Vertex color count (40) does not match vertex count (48).\nTextures outside the dataset left out: ../t.png');
            const result = await checker.check(dataset, entry, 'unified', { current: true });
            expect(result).toMatchObject({
                available: false, status: 'not-generated', output: '3D Tiles',
                reason: 'Vertex color count (40) does not match vertex count (48).', actions: ['close']
            });
            expect(dataset.getTaskLog).not.toHaveBeenCalled();
            expect(dataset.getTasks).not.toHaveBeenCalled();
        });

        it('opens the model viewer of a model whose 3D Tiles were not generated: its bm3d output is there', async () => {
            const entry = recorded('3D Tiles not generated: Obj2Tiles failed on this model');
            const result = await checker.check(datasetListing(null), entry, 'model', { current: true });
            expect(result).toMatchObject({ available: true, status: 'ready' });
        });

        it('reads the build log when the warning of the entry is not about the 3D Tiles', async () => {
            taskMonitor.getTasks.mockReturnValue([buildTask()]);
            const dataset = withLog([SKIPPED]);
            const entry = recorded('Textures outside the dataset left out: ../t.png', 'textures-outside-dataset');
            const result = await checker.check(dataset, entry, 'unified', { current: true });
            expect(result).toMatchObject({ status: 'not-generated', reason: 'Index was out of range.' });
            expect(dataset.getTaskLog).toHaveBeenCalledWith('t9');
        });

        it('does not name the 3D Tiles of the log to a viewer that needs the bm3d output: it is a rebuild', async () => {
            taskMonitor.getTasks.mockReturnValue([buildTask()]);
            const dataset = withLog([SKIPPED]);
            // Built (its 3D Tiles are listed) but without the bm3d output the model viewer reads
            const result = await checker.check(dataset, model({ artifacts: [TILES] }), 'model', { current: true });
            expect(result).toMatchObject({ available: false, status: 'rebuild', actions: ['cancel', 'retry-build'] });
            expect(result.message).not.toContain('3D Tiles');
        });

        it('reads the log of the newest build of the file, whatever order the task lists are in', async () => {
            const older = { ...buildTask('Succeeded'), taskId: 't1', createdAt: '2026-11-16T10:00:00Z' };
            taskMonitor.getTasks.mockReturnValue([buildTask(), older]);
            const dataset = withLog([SKIPPED]);
            await checker.check(dataset, model({ artifacts: [BM3D] }), 'unified', { current: true });
            expect(dataset.getTaskLog).toHaveBeenCalledWith('t9');
        });

        it('still asks for a rebuild when the log cannot be read', async () => {
            taskMonitor.getTasks.mockReturnValue([buildTask()]);
            const dataset = withLog([SKIPPED]);
            dataset.getTaskLog.mockRejectedValue(new Error('403'));
            const result = await checker.check(dataset, model({ artifacts: [BM3D] }), 'unified', { current: true });
            expect(result).toMatchObject({ status: 'rebuild' });
        });
    });

    it('a failed listing is an error, not a missing artifact', async () => {
        const dataset = datasetListing(null);
        dataset.listOne.mockRejectedValue(new Error('network down'));
        await expect(checker.check(dataset, model(), 'unified')).rejects.toThrow('network down');
    });
});

describe('model viewer gate: either multiresolution model opens it', () => {
    const BM3D = { role: 'model.bm3d', url: '/orgs/o/ds/d/build/m/bm3d/model.bm3d' };
    const NXZ = { role: 'model.nexus', url: '/orgs/o/ds/d/build/m/nxs/model.nxz' };

    it.each([['bm3d', BM3D], ['Nexus', NXZ]])('is ready with the %s model listed: no request', async (_, artifact) => {
        const dataset = datasetListing(null);
        const result = await checker.check(dataset, model({ artifacts: [artifact] }), 'model');
        expect(result).toMatchObject({ available: true, status: 'ready' });
        expect(dataset.listOne).not.toHaveBeenCalled();
    });

    it('is not ready with only the 3D Tiles listed: the model is built, so it needs a rebuild', async () => {
        const result = await checker.check(datasetListing(model({ artifacts: [TILES] })), model({ artifacts: [TILES] }), 'model', { current: true });
        expect(result).toMatchObject({ available: false, status: 'rebuild' });
    });

    it('says a build failed, with why from the error of its build task', async () => {
        const error = 'Could not build bm3d file for [server path][dataset]/house.obj: bm3d exited with code 2: bm3d: building ' +
            '[server path][dataset]/house.obj (0 s) bm3d: invalid input: The input holds no triangles: [server path][dataset]/house.obj';
        const dataset = { ...datasetListing(null), getTasks: vi.fn(async () => [{ taskId: '7', toolId: 'build', path: 'house.obj', state: 'Failed', error }]) };
        const result = await checker.check(dataset, model({ buildStatus: 'failed' }), 'model', { current: true });
        expect(result).toMatchObject({ available: false, status: 'failed', reason: 'The input holds no triangles' });
        // The task list of the page is read first
        taskMonitor.getTasks.mockReturnValue([{ taskId: '8', toolId: 'build', path: 'house.obj', state: 'Failed', error: 'Could not build bm3d file for /x/house.obj: bm3d: out of memory' }]);
        expect(await checker.check(dataset, model({ buildStatus: 'failed' }), 'model', { current: true })).toMatchObject({ reason: 'bm3d: out of memory' });
        expect(dataset.getTasks).toHaveBeenCalledTimes(1);
    });

    it('says a build failed without a reason when its task does not say, or the tasks cannot be read', async () => {
        const silent = { ...datasetListing(null), getTasks: vi.fn(async () => [{ taskId: '7', toolId: 'build', path: 'house.obj', state: 'Failed' }]) };
        const result = await checker.check(silent, model({ buildStatus: 'failed' }), 'model', { current: true });
        expect(result.status).toBe('failed');
        expect(result.reason).toBeUndefined();
        const unreadable = { ...datasetListing(null), getTasks: vi.fn(async () => { throw new Error('403'); }) };
        expect(await checker.check(unreadable, model({ buildStatus: 'failed' }), 'model', { current: true })).toMatchObject({ status: 'failed' });
    });

    it('lists the entry again when its snapshot has no model: a build may have finished since', async () => {
        const dataset = datasetListing(model({ artifacts: [BM3D] }));
        const result = await checker.check(dataset, model(), 'model');
        expect(result).toMatchObject({ available: true, status: 'ready' });
        expect(dataset.listOne).toHaveBeenCalledTimes(1);
    });
});

describe('buildable file: the artifacts decide, the job explains', () => {
    const job = currentState => ({ path: 'ortho.tif', currentState });

    it('is ready when the entry lists the artifact, whatever the job history says', async () => {
        buildManager.getBuildState.mockReturnValue(job('Failed'));
        const dataset = datasetListing(null);
        const result = await checker.check(dataset, raster({ artifacts: [COG] }), 'map');
        expect(result).toMatchObject({ available: true, status: 'ready' });
        expect(dataset.listOne).not.toHaveBeenCalled();
    });

    it('is not ready because a job succeeded: no output listed means not built (a job that succeeded says nothing about the output)', async () => {
        buildManager.getBuildState.mockReturnValue(job('Succeeded'));
        const dataset = datasetListing(raster());
        const result = await checker.check(dataset, raster(), 'map');
        expect(result).toMatchObject({ available: false, status: 'notBuilt' });
        expect(result.actions).toContain('start-build');
    });

    it('says the build is on hold when the job succeeded but the server reports missing dependencies', async () => {
        buildManager.getBuildState.mockReturnValue(job('Succeeded'));
        const dataset = datasetListing(raster({ buildStatus: 'pending', buildMissingDependencies: ['ortho.tfw'], buildAwaitingFiles: true }));
        const result = await checker.check(dataset, raster(), 'map');
        expect(result).toMatchObject({ available: false, status: 'blocked' });
        expect(result.message).toContain('ortho.tfw');
    });

    it('says a build waits for files, names them and says that uploading them starts it', async () => {
        const dataset = datasetListing(raster({ buildStatus: 'pending', buildMissingDependencies: ['ortho.tfw'], buildAwaitingFiles: true }));
        const result = await checker.check(dataset, raster(), 'map');
        expect(result).toMatchObject({ available: false, status: 'blocked', title: 'Waiting for Files' });
        expect(result.message).toContain('Waiting for files: ortho.tfw.');
        expect(result.message).toContain('Upload the missing file to this dataset and processing starts by itself.');
    });

    // The server defers the build of a file that waits for files again: its build starts when the files arrive
    it('offers no retry for a build that waits for files, and one for a build on hold for another reason', async () => {
        const waiting = datasetListing(raster({ buildStatus: 'pending', buildMissingDependencies: ['ortho.tfw'], buildAwaitingFiles: true }));
        expect(await checker.check(waiting, raster(), 'map')).toMatchObject({ status: 'blocked', awaitingFiles: true, actions: ['close'] });

        const held = datasetListing(raster({ buildStatus: 'pending', buildMissingDependencies: [], buildAwaitingFiles: false }));
        expect(await checker.check(held, raster(), 'map'))
            .toMatchObject({ status: 'blocked', awaitingFiles: false, actions: ['cancel', 'retry-build'] });
    });

    it('says a build on hold without missing files will be retried automatically', async () => {
        const dataset = datasetListing(raster({ buildStatus: 'pending', buildMissingDependencies: [], buildAwaitingFiles: false }));
        const result = await checker.check(dataset, raster(), 'map');
        expect(result).toMatchObject({ available: false, status: 'blocked', title: 'Processing On Hold' });
        expect(result.message).toContain('will be retried automatically');
        expect(result.message).not.toContain('Waiting for files');
    });

    it('finds a build that finished after the explorer listed the entry, with one listing and no job', async () => {
        const dataset = datasetListing(raster({ artifacts: [COG] }));
        const result = await checker.check(dataset, raster({ buildStatus: 'queued' }), 'map');
        expect(result).toMatchObject({ available: true, status: 'ready' });
        expect(dataset.listOne).toHaveBeenCalledTimes(1);
    });

    it('shows progress from a running job without asking the server about the entry', async () => {
        buildManager.getBuildState.mockReturnValue(job('Processing'));
        const dataset = datasetListing(null);
        const result = await checker.check(dataset, raster(), 'map');
        expect(result).toMatchObject({ available: false, status: 'building', actions: ['cancel', 'wait-and-open'] });
        expect(result.buildState).toEqual(job('Processing'));
        expect(dataset.listOne).not.toHaveBeenCalled();
    });

    it('a running job of the task monitor counts even when the build cache holds an ended one', async () => {
        buildManager.getBuildState.mockReturnValue(job('Succeeded'));
        taskMonitor.getTasks.mockReturnValue([{ toolId: 'build', path: 'ortho.tif', state: 'Enqueued' }]);
        const result = await checker.check(datasetListing(null), raster(), 'map');
        expect(result.status).toBe('queued');
    });

    it('opens an entry that lists its output while a background rebuild of it only waits', async () => {
        taskMonitor.getTasks.mockReturnValue([{ toolId: 'build', path: 'ortho.tif', state: 'Enqueued', background: true }]);
        const result = await checker.check(datasetListing(null), raster({ artifacts: [COG] }), 'map', { current: true });
        expect(result).toMatchObject({ available: true, status: 'ready' });
    });

    it('shows the progress of a background rebuild once it processes', async () => {
        taskMonitor.getTasks.mockReturnValue([{ toolId: 'build', path: 'ortho.tif', state: 'Processing', background: true }]);
        const result = await checker.check(datasetListing(null), raster({ artifacts: [COG] }), 'map', { current: true });
        expect(result.status).toBe('building');
    });

    it('shows the failure of the job', async () => {
        buildManager.getBuildState.mockReturnValue(job('Failed'));
        const result = await checker.check(datasetListing(raster({ buildStatus: 'failed' })), raster({ buildStatus: 'failed' }), 'map');
        expect(result).toMatchObject({ available: false, status: 'failed', buildState: job('Failed') });
        expect(result.actions).toContain('details');
    });

    it('shows a failed build the server reports when this page has no job for it', async () => {
        const dataset = datasetListing(raster({ buildStatus: 'failed' }));
        const result = await checker.check(dataset, raster({ buildStatus: 'failed' }), 'map');
        expect(result).toMatchObject({ available: false, status: 'failed' });
    });

    it('shows a build the server sees running that this page has no job for (started elsewhere)', async () => {
        const dataset = datasetListing(raster({ buildStatus: 'building' }));
        const result = await checker.check(dataset, raster({ buildStatus: 'building' }), 'map');
        expect(result).toMatchObject({ available: false, status: 'building' });
    });

    it('reports a job state it does not know as an invalid state', async () => {
        buildManager.getBuildState.mockReturnValue(job('Deleted'));
        const result = await checker.check(datasetListing(raster()), raster(), 'map');
        expect(result.status).toBe('unknown');
    });

    it('a view without a required artifact is ready when the build is complete', async () => {
        const ready = await checker.check(datasetListing(null), model({ artifacts: [TILES] }), 'map');
        expect(ready.available).toBe(true);
        const notReady = await checker.check(datasetListing(model({ buildStatus: 'notBuilt' })), model(), 'map');
        expect(notReady.status).toBe('notBuilt');
    });

    // "queued" from the server is a build task that waits for its turn: it runs by itself, so none is offered
    it('waits for a build task the server says is queued that this page has no job for', async () => {
        const dataset = datasetListing(raster({ buildStatus: 'queued' }));
        const result = await checker.check(dataset, raster({ buildStatus: 'queued' }), 'map');
        expect(result).toMatchObject({ available: false, status: 'queued', title: 'File Queued for Processing' });
        expect(result.message).toContain('Status: Queued');
        expect(result.actions).not.toContain('start-build');
    });

    // The window says the words of the tiles, never the name of a task state
    it('says Building… for a build that runs, by its job or by the server', async () => {
        buildManager.getBuildState.mockReturnValue(job('Processing'));
        const byJob = await checker.check(datasetListing(null), raster(), 'map');
        expect(byJob).toMatchObject({ status: 'building', title: 'File Being Processed' });
        expect(byJob.message).toContain('Status: Building\u2026');
        expect(byJob.message).not.toContain('Processing\n');

        buildManager.getBuildState.mockReturnValue(null);
        const byServer = await checker.check(datasetListing(raster({ buildStatus: 'building' })), raster(), 'map');
        expect(byServer).toMatchObject({ status: 'building', buildState: null });
        expect(byServer.message).toContain('Status: Building\u2026');
    });

    // A build of a companion file runs under its path: the server's word that the file builds wins over its own job that
    // waits, as in the tiles
    it('is building when its job waits and the server says it builds', async () => {
        buildManager.getBuildState.mockReturnValue(job('Enqueued'));
        const result = await checker.check(datasetListing(null), raster({ buildStatus: 'building' }), 'map');
        expect(result.status).toBe('building');
    });

    // The latest word wins: a build the server listed as under way, whose job the page then saw fail, has failed
    it('says the build failed when its job is seen to fail after the listing that says it is under way', async () => {
        const listed = markListed([raster({ buildStatus: 'building' })], nextReadMark())[0];
        buildManager.getBuildState.mockReturnValue({ ...job('Failed'), endedMark: nextReadMark() });
        const result = await checker.check(datasetListing(null), listed, 'map', { current: true });
        expect(result.status).toBe('failed');
    });

    it('keeps the build the server lists as under way when the job failed before that listing', async () => {
        buildManager.getBuildState.mockReturnValue({ ...job('Failed'), endedMark: nextReadMark() });
        const listed = markListed([raster({ buildStatus: 'queued' })], nextReadMark())[0];
        const result = await checker.check(datasetListing(null), listed, 'map', { current: true });
        expect(result.status).toBe('queued');
    });

    // "notBuilt": no task builds it, so the user is not told that processing starts by itself, and is not offered to wait
    it('offers to build a file that nothing builds, and does not say that its processing starts by itself', async () => {
        const dataset = datasetListing(raster({ buildStatus: 'notBuilt' }));
        const result = await checker.check(dataset, raster({ buildStatus: 'notBuilt' }), 'map');
        expect(result).toMatchObject({ available: false, status: 'notBuilt', actions: ['cancel', 'start-build'] });
        expect(result.message).toContain('no processing of it is queued');
        expect(result.message).not.toContain('will start automatically');
    });

    it('never probes: the registry client is not asked for a file', async () => {
        const dataset = datasetListing(raster());
        await checker.check(dataset, raster(), 'map');
        expect(dataset.registry.headRequest).not.toHaveBeenCalled();
    });
});

describe('which types need a build (the server decides)', () => {
    const served = (buildableIds) => ({
        entryTypes: [3, 4, 14, 16].map(id => ({ id, name: String(id), buildable: buildableIds.includes(id), thumbnail: 'none', sidecarExtensions: [], roles: [] }))
    });

    it('opens a type the server does not build without looking at any build', async () => {
        reg.features.values = served([14]);
        const dataset = datasetListing(null);
        const result = await checker.check(dataset, raster(), 'map');
        expect(result).toMatchObject({ available: true, status: 'ready' });
        expect(dataset.listOne).not.toHaveBeenCalled();
        reg.features.clear();
    });

    it('asks for the build of a type the server builds and the Hub never listed', async () => {
        reg.features.values = served([14, 16]);
        const tiles = { path: 'city.3tz', hash: 't', type: T.TILES3D };
        const result = await checker.check(datasetListing(tiles), tiles, 'unified', { current: true });
        expect(result).toMatchObject({ available: false, status: 'notBuilt' });
        reg.features.clear();
    });
});

// A georaster with no coordinate system, or a local one, has no place on the map, and a build of it fails until one is set
describe('a georaster that has no position on the map', () => {
    const LOCAL = 'LOCAL_CS["Arbitrary",UNIT["metre",1]]';
    const COMPOUND_LOCAL = 'COMPD_CS["x",LOCAL_CS["Arbitrary",UNIT["metre",1]],VERT_CS["h",VERT_DATUM["d",2005],UNIT["metre",1]]]';

    it.each([
        ['has no projection', raster({ properties: {} })],
        ['has an empty one', raster({ properties: { projection: '' } })],
        ['has a local one', raster({ properties: { projection: LOCAL } })],
        ['has a compound one whose horizontal part is local', raster({ properties: { projection: COMPOUND_LOCAL } })]
    ])('is told so, with no build to start, when it %s', async (_, entry) => {
        const result = await checker.check(datasetListing(entry), entry, 'map');
        expect(result).toMatchObject({ available: false, status: 'no-crs', title: 'No Coordinate System', actions: ['close', 'set-crs'] });
        expect(result.message).toContain("The file 'ortho.tif' has a local coordinate system or none, so it has no position on the map.");
    });

    it('is told so before the failure of its build, which says nothing of the cause', async () => {
        const entry = raster({ properties: {}, buildStatus: 'failed' });
        buildManager.getBuildState.mockReturnValue({ path: 'ortho.tif', currentState: 'Failed' });
        const result = await checker.check(datasetListing(entry), entry, 'map');
        expect(result).toMatchObject({ status: 'no-crs', actions: ['close', 'set-crs'] });
    });

    it('is not told so for a georaster with a coordinate system: its failure is a failure', async () => {
        const failed = raster({ buildStatus: 'failed' });
        buildManager.getBuildState.mockReturnValue({ path: 'ortho.tif', currentState: 'Failed' });
        expect(await checker.check(datasetListing(failed), failed, 'map')).toMatchObject({ status: 'failed' });
    });
});

// A DWG on a server without the converter is not a corrupted file and a build cannot help
describe('a vector that the server cannot read', () => {
    const dwg = (extra = {}) => ({
        path: 'house_plan.dwg', hash: 'd', type: T.VECTOR,
        properties: { warning: 'vector parse failed: DWG support needs dwg2dxf (LibreDWG); set DDB_DWG2DXF_PATH or install dwg2dxf next to ddb', warningCode: 'dwg-converter-missing' },
        ...extra
    });

    it('tells the user, with no retry or build action, and keeps the setup text for the administrator', async () => {
        const entry = dwg();
        const result = await checker.check(datasetListing(entry), entry, 'map');
        expect(result).toMatchObject({
            available: false, status: 'unsupported', title: 'DWG Not Supported',
            message: 'DWG drawings cannot be read on this server; export the drawing as DXF and upload that.',
            actions: ['close', 'details'],
            hint: 'The server needs the dwg2dxf converter (LibreDWG): install dwg2dxf next to ddb, or set DDB_DWG2DXF_PATH. '
            + 'Then rescan the dataset (Dataset Settings, Rescan Dataset; the Registry endpoint is POST /orgs/{org}/ds/{ds}/rescan): '
            + 'the drawings already in it keep their warning until they are indexed again.'
        });
        expect(result.actions).not.toContain('retry-build');
        expect(result.actions).not.toContain('start-build');
        expect(result.message).not.toContain('corrupted');
        expect(result.message).not.toContain('DDB_DWG2DXF_PATH');
    });

    it('does so also when a build of it failed (the job says Failed, the code says why)', async () => {
        const entry = dwg({ buildStatus: 'failed' });
        buildManager.getBuildState.mockReturnValue({ path: 'house_plan.dwg', currentState: 'Failed' });
        const result = await checker.check(datasetListing(entry), entry, 'map');
        expect(result).toMatchObject({ available: false, status: 'unsupported' });
        expect(result.actions).not.toContain('retry-build');
    });

    it('keeps the generic failure, with its retry, for a failed vector without the code', async () => {
        const entry = dwg({ properties: { warning: 'vector parse failed: something else' }, buildStatus: 'failed' });
        buildManager.getBuildState.mockReturnValue({ path: 'house_plan.dwg', currentState: 'Failed' });
        const result = await checker.check(datasetListing(entry), entry, 'map');
        expect(result).toMatchObject({ available: false, status: 'failed' });
        expect(result.actions).toContain('retry-build');
    });
});

// The drawing viewer reads a DXF as it is, and a DWG through the DXF its build made of it
describe('drawing viewer gate', () => {
    const DXF = { role: 'vector.dxf', url: '/orgs/o/ds/d/build/d/vec/drawing.dxf', mediaType: 'image/vnd.dxf' };
    const dxf = (extra = {}) => ({ path: 'plan.dxf', hash: 'x', type: T.VECTOR, properties: { georeferenced: false }, ...extra });
    const dwg = (extra = {}) => ({ path: 'plan.dwg', hash: 'w', type: T.VECTOR, properties: { georeferenced: false }, ...extra });
    const job = currentState => ({ path: 'plan.dxf', currentState });

    it.each([
        ['with no build at all', dxf({ buildStatus: 'notBuilt' }), null],
        ['whose build job runs', dxf(), job('Processing')],
        ['whose build waits for its turn', dxf(), job('Enqueued')],
        ['whose build failed', dxf({ buildStatus: 'failed' }), job('Failed')],
        ['whose build waits for files', dxf({ buildStatus: 'pending' }), null],
        ['indexed by an older libddb (no is3d, no artifacts)', dxf({ properties: {} }), null],
        ['of a georeferenced drawing', dxf({ properties: { georeferenced: true } }), null],
        ['of an uppercase name', dxf({ path: 'PLAN.DXF' }), job('Processing')]
    ])('a DXF %s opens: it is read as it is, with no listing', async (_, entry, running) => {
        buildManager.getBuildState.mockReturnValue(running);
        const dataset = datasetListing(null);
        expect(await checker.check(dataset, entry, 'drawing')).toMatchObject({ available: true, status: 'ready' });
        expect(dataset.listOne).not.toHaveBeenCalled();
    });

    it('a DXF that has no file in the dataset is not found', async () => {
        expect(await checker.check(datasetListing(null), dxf({ hash: undefined }), 'drawing')).toMatchObject({ available: false, status: 'not-found' });
    });

    it('a DWG needs the DXF artifact, and is ready with it whatever its older jobs say', async () => {
        buildManager.getBuildState.mockReturnValue({ path: 'plan.dwg', currentState: 'Failed' });
        const entry = dwg({ artifacts: [DXF] });
        expect(await checker.check(datasetListing(entry), entry, 'drawing', { current: true })).toMatchObject({ available: true, status: 'ready' });
    });

    it.each([
        ['built before the DXF was made (no artifact: a rebuild makes it)', dwg({ artifacts: [{ role: 'vector.local', url: '/l' }] }), null, { status: 'rebuild', title: 'Rebuild Needed', actions: ['cancel', 'retry-build'] }],
        ['not built', dwg({ buildStatus: 'notBuilt' }), null, { status: 'notBuilt', actions: expect.arrayContaining(['start-build']) }],
        ['whose build runs', dwg(), { path: 'plan.dwg', currentState: 'Processing' }, { status: 'building' }],
        ['whose build waits for its turn', dwg(), { path: 'plan.dwg', currentState: 'Enqueued' }, { status: 'queued' }],
        ['whose build failed', dwg({ buildStatus: 'failed' }), { path: 'plan.dwg', currentState: 'Failed' }, { status: 'failed', actions: expect.arrayContaining(['retry-build']) }],
        ['on a server without the converter', dwg({ properties: { georeferenced: false, warningCode: 'dwg-converter-missing', warning: 'DWG support needs dwg2dxf' } }), null,
            { status: 'unsupported', title: 'DWG Not Supported', actions: ['close', 'details'] }],
        ['indexed by an older libddb (no is3d, no artifacts)', dwg({ properties: {}, artifacts: [{ role: 'vector.gpkg', url: '/g' }] }), null, { status: 'rebuild' }]
    ])('a DWG %s does not open', async (_, entry, running, expected) => {
        buildManager.getBuildState.mockReturnValue(running);
        const result = await checker.check(datasetListing(entry), entry, 'drawing', { current: true });
        expect(result).toMatchObject({ available: false, ...expected });
    });

    it('asks the DXF artifact of a DWG only: a DXF, and a view of another kind, ask what they asked before', () => {
        expect(checker.getRequiredArtifact(T.VECTOR, 'drawing', dwg())).toBe('vector.dxf');
        expect(checker.getRequiredArtifact(T.VECTOR, 'drawing', dxf())).toBeNull();
        expect(checker.getRequiredArtifact(T.VECTOR, 'drawing')).toBeNull();
        expect(checker.getRequiredArtifact(T.VECTOR, 'unified', dwg())).toBe('vector.local');
    });
});

// A video plays and shows on the map from its own file: its build makes the flight track only
describe('a video with a position', () => {
    it.each([['not built'], ['whose build failed', 'failed'], ['whose build waits', 'queued']])('%s opens', async (_, buildStatus) => {
        const video = { path: 'DJI_0316.MP4', hash: 'v', type: T.GEOVIDEO, buildStatus };
        const dataset = datasetListing(null);
        expect(await checker.check(dataset, video, 'map')).toMatchObject({ available: true, status: 'ready' });
        expect(dataset.listOne).not.toHaveBeenCalled();
    });
});
