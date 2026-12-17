/**
 * useViewerBuild: a viewer that cannot open its file yet shows the build state with Build / Rebuild
 * (for somebody who can write), 'Building… 40 %' while it runs, and loads the file again when the build ends.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { effectScope, ref } from 'vue';

vi.mock('@/libs/tasks/taskMonitor', () => ({
    default: {
        on: vi.fn(), off: vi.fn(), getTasks: vi.fn(() => []), isLoaded: vi.fn(() => true),
        acquire: vi.fn(), release: vi.fn(), forceRefresh: vi.fn(), onFilesAdded: vi.fn()
    }
}));
const { default: taskMonitor } = await import('@/libs/tasks/taskMonitor');
const { default: BuildManager } = await import('@/libs/build/buildManager');
const { useViewerBuild, isBuildWait, notGeneratedWords } = await import('./useViewerBuild');
const { can, permissionsOfLevel } = await import('@/libs/datasetPermissions');
const { markListed, nextReadMark } = await import('@/libs/ddb/readOrder');

const PATH = 'model/OfficePlan.obj';
const dataset = { baseApi: '/orgs/o/ds/d', org: 'o', ds: 'd' };
const task = (state, extra = {}) => ({ taskId: 't1', toolId: 'build', path: PATH, state, createdAt: '2026-11-01T10:00:00Z', ...extra });
const availability = (status, extra = {}) => ({ available: false, status, title: '', message: '', actions: [], ...extra });

function listChanges(tasks) {
    taskMonitor.getTasks.mockReturnValue(tasks);
    const handler = taskMonitor.on.mock.calls.filter(([event]) => event === 'tasksUpdated').map(c => c[1]).at(-1);
    handler({ dataset });
}

function setup({ canWrite = true, level = canWrite ? 1 : 0, reload = vi.fn(), alternative = undefined } = {}) {
    const scope = effectScope();
    const wait = scope.run(() => useViewerBuild({ dataset, path: () => PATH, permissions: ref(permissionsOfLevel(level)), reload, alternative }));
    return { wait, reload, scope };
}

describe('useViewerBuild', () => {
    beforeEach(() => {
        BuildManager.cleanup();
        taskMonitor.on.mockClear();
        taskMonitor.getTasks.mockReturnValue([]);
        vi.restoreAllMocks();
    });

    it('says why the build could not make the output, offers no rebuild that fails the same way, and links another viewer', () => {
        const link = { label: 'Open in the model viewer', icon: 'fa-solid fa-cube', to: { name: 'Model' } };
        const { wait, scope } = setup({ alternative: () => link });
        const result = availability('not-generated', { output: '3D Tiles', reason: 'Index was out of range' });
        expect(isBuildWait(result)).toBe(true);
        wait.setAvailability(result);
        expect(wait.notice.value).toMatchObject({
            status: 'not-generated', title: 'The 3D Tiles could not be generated', canBuild: false, link
        });
        expect(wait.notice.value.text).toBe('The build of this file could not make its 3D Tiles. The tool that makes it reported: Index was out of range. A rebuild fails the same way.');
        scope.stop();
    });

    it('links no other viewer for the other states', () => {
        const { wait, scope } = setup({ alternative: () => ({ label: 'x', icon: '', to: '/' }) });
        wait.setAvailability(availability('rebuild'));
        expect(wait.notice.value.link).toBeNull();
        scope.stop();
    });

    it('words a skipped output without a reason', () => {
        expect(notGeneratedWords({ output: '3D Tiles', reason: '' })[1]).toBe('The build of this file could not make its 3D Tiles. A rebuild fails the same way.');
    });

    it('has no notice while the file opens', () => {
        const { wait, scope } = setup();
        expect(wait.notice.value).toBeNull();
        wait.setAvailability(availability('notBuilt'));
        wait.setAvailability(null);
        expect(wait.notice.value).toBeNull();
        scope.stop();
    });

    it('offers Build for a file never built, to a writer only', () => {
        const writer = setup();
        writer.wait.setAvailability(availability('notBuilt'));
        expect(writer.wait.notice.value).toMatchObject({ status: 'notBuilt', title: 'Not built yet', canBuild: true, actionLabel: 'Build' });
        writer.scope.stop();

        const reader = setup({ canWrite: false });
        reader.wait.setAvailability(availability('notBuilt'));
        expect(reader.wait.notice.value).toMatchObject({ status: 'notBuilt', canBuild: false });
        expect(reader.wait.notice.value.text).toContain('Somebody who can write');
        reader.scope.stop();
    });

    it.each([
        [0, 'Read Only', false],
        [1, 'Read/Write', true],
        [2, 'Read/Write/Delete', true],
        [3, 'Admin', true]
    ])('offers Build and Rebuild at level %i (%s) exactly when the permissions allow a build: %s', (level, _name, allowed) => {
        for (const status of ['notBuilt', 'rebuild', 'failed']) {
            const { wait, scope } = setup({ level });
            wait.setAvailability(availability(status));
            expect(wait.notice.value.canBuild).toBe(allowed);
            expect(wait.notice.value.canBuild).toBe(can('entry.build', permissionsOfLevel(level)));
            scope.stop();
        }
    });

    it('offers no build when the permissions are not known yet', () => {
        const scope = effectScope();
        const wait = scope.run(() => useViewerBuild({ dataset, path: () => PATH, reload: vi.fn() }));
        wait.setAvailability(availability('notBuilt'));
        expect(wait.notice.value.canBuild).toBe(false);
        scope.stop();
    });

    it('offers Rebuild after a failed build', () => {
        const { wait, scope } = setup();
        wait.setAvailability(availability('failed'));
        expect(wait.notice.value).toMatchObject({ status: 'failed', title: 'The build failed', canBuild: true, actionLabel: 'Rebuild' });
        expect(wait.notice.value.text).toBe('The build of this file failed. Rebuild it to try again.');
        scope.stop();
    });

    it('says why a build failed when its task says, to a writer and to a reader', () => {
        const writer = setup();
        writer.wait.setAvailability(availability('failed', { reason: 'The input holds no triangles' }));
        expect(writer.wait.notice.value.text).toBe('The build of this file failed: The input holds no triangles. Rebuild it to try again.');
        writer.scope.stop();
        const reader = setup({ canWrite: false });
        reader.wait.setAvailability(availability('failed', { reason: 'The input holds no triangles.' }));
        expect(reader.wait.notice.value).toMatchObject({
            canBuild: false,
            text: 'The build of this file failed: The input holds no triangles. Somebody who can write to the dataset can rebuild it.'
        });
        reader.scope.stop();
    });

    // A model built before 3D Tiles has its Nexus output only; libddb skips a build that is complete, so only a
    // forced build makes the 3D Tiles
    it('offers Rebuild, forced, for a file built without the output the viewer needs', async () => {
        const start = vi.spyOn(BuildManager, 'startBuild').mockResolvedValue(true);
        const { wait, scope } = setup();
        wait.setAvailability(availability('rebuild'));
        expect(wait.notice.value).toMatchObject({ status: 'rebuild', title: 'Rebuild needed', canBuild: true, actionLabel: 'Rebuild' });
        expect(wait.notice.value.text).toBe('The build of this file has no output this viewer can show. Rebuild it to open it here.');

        await wait.build();
        expect(start).toHaveBeenCalledWith(dataset, PATH, true);
        scope.stop();
    });

    it('says what a build on hold waits for, from the check', () => {
        const { wait, scope } = setup();
        wait.setAvailability(availability('blocked', {
            title: 'Waiting for files', message: "The file 'OfficePlan.obj' cannot be opened yet.\n\nThe build needs OfficePlan.mtl."
        }));
        expect(wait.notice.value).toMatchObject({ status: 'blocked', title: 'Waiting for files', text: 'The build needs OfficePlan.mtl.' });
        scope.stop();
    });

    // The server defers the build of a file that waits for files again: its build starts when the files arrive
    it('offers no build of a file that waits for files, and one of a file on hold for another reason', () => {
        const { wait, scope } = setup();
        wait.setAvailability(availability('blocked', { title: 'Waiting for Files', message: 'Waiting for files: OfficePlan.mtl.', awaitingFiles: true }));
        expect(wait.notice.value).toMatchObject({ status: 'blocked', canBuild: false });

        wait.setAvailability(availability('blocked', { title: 'Processing On Hold', message: 'Processing is on hold.', awaitingFiles: false }));
        expect(wait.notice.value).toMatchObject({ status: 'blocked', canBuild: true });
        scope.stop();
    });

    it('shows Building… with how far it is, and no button, while the build runs', () => {
        const { wait, scope } = setup();
        wait.setAvailability(availability('building'));
        listChanges([task('Processing', { progressPercent: 40 })]);

        expect(wait.notice.value).toMatchObject({ status: 'building', title: 'Building… 40 %', percent: 40, canBuild: false });
        scope.stop();
    });

    // The notice says what the tiles say: Queued (the clock) while the build waits for its turn, Building… once it runs
    it('says Queued, with no number and no button, while the build waits for its turn, and Building… once it runs', () => {
        const { wait, scope } = setup();
        wait.setAvailability(availability('queued'));
        listChanges([task('Enqueued')]);
        expect(wait.notice.value).toMatchObject({ status: 'queued', title: 'Queued', percent: null, canBuild: false });
        expect(wait.notice.value.text).toContain('waits for its turn');

        listChanges([task('Processing', { progressPercent: 40 })]);
        expect(wait.notice.value).toMatchObject({ status: 'building', title: 'Building… 40 %', percent: 40 });
        scope.stop();
    });

    it('says Queued, not Building…, for a build the page started that waits for its turn', () => {
        const { wait, scope } = setup();
        wait.setAvailability(availability('failed'));
        listChanges([task('Failed')]);
        listChanges([task('Enqueued', { taskId: 't2', createdAt: '2026-11-01T11:00:00Z' })]);
        expect(wait.notice.value).toMatchObject({ status: 'queued', title: 'Queued', canBuild: false });
        scope.stop();
    });

    // The build of a companion file runs under its path: the server's word that the file builds wins over a job that waits
    it('says Building… when the server says the file builds while its own job waits', () => {
        const { wait, scope } = setup();
        wait.setAvailability(availability('building', { entry: { path: PATH, buildStatus: 'building' } }));
        listChanges([task('Enqueued')]);
        expect(wait.notice.value.status).toBe('building');
        scope.stop();
    });

    // The latest word wins: the check read the file while it built, then the page saw its build fail
    it('says the build failed when its job is seen to fail after the check found it under way', () => {
        const { wait, scope } = setup();
        listChanges([task('Processing')]);
        const [entry] = markListed([{ path: PATH, buildStatus: 'building' }], nextReadMark());
        wait.setAvailability(availability('building', { entry }));
        expect(wait.notice.value.status).toBe('building');

        listChanges([task('Failed')]);
        expect(wait.notice.value).toMatchObject({ status: 'failed', title: 'The build failed', canBuild: true });
        scope.stop();
    });

    it('keeps Queued from a check made after the job failed: the build of the file was queued again', () => {
        const { wait, scope } = setup();
        listChanges([task('Processing')]);
        listChanges([task('Failed')]);
        const [entry] = markListed([{ path: PATH, buildStatus: 'queued' }], nextReadMark());
        wait.setAvailability(availability('queued', { entry }));
        expect(wait.notice.value.status).toBe('queued');
        scope.stop();
    });

    it('starts the build as a rebuild unless the file was never built, and shows it running at once', async () => {
        const start = vi.spyOn(BuildManager, 'startBuild').mockResolvedValue(true);
        const never = setup();
        never.wait.setAvailability(availability('notBuilt'));
        await never.wait.build();
        expect(start).toHaveBeenLastCalledWith(dataset, PATH, false);
        never.scope.stop();

        const failed = setup();
        failed.wait.setAvailability(availability('failed'));
        await failed.wait.build();
        expect(start).toHaveBeenLastCalledWith(dataset, PATH, true);
        failed.scope.stop();
    });

    it('says why the build could not start', async () => {
        vi.spyOn(BuildManager, 'startBuild').mockRejectedValue(new Error('Build already in progress for model/OfficePlan.obj'));
        const { wait, scope } = setup();
        wait.setAvailability(availability('failed'));
        await wait.build();
        expect(wait.notice.value.error).toBe('Build already in progress for model/OfficePlan.obj');
        scope.stop();
    });

    it('does not start a build for somebody who cannot write', async () => {
        const start = vi.spyOn(BuildManager, 'startBuild').mockResolvedValue(true);
        const { wait, scope } = setup({ canWrite: false });
        wait.setAvailability(availability('failed'));
        await wait.build();
        expect(start).not.toHaveBeenCalled();
        scope.stop();
    });

    it('loads the file again once, when the build ends, and not for a file that already opens', async () => {
        const reload = vi.fn();
        const { wait, scope } = setup({ reload });
        listChanges([task('Processing')]);
        listChanges([task('Succeeded')]);
        expect(reload).not.toHaveBeenCalled();

        wait.setAvailability(availability('notBuilt'));
        listChanges([task('Processing', { taskId: 't2', createdAt: '2026-11-01T11:00:00Z' })]);
        listChanges([task('Succeeded', { taskId: 't2', createdAt: '2026-11-01T11:00:00Z' })]);
        await Promise.resolve();
        expect(reload).toHaveBeenCalledTimes(1);
        scope.stop();
    });

    it('loads the file again once when the build ended while the file was being checked (the check said it builds)', async () => {
        const reload = vi.fn();
        const { wait, scope } = setup({ reload });
        listChanges([task('Processing')]);
        // The build ends while the first check runs: no notice yet, so its end reloads nothing
        listChanges([task('Succeeded')]);
        expect(reload).not.toHaveBeenCalled();

        wait.setAvailability(availability('building'));
        await Promise.resolve();
        expect(reload).toHaveBeenCalledTimes(1);

        // The check that reload made still says it builds: no loop
        wait.setAvailability(availability('building'));
        await Promise.resolve();
        expect(reload).toHaveBeenCalledTimes(1);
        scope.stop();
    });

    it('does not reload a building result while the build still runs', async () => {
        const reload = vi.fn();
        const { wait, scope } = setup({ reload });
        listChanges([task('Processing')]);
        wait.setAvailability(availability('building'));
        await Promise.resolve();
        expect(reload).not.toHaveBeenCalled();
        scope.stop();
    });

    it('loads once more when the build ends while a reload runs', async () => {
        let finish;
        const reload = vi.fn(() => new Promise(resolve => { finish = resolve; }));
        const { wait, scope } = setup({ reload });
        listChanges([task('Processing')]);
        wait.setAvailability(availability('notBuilt'));
        listChanges([task('Failed')]);
        expect(reload).toHaveBeenCalledTimes(1);

        // A second build ends before the first reload is done: its result may predate that end
        listChanges([task('Processing', { taskId: 't2', createdAt: '2026-11-01T11:00:00Z' })]);
        listChanges([task('Succeeded', { taskId: 't2', createdAt: '2026-11-01T11:00:00Z' })]);
        expect(reload).toHaveBeenCalledTimes(1);
        finish();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(reload).toHaveBeenCalledTimes(2);
        finish();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(reload).toHaveBeenCalledTimes(2);
        scope.stop();
    });

    it('is a build wait for the build statuses, and for no other', () => {
        for (const status of ['building', 'queued', 'notBuilt', 'rebuild', 'blocked', 'failed', 'unknown']) expect(isBuildWait({ status })).toBe(true);
        for (const status of ['not-found', 'error', 'ready']) expect(isBuildWait({ status })).toBe(false);
        expect(isBuildWait(null)).toBe(false);
    });
});
