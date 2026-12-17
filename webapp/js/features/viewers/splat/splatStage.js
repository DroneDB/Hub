// @ts-check
/**
 * splatStage - what the splat viewer draws on: the WebGL renderer (pixel ratio capped, the canvas
 * following its size on the page), the scene and camera, the Spark renderer that sorts and streams
 * the splats, OrbitControls, the render loop, and the loss of the WebGL context. It owns
 * everything it creates and `dispose()` releases all of it, whatever the stage was doing.
 *
 * The three.js and Spark modules are given, not imported: the viewer loads them (in parallel with
 * its data) and a spec gives stand-ins.
 *
 * What is drawn on top of the splats (measurements, pins) lives in `stage.overlay`, a group the
 * viewer turns like the splat mesh, and its HTML labels are drawn by a CSS2DRenderer into the
 * `labelLayer` element when one is given. `pickSplat(ndc)` finds the point of the splats under a
 * point of the screen: the one thing the measurement and the pins need from the splats.
 * `pickAt(clientX, clientY)` is the navigation's: the splat point under a point of the page, or
 * one just beside it when the ray passes between splats.
 *
 *   assertWebGL2();                                   // a friendly error before anything loads
 *   const stage = createSplatStage({ THREE, OrbitControls, Spark, canvas, streaming, onFrame });
 *   const mesh = await stage.loadMesh({ url, paged: true }, onProgress);   // null when disposed meanwhile
 *   if (mesh) stage.start();                          // ...and stage.dispose() when the viewer goes away
 *   const hit = stage.pickSplat({ x: 0, y: 0 });      // { point, distance } or null
 *   stage.setPicking('measure', true);                // Spark keeps a set of splats to pick from while any reason holds it
 *
 * Quality (`applyQuality`) and picking (`setPicking`) change while the scene is open: Spark reads
 * the level-of-detail budget, the mesh's level-of-detail scale and the picking set again every
 * frame, a mesh's `maxSh` once it is told its pipeline changed, and the pixel ratio is the
 * renderer's, followed by the canvas on the next frame.
 */
import { canvasNeedsResize } from '@/features/viewers/unified/sceneUtils';
import { tokenHex } from '@/libs/colorScheme';
import { appliedPixelRatio, watchPixelRatio, MAX_PIXEL_RATIO } from '@/libs/pixelRatio';
import { watchContextLoss } from '@/libs/webglContext';
import { deviceMemoryGb, isMobile, reportsDeviceMemory } from '@/libs/responsive';
import { pagedSplatBudget } from './splatMemory';
import { releaseSparkStatics } from './sparkStatics';
import { createSplatFetchSource } from '@/libs/http/rangeRequests';

// Splat rendering is limited by fill rate: a phone at a ratio of 3 or more draws 2.25 times the
// pixels of a ratio of 2 for a sharpness no one sees on soft splats (the cap lives in libs/pixelRatio.js)
export { MAX_PIXEL_RATIO };
// The viewers are dark in both themes: --ddb-viewer-bg has one value
const BACKGROUND = () => tokenHex('--ddb-viewer-bg');

// How many splats of the level of detail Spark keeps up to date for picking, while a measurement
// or a pin is being placed or the orbit navigation is on. Picking a paged .rad is best against that set: it is the detail of the
// view at the full budget, where the splats being drawn are foveated. Spark's own defaults,
// written down because the viewer depends on them
const PICK_SPLATS = 25000;
const PICK_SPLATS_TOUCH = 10000;
// The navigation picks at every press and wheel step, where a measurement picks a point to keep: a
// coarser set is enough for the depth of a pan or an orbit, and each ray costs in proportion to the set
const PICK_SPLATS_NAVIGATE = 10000;
// A ray of pickAt that passes between splats: rays on a ring this far (CSS px) around it, the
// nearest hit first, stand in for the window of pixels point cloud viewers pick in
const PICK_RING_PX = 10;
const PICK_RING_RAYS = 6;

/**
 * Whether the browser can create a WebGL 2 context (Spark needs it).
 * @param {() => HTMLCanvasElement} [createCanvas]
 */
export function supportsWebGL2(createCanvas = () => document.createElement('canvas')) {
    try {
        const gl = createCanvas().getContext('webgl2');
        if (!gl) return false;
        // Lets the browser free the probe context at once (browsers allow only a few at a time)
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return true;
    } catch {
        return false;
    }
}

/** Throws a message a user can act on when the browser has no WebGL 2. */
export function assertWebGL2(createCanvas) {
    if (!supportsWebGL2(createCanvas)) {
        throw new Error('This browser or device does not support WebGL 2, which the Gaussian Splat viewer needs. '
            + 'Try another browser, or turn on hardware acceleration in its settings.');
    }
}

/**
 * The fraction a Spark progress event says is loaded (0 to 1), or null when the total is not known
 * (a streamed file has none).
 * @param {{ lengthComputable?: boolean, loaded: number, total: number }} event
 */
export function progressFraction(event) {
    if (!event || !event.lengthComputable || !(event.total > 0)) return null;
    return Math.min(1, event.loaded / event.total);
}

/**
 * @param {object} options
 * @param {any} options.THREE                       the three.js namespace
 * @param {any} options.OrbitControls               the OrbitControls class
 * @param {{ SparkRenderer: any, SplatMesh: any, PagedSplats: any, SplatFileType: { RAD: any } }} options.Spark
 * @param {HTMLCanvasElement} options.canvas
 * @param {boolean} options.streaming               a paged .rad: Spark spends its splat budget toward the view direction
 * @param {{ splatCount?: number, shDegree?: number, memoryGb?: number, mobile?: boolean }} [options.memory]
 *        what sizes the pool of paged splats (splatMemory.js): the splats and colour detail of the scene, and
 *        the device (the memory the browser reports and whether it is a phone; both read from the browser by default)
 * @param {{ x: number, y: number, z: number }} [options.up]  the scene's up axis, set on the camera before the controls exist
 * @param {(time: number) => void} [options.onFrame]  called every frame, after the canvas was fitted and before it is drawn
 * @param {() => void} [options.onContextLost]
 * @param {() => void} [options.onContextRestored]
 * @param {any} [options.CSS2DRenderer]             the CSS2DRenderer class, to draw HTML labels in the scene
 * @param {HTMLElement} [options.labelLayer]        the element the labels are drawn in (over the canvas)
 */
export function createSplatStage({
    THREE, OrbitControls, Spark, canvas, streaming, memory, up, onFrame, onContextLost, onContextRestored, CSS2DRenderer, labelLayer
}) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
    // The cap on the pixel ratio: the quality preset moves it (up to MAX_PIXEL_RATIO)
    let pixelCap = MAX_PIXEL_RATIO;
    renderer.setPixelRatio(appliedPixelRatio(pixelCap));
    // A screen with another ratio (the window moves, the browser zooms): the canvas follows on the next frame (fitCanvas)
    const stopPixelRatio = watchPixelRatio(() => renderer.setPixelRatio(appliedPixelRatio(pixelCap)));
    renderer.setSize(canvas.clientWidth || 1, canvas.clientHeight || 1, false);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BACKGROUND());
    const camera = new THREE.PerspectiveCamera(60, (canvas.clientWidth || 1) / (canvas.clientHeight || 1), 0.1, 1000);
    camera.position.set(0, 0, 4);
    // OrbitControls reads camera.up once, in its constructor: it has to be final by then
    if (up) camera.up.set(up.x, up.y, up.z);

    // Kept: its sort and level-of-detail workers, its pager and its GPU textures end only with dispose()
    const touch = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
    const pickSplats = touch ? PICK_SPLATS_TOUCH : PICK_SPLATS;
    // No picking set until a measurement or the navigation asks for one (setPicking): a worker pass
    // every 500 ms that nothing reads would be spent for the whole visit
    // Spark allocates its pool of paged splats whole, at 16.7 million splats (more than a GB of
    // memory) unless told: the budget is the device's, and the preset narrows it (applyQuality)
    const device = { memoryGb: memory?.memoryGb ?? deviceMemoryGb(), mobile: memory?.mobile ?? isMobile(), shDegree: memory?.shDegree, splatCount: memory?.splatCount };
    const memoryReported = memory?.memoryGb === undefined ? reportsDeviceMemory() : true;
    let budget = pagedSplatBudget(device);
    const spark = new Spark.SparkRenderer(streaming
        ? {
            renderer, lodRaycast: 0, pagedExtSplats: true, maxPagedSplats: budget.maxPagedSplats,
            coneFov0: 70.0, coneFov: 120.0, behindFoveate: 0.2, coneFoveate: 0.4
        }
        : { renderer, lodRaycast: 0 });
    scene.add(spark);

    // Measurements and pins: in the frame of the splats, so the viewer turns it with the mesh
    const overlay = new THREE.Group();
    scene.add(overlay);
    const labels = CSS2DRenderer && labelLayer ? new CSS2DRenderer({ element: labelLayer }) : null;
    labels?.setSize(canvas.clientWidth || 1, canvas.clientHeight || 1);
    const raycaster = new THREE.Raycaster();

    // OrbitControls pans, zooms and auto-rotates; looking around is the viewer's
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableRotate = false;
    controls.enableDamping = false;

    let mesh = null;
    // Textures Spark shares between all its meshes and renderers (see loadMesh): disposed when the stage goes
    const sharedTextures = new Set();
    /** @type {{ maxSh: number, lodScale: number, lodSplatScale: number, pixelRatio: number, pagedScale?: number } | null} */
    let quality = null;
    let disposed = false;

    function fitCanvas() {
        const el = renderer.domElement;
        if (!canvasNeedsResize(el, renderer.getPixelRatio())) return;
        renderer.setSize(el.clientWidth, el.clientHeight, false);
        camera.aspect = el.clientWidth / el.clientHeight;
        camera.updateProjectionMatrix();
        labels?.setSize(el.clientWidth, el.clientHeight);
    }

    // The browser may take the context away (a phone under memory pressure): preventDefault asks
    // for it back, nothing is drawn meanwhile, and three.js rebuilds its own state when it returns
    const contextWatch = watchContextLoss(canvas, { onLost: onContextLost, onRestored: onContextRestored });

    /** What a mesh takes from the quality: its detail scale and its spherical-harmonics degree. @param {any} target */
    function qualifyMesh(target) {
        if (!quality) return;
        target.lodScale = quality.lodScale;
        if (target.maxSh !== quality.maxSh) {
            target.maxSh = quality.maxSh;
            // maxSh is part of the program that draws the splats: Spark runs it again on this call
            target.updateGenerator?.();
        }
    }

    /**
     * Puts a quality preset in force: now on a scene that is open, and on the mesh a later
     * `loadMesh` makes.
     * @param {{ maxSh: number, lodScale: number, lodSplatScale: number, pixelRatio: number, pagedScale?: number }} preset
     */
    function applyQuality(preset) {
        if (disposed) return;
        quality = preset;
        spark.lodSplatScale = preset.lodSplatScale;
        // The pool of paged splats is allocated once, when Spark first needs it: until then the
        // preset sizes it (the viewer applies the quality before it makes the mesh)
        if (streaming && !spark.pager) {
            budget = pagedSplatBudget({ ...device, scale: preset.pagedScale });
            spark.maxPagedSplats = budget.maxPagedSplats;
        }
        pixelCap = Math.min(preset.pixelRatio, MAX_PIXEL_RATIO);
        // The canvas follows the new ratio on the next frame (fitCanvas compares its buffer with it)
        const ratio = appliedPixelRatio(pixelCap);
        if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
        if (mesh) qualifyMesh(mesh);
    }

    // The reasons picking is wanted for ('measure', 'navigate'), with the set each wants: one turning
    // it off leaves the others'
    const pickingFor = new Map();

    /**
     * Whether Spark keeps a set of level-of-detail splats for picking (`pickSplat`): worth its
     * cost only while something is being measured or placed, or the navigation picks. Kept while
     * any `reason` wants it, as large as the largest wants ('navigate' a coarser one). Without it
     * picking uses the splats being drawn, which is what an unpaged file always did.
     * @param {string} reason
     * @param {boolean} on
     */
    function setPicking(reason, on) {
        if (disposed) return;
        if (on) pickingFor.set(reason, reason === 'navigate' ? Math.min(PICK_SPLATS_NAVIGATE, pickSplats) : pickSplats);
        else pickingFor.delete(reason);
        const active = pickingFor.size > 0;
        spark.lodRaycast = active ? Math.max(...pickingFor.values()) : 0;
        // The set Spark stopped updating describes a view that is gone
        if (!active && mesh) mesh.raycastIndices = undefined;
    }

    // The paged splats of a .rad (the one paged format the Hub streams), read by the Hub's range transport
    const pagedSplatsOf = url => new Spark.PagedSplats({ fetchSource: createSplatFetchSource(url), fileType: Spark.SplatFileType.RAD });

    /**
     * Creates the splat mesh, adds it to the scene and waits for it to load. Spark has no way to
     * cancel a download: when the stage is disposed meanwhile the mesh is already disposed, and
     * this resolves null (the caller does nothing more). A paged file (`paged: true`) is read
     * through the Hub's range transport (libs/http/rangeRequests), not Spark's own fetch.
     * @param {object} meshOptions                  SplatMesh options (url, paged, lod...)
     * @param {(fraction: number | null) => void} [onProgress]
     * @returns {Promise<any | null>}
     */
    async function loadMesh(meshOptions, onProgress) {
        if (disposed) return null;
        const paged = meshOptions.paged === true ? pagedSplatsOf(meshOptions.url) : null;
        // raycastable: the splats can be picked (measurements and pins)
        const loading = new Spark.SplatMesh({
            raycastable: true,
            ...meshOptions,
            ...(paged && { paged }),
            onProgress: onProgress && (event => { if (!disposed) onProgress(progressFraction(event)); })
        });
        mesh = loading;
        // A mesh that has no level of detail yet draws with the one empty texture Spark keeps for all of them, for the life
        // of the page: every renderer that draws with it adds a dispose listener to it, which holds that renderer's WebGL
        // context and canvas. It is disposed with this stage, so no closed viewer stays reachable through it
        const shared = loading.context?.lodIndices?.value;
        if (shared) sharedTextures.add(shared);
        qualifyMesh(loading);
        scene.add(loading);
        try {
            await loading.initialized;
            // Spark's `initialized` resolves without a request for a paged mesh: its header is the first read, and a file
            // that cannot be read ends here, not in a viewer that is "loaded" and empty
            if (paged) await paged.getRadMeta();
        } catch (e) {
            if (disposed) return null;
            throw e;
        }
        return disposed ? null : loading;
    }

    /**
     * The nearest point of the splats under a point of the screen, or null (nothing there, or no
     * mesh yet). Spark casts the ray against the splats it has in memory: all of a plain file, and
     * for a paged .rad the level of detail it keeps for picking.
     * @param {{ x: number, y: number }} ndc  normalised device coordinates, -1 to 1 with y up
     * @returns {{ point: any, distance: number } | null}
     */
    function pickSplat(ndc) {
        if (disposed || !mesh) return null;
        raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
        const hit = raycaster.intersectObject(mesh, false)[0];
        return hit ? { point: hit.point.clone(), distance: hit.distance } : null;
    }

    /**
     * The splat point under a point of the page (client pixels), or null. A ray that passes between
     * splats is followed by rays on a ring around it, the nearest hit winning: a press on a sparse
     * roof or a thin pole still finds it.
     * @param {number} clientX
     * @param {number} clientY
     * @returns {any | null}  a new vector in the world
     */
    function pickAt(clientX, clientY) {
        if (disposed || !mesh) return null;
        const rect = renderer.domElement.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const at = (x, y) => pickSplat({ x: ((x - rect.left) / rect.width) * 2 - 1, y: -((y - rect.top) / rect.height) * 2 + 1 });
        const hit = at(clientX, clientY);
        if (hit) return hit.point;
        let best = null;
        for (let i = 0; i < PICK_RING_RAYS; i++) {
            const angle = (2 * Math.PI * i) / PICK_RING_RAYS;
            const ring = at(clientX + PICK_RING_PX * Math.cos(angle), clientY + PICK_RING_PX * Math.sin(angle));
            if (ring && (!best || ring.distance < best.distance)) best = ring;
        }
        return best ? best.point : null;
    }

    /** Draws every frame: Spark streams and traverses its level of detail from render(). */
    function start() {
        if (disposed) return;
        renderer.setAnimationLoop(/** @param {number} time */ time => {
            if (contextWatch.lost) return;
            fitCanvas();
            onFrame?.(time);
            renderer.render(scene, camera);
            labels?.render(scene, camera);
        });
    }

    /** Stops the loop and releases the mesh, Spark, the controls and the WebGL context. */
    function dispose() {
        if (disposed) return;
        disposed = true;
        stopPixelRatio();
        renderer.setAnimationLoop(null);
        contextWatch.stop();
        controls.dispose?.();
        if (mesh) {
            scene.remove(mesh);
            mesh.dispose?.();
            mesh = null;
        }
        scene.remove(overlay);
        scene.remove(spark);
        spark.dispose?.();
        renderer.dispose();
        renderer.forceContextLoss?.();
        sharedTextures.forEach(texture => texture.dispose?.());
        sharedTextures.clear();
        releaseSparkStatics(Spark);
    }

    return {
        renderer, scene, camera, controls, spark, overlay, loadMesh, pickSplat, pickAt, applyQuality, setPicking, start, dispose,
        get disposed() { return disposed; },
        /** The budget of the pool of paged splats in force (splatMemory.js), and whether the memory it derives from was reported by the browser. */
        get memoryBudget() { return budget; },
        get memoryReported() { return memoryReported; }
    };
}
