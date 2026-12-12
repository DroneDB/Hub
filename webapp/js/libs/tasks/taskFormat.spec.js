import { describe, it, expect } from 'vitest';
import * as f from './taskFormat';

const tools = [{ id: 'build', title: 'Build', producesArtifact: true, resultExtension: 'zip' }, { id: 'noop' }];

describe('taskFormat', () => {
    it('maps states to tags and icons, unknown states count as active', () => {
        expect(f.tagSeverity('Failed')).toBe('danger');
        expect(f.stateIcon('Succeeded')).toBe('fa-solid fa-check');
        const states = [{ value: 'Succeeded', terminal: true }, { value: 'Processing', terminal: false }];
        expect(f.isActiveTaskState('Succeeded', states)).toBe(false);
        expect(f.isActiveTaskState('Reused', states)).toBe(true);
    });

    it('running and waiting work is the brand blue, not a warning', () => {
        for (const state of ['Processing', 'Enqueued', 'Scheduled', 'Awaiting', 'Reused']) expect(f.tagSeverity(state)).toBe('info');
        expect(f.tagSeverity('Succeeded')).toBe('success');
        expect(f.tagSeverity('Deleted')).toBe('secondary');
    });

    it('measures running and concluded tasks', () => {
        expect(f.runningTime({ startedAt: '2026-10-20T10:00:00Z' }, Date.parse('2026-10-20T10:01:05Z'))).toBe('1m 5s');
        expect(f.taskDuration({ createdAt: '2026-10-20T10:00:00Z', finishedAt: '2026-10-20T11:00:01Z' })).toBe('1h 0m 1s');
        expect(f.taskDuration({ createdAt: '2026-10-20T10:00:00Z' })).toBe('');
    });

    // The time a task waited in the queue, next to its duration
    it('measures the wait in the queue: startedAt less createdAt', () => {
        expect(f.taskWaiting({ createdAt: '2026-10-20T10:00:00Z', startedAt: '2026-10-20T10:01:05Z' })).toBe('1m 5s');
        expect(f.taskWaiting({ createdAt: '2026-10-20T10:00:00Z', startedAt: '2026-10-20T10:00:00.400Z' })).toBe('');
        expect(f.taskWaiting({ createdAt: '2026-10-20T10:00:00Z' })).toBe('');
        expect(f.taskWaiting({ createdAt: '2026-10-20T10:00:00Z', startedAt: '2026-10-20T10:05:00Z', waitingForNode: true, state: 'Processing' })).toBe('');
        expect(f.taskWaiting({ startedAt: '2026-10-20T10:05:00Z' })).toBe('');
    });

    it('offers a result only while the artifact is retained', () => {
        const task = { state: 'Succeeded', toolId: 'build', taskId: 't1', artifactExpiresAt: '2026-10-21T00:00:00Z' };
        expect(f.canDownloadResult(task, tools, Date.parse('2026-10-20T00:00:00Z'))).toBe(true);
        expect(f.canDownloadResult(task, tools, Date.parse('2026-10-22T00:00:00Z'))).toBe(false);
        expect(f.canDownloadResult({ ...task, toolId: 'noop' }, tools, 0)).toBe(false);
        expect(f.resultFileName(task, tools)).toBe('build_t1.zip');
        expect(f.toolTitle('build', tools)).toBe('Build');
        expect(f.toolTitle('other', tools)).toBe('other');
    });

    it('a succeeded build whose entry waits for files is a yellow Waiting for files, naming them', () => {
        const tag = f.stateTag({ state: 'Succeeded', waitingForFiles: true, missingFiles: ['m.mtl', 't.png'] });
        expect(tag).toEqual({
            severity: 'warn', icon: 'fa-solid fa-hourglass-half', label: 'Waiting for files',
            title: 'Waiting for files: m.mtl, t.png. Upload the missing files to this dataset and processing starts by itself.',
            files: ['m.mtl', 't.png']
        });
        expect(f.isWaitingForFiles({ state: 'Succeeded', waitingForFiles: true })).toBe(true);
    });

    it('any other task has the tag of its state', () => {
        expect(f.stateTag({ state: 'Succeeded', waitingForFiles: false, missingFiles: null }))
            .toEqual({ severity: 'success', icon: 'fa-solid fa-check', label: 'Succeeded', title: 'Succeeded', files: [] });
        // Only a succeeded task waits: the flag of another state is not read
        expect(f.isWaitingForFiles({ state: 'Failed', waitingForFiles: true })).toBe(false);
        expect(f.stateTag({ state: 'Failed', waitingForFiles: true }).severity).toBe('danger');
        expect(f.isWaitingForFiles(null)).toBe(false);
    });
});

describe('taskFormat, cancelled and node-queued tasks', () => {
    it('labels a Deleted task "Cancelled" only when a user cancelled it', () => {
        const cancelled = { state: 'Deleted', cancelledBy: 'admin' };
        expect(f.stateLabel(cancelled)).toBe('Cancelled');
        expect(f.stateTag(cancelled)).toMatchObject({ label: 'Cancelled', title: 'Cancelled by admin', icon: 'fa-solid fa-ban' });
        expect(f.stateLabel({ state: 'Deleted', cancelledBy: null })).toBe('Deleted');
        expect(f.stateTag({ state: 'Deleted' }).label).toBe('Deleted');
        expect(f.isCancelled({ state: 'Failed', cancelledBy: 'admin' })).toBe(false);
    });

    it('labels the Deleted filter value "Cancelled or deleted", the others by their state', () => {
        expect(f.stateFilterLabel('Deleted')).toBe('Cancelled or deleted');
        expect(f.stateFilterLabel('Enqueued')).toBe('Enqueued');
    });

    it('shows a task a processing node keeps queued as waiting, from the server flag', () => {
        const queued = { state: 'Processing', waitingForNode: true, startedAt: '2026-10-20T10:00:00Z', phaseMessage: 'processing' };
        expect(f.stateTag(queued)).toMatchObject({ severity: 'info', icon: 'fa-regular fa-clock', label: 'Queued on node' });
        expect(f.runningTime(queued, Date.parse('2026-10-20T10:05:00Z'))).toBe('waiting');
        // The flag of an ended task is not read; the phase message never makes a task waiting
        expect(f.isWaitingForNode({ state: 'Succeeded', waitingForNode: true })).toBe(false);
        expect(f.isWaitingForNode({ state: 'Processing', phaseMessage: 'queued' })).toBe(false);
        expect(f.stateTag({ state: 'Processing' }).label).toBe('Processing');
    });

    it('filters a task queued on a node as Enqueued, not Processing, as the Registry does', () => {
        const queued = { state: 'Processing', waitingForNode: true };
        const running = { state: 'Processing', waitingForNode: false };
        expect(f.matchesStateFilter(queued, 'Enqueued')).toBe(true);
        expect(f.matchesStateFilter(queued, 'Processing')).toBe(false);
        expect(f.matchesStateFilter(running, 'Processing')).toBe(true);
        expect(f.matchesStateFilter(running, 'Enqueued')).toBe(false);
        expect(f.matchesStateFilter({ state: 'Enqueued' }, 'Enqueued')).toBe(true);
        expect(f.matchesStateFilter({ state: 'Deleted', cancelledBy: 'admin' }, 'Deleted')).toBe(true);
    });

    it('names the target of a task by the tool label, else its path, else nothing', () => {
        expect(f.taskTarget({ targetLabel: '→ out.tif', path: 'a.tif' })).toBe('→ out.tif');
        expect(f.taskTarget({ path: 'a.tif' })).toBe('a.tif');
        expect(f.taskTarget({ path: null })).toBe('');
    });
});


describe('taskFormat, a task that waits for another of its user to end', () => {
    const waiting = { state: 'Waiting', createdAt: '2026-10-20T10:00:00Z' };

    it('is the brand blue with a clock, labelled Waiting, and says what it waits for', () => {
        expect(f.tagSeverity('Waiting')).toBe('info');
        expect(f.stateIcon('Waiting')).toBe('fa-regular fa-clock');
        expect(f.isWaitingForSlot(waiting)).toBe(true);
        expect(f.isWaitingForSlot({ state: 'Enqueued' })).toBe(false);
        expect(f.stateTag(waiting)).toMatchObject({ severity: 'info', icon: 'fa-regular fa-clock', label: 'Waiting', files: [] });
        expect(f.stateTag(waiting).title).toContain('waits for another task of the user to end');
    });

    it('has no running time: its processing starts when another task of the user ends', () => {
        expect(f.runningTime(waiting, Date.parse('2026-10-20T10:05:00Z'))).toBe('waiting');
    });

    it('is selected by its own state filter and by no other', () => {
        expect(f.matchesStateFilter(waiting, 'Waiting')).toBe(true);
        expect(f.matchesStateFilter(waiting, 'Enqueued')).toBe(false);
        expect(f.matchesStateFilter({ state: 'Enqueued' }, 'Waiting')).toBe(false);
        expect(f.stateFilterLabel('Waiting')).toBe('Waiting');
    });

    it('keeps a state it does not know as active, as a Waiting task is', () => {
        const states = [{ value: 'Waiting', terminal: false }, { value: 'Succeeded', terminal: true }];
        expect(f.isActiveTaskState('Waiting', states)).toBe(true);
        expect(f.isActiveTaskState('AStateOfTheFuture', states)).toBe(true);
    });
});

describe('nodeLoad', () => {
    it('splits the queue count of a node into the tasks it runs and the ones that wait', () => {
        expect(f.nodeLoad({ taskQueueCount: 1, maxParallelTasks: 1 })).toEqual({ running: 1, waiting: 0 });
        expect(f.nodeLoad({ taskQueueCount: 4, maxParallelTasks: 2 })).toEqual({ running: 2, waiting: 2 });
        expect(f.nodeLoad({ taskQueueCount: 0, maxParallelTasks: 2 })).toEqual({ running: 0, waiting: 0 });
        expect(f.nodeLoad({ taskQueueCount: 3 })).toEqual({ running: 3, waiting: 0 });
        expect(f.nodeLoadText({ taskQueueCount: 3, maxParallelTasks: 2 })).toBe('2 running, 1 waiting, max 2 parallel');
    });
});
