/**
 * The exports of the drawing viewer: the view drawn once more and copied, with the measurements on it, saved under the
 * names of the drawing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ref, shallowRef } from 'vue';

const downloaded = [];
let pdfDefinition;
vi.mock('@/libs/download', () => ({ downloadBlob: (blob, name) => downloaded.push({ blob, name }) }));
vi.mock('@/libs/reports/pdf/pdfLibrary', () => ({
    loadPdfMake: async () => ({ createPdf: definition => { pdfDefinition = definition; return { getBlob: async () => new Blob(['%PDF'], { type: 'application/pdf' }) }; } })
}));

const { useDrawingExport } = await import('./useDrawingExport');

let calls;
let source;
let measure;
let errors;

/** The canvas of the view: 2000 x 1000 device pixels for 1000 x 500 CSS pixels (a ratio of 2) */
function viewCanvas() {
    const canvas = document.createElement('canvas');
    canvas.width = 2000;
    canvas.height = 1000;
    Object.defineProperty(canvas, 'clientWidth', { value: 1000 });
    Object.defineProperty(canvas, 'clientHeight', { value: 500 });
    return canvas;
}

function exporter(path = 'plans/floor.dxf') {
    const viewer = { Render: () => calls.push('render'), GetCanvas: () => source };
    return useDrawingExport({ drawing: { viewer: shallowRef(viewer), ready: ref(true) }, measure, path: () => path, onError: m => errors.push(m) });
}

beforeEach(() => {
    calls = [];
    errors = [];
    downloaded.length = 0;
    pdfDefinition = null;
    source = viewCanvas();
    measure = { paintOnto: vi.fn((_, sx, sy) => calls.push(`measurements ${sx}x${sy}`)) };
    const ctx = { drawImage: vi.fn(() => calls.push('copy')) };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (done) { calls.push(`png ${this.width}x${this.height}`); done(new Blob(['png'], { type: 'image/png' })); });
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA');
});
afterEach(() => vi.restoreAllMocks());

describe('useDrawingExport', () => {
    it('draws the view once more, copies it at the size of its canvas in device pixels, paints the measurements on the copy and saves the PNG', async () => {
        await exporter().exportPng();

        // The copy is taken in the task of the render: the browser clears the canvas after it
        expect(calls).toEqual(['render', 'copy', 'measurements 2x2', 'png 2000x1000']);
        expect(downloaded.map(d => d.name)).toEqual(['floor-drawing.png']);
        expect(errors).toEqual([]);
    });

    it('saves the PDF under the name of the drawing, with the image and the file name on a landscape page', async () => {
        await exporter().exportPdf();

        expect(downloaded.map(d => d.name)).toEqual(['floor-drawing.pdf']);
        expect(pdfDefinition.pageOrientation).toBe('landscape');
        expect(JSON.stringify(pdfDefinition.content)).toContain('floor.dxf');
        expect(pdfDefinition.content.find(node => node.image).image).toBe('data:image/png;base64,AAAA');
    });

    it('says why when it cannot, and leaves the buttons free again', async () => {
        vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(null));
        const tools = exporter();
        await tools.exportPng();
        expect(errors[0]).toMatch(/could not be exported: the browser could not make the image/);
        expect(downloaded).toEqual([]);
        expect(tools.busy.value).toBe(false);
    });
});
