/**
 * The viewport and the scissor of a render target are in the pixels of the target, whatever the ratio of the canvas.
 *
 * three.js takes `setViewport` and `setScissor` as a rectangle of the canvas in CSS px, and multiplies it by the ratio of
 * the canvas, also while a render target is bound. Giro3D calls them with the size of the target it draws in (the
 * images of the tiles of a map, every pass of a point cloud). At a ratio of 2 the picture in the target was twice as
 * large as the target, and as the pass of a point cloud leaves the canvas with the rectangle of its last target, the whole scene
 * was then enlarged on the canvas too: the view showed its lower left corner, without the cloud.
 *
 * Here a rectangle given while a target is bound goes to that target as it is, and the one of the canvas is
 * kept: putting it back (Giro3D does with the Vector4 it read before) has nothing to change there. A new size of the
 * canvas is the canvas's, also when a target is still bound: three.js sets its rectangle through the same setViewport.
 * @param {any} renderer a three.js WebGLRenderer
 * @param {any} Vector4 three.js's Vector4 class
 */
export function useTargetPixels(renderer, Vector4) {
    let sizingCanvas = false;
    ['setSize', 'setDrawingBufferSize'].forEach(name => {
        const sizeCanvas = renderer[name];
        renderer[name] = function (...args) {
            sizingCanvas = true;
            try {
                return sizeCanvas.apply(renderer, args);
            } finally {
                sizingCanvas = false;
            }
        };
    });
    /** @param {'setViewport' | 'setScissor'} setter @param {'viewport' | 'scissor'} stateSetter */
    const wrap = (setter, stateSetter) => {
        const setOnCanvas = renderer[setter];
        renderer[setter] = function (x, y, width, height) {
            if (sizingCanvas || !renderer.getRenderTarget()) setOnCanvas.call(renderer, x, y, width, height);
            else if (!x.isVector4) renderer.state[stateSetter](new Vector4(x, y, width, height));
        };
    };
    wrap('setViewport', 'viewport');
    wrap('setScissor', 'scissor');
}
