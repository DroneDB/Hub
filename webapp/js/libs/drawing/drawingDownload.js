// @ts-check
/**
 * The download of a drawing, as the one UTF-8 file dxf-viewer reads: the Hub fetches it (with the session of the page, so a
 * private dataset works and the progress is the Hub's own), looks at its bytes (dxfEncoding) and hands dxf-viewer a blob. A
 * file in an old code page is decoded here with the code page of its header and written again as UTF-8, because dxf-viewer
 * decodes everything as UTF-8.
 */
import { createDxfSniffer } from './dxfEncoding';
import { byteLengthOf } from './drawingSize';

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
 * @returns {Promise<{ blob: Blob, encoding: string, byteLength: number }>}
 *   the drawing as UTF-8; `encoding` is the one the file had. Rejects, with the reason as the message, when the file is
 *   not there or is a binary DXF (dxf-viewer reads the text format only)
 */
export async function downloadDrawing(fetchRaw, url, { signal, onProgress } = {}) {
    const response = await fetchRaw(url, { signal });
    if (!response.ok) throw refusal(response);
    const total = byteLengthOf(response.headers.get('Content-Length'));

    const sniffer = createDxfSniffer();
    /** @type {Uint8Array<ArrayBuffer>[]} */
    const chunks = [];
    let received = 0;
    const take = (/** @type {Uint8Array<ArrayBuffer>} */ chunk) => {
        sniffer.push(chunk);
        chunks.push(chunk);
        received += chunk.length;
        onProgress?.(received, total);
    };
    if (response.body) {
        const reader = response.body.getReader();
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            take(value);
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
