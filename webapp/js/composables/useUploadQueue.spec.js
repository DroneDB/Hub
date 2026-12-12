/**
 * useUploadQueue.cancel({ confirm, cleanup }): the one way the Hub cancels an upload. /upload passes the
 * rollback of its share batch as the cleanup; the dataset page passes none, because the files already sent stay.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { useUploadQueue as makeUploadQueue } from './useUploadQueue';
import { notify } from '@/libs/notify';

const flush = () => new Promise(r => setTimeout(r, 0));

// The queues of a page share their request slots: every queue a test makes is cancelled after it, so a queue left
// running does not hold the slots of the next test
const made = [];
const useUploadQueue = opts => {
    const queue = makeUploadQueue(opts);
    made.push(queue);
    return queue;
};
afterEach(async () => {
    for (const queue of made.splice(0)) await queue.cancel();
});

/** A queue whose requests never end: a file in flight until it is cancelled */
function heldQueue() {
    const aborted = [];
    const send = vi.fn((job, hooks) => new Promise(resolve => {
        hooks?.signal?.addEventListener('abort', () => { aborted.push(job.items[0].id); resolve([]); });
    }));
    const queue = useUploadQueue({ send });
    queue.add([{ file: { size: 10 }, path: 'a.txt' }, { file: { size: 20 }, path: 'b.txt' }]);
    return { queue, send, aborted };
}

/**
 * A queue of 12 files of 2 MB, one request each (more than the queue sends at once): a request ends when the test
 * finishes its file, or when it is aborted
 */
function controlledQueue() {
    const open = new Map();
    const started = [];
    const aborted = [];
    const send = vi.fn((job, hooks) => new Promise(resolve => {
        const id = job.items[0].id;
        started.push(id);
        open.set(id, () => resolve([{ id, ok: true, entry: { path: job.items[0].path } }]));
        hooks?.signal?.addEventListener('abort', () => { aborted.push(id); resolve([]); });
    }));
    const queue = useUploadQueue({ send, plan: ready => ({ kind: 'single', items: [ready[0]] }) });
    queue.add(Array.from({ length: 12 }, (_, i) => ({ file: { size: 2 * 1024 * 1024 }, path: `f${i}.txt` })));
    // The ids are the queue's: a file is named by the order it was started in
    return { queue, started, aborted, finishAll: () => { for (const [id, end] of [...open]) { open.delete(id); end(); } } };
}

describe('useUploadQueue.cancel', () => {
    it('stops the queue, then runs the cleanup, and reports a clean cancel', async () => {
        const { queue, aborted, send } = heldQueue();
        await flush();
        const inFlight = send.mock.calls.length;
        expect(inFlight).toBeGreaterThan(0);
        const abortedWhenCleaning = [];
        const cleanup = vi.fn(async () => { abortedWhenCleaning.push(aborted.length); });

        const result = await queue.cancel({ cleanup });

        expect(result).toEqual({ cancelled: true, cleanupError: null, uploaded: 0 });
        expect(cleanup).toHaveBeenCalledTimes(1);
        // The requests in flight were aborted before the cleanup ran: it finds nothing still being sent
        expect(abortedWhenCleaning).toEqual([inFlight]);
    });

    it('without a cleanup (the dataset page) it only stops: nothing is undone', async () => {
        const { queue, aborted } = heldQueue();
        await flush();

        expect(await queue.cancel()).toEqual({ cancelled: true, cleanupError: null, uploaded: 0 });
        expect(aborted.length).toBeGreaterThan(0);
    });

    it('stops at once, in the same tick, when there is no confirm', async () => {
        const { queue, send } = heldQueue();
        await flush();
        const calls = send.mock.calls.length;

        const pending = queue.cancel({ cleanup: async () => {} });
        // Nothing new starts after the call, even before its promise settles
        queue.add([{ file: { size: 1 }, path: 'c.txt' }]);
        await flush();

        expect(send.mock.calls.length).toBe(calls);
        await pending;
    });

    it('a confirm that answers false leaves the upload running and runs no cleanup', async () => {
        const { queue, aborted } = heldQueue();
        await flush();
        const cleanup = vi.fn();

        const result = await queue.cancel({ confirm: () => false, cleanup });

        expect(result).toEqual({ cancelled: false, cleanupError: null, uploaded: 0 });
        expect(cleanup).not.toHaveBeenCalled();
        expect(aborted).toEqual([]);
    });

    it('a confirm that answers true cancels once the files in flight have finished, and does not abort them', async () => {
        const { queue, started, aborted, finishAll } = controlledQueue();
        await flush();
        const inFlight = started.length;
        expect(inFlight).toBeGreaterThan(0);
        expect(inFlight).toBeLessThan(12);
        const cleanup = vi.fn();

        const cancelling = queue.cancel({ confirm: async () => true, cleanup });
        await flush();
        expect(cleanup).not.toHaveBeenCalled();
        finishAll();
        const result = await cancelling;

        expect(aborted).toEqual([]);
        expect(started.length).toBe(inFlight);
        expect(result).toMatchObject({ cancelled: true, uploaded: inFlight });
        expect(cleanup).toHaveBeenCalledTimes(1);
    });

    it('a failing cleanup does not throw: the queue is stopped and the error is returned', async () => {
        const { queue, aborted } = heldQueue();
        await flush();
        const failure = new Error('offline');

        const result = await queue.cancel({ cleanup: async () => { throw failure; } });

        expect(result).toEqual({ cancelled: true, cleanupError: failure, uploaded: 0 });
        expect(aborted.length).toBeGreaterThan(0);
    });
});

describe('useUploadQueue.cancel holds the queue while the user is asked', () => {
    it('starts no file while the question is open, and tells the question the files that stay: the done and those in flight', async () => {
        const { queue, started, finishAll } = controlledQueue();
        await flush();
        const inFlight = started.length;
        let asked = null;
        let answer;
        const cancelling = queue.cancel({
            confirm: held => { asked = held; return new Promise(resolve => { answer = resolve; }); }
        });

        // The files in flight end while the question is open, and the slots they free are not taken
        finishAll();
        await flush();
        expect(started.length).toBe(inFlight);
        expect(queue.state.value.held).toBe(true);
        expect(asked).toEqual({ staying: inFlight });

        answer(true);
        const result = await cancelling;
        // What the question said stays is what was uploaded
        expect(result.uploaded).toBe(asked.staying);
        expect(started.length).toBe(inFlight);
    });

    it('counts the files in flight that finish after the question opened: the answer is what the question said', async () => {
        const { queue, started, finishAll } = controlledQueue();
        await flush();
        const inFlight = started.length;
        let answer;
        let staying = -1;
        const cancelling = queue.cancel({
            confirm: held => { staying = held.staying; return new Promise(resolve => { answer = resolve; }); }
        });
        answer(true);
        finishAll();
        const result = await cancelling;

        expect(staying).toBe(inFlight);
        expect(result.uploaded).toBe(staying);
    });

    it('keep uploading starts the files that waited, as the question closes', async () => {
        const { queue, started, finishAll } = controlledQueue();
        await flush();
        const inFlight = started.length;
        let answer;
        const cancelling = queue.cancel({ confirm: () => new Promise(resolve => { answer = resolve; }) });
        finishAll();
        await flush();
        expect(started.length).toBe(inFlight);

        answer(false);
        const result = await cancelling;
        await flush();

        expect(result).toMatchObject({ cancelled: false });
        expect(queue.state.value.held).toBe(false);
        expect(started.length).toBeGreaterThan(inFlight);
    });

    it('releases the hold when the question fails, so the upload is not left held', async () => {
        const { queue, started, finishAll } = controlledQueue();
        await flush();
        const inFlight = started.length;
        await expect(queue.cancel({ confirm: () => { throw new Error('dialog failed'); } })).rejects.toThrow('dialog failed');
        finishAll();
        await flush();
        expect(started.length).toBeGreaterThan(inFlight);
    });

    it('a second stop while the first waits for a request that does not end aborts it, asks nothing, and leaves the report to the first', async () => {
        const { queue, started, aborted } = controlledQueue();
        await flush();
        const first = queue.cancel({ confirm: async () => true });
        await flush();
        expect(aborted).toEqual([]);
        expect(queue.state.value.stopping).toBe(true);

        const asked = vi.fn(async () => true);
        const cleanup = vi.fn();
        const second = queue.cancel({ confirm: asked, cleanup });
        const [firstResult, secondResult] = await Promise.all([first, second]);

        expect(aborted.length).toBe(started.length);
        expect(asked).not.toHaveBeenCalled();
        expect(cleanup).not.toHaveBeenCalled();
        expect(firstResult).toMatchObject({ cancelled: true });
        expect(secondResult).toEqual({ cancelled: false, cleanupError: null, uploaded: 0 });
    });

    it('a cancel without a question while the queue stops (the page left, the session ended) aborts the files being sent', async () => {
        const { queue, started, aborted } = controlledQueue();
        await flush();
        const cleanup = vi.fn();
        const first = queue.cancel({ confirm: async () => true, cleanup });
        await flush();

        await queue.cancel();
        const result = await first;

        expect(aborted.length).toBe(started.length);
        // The cancel that began the stop still undoes what the upload left
        expect(cleanup).toHaveBeenCalledTimes(1);
        expect(result.cancelled).toBe(true);
    });

    it('a confirmed cancel that finds the queue stopped by another one meanwhile leaves the report to that one', async () => {
        const { queue, aborted } = controlledQueue();
        await flush();
        let answerSecond;
        const second = queue.cancel({ confirm: () => new Promise(resolve => { answerSecond = resolve; }) });
        const first = queue.cancel({ confirm: async () => true });
        await flush();
        answerSecond(true);
        expect(await second).toMatchObject({ cancelled: false });
        // It did not abort the files the first stop waits for
        expect(aborted).toEqual([]);
        await queue.cancel();
        expect(await first).toMatchObject({ cancelled: true });
    });

    it('says it is no longer stopping once the stop has ended, and a Stop now pressed after it does nothing: no second cleanup', async () => {
        const { queue, finishAll } = controlledQueue();
        await flush();
        const cleanup = vi.fn();
        const first = queue.cancel({ confirm: async () => true, cleanup });
        await flush();
        expect(queue.state.value.stopping).toBe(true);
        finishAll();
        expect(await first).toMatchObject({ cancelled: true });
        // What the surfaces that outlive the stop show: the last state published
        expect(queue.state.value).toMatchObject({ stopping: false, stopped: true });

        const asked = vi.fn(async () => true);
        expect(await queue.cancel({ cleanup })).toEqual({ cancelled: false, cleanupError: null, uploaded: 0 });
        expect(await queue.cancel({ confirm: asked, cleanup })).toEqual({ cancelled: false, cleanupError: null, uploaded: 0 });
        expect(cleanup).toHaveBeenCalledTimes(1);
        expect(asked).not.toHaveBeenCalled();
    });

    it('a confirmed cancel whose question stays open until another cancel has stopped the queue runs no cleanup', async () => {
        const { queue } = controlledQueue();
        await flush();
        let answer;
        const cleanup = vi.fn();
        const asking = queue.cancel({ confirm: () => new Promise(resolve => { answer = resolve; }), cleanup });
        await queue.cancel();
        answer(true);
        expect(await asking).toEqual({ cancelled: false, cleanupError: null, uploaded: 0 });
        expect(cleanup).not.toHaveBeenCalled();
    });

    it('the state a queue stops in is no end of its files: onIdle is not called for it', async () => {
        const onIdle = vi.fn();
        const queue = useUploadQueue({ send: vi.fn(() => new Promise(() => {})), onIdle });
        await queue.cancel();
        expect(queue.state.value).toMatchObject({ stopped: true, done: true });
        expect(onIdle).not.toHaveBeenCalled();
    });

    it('tells the true number of files uploaded when a file in flight fails while the user is asked', async () => {
        const ends = [];
        const send = vi.fn((job) => new Promise(resolve => {
            const item = job.items[0];
            ends.push(ok => resolve([ok ? { id: item.id, ok: true, entry: { path: item.path } } : { id: item.id, ok: false, status: 503, error: 'busy' }]));
        }));
        const queue = useUploadQueue({ send, plan: ready => ({ kind: 'single', items: [ready[0]] }) });
        queue.add(Array.from({ length: 8 }, (_, i) => ({ file: { size: 2 * 1024 * 1024 }, path: `f${i}.txt` })));
        await flush();
        const inFlight = ends.length;
        expect(inFlight).toBeGreaterThan(1);
        let staying = -1;
        let answer;
        const cancelling = queue.cancel({ confirm: held => { staying = held.staying; return new Promise(resolve => { answer = resolve; }); } });
        // The question counted every file in flight; one of them fails before the answer
        ends[0](false);
        ends.slice(1).forEach(end => end(true));
        await flush();
        answer(true);
        const result = await cancelling;

        expect(staying).toBe(inFlight);
        expect(result.uploaded).toBe(inFlight - 1);
        expect(queue.state.value.counts.done).toBe(inFlight - 1);
    });
});

describe('useUploadQueue pause and resume', () => {
    it('pause aborts the file being sent and keeps it pending; resume sends it again', async () => {
        const { queue, send } = heldQueue();
        await flush();
        const started = send.mock.calls.length;

        queue.pause();
        await flush();

        expect(queue.state.value.paused).toBe(true);
        expect(queue.state.value.counts.pending).toBe(2);
        expect(queue.state.value.counts.error).toBe(0);

        queue.resume();
        await flush();

        expect(queue.state.value.paused).toBe(false);
        expect(send.mock.calls.length).toBeGreaterThan(started);
    });

    it('a file added with a fileId resumes that stored upload: the scheduler item keeps it for its path', async () => {
        const send = vi.fn(() => new Promise(() => {}));
        const queue = useUploadQueue({ send });

        queue.add([{ file: { size: 10 }, path: 'orto/Lamb (2).tif', fileId: 'stored-id' }, { file: { size: 20 }, path: 'b.txt' }]);
        await flush();

        const items = queue.state.value.items;
        expect(items.map(i => [i.path, i.fileId, i.fileIdFor])).toEqual([
            ['orto/Lamb (2).tif', 'stored-id', 'orto/Lamb (2).tif'],
            ['b.txt', null, null]
        ]);
    });
});

describe('useUploadQueue activity signal', () => {
    it('announces it on the event bus by default, and not when the store announces it for all its queues', async () => {
        const { default: emitter } = await import('@/libs/eventBus');
        const heard = [];
        const on = e => heard.push(e.active);
        emitter.on('uploadActivity', on);
        const answer = (job) => Promise.resolve(job.items.map(i => ({ id: i.id, ok: true, entry: {} })));

        const own = useUploadQueue({ send: answer });
        own.add([{ file: { size: 1 }, path: 'a' }]);
        await flush();
        const announced = [...heard];

        heard.length = 0;
        const quiet = [];
        const store = useUploadQueue({ send: answer, announceActivity: false, onActivity: a => quiet.push(a) });
        store.add([{ file: { size: 1 }, path: 'a' }]);
        await flush();
        emitter.off('uploadActivity', on);

        expect(announced).toEqual([true, false]);
        expect(heard).toEqual([]);
        expect(quiet).toEqual([true, false]);
    });
});

describe('useUploadQueue.add, a splat level-of-detail folder', () => {
    afterEach(() => vi.restoreAllMocks());

    const queueOf = () => useUploadQueue({ send: vi.fn(() => new Promise(() => {})) });

    it('warns that the folder is not supported and says to bundle it into a .sog file, and still queues the files', () => {
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        const queue = queueOf();

        queue.add([
            { file: { size: 10 }, path: 'hotel-oldmill/lod-meta.json' },
            { file: { size: 20 }, path: 'hotel-oldmill/2_8/means_l.webp' }
        ]);

        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
            'lod-meta.json is in the folder hotel-oldmill: a SOG level-of-detail folder is not supported as a splat, '
            + 'and its textures are stored as ordinary files. Bundle it into one .sog file first, then upload that file.',
            expect.objectContaining({ summary: 'Splat folder not supported' }));
        expect(queue.state.value.counts.total).toBe(2);
    });

    it('says nothing about an ordinary selection', () => {
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});

        queueOf().add([{ file: { size: 10 }, path: 'a.jpg' }, { file: { size: 10 }, path: 'site/meta.json' }]);

        expect(warn).not.toHaveBeenCalled();
    });
});

describe('useUploadQueue concurrency', () => {
    // On HTTP/1.1 (production) the browser has 6 connections: uploads that held them all made listings, tiles and
    // thumbnails wait for an upload request to end
    it('keeps two of the six HTTP/1.1 connections free: 4 upload requests at most when the protocol is not multiplexed', async () => {
        const send = vi.fn(() => new Promise(() => {}));
        const queue = useUploadQueue({ send, plan: ready => ({ kind: 'single', items: [ready[0]] }), announceActivity: false });
        queue.add(Array.from({ length: 10 }, (_, i) => ({ file: { size: 20 * 1024 * 1024 }, path: `f${i}.jpg` })));
        await flush();

        expect(send).toHaveBeenCalledTimes(4);
        await queue.cancel();
    });
});
