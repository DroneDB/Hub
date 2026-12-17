// @ts-check
/**
 * The download of a drawing, as the one UTF-8 file dxf-viewer reads: the Hub fetches it (with the session of the page, so a
 * private dataset works and the progress is the Hub's own), looks at its bytes (dxfEncoding) and hands dxf-viewer a blob. A
 * file in an old code page is decoded here with the code page of its header and written again as UTF-8, because dxf-viewer
 * decodes everything as UTF-8.
 */
import { createDxfSniffer } from './dxfEncoding';
import { byteLengthOf, DrawingTooLargeError, isDrawingTooLarge, MAX_DRAWING_BYTES } from './drawingSize';

/** @typedef {(url: string, init?: RequestInit) => Promise<Response>} FetchRaw */

/**
 * @param {Response} response
 * @returns {Error}
 */
function refusal(response) {
    return new Error(`the server answered ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`);
}

/**
 * The size of the file to download, in bytes: what the entry says for a DXF, the Content-Length of a HEAD request for the
 * DXF a DWG was converted to (its size is not in the entry). Null when nobody says (the size rule lets such a file load).
 * @param {{ url: string, byteLength: number | null }} source
 * @param {FetchRaw} fetchRaw
 * @param {AbortSignal} [signal]
 * @returns {Promise<number | null>}
 */
export async function drawingByteLength(source, fetchRaw, signal) {
    if (source.byteLength !== null) return source.byteLength;
    const response = await fetchRaw(source.url, { method: 'HEAD', signal });
    // A refusal is the download's to report: it asks for the same file next
    return response.ok ? byteLengthOf(response.headers.get('Content-Length')) : null;
}

/**
 * Downloads the drawing.
 * @param {FetchRaw} fetchRaw
 * @param {string} url
 * @param {object} [options]
 * @param {AbortSignal} [options.signal]
 * @param {(received: number, total: number | null) => void} [options.onProgress]
 * @param {number} [options.maxBytes]  the largest file that is read (the size rule's limit)
 * @returns {Promise<{ blob: Blob, encoding: string, byteLength: number }>}
 *   the drawing as UTF-8; `encoding` is the one the file had. Rejects, with the reason as the message, when the file is
 *   not there or is a binary DXF (dxf-viewer reads the text format only), and with a DrawingTooLargeError as soon as the
 *   file is known to be above `maxBytes`: by its Content-Length, or by the bytes that came when it has none
 */
export async function downloadDrawing(fetchRaw, url, { signal, onProgress, maxBytes = MAX_DRAWING_BYTES } = {}) {
    const response = await fetchRaw(url, { signal });
    if (!response.ok) throw refusal(response);
    const total = byteLengthOf(response.headers.get('Content-Length'));
    if (isDrawingTooLarge(total, maxBytes)) {
        await response.body?.cancel();
        throw new DrawingTooLargeError();
    }

    const sniffer = createDxfSniffer();
    /** @type {Uint8Array<ArrayBuffer>[]} */
    const chunks = [];
    let received = 0;
    const take = (/** @type {Uint8Array<ArrayBuffer>} */ chunk) => {
        received += chunk.length;
        if (isDrawingTooLarge(received, maxBytes)) throw new DrawingTooLargeError();
        sniffer.push(chunk);
        chunks.push(chunk);
        onProgress?.(received, total);
    };
    if (response.body) {
        const reader = response.body.getReader();
        try {
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                take(value);
            }
        } catch (e) {
            // The rest of the file is not wanted: the connection closes instead of filling the page's memory
            if (e instanceof DrawingTooLargeError) await reader.cancel();
            throw e;
        }
    } else {
        take(new Uint8Array(await response.arrayBuffer()));
    }

    const { binary, encoding } = sniffer.finish();
    if (binary) throw new Error('it is a binary DXF, which the viewer cannot read; save it as an ASCII DXF');
    if (encoding === 'utf-8') return { blob: new Blob(chunks, { type: 'application/dxf' }), encoding, byteLength: received };

    const bytes = await new Blob(chunks).arrayBuffer();
    return { blob: new Blob([new TextDecoder(encoding).decode(bytes)], { type: 'application/dxf' }), encoding, byteLength: received };
}
