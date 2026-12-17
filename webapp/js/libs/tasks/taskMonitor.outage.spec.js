/**
 * A server outage while the task lists are polled: the polls that get no answer go on (every 2.5 s while a task runs)
 * and the page reconnects by itself, so the console says it once, as a warning without a stack, whatever the number of
 * polls and of datasets followed, and once more when the server answers again. An answer of the server that is an error
 * (a 5xx, a body that does not parse) keeps its error.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiError } from '@/libs/ddb/apiError';

vi.mock('@/libs/sse', () => ({ openEventStream: vi.fn() }));

const running = [{ taskId: 't1', toolId: 'build', path: 'a.tif', state: 'Processing' }];
const unreachable = () => new ApiError('Network error: Failed to fetch', 0, { originalError: new TypeError('Failed to fetch') });

let taskMonitor;
let seq = 0;
const acquired = [];
const registry = { url: 'https://hub.test', authHeaders: () => ({}), addEventListener: () => {}, removeEventListener: () => {} };

/** A dataset whose task list answers as `answer` says when it is asked (a list, or an error to throw). */
function follow(answer) {
    seq += 1;
    const dataset = {
        registry, org: 'o', ds: `outage${seq}`, baseApi: `/orgs/o/ds/outage${seq}`,
        getTasks: vi.fn(async () => {
            const result = answer();
            if (result instanceof Error) throw result;
            return result;
        })
    };
    taskMonitor.acquire(dataset);
    acquired.push(dataset);
    return dataset;
}

let error, warn, info;
beforeEach(async () => {
    vi.useFakeTimers();
    // The outage the monitor remembers is the module's: each test starts with a monitor of its own
    vi.resetModules();
    taskMonitor = (await import('./taskMonitor')).default;
    error = vi.spyOn(console, 'error').mockImplementation(() => {});
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    info = vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => {
    for (const dataset of acquired.splice(0)) taskMonitor.release(dataset);
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('the task polls during a server outage', () => {
    it('log one warning without the stack for the outage, and one line when the server answers again', async () => {
        let down = false;
        const dataset = follow(() => (down ? unreachable() : running));
        await vi.advanceTimersByTimeAsync(0);
        expect(dataset.getTasks).toHaveBeenCalledTimes(1);

        down = true;
        // The first poll comes at the idle pace (the first list was not there when it was scheduled), the next ones
        // every 2.5 s: a task was running
        await vi.advanceTimersByTimeAsync(45000);
        expect(dataset.getTasks.mock.calls.length).toBeGreaterThanOrEqual(10);
        expect(error).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0]).toHaveLength(1);
        expect(typeof warn.mock.calls[0][0]).toBe('string');
        expect(warn.mock.calls[0][0]).toContain('taskMonitor: the server cannot be reached (Network error: Failed to fetch)');
        expect(info).not.toHaveBeenCalled();

        down = false;
        await vi.advanceTimersByTimeAsync(2500);
        expect(info).toHaveBeenCalledTimes(1);
        expect(info).toHaveBeenCalledWith('taskMonitor: the server answers again');
        await vi.advanceTimersByTimeAsync(10000);
        expect(info).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(error).not.toHaveBeenCalled();
    });

    it('log the outage once however many datasets are followed', async () => {
        let down = false;
        const answer = () => (down ? unreachable() : running);
        const datasets = [follow(answer), follow(answer), follow(answer)];
        await vi.advanceTimersByTimeAsync(0);
        down = true;
        await vi.advanceTimersByTimeAsync(30000);

        for (const dataset of datasets) expect(dataset.getTasks.mock.calls.length).toBeGreaterThan(3);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(error).not.toHaveBeenCalled();
    });

    it('keep the error of an answer of the server that is an error: a 5xx, a body that does not parse', async () => {
        const failures = [new ApiError('Internal Server Error', 500), new ApiError('Failed to parse response: Unexpected token <', 200)];
        const dataset = follow(() => failures.shift() ?? running);
        await vi.advanceTimersByTimeAsync(0);
        expect(error).toHaveBeenCalledTimes(1);
        expect(error.mock.calls[0][0]).toBe('taskMonitor: fetch failed');
        expect(error.mock.calls[0][1].status).toBe(500);

        await taskMonitor.forceRefresh(dataset);
        expect(error).toHaveBeenCalledTimes(2);
        expect(error.mock.calls[1][1].status).toBe(200);
        expect(warn).not.toHaveBeenCalled();
    });
});
