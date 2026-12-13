/**
 * How deep a point cloud of the 3D viewer is drawn: until its points cover the ground, within a number of points.
 *
 * A cloud is an octree, and the points of a node are drawn with the ones of its parents. A node halves the
 * distance between the points. Giro3D leaves a node out when the node's OWN points would be closer than the radius of
 * a point plus a pixel. What stays on the screen is then the PARENT's points, twice as far apart: up to two point widths,
 * with the background in between. As the test runs node by node, a covered block ends in a straight line
 * at one full of holes, and nothing is left to load that would fill them. Giro3D also compares a distance in
 * CSS px with a point size in the pixels of the drawing buffer, so a screen of a higher ratio got coarser still.
 *
 * Here a node is drawn when, without it, the points would be farther apart than a point is wide, both in CSS px.
 * That number of points grows with the screen and with the depth of the view (51 M on a 4K screen for an airborne
 * survey seen at a low angle), so it has a limit, `maxPoints` (pointsFor the size of the view): past it the widest
 * gaps are filled first, and the gap that stays is the same over the whole view. The nodes say how many points they have before they are read, so
 * nothing past the limit is downloaded (Giro3D's own pointBudget loads every point, then skips some as it draws).
 */

// Giro3D's "automatic" size is 0; a drawn point is never smaller than a pixel
const MIN_POINT_PX = 1;

// The view `maxPoints` is the limit of, in CSS px, and how many times that limit a larger view can get: covering a
// 4K screen takes four times the points, of which two and a half times 10 M (some 400 MB of buffers) is the most
const REFERENCE_VIEW_AREA = 1920 * 1080;
const MAX_VIEW_FACTOR = 2.5;

/**
 * The limit of points of a view: `maxPoints` up to a full HD one, more in proportion to the area of a larger one.
 * @param {number} maxPoints
 * @param {{ width: number, height: number }} view  size in CSS px
 */
export function pointsFor(maxPoints, { width, height }) {
    return maxPoints * Math.min(Math.max(width * height / REFERENCE_VIEW_AREA, 1), MAX_VIEW_FACTOR);
}

/**
 * The gap to leave between the points: the width of a point when the nodes with wider gaps fit in `maxPoints`, else the
 * one at which they do.
 * @param {{ gap: number, points: number }[]} nodes  for each node, the gap on the screen without it and its points
 * @param {number} maxPoints
 * @param {number} pointPx  width of a drawn point: a smaller gap is none
 * @returns {number} draw the nodes whose gap is wider than this
 */
export function gapWithin(nodes, maxPoints, pointPx) {
    let left = maxPoints;
    if (nodes.reduce((sum, n) => sum + n.points, 0) <= left) return pointPx;
    const widestFirst = [...nodes].sort((a, b) => b.gap - a.gap);
    const firstOut = widestFirst.find(n => (left -= n.points) < 0);
    return firstOut ? firstOut.gap : pointPx;
}

/**
 * A PointCloud drawn until its points cover the ground, with at most `maxPoints` points in a full HD view
 * (pointsFor; the root is always drawn).
 * @param {any} PointCloud Giro3D's PointCloud class
 * @returns {any} the entity class
 */
export function withPointCoverage(PointCloud) {
    return class CoveringPointCloud extends PointCloud {
        maxPoints = Infinity;
        // The widest gap this update leaves between the points, in CSS px
        _gap = MIN_POINT_PX;

        preUpdate(context, ...rest) {
            this._gap = this._gapToLeave(context.view);
            return super.preUpdate(context, ...rest);
        }

        /** Giro3D's test of a node: whether it is drawn, and its children are looked at. */
        testNodeSSE(view, node) {
            return node.depth <= 0 || this._gapWithout(view, node) > this._gap;
        }

        /** The distance on the screen between the points when the node is not drawn, in CSS px. */
        _gapWithout(view, node) {
            const { camera, height } = view;
            const distance = camera.position.distanceTo(node.center);
            const pxPerUnit = height / (2 * Math.tan(camera.fov * Math.PI / 360) * distance);
            // The points of the parent, twice as far apart as the ones of the node
            return 2 * node.geometricError * pxPerUnit;
        }

        _gapToLeave(view) {
            const pointPx = Math.max(this.pointSize / this.instance.renderer.getPixelRatio(), MIN_POINT_PX);
            const root = this._rootNode;
            if (!root || !Number.isFinite(this.maxPoints)) return pointPx;
            const nodes = [];
            const visit = parent => parent.children?.forEach(node => {
                if (!node || !view.isBox3Visible(node.volume, this.object3d.matrixWorld)) return;
                const gap = this._gapWithout(view, node);
                if (gap <= pointPx) return;
                nodes.push({ gap, points: node.pointCount ?? 0 });
                visit(node);
            });
            visit(root);
            return gapWithin(nodes, pointsFor(this.maxPoints, view) - (root.pointCount ?? 0), pointPx);
        }
    };
}
