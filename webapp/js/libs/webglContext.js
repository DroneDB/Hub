// @ts-check
/**
 * Watching the WebGL context of a canvas: the browser may take it away (a phone or a busy page under
 * memory pressure) and give it back later. `preventDefault` on the loss is what asks the browser to
 * give it back; nothing may be drawn meanwhile, and what the page made on the GPU (buffers, textures)
 * is gone when it returns. The 3D viewers share this, each reacts in its own way.
 *
 *   const watch = watchContextLoss(canvas, { onLost: showMessage, onRestored: openAgain });
 *   if (!watch.lost) draw();
 *   watch.stop();                     // with the viewer
 *
 * three.js listens to the same events and rebuilds its own state on `webglcontextrestored`: a viewer
 * that creates its renderer before it calls this has its listener run after three.js's, so it finds the
 * renderer ready again.
 */

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{ onLost?: () => void, onRestored?: () => void }} [handlers]
 * @returns {{ readonly lost: boolean, stop: () => void }}
 */
export function watchContextLoss(canvas, { onLost, onRestored } = {}) {
    let lost = false;
    const handleLost = (/** @type {Event} */ event) => {
        event.preventDefault();
        lost = true;
        onLost?.();
    };
    const handleRestored = () => {
        lost = false;
        onRestored?.();
    };
    // lifetime: paired (removed by the stop() this returns)
    canvas.addEventListener('webglcontextlost', handleLost);
    // lifetime: paired (removed by the stop() this returns)
    canvas.addEventListener('webglcontextrestored', handleRestored);
    return {
        get lost() { return lost; },
        stop() {
            canvas.removeEventListener('webglcontextlost', handleLost);
            canvas.removeEventListener('webglcontextrestored', handleRestored);
        }
    };
}
