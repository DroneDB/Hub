/**
 * The live stream of the Jobs console: one stream, closed while the browser tab is hidden, the overview polled while it
 * is down, the page frozen during a pause, and nothing written by a stream or a read that was superseded.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { effectScope, nextTick } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { ApiError } from '@/libs/ddb/apiError';

const reg = vi.hoisted(() => ({ url: 'https://hub.test', authHeaders: () => ({ Authorization: 'Bearer t' }), admin: {} }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));
const sse = vi.hoisted(() => ({ streams: [] }));
vi.mock('@/libs/sse', () => ({ openEventStream: options => { sse.streams.push(options); return Promise.resolve(); } }));

const { useJobsStream } = await import('./useJobsStream');

const at = (computedAt = new Date().toISOString(), extra = {}) => ({ computedAt, intervalSeconds: 3, ...extra });
const stream = () => sse.streams.at(-1);
const send = snapshot => stream().onEvent({ type: 'snapshot', data: JSON.stringify(snapshot) });
const reads = () => reg.admin.jobsOverview.mock.calls.length;
async function pass(ms = 0) {
    await vi.advanceTimersByTimeAsync(ms);
    await nextTick();
    await flushPromises();
}

let scope;
let hidden;
function setHidden(value) {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
}
async function start() {
    scope = effectScope();
    const jobs = scope.run(() => useJobsStream());
    await pass();
    return jobs;
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    sse.streams = [];
    reg.admin.jobsOverview = vi.fn(() => Promise.resolve(at(undefined, { from: 'overview' })));
});
afterEach(() => {
    scope?.stop();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('useJobsStream', () => {
    it('reads the overview at once, opens one stream and shows what it sends', async () => {
        const jobs = await start();
        expect(sse.streams).toHaveLength(1);
        expect(stream()).toMatchObject({ url: 'https://hub.test/sys/jobs/events', headers: { Authorization: 'Bearer t' } });
        expect(jobs.snapshot.value.from).toBe('overview');
        expect(jobs.status.value).toBe('offline');

        stream().onOpen();
        send(at(undefined, { from: 'stream' }));
        expect(jobs.snapshot.value.from).toBe('stream');
        expect(jobs.status.value).toBe('live');
        // Up: no more polling
        await pass(60000);
        expect(reads()).toBe(1);
    });

    it('drops an overview answer that the stream has overtaken', async () => {
        let answer;
        reg.admin.jobsOverview = vi.fn(() => new Promise(resolve => { answer = resolve; }));
        const jobs = await start();
        stream().onOpen();
        send(at(undefined, { from: 'stream' }));
        answer(at(undefined, { from: 'overview' }));
        await pass();
        expect(jobs.snapshot.value.from).toBe('stream');
    });

    it('says why there is no data yet and asks again every 15 s, with a stream that is open but silent', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => { });
        reg.admin.jobsOverview = vi.fn(() => Promise.reject(new ApiError('Database is locked', 500)));
        const jobs = await start();
        stream().onOpen();
        await pass();
        expect(jobs.error.value).toBe('Database is locked');
        await pass(15000);
        expect(reads()).toBe(2);
        expect(log).toHaveBeenCalled();

        reg.admin.jobsOverview.mockImplementation(() => Promise.resolve(at()));
        await pass(15000);
        expect(jobs.error.value).toBe('');
        expect(jobs.status.value).toBe('live');
        await pass(60000);
        expect(reads()).toBe(3);
    });

    it('polls every 15 s while the stream is down, and opens it again after 5 s', async () => {
        const jobs = await start();
        stream().onOpen();
        await pass();
        const dropped = stream();
        dropped.onClose();
        await pass();
        expect(jobs.status.value).toBe('offline');
        expect(reads()).toBe(2);
        await pass(5000);
        expect(sse.streams).toHaveLength(2);
        // Refused again and again: the reconnects do not restart the wait of the poll
        stream().onClose(new Error('down'));
        await pass(5000);
        stream().onClose(new Error('down'));
        await pass(5000);
        expect(reads()).toBe(3);
        // The stream that was replaced writes nothing
        dropped.onEvent({ type: 'snapshot', data: JSON.stringify(at(undefined, { from: 'old' })) });
        expect(jobs.snapshot.value.from).toBe('overview');
    });

    it('closes the stream while the browser tab is hidden, and reads and opens it at once when shown', async () => {
        await start();
        stream().onOpen();
        await pass();
        const first = stream();

        setHidden(true);
        await pass(60000);
        expect(first.signal.aborted).toBe(true);
        expect(sse.streams).toHaveLength(1);
        expect(reads()).toBe(1);

        setHidden(false);
        await pass();
        expect(sse.streams).toHaveLength(2);
        expect(reads()).toBe(2);
    });

    it('closes the stream and reads no more when its owner goes away', async () => {
        await start();
        scope.stop();
        await pass(60000);
        expect(stream().signal.aborted).toBe(true);
        expect(reads()).toBe(1);
    });

    it('freezes the snapshot during a pause with the stream open, and a refresh still shows a new one', async () => {
        const jobs = await start();
        stream().onOpen();
        jobs.setPaused(true);
        send(at(undefined, { from: 'stream' }));
        expect(jobs.snapshot.value.from).toBe('overview');
        expect(jobs.status.value).toBe('paused');
        expect(stream().signal.aborted).toBe(false);

        reg.admin.jobsOverview.mockImplementation(() => Promise.resolve(at(undefined, { from: 'refreshed' })));
        await jobs.refresh();
        expect(jobs.snapshot.value.from).toBe('refreshed');

        jobs.setPaused(false);
        expect(jobs.snapshot.value.from).toBe('refreshed');
        expect(jobs.status.value).toBe('live');
    });

    it('keeps the first snapshot when the pause began before it', async () => {
        reg.admin.jobsOverview.mockImplementation(() => Promise.reject(new ApiError('Database is locked', 500)));
        const jobs = await start();
        stream().onOpen();
        jobs.setPaused(true);
        send(at(undefined, { from: 'first' }));
        send(at(undefined, { from: 'second' }));
        expect(jobs.snapshot.value.from).toBe('first');
    });

    it.each([
        // The interval of the server, and how far its clock is behind that of the browser
        [3, 0, 31000],
        [20, 0, 61000],
        [3, 3600000, 31000],
        [3, -3600000, 31000]
    ])('is no longer live when no new snapshot came: interval %i s, clock %i ms behind, after %i ms', async (intervalSeconds, behind, age) => {
        const jobs = await start();
        stream().onOpen();
        const snapshot = at(new Date(Date.now() - behind).toISOString(), { intervalSeconds });
        send(snapshot);
        await pass(age - 2000);
        // The same computation sent again is as old as it was
        send(snapshot);
        expect(jobs.status.value).toBe('live');
        await pass(2000);
        expect(jobs.status.value).toBe('stale');
    });

    it('stops asking when the server refuses the admin rights', async () => {
        reg.admin.jobsOverview = vi.fn(() => Promise.reject(new ApiError('Forbidden', 403)));
        const jobs = await start();
        await pass(60000);
        expect(jobs.forbidden.value).toBe(true);
        expect(reads()).toBe(1);
        expect(stream().signal.aborted).toBe(true);
        expect(sse.streams).toHaveLength(1);
    });
});
