/**
 * Unit tests for the upload pipeline of the Hub: scheduler, planner, requests.
 * Run with: npx vitest run webapp/js/libs/upload
 */
import { describe, it, expect, vi } from 'vitest';
import { createUploadScheduler, STATUS, CONNECTION_LOST_MESSAGE } from './uploadScheduler';
import { createUploadSlots } from './uploadSlots';
import { createServerReachability, PROBE_INTERVAL_MS, MAX_OFFLINE_WAIT_MS } from './serverReachability';
import { manualClock } from '@/specs/manualClock';
import { planNextJob, BUNDLE_MAX_FILES, BUNDLE_MAX_BYTES, SMALL_FILE_BYTES, CHUNKED_FILE_BYTES } from './uploadPlanner';
import { createAimdConcurrency, useResilientUpload } from '@/composables/useResilientUpload';
import { createUploadRequests } from './uploadRequests';
import { uploadConcurrency, negotiatedProtocol, HTTP1_UPLOAD_CONNECTIONS, HTTP1_CONNECTIONS } from './protocolLimits';
import { windowHint } from './uploadProbe';

const file = (i, size = 5 * 1024 * 1024) => ({ id: `f${i}`, file: {}, name: `f${i}.jpg`, path: `f${i}.jpg`, size });
const flush = () => new Promise(r => setTimeout(r, 0));

function policy(overrides = {}) {
    return { ...useResilientUpload({ parallelUploads: 16 }), computeRetryDelayMs: () => 0, ...overrides };
}

/** A fake server: every request is held until the test releases it */
function heldServer() {
    const pending = [];
    const started = [];
    return {
        started,
        pending,
        send: (job, hooks) => new Promise(resolve => {
            started.push(job);
            pending.push({ job, hooks, resolve });
        }),
        releaseNext(result = 'ok') {
            const { job, resolve } = pending.shift();
            resolve(job.items.map(i => result === 'ok' ? { id: i.id, ok: true, entry: { path: i.path } } : { id: i.id, ...result }));
        }
    };
}

describe('uploadScheduler', () => {
    it('keeps every slot busy while files are queued, without waiting for a timer', async () => {
        const server = heldServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 6, policy: policy() });
        scheduler.add(Array.from({ length: 20 }, (_, i) => file(i)));
        await flush();
        expect(server.pending.length).toBe(6);

        for (let done = 0; done < 14; done++) {
            server.releaseNext();
            await flush();
            // The freed slot was taken at once
            expect(server.pending.length).toBe(6);
        }
        while (server.pending.length) { server.releaseNext(); await flush(); }
        expect(scheduler.snapshot().counts.done).toBe(20);
        expect(scheduler.snapshot().done).toBe(true);
    });

    it('never runs more requests than the protocol allows, and starts files in queue order', async () => {
        const server = heldServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 2, policy: policy() });
        scheduler.add([file(0), file(1), file(2), file(3)]);
        await flush();
        expect(server.pending.length).toBe(2);
        server.releaseNext(); await flush();
        server.releaseNext(); await flush();
        server.releaseNext(); await flush();
        server.releaseNext(); await flush();
        expect(server.started.map(j => j.items[0].id)).toEqual(['f0', 'f1', 'f2', 'f3']);
    });

    it('shows a fully sent file as processing until the server answers', async () => {
        const server = heldServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 6, policy: policy() });
        scheduler.add([file(0)]);
        await flush();

        server.pending[0].hooks.onProgress('f0', 1024);
        expect(scheduler.snapshot().items[0].status).toBe(STATUS.UPLOADING);
        server.pending[0].hooks.onUploaded(['f0']);
        const snap = scheduler.snapshot();
        expect(snap.items[0].status).toBe(STATUS.PROCESSING);
        expect(snap.counts.processing).toBe(1);
        expect(snap.bytesSent).toBe(snap.totalBytes); // nothing left for the ETA

        server.releaseNext(); await flush();
        expect(scheduler.snapshot().items[0].status).toBe(STATUS.DONE);
    });

    it('backs off only on server-declared backpressure, never below the floor', async () => {
        const aimd = createAimdConcurrency(16);
        const server = heldServer();
        const scheduler = createUploadScheduler({
            send: server.send, maxConcurrency: () => 16, policy: policy({ aimd })
        });
        scheduler.add(Array.from({ length: 40 }, (_, i) => file(i)));
        await flush();

        server.releaseNext({ ok: false, status: 0 }); await flush();
        expect(aimd.current).toBe(16); // a network error says nothing about the server

        server.releaseNext({ ok: false, status: 503, retryAfter: null }); await flush();
        expect(aimd.current).toBe(16); // no Retry-After: not backpressure

        server.releaseNext({ ok: false, status: 503, retryAfter: 2 }); await flush();
        expect(aimd.current).toBe(8);
        server.releaseNext({ ok: false, status: 429, retryAfter: 1 }); await flush();
        server.releaseNext({ ok: false, status: 429, retryAfter: 1 }); await flush();
        expect(aimd.current).toBe(4);
        scheduler.cancelAll();
    });

    it('retries transient failures, stops on refusals, and retries a failed file on request', async () => {
        const clock = { now: () => 0, setTimeout: vi.fn(f => { f(); return 1; }), clearTimeout: vi.fn() };
        const server = heldServer();
        const scheduler = createUploadScheduler({
            send: server.send, maxConcurrency: () => 1, clock, throttleMs: 0, policy: policy({ maxRetries: 2 })
        });
        scheduler.add([file(0), file(1)]);
        await flush();

        server.releaseNext({ ok: false, status: 400, error: 'Extension blocked', noRetry: true }); await flush();
        let f0 = scheduler.snapshot().items[0];
        expect(f0.status).toBe(STATUS.ERROR);
        expect(f0.canRetry).toBe(false);
        expect(f0.errorMessage).toBe('Extension blocked');

        server.releaseNext({ ok: false, status: 502 }); await flush(); // retry 1
        server.releaseNext({ ok: false, status: 502 }); await flush(); // retry 2
        server.releaseNext({ ok: false, status: 502 }); await flush(); // out of retries
        const f1 = scheduler.snapshot().items[1];
        expect(f1.status).toBe(STATUS.ERROR);
        expect(f1.canRetry).toBe(true);
        expect(server.started.length).toBe(4);

        scheduler.retry('f1');
        await flush();
        server.releaseNext(); await flush();
        expect(scheduler.snapshot().items[1].status).toBe(STATUS.DONE);
    });

    // A refusal (noRetry) is never sent again by Retry Failed
    it('marks a 403 as not retryable, and Retry Failed skips it', async () => {
        const server = heldServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 2, throttleMs: 0, policy: policy() });
        scheduler.add([file(0), file(1)]);
        await flush();

        server.releaseNext({ ok: false, status: 403, error: 'You do not have write access to this dataset', noRetry: true });
        server.releaseNext({ ok: false, status: 400, error: 'Bad request' });
        await flush();
        const [f0, f1] = scheduler.snapshot().items;
        expect(f0.canRetry).toBe(false);
        expect(f1.canRetry).toBe(true);

        scheduler.retryFailed();
        await flush();
        expect(server.started.slice(2).map(j => j.items[0].id)).toEqual(['f1']);
        expect(scheduler.snapshot().items[0].status).toBe(STATUS.ERROR);
    });

    it('counts as transferred only the sizes of the files that are done', async () => {
        const server = heldServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 2, throttleMs: 0, policy: policy() });
        scheduler.add([file(0, 2_000_000), file(1, 3_000_000)]);
        await flush();
        server.pending[1].hooks.onUploaded(['f1']);

        server.releaseNext();
        server.releaseNext({ ok: false, status: 403, noRetry: true, error: 'Forbidden' });
        await flush();

        expect(scheduler.snapshot().doneBytes).toBe(2_000_000);
    });

    // A 409 with conflictPath goes back to the conflict prompt, whose answer sends it again
    it('reports a name clash, and sends the file again with the decision of the prompt', async () => {
        const server = heldServer();
        const failed = [];
        const scheduler = createUploadScheduler({
            send: server.send, maxConcurrency: () => 1, throttleMs: 0, policy: policy(), onItemFailed: item => failed.push({ ...item })
        });
        scheduler.add([{ ...file(0), overwrite: false }]);
        await flush();

        server.releaseNext({ ok: false, status: 409, noRetry: true, error: 'exists', conflictPath: 'F0.jpg' });
        await flush();
        expect(failed).toMatchObject([{ id: 'f0', conflictPath: 'F0.jpg', canRetry: false }]);

        scheduler.requeue('f0', { path: 'f0 (2).jpg', overwrite: false });
        await flush();
        const again = server.pending[0].job.items[0];
        expect(again).toMatchObject({ path: 'f0 (2).jpg', name: 'f0 (2).jpg', overwrite: false, conflictPath: null });
        server.releaseNext();
        await flush();
        expect(scheduler.snapshot().items[0].status).toBe(STATUS.DONE);
    });

    it('throttles snapshots but always delivers the last change', async () => {
        let t = 0;
        const timers = [];
        const clock = { now: () => t, setTimeout: (f, ms) => { timers.push({ f, at: t + ms }); return timers.length; }, clearTimeout: () => {} };
        const onChange = vi.fn();
        const server = heldServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 1, clock, onChange, policy: policy() });
        scheduler.add([file(0)]);
        await flush();
        onChange.mockClear();

        for (let i = 1; i <= 100; i++) server.pending[0].hooks.onProgress('f0', i * 1000);
        expect(onChange.mock.calls.length).toBeLessThanOrEqual(1);
        t += 250;
        timers.splice(0).forEach(x => x.f());
        expect(onChange.mock.lastCall[0].bytesSent).toBe(100 * 1000);
    });

    it('reports activity: busy while requests run, idle once the queue is empty', async () => {
        const onActivity = vi.fn();
        const server = heldServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 2, onActivity, policy: policy() });
        scheduler.add([file(0)]);
        await flush();
        expect(onActivity).toHaveBeenLastCalledWith(true);
        server.releaseNext(); await flush();
        expect(onActivity).toHaveBeenLastCalledWith(false);
    });
});

describe('uploadPlanner', () => {
    const sized = (...sizes) => sizes.map((size, i) => ({ id: i, size }));

    it('bundles consecutive small files up to 32 files and 8 MB', () => {
        const many = sized(...Array(40).fill(1000));
        const job = planNextJob(many);
        expect(job.kind).toBe('bundle');
        expect(job.items).toHaveLength(BUNDLE_MAX_FILES);

        const heavy = sized(...Array(20).fill(SMALL_FILE_BYTES - 1));
        const capped = planNextJob(heavy);
        expect(capped.items.reduce((a, i) => a + i.size, 0)).toBeLessThanOrEqual(BUNDLE_MAX_BYTES);
    });

    it('never reorders: a large file ends the bundle, then goes alone', () => {
        const ready = sized(10, 20, 5 * SMALL_FILE_BYTES, 30);
        expect(planNextJob(ready).items.map(i => i.id)).toEqual([0, 1]);
        expect(planNextJob(ready.slice(2)).kind).toBe('single');
    });

    it('sends files above 256 MB as chunks, and a lone small file as a single request', () => {
        expect(planNextJob(sized(CHUNKED_FILE_BYTES + 1)).kind).toBe('chunked');
        expect(planNextJob(sized(10)).kind).toBe('single');
        expect(planNextJob([])).toBeNull();
    });
});

describe('uploadRequests', () => {
    const item = (id, size = 10) => ({ id, name: id, path: id, size, file: new Blob(['x'.repeat(size)]) });
    const hooks = () => ({ signal: undefined, onProgress: vi.fn(), onUploaded: vi.fn() });

    function requests(transport, getJson) {
        return createUploadRequests({
            baseUrl: 'http://hub/orgs/o/ds/d', authToken: () => 't', destination: i => i.path,
            transport, getJson, sleep: () => Promise.resolve()
        });
    }

    it('asks for the receipt instead of uploading again after a 504 that followed the last byte', async () => {
        const transport = vi.fn(async () => ({ status: 504, body: null, uploaded: true }));
        const getJson = vi.fn()
            .mockResolvedValueOnce({ status: 202, body: { state: 'Committing' } })
            .mockResolvedValueOnce({ status: 200, body: { state: 'Done', results: [{ status: 201, entry: { path: 'a' } }] } });

        const [result] = await requests(transport, getJson).send({ kind: 'single', items: [item('a')] }, hooks());

        expect(result).toEqual({ id: 'a', ok: true, entry: { path: 'a' } });
        expect(transport).toHaveBeenCalledTimes(1);
        expect(transport.mock.calls[0][0].headers['X-Upload-Id']).toBeTruthy();
        expect(getJson.mock.calls[0][0]).toContain('/obj/uploads/');
    });

    it('sends again when the server does not know the upload, and keeps the same id', async () => {
        const transport = vi.fn(async () => ({ status: 504, body: null, uploaded: true }));
        const getJson = vi.fn(async () => ({ status: 404, body: null }));
        const it0 = item('a');
        const r = requests(transport, getJson);

        const [first] = await r.send({ kind: 'single', items: [it0] }, hooks());
        expect(first.ok).toBe(false);
        expect(first.noRetry).toBeFalsy();
        await r.send({ kind: 'single', items: [it0] }, hooks());
        expect(transport.mock.calls[1][0].headers['X-Upload-Id']).toBe(transport.mock.calls[0][0].headers['X-Upload-Id']);
    });

    it('a 504 before the body was sent is an ordinary failure (no receipt query)', async () => {
        const transport = vi.fn(async () => ({ status: 504, body: null, uploaded: false }));
        const getJson = vi.fn();
        const [result] = await requests(transport, getJson).send({ kind: 'single', items: [item('a')] }, hooks());
        expect(result.status).toBe(504);
        expect(getJson).not.toHaveBeenCalled();
    });

    it('shows the message of a ProblemDetails failure (and of the legacy { error } body)', async () => {
        const problem = { status: 409, uploaded: true, body: { title: 'Conflict', status: 409, detail: 'Destination exists', noRetry: true } };
        const legacy = { status: 400, uploaded: true, body: { error: 'Invalid path', noRetry: true } };
        const [p] = await requests(vi.fn(async () => problem), vi.fn()).send({ kind: 'single', items: [item('a')] }, hooks());
        const [l] = await requests(vi.fn(async () => legacy), vi.fn()).send({ kind: 'single', items: [item('b')] }, hooks());
        expect(p).toMatchObject({ ok: false, status: 409, error: 'Destination exists', noRetry: true });
        expect(l).toMatchObject({ ok: false, status: 400, error: 'Invalid path', noRetry: true });
    });

    it('maps the per-file results of a bundle', async () => {
        const transport = vi.fn(async () => ({
            status: 200, uploaded: true,
            body: [{ status: 201, entry: { path: 'a' } }, { status: 400, error: 'blocked', retryable: false }]
        }));
        const results = await requests(transport, vi.fn()).send({ kind: 'bundle', items: [item('a'), item('b')] }, hooks());
        expect(results[0]).toEqual({ id: 'a', ok: true, entry: { path: 'a' } });
        expect(results[1]).toMatchObject({ id: 'b', ok: false, status: 400, error: 'blocked', noRetry: true });
    });

    it('resumes a chunked upload with the missing chunks only, then commits', async () => {
        const sent = [];
        const transport = vi.fn(async ({ url, body }) => {
            if (url.endsWith('/commit')) return { status: 201, body: { path: 'big' }, uploaded: true };
            sent.push(body.get('chunkIndex'));
            return { status: 200, body: {}, uploaded: true };
        });
        const getJson = vi.fn(async () => ({ status: 200, body: { missing: [1, 3] } }));
        const r = createUploadRequests({
            baseUrl: 'http://hub/orgs/o/ds/d', authToken: () => null, destination: i => i.path,
            transport, getJson, chunkBytes: 10
        });

        const [result] = await r.send({ kind: 'chunked', items: [item('big', 35)] }, hooks());

        expect(sent).toEqual(['1', '3']);
        expect(result).toEqual({ id: 'big', ok: true, entry: { path: 'big' } });
    });

    it('commits straight away when every chunk is already stored (the commit answer was lost)', async () => {
        const urls = [];
        const transport = vi.fn(async ({ url }) => {
            urls.push(url);
            return { status: 201, body: { path: 'big' }, uploaded: true };
        });
        const getJson = vi.fn(async () => ({ status: 200, body: { missing: [] } }));
        const r = createUploadRequests({
            baseUrl: 'http://hub/orgs/o/ds/d', authToken: () => null, destination: i => i.path,
            transport, getJson, chunkBytes: 10
        });

        const [result] = await r.send({ kind: 'chunked', items: [item('big', 35)] }, hooks());

        // No chunk is sent again: the only request is the commit
        expect(urls).toHaveLength(1);
        expect(urls[0]).toMatch(/\/obj\/chunk\/[^/]+\/commit$/);
        expect(result).toEqual({ id: 'big', ok: true, entry: { path: 'big' } });
    });
});

describe('protocol limits and probe hint', () => {
    // Over HTTP/1.1 the browser has 6 connections: uploads that held all of them made every other request wait
    // for an upload request to end
    it('allows 16 streams on h2/h3 and 4 of the 6 connections otherwise, so pages keep two for their own requests', () => {
        expect(uploadConcurrency('h2')).toBe(16);
        expect(uploadConcurrency('h3')).toBe(16);
        expect(uploadConcurrency('http/1.1')).toBe(4);
        expect(uploadConcurrency(null)).toBe(4);
        expect(HTTP1_UPLOAD_CONNECTIONS).toBeLessThan(HTTP1_CONNECTIONS);
    });

    it('reads the negotiated protocol from Resource Timing', () => {
        const perf = {
            getEntriesByType: type => type === 'resource'
                ? [{ name: 'http://hub/a.js', nextHopProtocol: 'http/1.1' }, { name: 'http://hub/orgs', nextHopProtocol: 'h2' }]
                : []
        };
        expect(negotiatedProtocol('http://hub', perf)).toBe('h2');
        expect(negotiatedProtocol('http://other', perf)).toBeNull();
    });

    it('names the proxy window when an h2 stream runs at window / RTT', () => {
        // 64 KB / 40 ms = 1.56 MB/s: the nginx default window
        expect(windowHint('h2', 40, 1.6)?.windowBytes).toBe(64 * 1024);
        // 1 MB / 40 ms = 25 MB/s
        expect(windowHint('h2', 40, 24)?.windowBytes).toBe(1024 * 1024);
        expect(windowHint('h2', 40, 80)).toBeNull();
        expect(windowHint('http/1.1', 40, 1.6)).toBeNull();
    });
});

describe('uploadScheduler pause and resume', () => {
    /** A server that ends a request with an AbortError when its signal aborts (as the XHR transport does) */
    function abortableServer() {
        const server = heldServer();
        const send = (job, hooks) => new Promise((resolve, reject) => {
            server.started.push(job);
            hooks.signal.addEventListener('abort', () => reject(Object.assign(new Error('Upload aborted'), { name: 'AbortError' })));
            server.pending.push({ job, hooks, resolve });
        });
        return { ...server, send };
    }

    it('pause stops new requests, aborts the file being sent and keeps it pending; resume sends it again', async () => {
        const server = abortableServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 1, policy: policy() });
        scheduler.add([file(0, 300 * 1024 * 1024), file(1, 300 * 1024 * 1024)]);
        await flush();
        server.pending[0].hooks.onProgress('f0', 100);
        expect(server.started).toHaveLength(1);

        scheduler.pause();
        await flush();

        const paused = scheduler.snapshot();
        expect(paused.paused).toBe(true);
        expect(paused.counts).toMatchObject({ pending: 2, uploading: 0, error: 0, done: 0 });
        // Not failed, not a retry, and nothing else started while paused
        expect(paused.items.map(i => [i.status, i.retryCount, i.errorMessage])).toEqual([['pending', 0, ''], ['pending', 0, '']]);
        expect(paused.bytesSent).toBe(0);
        expect(paused.done).toBe(false);
        expect(server.started).toHaveLength(1);

        scheduler.resume();
        await flush();

        expect(scheduler.snapshot().paused).toBe(false);
        expect(server.started).toHaveLength(2);
        expect(server.started[1].items[0].id).toBe('f0');
    });

    it('files added while paused wait for resume', async () => {
        const server = abortableServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 2, policy: policy() });
        scheduler.pause();
        scheduler.add([file(0)]);
        await flush();
        expect(server.started).toHaveLength(0);

        scheduler.resume();
        await flush();
        expect(server.started).toHaveLength(1);
    });

    it('a file whose bytes are all sent is left to finish: the server is adding it', async () => {
        const server = abortableServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 2, policy: policy() });
        scheduler.add([file(0)]);
        await flush();
        server.pending[0].hooks.onUploaded(['f0']);
        expect(scheduler.snapshot().counts.processing).toBe(1);

        scheduler.pause();
        server.releaseNext();
        await flush();

        expect(scheduler.snapshot().counts).toMatchObject({ done: 1, pending: 0, processing: 0 });
    });

    it('reports idle activity once the aborted requests are gone, and busy again after resume', async () => {
        const onActivity = vi.fn();
        const server = abortableServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 1, onActivity, policy: policy() });
        scheduler.add([file(0)]);
        await flush();
        expect(onActivity).toHaveBeenLastCalledWith(true);

        scheduler.pause();
        await flush();
        expect(onActivity).toHaveBeenLastCalledWith(false);

        scheduler.resume();
        await flush();
        expect(onActivity).toHaveBeenLastCalledWith(true);
    });

    it('pause after cancelAll does nothing', async () => {
        const server = abortableServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 1, policy: policy() });
        scheduler.add([file(0)]);
        await flush();
        scheduler.cancelAll();

        scheduler.pause();
        scheduler.resume();

        expect(scheduler.snapshot().paused).toBe(false);
    });
});

describe('uploadScheduler hold and stop', () => {
    const scheduleHeld = (files = 6, slots = 2) => {
        const server = heldServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => slots, policy: policy() });
        scheduler.add(Array.from({ length: files }, (_, i) => file(i)));
        return { server, scheduler };
    };

    it('starts no file while held, takes no slot, and lets the requests in flight finish', async () => {
        const slots = createUploadSlots(() => 2);
        const server = heldServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 2, policy: policy(), slots });
        scheduler.add(Array.from({ length: 6 }, (_, i) => file(i)));
        await flush();
        expect(server.pending).toHaveLength(2);

        scheduler.hold();
        server.releaseNext(); await flush();
        server.releaseNext(); await flush();

        // Both finished, and neither freed slot started a file
        expect(server.started).toHaveLength(2);
        expect(slots.inUse()).toBe(0);
        expect(scheduler.snapshot()).toMatchObject({ held: true, counts: { done: 2, pending: 4, uploading: 0 } });
    });

    it('counts the files that stay: the done ones and those in flight, not those that wait', async () => {
        const { server, scheduler } = scheduleHeld();
        await flush();
        server.releaseNext(); await flush();
        // f0 is done, f1 and f2 are in flight (the slot f0 freed took f2), f3..f5 wait
        expect(scheduler.staying()).toBe(3);
        server.pending[0].hooks.onUploaded([server.pending[0].job.items[0].id]);
        // A file whose bytes are all sent is still staying
        expect(scheduler.staying()).toBe(3);
        expect(scheduler.snapshot().counts).toMatchObject({ done: 1, uploading: 1, processing: 1, pending: 3 });
    });

    it('unhold starts the files that waited, in queue order', async () => {
        const { server, scheduler } = scheduleHeld(4, 2);
        await flush();
        scheduler.hold();
        server.releaseNext(); await flush();
        server.releaseNext(); await flush();
        expect(server.started).toHaveLength(2);

        scheduler.unhold();
        await flush();

        expect(scheduler.snapshot().held).toBe(false);
        expect(server.started.map(j => j.items[0].id)).toEqual(['f0', 'f1', 'f2', 'f3']);
    });

    it('a file added while held waits for unhold', async () => {
        const { server, scheduler } = scheduleHeld(1, 2);
        await flush();
        scheduler.hold();
        scheduler.add([file(7)]);
        await flush();
        expect(server.started).toHaveLength(1);
        scheduler.unhold();
        await flush();
        expect(server.started).toHaveLength(2);
    });

    it('finishAndStop drops the files that wait, waits for the requests in flight, and stops for good', async () => {
        const { server, scheduler } = scheduleHeld(6, 2);
        await flush();
        const stopped = vi.fn();
        const stopping = scheduler.finishAndStop().then(stopped);
        await flush();
        expect(stopped).not.toHaveBeenCalled();

        server.releaseNext(); await flush();
        expect(stopped).not.toHaveBeenCalled();
        server.releaseNext();
        await stopping;

        expect(server.started).toHaveLength(2);
        expect(scheduler.snapshot().counts).toMatchObject({ done: 2, pending: 4, uploading: 0, error: 0 });
        // Stopped for good: nothing starts, not even after an unhold
        scheduler.unhold();
        scheduler.add([file(9)]);
        await flush();
        expect(server.started).toHaveLength(2);
    });

    it('a file in flight that fails while stopping is dropped: no retry, no failure reported', async () => {
        const onItemFailed = vi.fn();
        const server = heldServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 2, policy: policy(), onItemFailed });
        scheduler.add([file(0), file(1), file(2)]);
        await flush();
        const stopping = scheduler.finishAndStop();
        server.releaseNext({ status: 503, error: 'busy' });
        server.releaseNext();
        await stopping;

        expect(onItemFailed).not.toHaveBeenCalled();
        expect(server.started).toHaveLength(2);
        expect(scheduler.snapshot().counts).toMatchObject({ done: 1, error: 0, pending: 2 });
    });

    it('stopping a queue with no request in flight resolves at once', async () => {
        const { scheduler } = scheduleHeld(0, 2);
        await scheduler.finishAndStop();
        expect(scheduler.staying()).toBe(0);
    });

    it('says at once that it is stopping, with the files being sent, until the last of them has settled', async () => {
        const server = heldServer();
        const onChange = vi.fn();
        // A long throttle: the stopping state is shown at once all the same
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 2, policy: policy(), onChange, throttleMs: 60000 });
        scheduler.add(Array.from({ length: 4 }, (_, i) => file(i)));
        await flush();
        expect(scheduler.snapshot().stopping).toBe(false);
        expect(scheduler.isStopping()).toBe(false);

        const stopping = scheduler.finishAndStop();
        expect(scheduler.isStopping()).toBe(true);
        expect(onChange.mock.calls.at(-1)[0]).toMatchObject({ stopping: true, counts: { uploading: 2 } });

        server.releaseNext(); await flush();
        expect(scheduler.isStopping()).toBe(true);
        server.releaseNext();
        await stopping;
        expect(scheduler.isStopping()).toBe(false);
        expect(scheduler.isStopped()).toBe(true);
        // The last state the queue published, which a surface that outlives the stop keeps showing, is no longer stopping
        expect(onChange.mock.calls.at(-1)[0]).toMatchObject({ stopping: false, stopped: true, counts: { uploading: 0, done: 2 } });
    });

    it('publishes the state it stops in once, when it is stopped without a wait as well', async () => {
        const server = heldServer();
        const onChange = vi.fn();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 2, policy: policy(), onChange, throttleMs: 60000 });
        scheduler.add(Array.from({ length: 3 }, (_, i) => file(i)));
        await flush();
        expect(onChange.mock.calls.at(-1)[0].stopped).toBe(false);
        scheduler.cancelAll();
        expect(onChange.mock.calls.at(-1)[0]).toMatchObject({ stopping: false, stopped: true });
        const published = onChange.mock.calls.length;
        scheduler.cancelAll();
        await scheduler.finishAndStop();
        expect(onChange).toHaveBeenCalledTimes(published);
    });

    it('a file in flight that fails while the user is asked is not uploaded: the count asked assumed it would be, the done count is true', async () => {
        const { server, scheduler } = scheduleHeld(4, 2);
        await flush();
        scheduler.hold();
        // Asked with two files in flight: they stay if they succeed
        expect(scheduler.staying()).toBe(2);
        // One fails meanwhile (a retry waits for its timer), the other is added
        server.releaseNext({ status: 503, error: 'busy' });
        server.releaseNext();
        await flush();

        await scheduler.finishAndStop();

        expect(scheduler.snapshot().counts).toMatchObject({ done: 1, uploading: 0, processing: 0, error: 0 });
        expect(server.started).toHaveLength(2);
    });

    it('cancelAll ends the wait of a stop that was waiting for a request that does not end', async () => {
        const { server, scheduler } = scheduleHeld(3, 2);
        await flush();
        const stopping = scheduler.finishAndStop();
        await flush();
        scheduler.cancelAll();
        await stopping;
        expect(server.started).toHaveLength(2);
    });
});

describe('uploadScheduler retries', () => {
    it('sends again a refusal the server calls recoverable (an upload still in progress), and not one that is final', async () => {
        const server = heldServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 2, throttleMs: 0, policy: policy() });
        scheduler.add([file(0), file(1)]);
        await flush();

        server.releaseNext({ ok: false, status: 409, error: 'Upload is still in progress', retryable: true });
        server.releaseNext({ ok: false, status: 409, error: 'Name exists', noRetry: true });
        await flush();
        await flush();

        // f0 went back to the queue and started again; f1 stays failed
        expect(server.started.map(j => j.items[0].id)).toEqual(['f0', 'f1', 'f0']);
        expect(scheduler.snapshot().items[1]).toMatchObject({ status: STATUS.ERROR, canRetry: false });
        scheduler.cancelAll();
    });

    it('a 409 that is not marked recoverable is a failure, as before', async () => {
        const server = heldServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 1, throttleMs: 0, policy: policy() });
        scheduler.add([file(0)]);
        await flush();

        server.releaseNext({ ok: false, status: 409, error: 'Conflict' });
        await flush();

        expect(server.started).toHaveLength(1);
        expect(scheduler.snapshot().items[0].status).toBe(STATUS.ERROR);
    });

    // A 100 GB file has many chunks: the retries are for a run of failures, not for the whole life of the file
    it('gives a chunked file its retries again each time a chunk is stored', async () => {
        const clock = { now: () => 0, setTimeout: vi.fn(f => { f(); return 1; }), clearTimeout: vi.fn() };
        const started = [];
        // Eight attempts each store a chunk and then fail with a transient error; the ninth finishes
        const send = vi.fn(async (job, hooks) => {
            started.push(job);
            const id = job.items[0].id;
            if (started.length > 8) return [{ id, ok: true, entry: { path: id } }];
            hooks.onStored(id, started.length);
            return [{ id, ok: false, status: 502 }];
        });
        const scheduler = createUploadScheduler({
            send, maxConcurrency: () => 1, clock, throttleMs: 0, policy: policy({ maxRetries: 2 })
        });
        scheduler.add([file(0)]);
        await flush();
        await flush();

        // Far more failures than the 2 retries: without the reset the file would have failed after the third
        expect(started).toHaveLength(9);
        expect(scheduler.snapshot().items[0].status).toBe(STATUS.DONE);
    });

    it('still fails a file whose retries run out without a chunk stored in between', async () => {
        const clock = { now: () => 0, setTimeout: vi.fn(f => { f(); return 1; }), clearTimeout: vi.fn() };
        const send = vi.fn(async job => [{ id: job.items[0].id, ok: false, status: 502 }]);
        const scheduler = createUploadScheduler({
            send, maxConcurrency: () => 1, clock, throttleMs: 0, policy: policy({ maxRetries: 2 })
        });
        scheduler.add([file(0)]);
        await flush();
        await flush();

        expect(send).toHaveBeenCalledTimes(3);
        expect(scheduler.snapshot().items[0].status).toBe(STATUS.ERROR);
    });
});

describe('uploadScheduler never leaves a pending file with nothing to start it', () => {
    it('a pause while a chunked file asks which chunks the server has (all of them): resume sends it again and it ends', async () => {
        const abortError = () => Object.assign(new Error('Upload aborted'), { name: 'AbortError' });
        const statusReads = [];
        // The open uploads cannot be listed, so the file asks its own status; the first status answer comes late
        const getJson = vi.fn((url, init = {}) => {
            if (url.endsWith('/obj/chunk')) return Promise.resolve({ status: 500, body: null });
            return new Promise(resolve => statusReads.push({ resolve, signal: init.signal }));
        });
        const commits = [];
        const transport = vi.fn(({ url, signal }) => {
            if (signal?.aborted) return Promise.reject(abortError());
            commits.push(url);
            return Promise.resolve({ status: 201, body: { path: 'big' }, uploaded: true });
        });
        const requests = createUploadRequests({
            baseUrl: 'http://hub/orgs/o/ds/d', authToken: () => null, destination: i => i.path, transport, getJson, chunkBytes: 10
        });
        const scheduler = createUploadScheduler({
            send: requests.send, maxConcurrency: () => 1, policy: policy(), plan: ready => (ready.length ? { kind: 'chunked', items: [ready[0]] } : null)
        });
        scheduler.add([{ id: 'big', file: new Blob(['x'.repeat(35)]), name: 'big', path: 'big', size: 35 }]);
        await flush();
        expect(statusReads).toHaveLength(1);

        scheduler.pause();
        // The status read is aborted with the job
        expect(statusReads[0].signal.aborted).toBe(true);
        // An answer that still arrives says every chunk is stored
        statusReads[0].resolve({ status: 200, body: { missing: [] } });
        await flush();
        expect(scheduler.snapshot().items[0].status).toBe(STATUS.PENDING);
        expect(commits).toHaveLength(0);

        scheduler.resume();
        await flush();
        expect(statusReads).toHaveLength(2);
        statusReads[1].resolve({ status: 200, body: { missing: [] } });
        await flush();

        expect(commits).toHaveLength(1);
        expect(scheduler.snapshot().items[0].status).toBe(STATUS.DONE);
        scheduler.cancelAll();
    });

    it('resume before the aborted request has ended: the file goes on when that request ends', async () => {
        // An abort the transport answers late: the request is still in its slot when resume() comes
        const started = [];
        const rejects = [];
        const send = (job, hooks) => new Promise((resolve, reject) => {
            started.push(job);
            hooks.signal.addEventListener('abort', () => rejects.push(() => reject(Object.assign(new Error('Upload aborted'), { name: 'AbortError' }))));
        });
        const scheduler = createUploadScheduler({ send, maxConcurrency: () => 1, policy: policy() });
        scheduler.add([file(0, 300 * 1024 * 1024)]);
        await flush();

        scheduler.pause();
        scheduler.resume();
        await flush();
        // The old request still holds the only slot
        expect(started).toHaveLength(1);

        rejects[0]();
        await flush();

        expect(started).toHaveLength(2);
        expect(started[1].items[0].id).toBe('f0');
        scheduler.cancelAll();
    });

    it('a clock set back while a retry waits does not keep the file from starting when its delay ends', async () => {
        let t = 1_800_000_000_000;
        const timers = [];
        const clock = { now: () => t, setTimeout: vi.fn((f, ms) => { timers.push({ f, ms }); return timers.length; }), clearTimeout: vi.fn() };
        const server = heldServer();
        const scheduler = createUploadScheduler({
            send: server.send, maxConcurrency: () => 1, clock, throttleMs: 0,
            policy: policy({ computeRetryDelayMs: () => 60_000 })
        });
        scheduler.add([file(0)]);
        await flush();

        server.releaseNext({ ok: false, status: 502 });
        await flush();
        expect(server.started).toHaveLength(1);

        // The system clock goes back an hour while the file waits
        t -= 3_600_000;
        timers.find(x => x.ms === 60_000).f();
        await flush();

        expect(server.started).toHaveLength(2);
        scheduler.cancelAll();
    });
});

/**
 * A Registry behind a link that can be cut: requests get no answer (status 0) while it is down, and the server keeps the
 * chunks it stored. The page's reachability questions go over the same link.
 */
function cuttableServer({ chunks = 4, chunkBytes = 10 } = {}) {
    const net = { up: true, stored: new Set(), chunkPosts: [], failedPosts: 0, commits: 0, afterChunk: null };
    net.transport = vi.fn(async ({ url, body }) => {
        if (!net.up) {
            net.failedPosts++;
            return { status: 0, body: null, uploaded: false };
        }
        if (url.endsWith('/commit')) {
            net.commits++;
            return { status: 201, body: { path: 'big' }, uploaded: true };
        }
        const index = Number(body.get('chunkIndex'));
        net.chunkPosts.push(index);
        net.stored.add(index);
        net.afterChunk?.(index);
        return { status: 200, body: {}, uploaded: true };
    });
    net.getJson = vi.fn(async url => {
        if (!net.up) return { status: 0, body: null };
        // The open uploads cannot be listed: each file asks its own status
        if (url.endsWith('/obj/chunk')) return { status: 500, body: null };
        if (net.stored.size === 0) return { status: 404, body: null };
        return { status: 200, body: { missing: Array.from({ length: chunks }, (_, i) => i).filter(i => !net.stored.has(i)) } };
    });
    net.probe = vi.fn(async () => net.up);
    net.clock = manualClock();
    net.reachability = createServerReachability({ probe: net.probe, clock: net.clock, isOnline: () => true, onOnline: () => () => {} });
    net.requests = createUploadRequests({
        baseUrl: 'http://hub/orgs/o/ds/d', authToken: () => null, destination: i => i.path,
        transport: net.transport, getJson: net.getJson, chunkBytes
    });
    net.item = { id: 'big', file: new Blob(['x'.repeat(chunks * chunkBytes)]), name: 'big', path: 'big', size: chunks * chunkBytes };
    return net;
}

describe('uploadScheduler when the connection to the server is lost', () => {
    const immediate = () => ({ now: () => 0, setTimeout: vi.fn(f => { f(); return 1; }), clearTimeout: vi.fn() });
    const chunkedPlan = ready => (ready.length ? { kind: 'chunked', items: [ready[0]] } : null);

    it('waits out an outage of 20 seconds without spending its retries, then goes on from the stored chunks by itself', async () => {
        const net = cuttableServer();
        // The link goes down once the second chunk is stored
        net.afterChunk = index => { if (index === 1) net.up = false; };
        const scheduler = createUploadScheduler({
            send: net.requests.send, plan: chunkedPlan, maxConcurrency: () => 1, clock: immediate(), throttleMs: 0,
            policy: policy(), reachability: net.reachability
        });
        scheduler.add([net.item]);
        await net.clock.advance(0);

        // Down for 20 seconds: the file waits, its five retries untouched, and nothing more is sent meanwhile
        await net.clock.advance(20_000);
        const waiting = scheduler.snapshot().items[0];
        expect(waiting.status).toBe(STATUS.PENDING);
        expect(waiting.retryCount).toBe(0);
        expect(waiting.errorMessage).toMatch(/waiting/i);
        expect(net.failedPosts).toBe(1);
        expect(net.probe.mock.calls.length).toBeGreaterThan(5);

        // The link is back: the next question is answered and the file goes on by itself
        net.up = true;
        await net.clock.advance(PROBE_INTERVAL_MS);

        expect(scheduler.snapshot().items[0].status).toBe(STATUS.DONE);
        // The chunks stored before the cut were not sent again
        expect(net.chunkPosts).toEqual([0, 1, 2, 3]);
        expect(net.commits).toBe(1);
    });

    it('a server that answers at once was not out of reach: the failure is a retry as any other', async () => {
        const net = cuttableServer();
        // Every upload request breaks, while the reachability question is answered
        net.transport.mockImplementation(async () => ({ status: 0, body: null, uploaded: false }));
        const scheduler = createUploadScheduler({
            send: net.requests.send, plan: chunkedPlan, maxConcurrency: () => 1, clock: immediate(), throttleMs: 0,
            policy: policy({ maxRetries: 2 }), reachability: net.reachability
        });
        scheduler.add([net.item]);
        for (let i = 0; i < 6; i++) await net.clock.advance(0);

        expect(net.transport).toHaveBeenCalledTimes(3);
        expect(scheduler.snapshot().items[0]).toMatchObject({ status: STATUS.ERROR, canRetry: true, errorMessage: 'Network error' });
    });

    it('fails a file whose server cannot be reached for minutes, with a reason that says so; Retry sends it again', async () => {
        const net = cuttableServer();
        net.up = false;
        const scheduler = createUploadScheduler({
            send: net.requests.send, plan: chunkedPlan, maxConcurrency: () => 1, clock: immediate(), throttleMs: 0,
            policy: policy(), reachability: net.reachability
        });
        scheduler.add([net.item]);
        await net.clock.advance(MAX_OFFLINE_WAIT_MS - PROBE_INTERVAL_MS);
        expect(scheduler.snapshot().items[0].status).toBe(STATUS.PENDING);

        await net.clock.advance(PROBE_INTERVAL_MS);
        expect(scheduler.snapshot().items[0]).toMatchObject({ status: STATUS.ERROR, canRetry: true, errorMessage: CONNECTION_LOST_MESSAGE });
        expect(scheduler.snapshot().done).toBe(true);

        net.up = true;
        scheduler.retry('big');
        await net.clock.advance(0);
        expect(scheduler.snapshot().items[0].status).toBe(STATUS.DONE);
    });

    it('a cancelled upload stops waiting for the server', async () => {
        const net = cuttableServer();
        net.up = false;
        const scheduler = createUploadScheduler({
            send: net.requests.send, plan: chunkedPlan, maxConcurrency: () => 1, clock: immediate(), throttleMs: 0,
            policy: policy(), reachability: net.reachability
        });
        scheduler.add([net.item]);
        await net.clock.advance(PROBE_INTERVAL_MS);

        scheduler.cancelAll();
        const asked = net.probe.mock.calls.length;
        const requests = net.getJson.mock.calls.length + net.transport.mock.calls.length;
        net.up = true;
        await net.clock.advance(60_000);
        expect(net.probe).toHaveBeenCalledTimes(asked);
        expect(net.getJson.mock.calls.length + net.transport.mock.calls.length).toBe(requests);
        expect(net.clock.pending()).toBe(0);
    });

    it('a chunked file whose status the server could not give fails as that question did, and sends no chunk', async () => {
        const net = cuttableServer();
        net.stored.add(0);
        net.up = false;
        const [result] = await net.requests.send({ kind: 'chunked', items: [net.item] }, { onProgress: vi.fn(), onUploaded: vi.fn() });
        expect(result).toMatchObject({ ok: false, status: 0 });
        expect(net.transport).not.toHaveBeenCalled();
    });
});

describe('uploadScheduler shows what the server holds of a chunked file', () => {
    const MB = 1024 * 1024;

    it('keeps the stored bytes while the file retries, and when it starts again', async () => {
        const timers = [];
        const clock = { now: () => 0, setTimeout: vi.fn((f, ms) => { timers.push({ f, ms }); return timers.length; }), clearTimeout: vi.fn() };
        const server = heldServer();
        const scheduler = createUploadScheduler({
            send: server.send, maxConcurrency: () => 1, clock, throttleMs: 0, policy: policy({ computeRetryDelayMs: () => 5000 })
        });
        scheduler.add([file(0, 400 * MB)]);
        await flush();

        // Two chunks of 64 MB are stored, the third breaks with a server error
        const { hooks } = server.pending[0];
        hooks.onProgress('f0', 128 * MB);
        hooks.onStored('f0', 128 * MB);
        server.releaseNext({ ok: false, status: 502 });
        await flush();

        const retrying = scheduler.snapshot();
        expect(retrying.items[0].status).toBe(STATUS.PENDING);
        expect(retrying.bytesSent).toBe(128 * MB);
        expect(retrying.items[0].progress).toBe(32);

        // Sent again: the row does not fall back to 0 while the file asks which chunks the server has
        timers.find(t => t.ms === 5000).f();
        await flush();
        expect(server.pending).toHaveLength(1);
        expect(scheduler.snapshot().items[0]).toMatchObject({ status: STATUS.UPLOADING, bytesSent: 128 * MB });
        scheduler.cancelAll();
    });

    it('keeps the stored bytes while the file waits for the connection, and after it failed', async () => {
        const net = cuttableServer();
        net.afterChunk = index => { if (index === 1) net.up = false; };
        const scheduler = createUploadScheduler({
            send: net.requests.send, plan: ready => (ready.length ? { kind: 'chunked', items: [ready[0]] } : null),
            maxConcurrency: () => 1, throttleMs: 0, policy: policy(), reachability: net.reachability
        });
        scheduler.add([net.item]);
        await net.clock.advance(PROBE_INTERVAL_MS);

        expect(scheduler.snapshot().items[0]).toMatchObject({ status: STATUS.PENDING, bytesSent: 20, progress: 50 });
        await net.clock.advance(MAX_OFFLINE_WAIT_MS);
        expect(scheduler.snapshot().items[0]).toMatchObject({ status: STATUS.ERROR, bytesSent: 20 });
        expect(scheduler.snapshot().bytesSent).toBe(20);
    });

    it('a file sent to another path (Keep both) starts from nothing', async () => {
        const server = heldServer();
        const scheduler = createUploadScheduler({ send: server.send, maxConcurrency: () => 1, throttleMs: 0, policy: policy() });
        scheduler.add([file(0, 400 * MB)]);
        await flush();
        server.pending[0].hooks.onStored('f0', 128 * MB);
        server.releaseNext({ ok: false, status: 409, error: 'Name exists', noRetry: true, conflictPath: 'f0.jpg' });
        await flush();
        expect(scheduler.snapshot().items[0].bytesSent).toBe(128 * MB);

        scheduler.requeue('f0', { path: 'f0 (1).jpg' });
        await flush();
        expect(scheduler.snapshot().items[0].bytesSent).toBe(0);
        scheduler.cancelAll();
    });
});
