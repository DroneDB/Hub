/**
 * Who reads the task lists: the Registry gives the tasks of a dataset to the members of its organization only (a visitor
 * gets 401, a signed-in user who is not a member 403). The task monitor asks the app's access check once per dataset it
 * follows: a dataset whose tasks the user may not read is followed with no request and no event stream, its store loaded
 * and empty; a list the Registry refuses all the same ends the same way, without an error in the console and without
 * asking again.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const opened = [];
vi.mock('@/libs/sse', () => ({
    openEventStream: vi.fn(opts => { opened.push(opts); })
}));

import taskMonitor from './taskMonitor';
import { ApiError } from '@/libs/ddb/apiError';

let seq = 0;
const registry = { url: 'https://hub.test', authHeaders: () => ({}), addEventListener: () => {} };
function makeDataset(getTasks = vi.fn(async () => [{ taskId: 't1', toolId: 'build', state: 'Processing' }])) {
    seq += 1;
    return { registry, org: 'o', ds: `d${seq}`, baseApi: `/orgs/o/ds/d${seq}`, getTasks };
}

const acquired = [];
const acquire = dataset => { taskMonitor.acquire(dataset); acquired.push(dataset); };
let updated;
const onUpdated = e => updated.push(e.dataset);

beforeEach(() => {
    vi.useFakeTimers();
    opened.length = 0;
    updated = [];
    taskMonitor.on('tasksUpdated', onUpdated);
});
afterEach(() => {
    for (const dataset of acquired.splice(0)) taskMonitor.release(dataset);
    taskMonitor.off('tasksUpdated', onUpdated);
    taskMonitor.setAccessCheck(null);
    vi.useRealTimers();
});

describe('the task lists a user may not read', () => {
    it('are not asked for, have no event stream, and read as loaded and empty', async () => {
        const check = vi.fn(async () => false);
        taskMonitor.setAccessCheck(check);
        const dataset = makeDataset();
        acquire(dataset);
        await vi.advanceTimersByTimeAsync(130000);

        expect(check).toHaveBeenCalledTimes(1);
        expect(dataset.getTasks).not.toHaveBeenCalled();
        expect(opened).toHaveLength(0);
        expect(taskMonitor.isLoaded(dataset)).toBe(true);
        expect(taskMonitor.getTasks(dataset)).toEqual([]);
        expect(taskMonitor.hasActiveTasks(dataset)).toBe(false);
        expect(taskMonitor.listAccess(dataset)).toBe(false);
        await expect(taskMonitor.listReadable(dataset)).resolves.toBe(false);
        expect(taskMonitor.listRequests(dataset)).toBeNull();
        // The readers that wait for a first list hear that there is none
        expect(updated).toEqual([dataset]);
        // A refresh asks for nothing either
        await taskMonitor.forceRefresh(dataset);
        expect(dataset.getTasks).not.toHaveBeenCalled();
    });

    it('are read, with their event stream, when the check says the user may', async () => {
        taskMonitor.setAccessCheck(async () => true);
        const dataset = makeDataset();
        acquire(dataset);
        expect(taskMonitor.listAccess(dataset)).toBeNull();
        await vi.advanceTimersByTimeAsync(0);
        expect(dataset.getTasks).toHaveBeenCalledTimes(1);
        expect(taskMonitor.listAccess(dataset)).toBe(true);
        expect(opened.filter(o => o.url.endsWith(`${dataset.baseApi}/tasks/events`))).toHaveLength(1);
    });

    it('are not asked for while the check fails (the list of the organizations could not be read), and are once it answers', async () => {
        const check = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(true);
        taskMonitor.setAccessCheck(check);
        const dataset = makeDataset();
        acquire(dataset);
        await vi.advanceTimersByTimeAsync(0);
        expect(dataset.getTasks).not.toHaveBeenCalled();
        await expect(taskMonitor.listReadable(dataset)).resolves.toBe(true);
        await vi.advanceTimersByTimeAsync(20000);
        expect(check).toHaveBeenCalledTimes(2);
        expect(dataset.getTasks).toHaveBeenCalled();
    });

    it.each([[403, 'Forbidden'], [401, 'Unauthorized']])('stop after the Registry refuses one with %i, with no error in the console', async status => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        const dataset = makeDataset(vi.fn(async () => { throw new ApiError('not a member', status); }));
        acquire(dataset);
        await vi.advanceTimersByTimeAsync(130000);

        expect(dataset.getTasks).toHaveBeenCalledTimes(1);
        expect(error).not.toHaveBeenCalled();
        expect(taskMonitor.isLoaded(dataset)).toBe(true);
        await expect(taskMonitor.listReadable(dataset)).resolves.toBe(false);
        error.mockRestore();
    });

    it('asks the check for a dataset that is not followed, without following it', async () => {
        const check = vi.fn(async () => false);
        taskMonitor.setAccessCheck(check);
        const dataset = makeDataset();
        await expect(taskMonitor.listReadable(dataset)).resolves.toBe(false);
        expect(taskMonitor.listAccess(dataset)).toBeNull();
        expect(dataset.getTasks).not.toHaveBeenCalled();
    });
});
