/**
 * buildHelpers: "built" is what the entry lists (libddb's artifacts); the Hangfire job gives
 * progress and failures only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ddb from 'ddb';

const buildManager = vi.hoisted(() => ({ getBuildState: vi.fn(), hasActiveBuild: vi.fn() }));
vi.mock('@/libs/build/buildManager', () => ({
    default: buildManager,
    BUILD_STATES: { AWAITING: 'Awaiting', CREATED: 'Created', ENQUEUED: 'Enqueued', FAILED: 'Failed', PROCESSING: 'Processing', SCHEDULED: 'Scheduled', SUCCEEDED: 'Succeeded' }
}));

const { canBuildFile, getBuildBadge, getBuildBadgeTooltip, isBuildComplete, isFileBuilt, isBuildLoading } = await import('./buildHelpers');

const COG = { role: 'raster.cog', url: '/orgs/o/ds/d/build/h/cog/cog.tif' };
const file = entry => ({ entry: { path: 'ortho.tif', hash: 'h', ...entry } });
const dataset = (current) => ({ listOne: vi.fn(async () => ({ path: 'ortho.tif', hash: 'h', ...current })) });

beforeEach(() => {
    buildManager.getBuildState.mockReset().mockReturnValue(null);
    buildManager.hasActiveBuild.mockReset().mockReturnValue(false);
});

describe('build badge', () => {
    it('shows the status of the entry when there is no job', () => {
        expect(getBuildBadge({}, file({ buildStatus: 'pending' }))).toContain('fa-triangle-exclamation');
        expect(getBuildBadge({}, file({ buildStatus: 'queued' }))).toContain('fa-clock');
        expect(getBuildBadge({}, file({ artifacts: [COG] }))).toBeNull();
    });

    // A file no task builds is not shown as queued: the clock is for a build that comes by itself
    it('shows a file that nothing builds as not built, not queued', () => {
        expect(getBuildBadge({}, file({ buildStatus: 'notBuilt' }))).toContain('fa-gear');
        expect(getBuildBadge({}, file({ buildStatus: 'notBuilt' }))).not.toContain('fa-clock');
        expect(getBuildBadgeTooltip({}, file({ buildStatus: 'notBuilt' }))).toBe('Not built yet: no build is queued for it');
        expect(getBuildBadgeTooltip({}, file({ buildStatus: 'queued' }))).toBe('Queued for processing');
    });

    it('shows the failure of the job, and nothing while a job runs', () => {
        buildManager.getBuildState.mockReturnValue({ currentState: 'Failed' });
        expect(getBuildBadge({}, file({}))).toContain('fa-circle-xmark');
        expect(getBuildBadgeTooltip({}, file({}))).toBe('Build failed');
        buildManager.getBuildState.mockReturnValue({ currentState: 'Processing' });
        expect(getBuildBadge({}, file({ buildStatus: 'queued' }))).toBeNull();
    });

    // The table view: the spinner only while a build runs, the clock while one waits for its turn
    it('shows the clock, not the spinner, while the job waits for its turn, and the spinner once it processes', () => {
        for (const currentState of ['Created', 'Waiting', 'Enqueued', 'Scheduled']) {
            buildManager.getBuildState.mockReturnValue({ currentState });
            expect(isBuildLoading({}, file({ buildStatus: 'queued' })), currentState).toBe(false);
            expect(getBuildBadge({}, file({ buildStatus: 'queued' })), currentState).toContain('fa-clock');
            expect(getBuildBadgeTooltip({}, file({}))).toBe('Queued for processing');
        }
        buildManager.getBuildState.mockReturnValue({ currentState: 'Processing' });
        expect(isBuildLoading({}, file({ buildStatus: 'queued' }))).toBe(true);
        expect(getBuildBadge({}, file({ buildStatus: 'queued' }))).toBeNull();
    });

    it('follows the server without a job: the spinner for "building", the clock for "queued"', () => {
        expect(isBuildLoading({}, file({ buildStatus: 'building' }))).toBe(true);
        expect(getBuildBadge({}, file({ buildStatus: 'building' }))).toBeNull();
        expect(isBuildLoading({}, file({ buildStatus: 'queued' }))).toBe(false);
        expect(getBuildBadge({}, file({ buildStatus: 'queued' }))).toContain('fa-clock');
    });

    it('keeps the on-hold badge and its reason after a job that succeeded', () => {
        buildManager.getBuildState.mockReturnValue({ currentState: 'Succeeded' });
        const held = file({ buildStatus: 'pending', buildMissingDependencies: ['ortho.tfw'], buildAwaitingFiles: true });
        expect(getBuildBadge({}, held)).toContain('fa-triangle-exclamation');
        expect(getBuildBadgeTooltip({}, held)).toContain('ortho.tfw');
    });

    it('says a build waits for files and what to do in the tooltip, and that one on hold without them is retried', () => {
        const waiting = file({ buildStatus: 'pending', buildMissingDependencies: ['model.mtl', 'wall.png'], buildAwaitingFiles: true });
        expect(getBuildBadgeTooltip({}, waiting))
            .toBe('Waiting for files: model.mtl, wall.png. Upload the missing files to this dataset and processing starts by itself.');
        expect(getBuildBadgeTooltip({}, file({ buildStatus: 'pending', buildMissingDependencies: [], buildAwaitingFiles: false })))
            .toBe('Processing is on hold and will be retried automatically.');
    });
});

describe('canBuildFile (the Build button and menu item)', () => {
    const model = entry => file({ path: 'site/model.obj', type: ddb.entry.type.MODEL, ...entry });

    it('offers a build of a buildable file, built or not, failed or on hold for a retry', () => {
        for (const entry of [{}, { artifacts: [COG] }, { buildStatus: 'queued' }, { buildStatus: 'failed' }, { buildStatus: 'notBuilt' },
            { buildStatus: 'pending', buildMissingDependencies: [], buildAwaitingFiles: false }]) {
            expect(canBuildFile({}, model(entry))).toBe(true);
        }
    });

    it('offers none while the file waits for files: its build starts by itself when they are added', () => {
        expect(canBuildFile({}, model({ buildStatus: 'pending', buildMissingDependencies: ['site/model.mtl'], buildAwaitingFiles: true })))
            .toBe(false);
    });

    it('offers none while a build of the file runs, for a file that is not buildable, or without a dataset', () => {
        buildManager.hasActiveBuild.mockReturnValue(true);
        expect(canBuildFile({}, model({}))).toBe(false);
        buildManager.hasActiveBuild.mockReturnValue(false);
        expect(canBuildFile({}, file({ path: 'a.jpg', type: ddb.entry.type.IMAGE }))).toBe(false);
        expect(canBuildFile(null, model({}))).toBe(false);
    });
});

describe('isBuildComplete (download menu)', () => {
    it('needs artifacts and no build status, not a succeeded job', () => {
        buildManager.getBuildState.mockReturnValue({ currentState: 'Succeeded' });
        expect(isBuildComplete({}, file({}))).toBe(false);
        expect(isBuildComplete({}, file({ artifacts: [COG] }))).toBe(true);
        expect(isBuildComplete({}, file({ artifacts: [COG], buildStatus: 'failed' }))).toBe(false);
    });

    it('is false while a build runs', () => {
        buildManager.hasActiveBuild.mockReturnValue(true);
        expect(isBuildComplete({}, file({ artifacts: [COG] }))).toBe(false);
    });
});

describe('isFileBuilt', () => {
    it('trusts an entry that lists a complete build: no request', async () => {
        const ds = dataset({});
        expect(await isFileBuilt(ds, file({ artifacts: [COG] }))).toBe(true);
        expect(ds.listOne).not.toHaveBeenCalled();
    });

    it('lists the entry once when the held one shows no build (it may have finished since)', async () => {
        const ds = dataset({ artifacts: [COG] });
        expect(await isFileBuilt(ds, file({ buildStatus: 'queued' }))).toBe(true);
        expect(ds.listOne).toHaveBeenCalledTimes(1);
        expect(await isFileBuilt(dataset({ buildStatus: 'failed' }), file({}))).toBe(false);
    });

    it('is false while a build runs, without a request', async () => {
        buildManager.hasActiveBuild.mockReturnValue(true);
        const ds = dataset({ artifacts: [COG] });
        expect(await isFileBuilt(ds, file({ artifacts: [COG] }))).toBe(false);
        expect(ds.listOne).not.toHaveBeenCalled();
    });

    it('is false (and says why in the console) when the entry cannot be listed', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const ds = { listOne: vi.fn(async () => { throw new Error('gone'); }) };
        expect(await isFileBuilt(ds, file({}))).toBe(false);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });
});
