/**
 * The download of a drawing: the one UTF-8 file dxf-viewer reads, and the size the size rule asks about.
 */
import { describe, it, expect, vi } from 'vitest';
import { downloadDrawing, drawingByteLength } from './drawingDownload';
import { DrawingTooLargeError } from './drawingSize';

const header = codepage => `  0\nSECTION\n  2\nHEADER\n  9\n$DWGCODEPAGE\n  3\n${codepage}\n  0\nENDSEC\n  0\nTEXT\n  1\n`;
const bytesOf = text => Uint8Array.from(text, c => c.charCodeAt(0));

/** A fetch that answers with a body in the given chunks */
function fetchOf(chunks, { status = 200, contentLength } = {}) {
    return vi.fn(async () => new Response(new ReadableStream({
        start(controller) {
            chunks.forEach(chunk => controller.enqueue(chunk));
            controller.close();
        }
    }), { status, headers: contentLength === undefined ? {} : { 'Content-Length': String(contentLength) } }));
}

describe('downloadDrawing', () => {
    it('hands over a UTF-8 file as it is, and reports the progress against the Content-Length', async () => {
        const bytes = new TextEncoder().encode(`${header('ANSI_1252')}Città`);
        const progress = [];
        const result = await downloadDrawing(fetchOf([bytes.subarray(0, 20), bytes.subarray(20)], { contentLength: bytes.length }), '/d.dxf',
            { onProgress: (received, total) => progress.push([received, total]) });
        expect(result.encoding).toBe('utf-8');
        expect(new Uint8Array(await result.blob.arrayBuffer())).toEqual(bytes);
        expect(progress).toEqual([[20, bytes.length], [bytes.length, bytes.length]]);
    });

    it('writes a file in a Windows code page again as UTF-8', async () => {
        const bytes = bytesOf(`${header('ANSI_1252')}Città`);
        const result = await downloadDrawing(fetchOf([bytes]), '/d.dxf');
        expect(result.encoding).toBe('windows-1252');
        expect(await result.blob.text()).toBe(`${header('ANSI_1252')}Città`);
    });

    it.each([
        ['a binary DXF', () => fetchOf([Uint8Array.from([...new TextEncoder().encode('AutoCAD Binary DXF\r\n'), 0x1a, 0])]), /binary DXF/],
        ['a file the server refuses', () => fetchOf([], { status: 404 }), /answered 404/]
    ])('rejects with the reason for %s', async (_, makeFetch, reason) => {
        await expect(downloadDrawing(makeFetch(), '/d.dxf')).rejects.toThrow(reason);
    });

    it.each([
        ['a stream with no length that passes the limit', undefined],
        ['a Content-Length above the limit', 100]
    ])('stops %s and closes the stream', async (_, contentLength) => {
        let cancelled = false;
        const fetchRaw = vi.fn(async () => new Response(new ReadableStream({
            pull(controller) { controller.enqueue(new Uint8Array(4)); },
            cancel() { cancelled = true; }
        }), { headers: contentLength === undefined ? {} : { 'Content-Length': String(contentLength) } }));
        await expect(downloadDrawing(fetchRaw, '/d.dxf', { maxBytes: 10 })).rejects.toBeInstanceOf(DrawingTooLargeError);
        expect(cancelled).toBe(true);
    });

    it('asks for the file with the signal it was given', async () => {
        const fetchRaw = fetchOf([new Uint8Array(1)]);
        const { signal } = new AbortController();
        await downloadDrawing(fetchRaw, '/d.dxf', { signal });
        expect(fetchRaw).toHaveBeenCalledWith('/d.dxf', { signal });
    });
});

describe('drawingByteLength', () => {
    it.each([
        ['the size the entry says, with no request', { url: '/d.dxf', byteLength: 7 }, undefined, 7],
        ['the Content-Length of a HEAD request', { url: '/a.dxf', byteLength: null }, new Response(null, { headers: { 'Content-Length': '1234' } }), 1234],
        ['nothing when the HEAD answer has no length', { url: '/a.dxf', byteLength: null }, new Response(null), null],
        ['nothing when the HEAD request is refused (the download says why)', { url: '/a.dxf', byteLength: null }, new Response(null, { status: 403 }), null]
    ])('is %s', async (_, source, answer, expected) => {
        const fetchRaw = vi.fn(async () => answer);
        expect(await drawingByteLength(source, fetchRaw)).toBe(expected);
        expect(fetchRaw).toHaveBeenCalledTimes(answer ? 1 : 0);
        if (answer) expect(fetchRaw.mock.calls[0][1].method).toBe('HEAD');
    });
});
