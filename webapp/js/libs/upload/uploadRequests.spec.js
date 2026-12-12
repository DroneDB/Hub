/**
 * uploadRequests and names that exist: `overwrite=true` goes before the file part
 * (the Registry reads the flag sent before the file), only for an item that replaces; a 409 with
 * conflictPath is passed on, and the next attempt is a new upload (a new id).
 * Run with: npx vitest run webapp/js/libs/upload
 */
import { describe, it, expect, vi } from 'vitest';
import { createUploadRequests } from './uploadRequests';

const item = (id, extra = {}) => ({ id, name: id, path: id, size: 10, file: new Blob(['x'.repeat(10)]), ...extra });
const hooks = () => ({ signal: undefined, onProgress: vi.fn(), onUploaded: vi.fn() });
const fieldNames = form => [...form.keys()];

const LIST_URL = 'http://hub/orgs/o/ds/d/obj/chunk';
// The server: the caller has no open upload (the list is empty), and the status of an upload it does not know is a 404
const noOpenUploads = () => vi.fn(async url => (url === LIST_URL ? { status: 200, body: [] } : { status: 404, body: null }));

function requests(transport, getJson = noOpenUploads(), extra = {}) {
    return createUploadRequests({
        baseUrl: 'http://hub/orgs/o/ds/d', authToken: () => 't', destination: i => i.path,
        transport, getJson, sleep: () => Promise.resolve(), ...extra
    });
}

const CLASH = {
    title: 'Conflict', status: 409, noRetry: true, conflictPath: 'A',
    detail: 'A file or folder named "a" already exists in this folder'
};

describe('uploadRequests overwrite', () => {
    // The Registry reads a request with no flag as an older client's replace: the Hub always says which it means
    it('sends overwrite before the file of a single upload, true for a replace and false otherwise', async () => {
        const transport = vi.fn(async () => ({ status: 201, body: { path: 'a' }, uploaded: true }));
        const r = requests(transport);

        await r.send({ kind: 'single', items: [item('a', { overwrite: true })] }, hooks());
        await r.send({ kind: 'single', items: [item('b')] }, hooks());

        expect(fieldNames(transport.mock.calls[0][0].body)).toEqual(['path', 'overwrite', 'file']);
        expect(transport.mock.calls[0][0].body.get('overwrite')).toBe('true');
        expect(fieldNames(transport.mock.calls[1][0].body)).toEqual(['path', 'overwrite', 'file']);
        expect(transport.mock.calls[1][0].body.get('overwrite')).toBe('false');
    });

    it('sends the flag of each file of a bundle before that file', async () => {
        const transport = vi.fn(async () => ({ status: 200, body: [{ status: 201 }, { status: 201 }], uploaded: true }));

        await requests(transport).send({ kind: 'bundle', items: [item('a'), item('b', { overwrite: true })] }, hooks());

        const body = transport.mock.calls[0][0].body;
        expect(fieldNames(body)).toEqual(['path', 'overwrite', 'file', 'path', 'overwrite', 'file']);
        expect(body.getAll('overwrite')).toEqual(['false', 'true']);
    });

    it('sends the flag in every chunk, before the chunk', async () => {
        const forms = [];
        const transport = vi.fn(async ({ url, body }) => {
            if (url.endsWith('/commit')) return { status: 201, body: { path: 'big' }, uploaded: true };
            forms.push(fieldNames(body));
            return { status: 200, body: {}, uploaded: true };
        });

        await requests(transport, undefined, { chunkBytes: 4 })
            .send({ kind: 'chunked', items: [item('big', { overwrite: true })] }, hooks());

        expect(forms).toHaveLength(3);
        for (const names of forms) expect(names.indexOf('overwrite')).toBe(names.indexOf('chunk') - 1);
    });
});

describe('uploadRequests conflicts', () => {
    it('passes the conflictPath of a 409 on; Replace keeps the id, Keep both (a new path) gets a new one', async () => {
        const transport = vi.fn()
            .mockResolvedValueOnce({ status: 409, body: CLASH, uploaded: true })
            .mockResolvedValue({ status: 201, body: { path: 'A' }, uploaded: true });
        const it0 = item('a');
        const r = requests(transport);
        const idOf = call => transport.mock.calls[call][0].headers['X-Upload-Id'];

        const [refused] = await r.send({ kind: 'single', items: [it0] }, hooks());
        expect(refused).toMatchObject({ ok: false, status: 409, noRetry: true, conflictPath: 'A', error: CLASH.detail });

        it0.overwrite = true;
        await r.send({ kind: 'single', items: [it0] }, hooks());
        expect(idOf(1)).toBe(idOf(0));

        Object.assign(it0, { overwrite: false, path: 'a (2)' });
        await r.send({ kind: 'single', items: [it0] }, hooks());
        expect(idOf(2)).not.toBe(idOf(0));
    });

    // A commit refused for its name keeps the chunks: Replace commits them with overwrite, nothing is sent again
    it('commits a chunked upload refused at its commit again with overwrite, without its chunks', async () => {
        const calls = [];
        let stored = false;
        const transport = vi.fn(async ({ url, body }) => {
            calls.push({ url, fields: Object.fromEntries(body.entries()) });
            if (!url.endsWith('/commit')) {
                stored = true;
                return { status: 200, body: {}, uploaded: true };
            }
            return body.get('overwrite') === 'true'
                ? { status: 201, body: { path: 'big' }, uploaded: true }
                : { status: 409, body: CLASH, uploaded: true };
        });
        const getJson = vi.fn(async url => {
            if (url === LIST_URL) return { status: 200, body: [] };
            return stored ? { status: 200, body: { missing: [] } } : { status: 404, body: null };
        });
        const big = item('big');
        const r = requests(transport, getJson, { chunkBytes: 4 });

        const [refused] = await r.send({ kind: 'chunked', items: [big] }, hooks());
        expect(refused).toMatchObject({ ok: false, status: 409, conflictPath: 'A' });
        const sentBefore = calls.length;

        big.overwrite = true;
        const [done] = await r.send({ kind: 'chunked', items: [big] }, hooks());

        expect(done).toMatchObject({ ok: true });
        const again = calls.slice(sentBefore);
        expect(again).toHaveLength(1);
        expect(again[0].url).toMatch(/\/obj\/chunk\/[^/]+\/commit$/);
        expect(again[0].fields).toEqual({ overwrite: 'true' });
        expect(again[0].url).toBe(calls[sentBefore - 1].url);
    });

    it('passes the conflictPath of a refused file of a bundle on', async () => {
        const transport = vi.fn(async () => ({
            status: 200, uploaded: true,
            body: [{ status: 201, entry: { path: 'a' } }, { status: 409, error: CLASH.detail, conflictPath: 'B', retryable: false }]
        }));

        const results = await requests(transport).send({ kind: 'bundle', items: [item('a'), item('b')] }, hooks());

        expect(results[0]).not.toHaveProperty('conflictPath');
        expect(results[1]).toMatchObject({ ok: false, status: 409, noRetry: true, conflictPath: 'B' });
    });

    it('passes the conflictPath of a refused chunked commit on', async () => {
        const transport = vi.fn(async ({ url }) => (url.endsWith('/commit')
            ? { status: 409, body: CLASH, uploaded: true }
            : { status: 200, body: {}, uploaded: true }));

        const [result] = await requests(transport, undefined, { chunkBytes: 4 })
            .send({ kind: 'chunked', items: [item('big')] }, hooks());

        expect(result).toMatchObject({ ok: false, status: 409, conflictPath: 'A' });
    });

    it('a 409 without conflictPath (missing chunks, an upload in progress) has none', async () => {
        const transport = vi.fn(async () => ({
            status: 409, uploaded: true, body: { status: 409, detail: 'Upload is still in progress', noRetry: false }
        }));

        const [result] = await requests(transport).send({ kind: 'single', items: [item('a')] }, hooks());

        expect(result).not.toHaveProperty('conflictPath');
        expect(result.noRetry).toBe(false);
    });
});

describe('uploadRequests chunk file id', () => {
    const LAMB = 'orthos/Lamb.tif';
    const bigFile = (lastModified = 1731000000123, name = 'Lamb-Hill.tif', size = 35) =>
        new File(['x'.repeat(size)], name, { lastModified });
    const chunked = (path = LAMB, file = bigFile(), extra = {}) => ({ id: 'big', name: path, path, size: file.size, file, ...extra });

    function chunkRequests() {
        const calls = [];
        const transport = vi.fn(async ({ url, body }) => {
            calls.push({ url, body });
            return url.endsWith('/commit') ? { status: 201, body: { path: 'x' }, uploaded: true } : { status: 200, body: {}, uploaded: true };
        });
        const getJson = noOpenUploads();
        const r = requests(transport, getJson, { datasetId: 'o/d', chunkBytes: 10 });
        return { r, calls, getJson };
    }

    it('makes the id from the dataset, the path, the size and the last-modified time: the same file gives the same id', async () => {
        const first = chunkRequests();
        await first.r.send({ kind: 'chunked', items: [chunked()] }, hooks());
        // After a reload: a new File object of the same file, a new request layer
        const second = chunkRequests();
        await second.r.send({ kind: 'chunked', items: [chunked()] }, hooks());

        const expected = '067e1f8df03556fe4190e13ec1e3964dcfe96fcb27d84d293694ee63bf016c7e';
        expect(first.calls[0].body.get('fileId')).toBe(expected);
        expect(second.calls[0].body.get('fileId')).toBe(expected);
        // The commit is asked for by that id (a new file has no state to ask for)
        expect(first.calls.at(-1).url).toBe(`http://hub/orgs/o/ds/d/obj/chunk/${expected}/commit`);
    });

    it('gives another id for another last-modified time, another size and another path (Keep both)', async () => {
        const ids = [];
        for (const item of [chunked(LAMB, bigFile(1731000000124)), chunked(LAMB, bigFile(1731000000123, 'Lamb-Hill.tif', 36)),
            chunked('orthos/Lamb (2).tif')]) {
            const { r, calls } = chunkRequests();
            await r.send({ kind: 'chunked', items: [item] }, hooks());
            ids.push(calls[0].body.get('fileId'));
        }

        expect(ids).toEqual([
            'c45d8fabec5c39d2151f76dad84596fa96e5f4bfb2e46289cf00c97b0c3cbfd0',
            'ce59c3fafd450744a9215a884bbf3fbe8c410ba420f1e30381669e734ade48dd',
            '0b3635bba7b63828fa6c1f6e78e1e6ab6b4cddcd6d17eaa259ddab1f1fc882d8'
        ]);
    });

    it('an item that resumes a stored upload keeps its id for its path, and gets the id of the file for another path', async () => {
        const stored = 'aaaaaaaa-stored-upload-id';
        const resumed = chunked('orthos/Lamb (2).tif', bigFile(), { fileId: stored, fileIdFor: 'orthos/Lamb (2).tif' });
        const first = chunkRequests();
        await first.r.send({ kind: 'chunked', items: [resumed] }, hooks());
        expect(first.calls[0].body.get('fileId')).toBe(stored);

        // Keep both after the resume's own conflict: another path, so the id of the file at that path
        resumed.path = LAMB;
        const second = chunkRequests();
        await second.r.send({ kind: 'chunked', items: [resumed] }, hooks());
        expect(second.calls[0].body.get('fileId')).toBe('067e1f8df03556fe4190e13ec1e3964dcfe96fcb27d84d293694ee63bf016c7e');
    });

    it('every chunk carries the file name and the last-modified time of the file on the disk', async () => {
        const { r, calls } = chunkRequests();

        await r.send({ kind: 'chunked', items: [chunked()] }, hooks());

        const chunks = calls.filter(c => !c.url.endsWith('/commit'));
        expect(chunks).toHaveLength(4);
        for (const { body } of chunks) {
            expect(body.get('fileName')).toBe('Lamb-Hill.tif');
            expect(body.get('lastModified')).toBe('1731000000123');
            expect(body.get('path')).toBe(LAMB);
        }
    });
});

describe('uploadRequests and the session', () => {
    it('a 401 of a chunk goes to onUnauthorized (the requests carry their own bearer header), and the job stops there', async () => {
        const onUnauthorized = vi.fn();
        const transport = vi.fn(async () => ({ status: 401, body: { title: 'Unauthorized' }, uploaded: true }));

        const [result] = await requests(transport, undefined, { chunkBytes: 4, onUnauthorized })
            .send({ kind: 'chunked', items: [item('big')] }, hooks());

        expect(onUnauthorized).toHaveBeenCalledTimes(1);
        expect(transport).toHaveBeenCalledTimes(1);
        expect(result).toMatchObject({ id: 'big', ok: false, status: 401 });
    });

    it('a 401 of a single file, and of a chunk status read, go to onUnauthorized too', async () => {
        const onUnauthorized = vi.fn();
        const transport = vi.fn(async () => ({ status: 401, body: null, uploaded: true }));
        const getJson = vi.fn(async () => ({ status: 401, body: null }));
        const r = requests(transport, getJson, { chunkBytes: 4, onUnauthorized });

        await r.send({ kind: 'single', items: [item('a')] }, hooks());
        expect(onUnauthorized).toHaveBeenCalledTimes(1);
        await r.send({ kind: 'chunked', items: [item('big')] }, hooks());
        // The list of open uploads and the status read (the list could not be read); a refused status read sends no chunk
        expect(onUnauthorized).toHaveBeenCalledTimes(3);
        expect(transport).toHaveBeenCalledTimes(1);
    });

    const ENDED = { title: 'Forbidden', status: 403, sessionEnded: true, detail: 'The account of ada@example.org is deactivated' };

    it('a 403 of an ended session of a chunk goes to onUnauthorized, once, as a 401 does, says only that the session ended and is not sent again', async () => {
        const onUnauthorized = vi.fn();
        const transport = vi.fn(async () => ({ status: 403, body: ENDED, uploaded: true }));

        const [result] = await requests(transport, undefined, { chunkBytes: 4, onUnauthorized })
            .send({ kind: 'chunked', items: [item('big')] }, hooks());

        expect(onUnauthorized).toHaveBeenCalledTimes(1);
        expect(transport).toHaveBeenCalledTimes(1);
        expect(result).toMatchObject({ id: 'big', ok: false, status: 403, error: 'The session has ended', noRetry: true });
        expect(JSON.stringify(result)).not.toContain('ada@example.org');
    });

    it('a 403 of an ended session of a single file, of a bundle and of a status read go to onUnauthorized too', async () => {
        const onUnauthorized = vi.fn();
        const transport = vi.fn(async () => ({ status: 403, body: ENDED, uploaded: true }));
        const getJson = vi.fn(async () => ({ status: 403, body: ENDED }));
        const r = requests(transport, getJson, { chunkBytes: 4, onUnauthorized });

        await r.send({ kind: 'single', items: [item('a')] }, hooks());
        expect(onUnauthorized).toHaveBeenCalledTimes(1);
        await r.send({ kind: 'bundle', items: [item('a'), item('b')] }, hooks());
        expect(onUnauthorized).toHaveBeenCalledTimes(2);
        // The list of open uploads and the status read, as for a 401
        await r.send({ kind: 'chunked', items: [item('big')] }, hooks());
        expect(onUnauthorized).toHaveBeenCalledTimes(4);
    });

    it('a plain 403, a 403 that says the session did not end and one with a body that is no JSON are the file\'s refusal: no session end', async () => {
        const onUnauthorized = vi.fn();
        for (const body of [{ title: 'Forbidden', status: 403, detail: 'You cannot write here' }, { sessionEnded: false }, 'Forbidden', null]) {
            const transport = vi.fn(async () => ({ status: 403, body, uploaded: true }));
            const [result] = await requests(transport, undefined, { onUnauthorized }).send({ kind: 'single', items: [item('a')] }, hooks());
            expect(result).toMatchObject({ ok: false, status: 403 });
            expect(result.error).not.toBe('The session has ended');
        }
        // Not for another status that carries the member either
        const transport = vi.fn(async () => ({ status: 500, body: ENDED, uploaded: true }));
        await requests(transport, undefined, { onUnauthorized }).send({ kind: 'single', items: [item('a')] }, hooks());
        expect(onUnauthorized).not.toHaveBeenCalled();
    });

    it('asks canSend before each request: once it says no, nothing more is sent and the job ends as aborted', async () => {
        let allowed = 2;
        const canSend = vi.fn(() => allowed-- > 0);
        const transport = vi.fn(async () => ({ status: 200, body: {}, uploaded: true }));
        const getJson = noOpenUploads();

        const sending = requests(transport, getJson, { chunkBytes: 4, canSend })
            .send({ kind: 'chunked', items: [item('big')] }, hooks());

        await expect(sending).rejects.toMatchObject({ name: 'AbortError' });
        // The list of open uploads and the first chunk; the second chunk is not sent
        expect(getJson).toHaveBeenCalledTimes(1);
        expect(transport).toHaveBeenCalledTimes(1);
        expect(canSend).toHaveBeenCalledTimes(3);
    });

    it('a refused single file is not sent at all', async () => {
        const transport = vi.fn();

        await expect(requests(transport, undefined, { canSend: () => false }).send({ kind: 'single', items: [item('a')] }, hooks()))
            .rejects.toMatchObject({ name: 'AbortError' });
        expect(transport).not.toHaveBeenCalled();
    });
});

// The status of a chunked upload is asked only for an upload that the server holds; a new file's id is
// unknown to it, and a 404 per file would log a console error
describe('uploadRequests and the open uploads', () => {
    const STORED = 'stored-upload-id';
    const STATUS_URL = `${LIST_URL}/${STORED}`;

    function server(open = [{ fileId: STORED, path: 'big' }]) {
        const transport = vi.fn(async ({ url }) => (url.endsWith('/commit')
            ? { status: 201, body: { path: 'big' }, uploaded: true }
            : { status: 200, body: {}, uploaded: true }));
        const getJson = vi.fn(async url => {
            if (url === LIST_URL) return { status: 200, body: open };
            if (url === STATUS_URL) return { status: 200, body: { missing: [2] } };
            return { status: 404, body: null };
        });
        return { transport, getJson };
    }
    const chunkIndexes = transport => transport.mock.calls.map(c => c[0]).filter(o => !o.url.endsWith('/commit'))
        .map(o => o.body.get('chunkIndex'));

    it('a new file asks no status: the open uploads are listed, and every chunk is sent', async () => {
        const { transport, getJson } = server();

        const [result] = await requests(transport, getJson, { chunkBytes: 4 })
            .send({ kind: 'chunked', items: [item('new')] }, hooks());

        expect(result).toMatchObject({ ok: true });
        expect(getJson.mock.calls.map(c => c[0])).toEqual([LIST_URL]);
        expect(chunkIndexes(transport)).toEqual(['0', '1', '2']);
    });

    it('a file whose upload the list holds asks its status and sends only the missing chunks', async () => {
        const { transport, getJson } = server();
        const resumed = item('big', { fileId: STORED, fileIdFor: 'big' });

        await requests(transport, getJson, { chunkBytes: 4 }).send({ kind: 'chunked', items: [resumed] }, hooks());

        expect(getJson.mock.calls.map(c => c[0])).toEqual([LIST_URL, STATUS_URL]);
        expect(chunkIndexes(transport)).toEqual(['2']);
    });

    it('lists once for the files of a batch, and again for the next batch', async () => {
        const { transport, getJson } = server();
        const r = requests(transport, getJson, { chunkBytes: 4 });

        await Promise.all([
            r.send({ kind: 'chunked', items: [item('a')] }, hooks()),
            r.send({ kind: 'chunked', items: [item('b')] }, hooks())
        ]);
        await r.send({ kind: 'chunked', items: [item('c')] }, hooks());
        expect(getJson.mock.calls.map(c => c[0])).toEqual([LIST_URL]);

        r.newBatch();
        await r.send({ kind: 'chunked', items: [item('d')] }, hooks());
        expect(getJson.mock.calls.map(c => c[0])).toEqual([LIST_URL, LIST_URL]);
    });

    it('a batch given the list that the resume offer read lists nothing, and asks the status of the uploads it holds', async () => {
        const { transport, getJson } = server();
        const r = requests(transport, getJson, { chunkBytes: 4 });

        r.newBatch([{ fileId: STORED, path: 'big' }]);
        await r.send({ kind: 'chunked', items: [item('new')] }, hooks());
        await r.send({ kind: 'chunked', items: [item('big', { fileId: STORED, fileIdFor: 'big' })] }, hooks());

        expect(getJson.mock.calls.map(c => c[0])).toEqual([STATUS_URL]);
    });

    it('a file that these requests have sent chunks for asks its status when it is sent again (a retry)', async () => {
        const { getJson } = server([]);
        const transport = vi.fn()
            .mockResolvedValueOnce({ status: 200, body: {}, uploaded: true })
            .mockResolvedValueOnce({ status: 503, body: null, uploaded: true })
            .mockResolvedValue({ status: 200, body: {}, uploaded: true });
        const r = requests(transport, getJson, { chunkBytes: 4 });
        const big = item('big');

        const [failed] = await r.send({ kind: 'chunked', items: [big] }, hooks());
        expect(failed).toMatchObject({ ok: false, status: 503 });
        await r.send({ kind: 'chunked', items: [big] }, hooks());

        expect(getJson.mock.calls.map(c => c[0])).toEqual([LIST_URL, `${LIST_URL}/${big.fileId}`]);
    });

    it('a list that cannot be read asks each file its status, as before', async () => {
        const getJson = vi.fn(async () => ({ status: 0, body: null }));
        const { transport } = server();

        await requests(transport, getJson, { chunkBytes: 4 }).send({ kind: 'chunked', items: [item('new')] }, hooks());

        expect(getJson.mock.calls.map(c => c[0])).toEqual([LIST_URL, expect.stringMatching(/\/obj\/chunk\/[0-9a-f]{64}$/)]);
    });
});

describe('uploadRequests failure messages', () => {
    const failed = async response => {
        const [result] = await requests(vi.fn(async () => ({ uploaded: true, ...response }))).send({ kind: 'single', items: [item('a')] }, hooks());
        return result;
    };

    it('says the status of a refusal in HTML, such as the 413 or the 500 of a proxy, not the page', async () => {
        const page = '<html><body><h1>413 Request Entity Too Large</h1></body></html>';
        expect(await failed({ status: 413, body: page, contentType: 'text/html' })).toMatchObject({ ok: false, status: 413, error: 'Upload failed (HTTP 413)' });
        expect(await failed({ status: 500, body: page, contentType: 'text/html; charset=utf-8' })).toMatchObject({ status: 500, error: 'Upload failed (HTTP 500)' });
        expect(await failed({ status: 500, body: page, contentType: null })).toMatchObject({ error: 'Upload failed (HTTP 500)' });
    });

    it('shows the message the server wrote as plain text', async () => {
        expect(await failed({ status: 507, body: 'The storage is full', contentType: 'text/plain; charset=utf-8' })).toMatchObject({ status: 507, error: 'The storage is full' });
    });
});


describe('uploadRequests receipt poll', () => {
    const lost = () => vi.fn(async () => ({ status: 504, body: null, uploaded: true }));
    const done = { status: 200, body: { state: 'Done', results: [{ status: 201, entry: { path: 'a' } }] } };

    // A poll that fails says nothing about the upload: sending the file again would meet the name it already has
    it.each([[0], [500], [503], [429]])('a poll answered %i is asked again until the server tells, and the file is not sent again', async status => {
        const transport = lost();
        const getJson = vi.fn().mockResolvedValueOnce({ status, body: null }).mockResolvedValueOnce({ status, body: null }).mockResolvedValueOnce(done);

        const [result] = await requests(transport, getJson).send({ kind: 'single', items: [item('a')] }, hooks());

        expect(result).toEqual({ id: 'a', ok: true, entry: { path: 'a' } });
        expect(getJson).toHaveBeenCalledTimes(3);
        expect(transport).toHaveBeenCalledTimes(1);
    });

    it('only a 404 means the server never had the upload: a retry with no backpressure signal (status 0, not 503)', async () => {
        const getJson = vi.fn(async () => ({ status: 404, body: null }));

        const [result] = await requests(lost(), getJson).send({ kind: 'single', items: [item('a')] }, hooks());

        expect(result).toMatchObject({ ok: false, status: 0, retryAfter: 0 });
        expect(result.noRetry).toBeFalsy();
        expect(getJson).toHaveBeenCalledTimes(1);
    });

    it('gives up at the deadline with a retry that is not backpressure either', async () => {
        let t = 0;
        const getJson = vi.fn(async () => ({ status: 500, body: null }));
        const r = requests(lost(), getJson, { now: () => (t += 4 * 60 * 1000) });

        const [result] = await r.send({ kind: 'single', items: [item('a')] }, hooks());

        expect(result).toMatchObject({ ok: false, status: 0, retryAfter: null });
        // Polled for the 15 minutes, not once
        expect(getJson.mock.calls.length).toBeGreaterThan(2);
    });

    it('a bundle sent again keeps its id, so a server that committed the first answers from its receipt', async () => {
        const transport = vi.fn(async () => ({ status: 504, body: null, uploaded: false }));
        const items = [item('a'), item('b')];
        const r = requests(transport);

        await r.send({ kind: 'bundle', items }, hooks());
        await r.send({ kind: 'bundle', items }, hooks());
        await r.send({ kind: 'bundle', items: [items[0]] }, hooks());

        const idOf = call => transport.mock.calls[call][0].headers['X-Upload-Id'];
        expect(idOf(1)).toBe(idOf(0));
        // Other files in the request: another upload
        expect(idOf(2)).not.toBe(idOf(0));
    });
});

describe('uploadRequests on an endpoint without receipts (the share batch)', () => {
    const INFO = 'http://hub/share/info/tok';
    const listing = paths => ({ status: 200, body: { entries: paths.map(path => ({ path })) } });
    const shareRequests = (transport, getJson) => requests(transport, getJson, { receipts: false, batchInfoUrl: INFO, singleUrl: 'http://hub/share/upload/tok' });

    it('counts a file done when the answer was lost and the batch lists it', async () => {
        const transport = vi.fn(async () => ({ status: 504, body: null, uploaded: true }));
        const getJson = vi.fn(async () => listing(['sub/a.jpg', 'b.jpg']));

        const [result] = await shareRequests(transport, getJson).send({ kind: 'single', items: [item('sub/a.jpg')] }, hooks());

        expect(result).toMatchObject({ id: 'sub/a.jpg', ok: true });
        expect(getJson).toHaveBeenCalledWith(INFO);
        expect(transport).toHaveBeenCalledTimes(1);
    });

    it('sends it again when the batch does not list it, and a resend the batch refuses as already uploaded is done', async () => {
        const refused = { status: 400, body: { title: 'Bad Request', detail: 'Entry already uploaded', noRetry: true }, uploaded: true };
        const transport = vi.fn()
            .mockResolvedValueOnce({ status: 0, body: null, uploaded: true })
            .mockResolvedValueOnce(refused);
        // The first request was still being processed when asked, and had been added when the resend was refused
        const getJson = vi.fn().mockResolvedValueOnce(listing([])).mockResolvedValueOnce(listing(['a.jpg']));
        const it0 = item('a.jpg');
        const r = shareRequests(transport, getJson);

        const [first] = await r.send({ kind: 'single', items: [it0] }, hooks());
        expect(first).toMatchObject({ ok: false, status: 0 });
        expect(first.noRetry).toBeFalsy();

        const [second] = await r.send({ kind: 'single', items: [it0] }, hooks());
        expect(second.ok).toBe(true);
    });

    it('asks nothing for a file that was not sent in full, or a refusal of a file whose answer was never lost', async () => {
        const transport = vi.fn()
            .mockResolvedValueOnce({ status: 504, body: null, uploaded: false })
            .mockResolvedValueOnce({ status: 400, body: { detail: 'Extension blocked', noRetry: true }, uploaded: true });
        const getJson = vi.fn();
        const r = shareRequests(transport, getJson);

        await r.send({ kind: 'single', items: [item('a.jpg')] }, hooks());
        const [refused] = await r.send({ kind: 'single', items: [item('b.py')] }, hooks());

        expect(refused).toMatchObject({ ok: false, status: 400, noRetry: true });
        expect(getJson).not.toHaveBeenCalled();
    });

    it('a listing that cannot be read leaves the failure as it was (the file is sent again)', async () => {
        const transport = vi.fn(async () => ({ status: 504, body: null, uploaded: true }));
        const getJson = vi.fn(async () => ({ status: 0, body: null }));

        const [result] = await shareRequests(transport, getJson).send({ kind: 'single', items: [item('a.jpg')] }, hooks());

        expect(result).toMatchObject({ ok: false, status: 504 });
    });
});

describe('uploadRequests recoverable refusals and stored chunks', () => {
    it('a 409 the server does not call final (an upload still in progress) is marked retryable; a name that exists is not', async () => {
        const inProgress = { title: 'Conflict', status: 409, noRetry: false, detail: 'Upload is still in progress' };
        const transport = vi.fn()
            .mockResolvedValueOnce({ status: 409, body: inProgress, uploaded: true })
            .mockResolvedValueOnce({ status: 409, body: CLASH, uploaded: true })
            .mockResolvedValueOnce({ status: 409, body: { ...inProgress, noRetry: true }, uploaded: true });
        const r = requests(transport);

        const [recoverable] = await r.send({ kind: 'single', items: [item('a')] }, hooks());
        const [clash] = await r.send({ kind: 'single', items: [item('b')] }, hooks());
        const [final] = await r.send({ kind: 'single', items: [item('c')] }, hooks());

        expect(recoverable).toMatchObject({ ok: false, status: 409, noRetry: false, retryable: true });
        expect(clash.retryable).toBeUndefined();
        expect(final.retryable).toBeUndefined();
    });

    it('tells the scheduler after each chunk the server stored', async () => {
        const transport = vi.fn(async ({ url }) => (url.endsWith('/commit')
            ? { status: 201, body: { path: 'big' }, uploaded: true }
            : { status: 200, body: {}, uploaded: true }));
        const h = { ...hooks(), onStored: vi.fn() };

        await requests(transport, undefined, { chunkBytes: 4 }).send({ kind: 'chunked', items: [item('big')] }, h);

        // What it holds before the first chunk (nothing, a new upload), then after each chunk
        expect(h.onStored.mock.calls).toEqual([['big', 0], ['big', 4], ['big', 8], ['big', 10]]);
    });
});
