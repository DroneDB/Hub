// @ts-check
/**
 * A point of a line or an area that is on the screen, for what hangs from it (its label) while the point it usually hangs
 * from is not: the user looks at a part of a shape larger than the view. All in the pixels of the map, so a rotated view
 * needs nothing more.
 */

/** @typedef {import('./overlayPlacement').Box} Box */

/** How many rows of the part of an area in view are looked at for its widest place */
const ROWS = 9;

/**
 * The part of the segment `a`-`b` inside a box, as the fractions of the segment where it starts and ends; null when none is.
 * @param {number[]} a
 * @param {number[]} b
 * @param {Box} box
 * @returns {[number, number] | null}
 */
function clipSegment([ax, ay], [bx, by], { left, top, right, bottom }) {
    let start = 0;
    let end = 1;
    for (const [from, delta, low, high] of [[ax, bx - ax, left, right], [ay, by - ay, top, bottom]]) {
        if (delta === 0) {
            if (from < low || from > high) return null;
            continue;
        }
        const [t0, t1] = [(low - from) / delta, (high - from) / delta];
        start = Math.max(start, Math.min(t0, t1));
        end = Math.min(end, Math.max(t0, t1));
    }
    return start <= end ? [start, end] : null;
}

/**
 * The middle of the longest stretch of a line inside a box; null when the line does not cross it.
 * @param {number[][]} line
 * @param {Box} box
 * @returns {number[] | null}
 */
export function lineInView(line, box) {
    /** @typedef {{ from: number[], to: number[], length: number }} Piece */
    /** @type {{ pieces: Piece[], length: number } | null} */
    let longest = null;
    /** @type {{ pieces: Piece[], length: number } | null} */
    let stretch = null;
    for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        const clip = clipSegment(a, b, box);
        if (!clip) {
            stretch = null;
            continue;
        }
        const at = (/** @type {number} */ t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const [from, to] = [at(clip[0]), at(clip[1])];
        // A segment that comes in from outside starts a stretch; one that goes out ends it
        if (!stretch || clip[0] > 0) stretch = { pieces: [], length: 0 };
        const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
        stretch.pieces.push({ from, to, length });
        stretch.length += length;
        if (!longest || stretch.length > longest.length) longest = stretch;
        if (clip[1] < 1) stretch = null;
    }
    if (!longest) return null;
    let left = longest.length / 2;
    for (const { from, to, length } of longest.pieces) {
        if (left <= length) {
            const t = length ? left / length : 0;
            return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
        }
        left -= length;
    }
    return longest.pieces[longest.pieces.length - 1].to;
}

/**
 * A point inside an area (its outline, then its holes) and inside a box: the middle of the widest of some rows across the
 * part in view, the one nearest to its middle first. A part too thin for the rows gives a point of its outline; null when
 * the area is not in the box.
 * @param {number[][][]} rings
 * @param {Box} box
 * @returns {number[] | null}
 */
export function areaInView(rings, box) {
    const ys = rings[0].map(([, y]) => y);
    const top = Math.max(box.top, ys.reduce((a, b) => Math.min(a, b), Infinity));
    const bottom = Math.min(box.bottom, ys.reduce((a, b) => Math.max(a, b), -Infinity));
    if (top > bottom) return null;
    const middle = (ROWS + 1) / 2;
    const rows = Array.from({ length: ROWS }, (_, i) => i + 1).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
    /** @type {{ point: number[], width: number } | null} */
    let widest = null;
    for (const row of rows) {
        const y = top + (bottom - top) * row / (ROWS + 1);
        // Where the row crosses the outline and the holes: inside between the 1st and the 2nd, the 3rd and the 4th, ...
        const crossings = rings.flatMap(ring => ring.slice(1).flatMap(([bx, by], i) => {
            const [ax, ay] = ring[i];
            return (ay > y) !== (by > y) ? [ax + (bx - ax) * (y - ay) / (by - ay)] : [];
        })).sort((a, b) => a - b);
        for (let i = 1; i < crossings.length; i += 2) {
            const [from, to] = [Math.max(crossings[i - 1], box.left), Math.min(crossings[i], box.right)];
            // Rows as wide but for the rounding: the one nearest to the middle stays
            if (to - from > (widest ? widest.width + 1e-6 : 0)) widest = { point: [(from + to) / 2, y], width: to - from };
        }
    }
    return widest ? widest.point : lineInView(rings[0], box);
}
