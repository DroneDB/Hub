// @ts-check
/**
 * How the measurements of the drawing viewer are painted: lines, corners, the lengths beside the segments, the totals at the
 * end, and the marker of a snap point. One function paints them on a 2D canvas, the overlay over the view and the image of an
 * export alike, so what is exported is what is on the screen.
 */
import { KIND, measureLabels, measureOf } from '@/libs/drawing/drawingMeasure';

/** @typedef {{ x: number, y: number }} Point */
/** @typedef {{ kind: string, points: Point[] }} Shape */

const LINE_WIDTH = 2;
const HALO_WIDTH = 4.5;
const CORNER_RADIUS = 3.5;
const MARKER_SIZE = 12;
const LABEL_FONT = '600 12px system-ui, sans-serif';
const LABEL_HEIGHT = 18;
const LABEL_PADDING = 6;
/** What the dark behind a line and a text is: the drawing may be any colour */
const HALO = 'rgba(0, 0, 0, 0.65)';
const LABEL_BACKGROUND = 'rgba(0, 0, 0, 0.75)';
const LABEL_TEXT = '#ffffff';

/**
 * A text on a dark plate, centred on a point.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text
 * @param {number} x
 * @param {number} y
 */
function paintLabel(ctx, text, x, y) {
    ctx.font = LABEL_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const width = ctx.measureText(text).width + 2 * LABEL_PADDING;
    ctx.fillStyle = LABEL_BACKGROUND;
    ctx.beginPath();
    ctx.roundRect(x - width / 2, y - LABEL_HEIGHT / 2, width, LABEL_HEIGHT, 4);
    ctx.fill();
    ctx.fillStyle = LABEL_TEXT;
    ctx.fillText(text, x, y);
}

/** @param {Point[]} points @returns {Point} the mean of the corners */
function centreOf(points) {
    const total = points.reduce((sum, p) => ({ x: sum.x + p.x, y: sum.y + p.y }), { x: 0, y: 0 });
    return { x: total.x / points.length, y: total.y / points.length };
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {Point[]} shown  the points on the canvas
 * @param {boolean} closed
 */
function tracePath(ctx, shown, closed) {
    ctx.beginPath();
    shown.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    if (closed) ctx.closePath();
}

/**
 * One shape: the line (a halo under it, so that it reads on a white and a black drawing), the fill of an area, the corners
 * and the texts.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Shape} shape  in the coordinates of the drawing
 * @param {(point: Point) => Point} project  drawing coordinates to canvas CSS pixels
 * @param {string} units
 * @param {string} colour
 */
function paintShape(ctx, shape, project, units, colour) {
    if (!shape.points.length) return;
    const shown = shape.points.map(project);
    const closed = shape.kind === KIND.AREA && shown.length > 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (shown.length > 1) {
        tracePath(ctx, shown, closed);
        if (closed) {
            ctx.fillStyle = colour;
            ctx.globalAlpha = 0.2;
            ctx.fill();
            ctx.globalAlpha = 1;
        }
        ctx.strokeStyle = HALO;
        ctx.lineWidth = HALO_WIDTH;
        ctx.stroke();
        ctx.strokeStyle = colour;
        ctx.lineWidth = LINE_WIDTH;
        ctx.stroke();
    }
    for (const p of shown) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, CORNER_RADIUS, 0, 2 * Math.PI);
        ctx.fillStyle = colour;
        ctx.fill();
        ctx.strokeStyle = HALO;
        ctx.lineWidth = 1.5;
        ctx.stroke();
    }
    if (shown.length < 2) return;

    const labels = measureLabels(measureOf(shape.kind, shape.points), units);
    // A segment's length beside its middle, the closing segment of an area has none: the area says its perimeter
    labels.segments.forEach((text, i) => paintLabel(ctx, text, (shown[i].x + shown[i + 1].x) / 2, (shown[i].y + shown[i + 1].y) / 2 - LABEL_HEIGHT));
    const at = closed ? centreOf(shown) : { x: shown[shown.length - 1].x, y: shown[shown.length - 1].y + LABEL_HEIGHT * 1.4 };
    labels.summary.forEach((text, i) => paintLabel(ctx, text, at.x, at.y + (i - (labels.summary.length - 1) / 2) * (LABEL_HEIGHT + 2)));
}

/**
 * The square that shows the snap point.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Point} at  canvas CSS pixels
 * @param {string} colour
 */
function paintMarker(ctx, at, colour) {
    const half = MARKER_SIZE / 2;
    ctx.strokeStyle = HALO;
    ctx.lineWidth = HALO_WIDTH;
    ctx.strokeRect(at.x - half, at.y - half, MARKER_SIZE, MARKER_SIZE);
    ctx.strokeStyle = colour;
    ctx.lineWidth = LINE_WIDTH;
    ctx.strokeRect(at.x - half, at.y - half, MARKER_SIZE, MARKER_SIZE);
}

/**
 * Paints the measurements on a canvas whose coordinates are CSS pixels (the caller scales the context by the device pixel
 * ratio), over what is there.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} scene
 * @param {Shape[]} scene.shapes  the measurements made
 * @param {Shape | null} [scene.draft]  the one being made, with the point under the pointer as its last
 * @param {Point | null} [scene.marker]  the snap point under the pointer, drawing coordinates
 * @param {(point: Point) => Point} scene.project  drawing coordinates to canvas CSS pixels
 * @param {string} scene.units  the units of the drawing
 * @param {string} scene.colour  CSS colour of the lines
 */
export function paintMeasurements(ctx, { shapes, draft = null, marker = null, project, units, colour }) {
    ctx.save();
    try {
        for (const shape of shapes) paintShape(ctx, shape, project, units, colour);
        if (draft) paintShape(ctx, draft, project, units, colour);
        if (marker) paintMarker(ctx, project(marker), colour);
    } finally {
        ctx.restore();
    }
}
