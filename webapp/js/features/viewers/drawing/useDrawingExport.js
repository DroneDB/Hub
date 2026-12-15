// @ts-check
/**
 * useDrawingExport - "Export PNG" and "Export PDF" of the drawing viewer: the view as it is, at the size of its canvas in
 * device pixels, with the background, the layers that are shown and the measurements. The viewer draws into its canvas
 * on every change and does not keep the picture, so the export draws the scene again and copies the canvas in the same
 * task, before the browser takes the buffer away; the measurements are painted over the copy by the one function that
 * paints them on the screen.
 *
 * The PDF is one landscape A4 page with the file name, the date and the image fitted to the page; the library that writes
 * it loads on the first export.
 */
import { ref } from 'vue';
import ddb from 'ddb';
import { downloadBlob } from '@/libs/download';
import { exportFileName } from '@/libs/drawing/drawingExport';

/**
 * @param {object} options
 * @param {ReturnType<typeof import('./useDrawingViewer').useDrawingViewer>} options.drawing
 * @param {Pick<ReturnType<typeof import('./useDrawingMeasure').useDrawingMeasure>, 'paintOnto'>} options.measure
 * @param {() => string} options.path  the path of the drawing in the dataset
 * @param {(message: string) => void} options.onError
 */
export function useDrawingExport({ drawing, measure, path, onError }) {
    /** An export is being made: the buttons wait */
    const busy = ref(false);

    /** The view as a canvas: the drawing, then the measurements on it. @returns {HTMLCanvasElement} */
    function capture() {
        const made = drawing.viewer.value;
        if (!made || !drawing.ready.value) throw new Error('the drawing is not shown');
        // The canvas of the view is cleared once the browser has shown it: draw it once more and copy it in this task
        made.Render();
        const source = made.GetCanvas();
        const picture = document.createElement('canvas');
        picture.width = source.width;
        picture.height = source.height;
        const ctx = /** @type {CanvasRenderingContext2D} */ (picture.getContext('2d'));
        ctx.drawImage(source, 0, 0);
        measure.paintOnto(ctx, source.width / (source.clientWidth || source.width), source.height / (source.clientHeight || source.height));
        return picture;
    }

    /** @param {() => Promise<void>} make */
    async function run(make) {
        if (busy.value) return;
        busy.value = true;
        try {
            await make();
        } catch (e) {
            onError(`The drawing could not be exported: ${/** @type {any} */ (e)?.message || e}`);
        } finally {
            busy.value = false;
        }
    }

    const exportPng = () => run(async () => {
        const picture = capture();
        const blob = await new Promise(resolve => picture.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('the browser could not make the image');
        downloadBlob(/** @type {Blob} */ (blob), exportFileName(path(), 'png'));
    });

    const exportPdf = () => run(async () => {
        const image = capture().toDataURL('image/png');
        const [{ loadPdfMake }, { drawingPdfDefinition }] = await Promise.all([
            import('@/libs/reports/pdf/pdfLibrary'),
            import('@/libs/drawing/drawingPdf')
        ]);
        const pdfMake = await loadPdfMake();
        const blob = await pdfMake.createPdf(drawingPdfDefinition({ image, name: ddb.pathutils.basename(path()), date: new Date() })).getBlob();
        downloadBlob(blob, exportFileName(path(), 'pdf'));
    });

    return { busy, exportPng, exportPdf };
}
