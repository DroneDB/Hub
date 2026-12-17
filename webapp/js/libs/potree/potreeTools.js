// @ts-check
/**
 * The point-cloud-only tools of the viewer's toolbar: the clip volume, the standard views and the colour
 * of the points. Each one does what the icon of the Potree 1.8 menu does, through the viewer, so the menu (kept for the
 * advanced settings) and the toolbar stay in step. The vendored Potree is not changed.
 */

/** The views of the toolbar: the button and the method of the Potree viewer that frames it. */
export const VIEWS = Object.freeze([
    { key: 'top', label: 'Top', title: 'Look at the point cloud from above', method: 'setTopView' },
    { key: 'front', label: 'Front', title: 'Look at the point cloud from the front', method: 'setFrontView' },
    { key: 'left', label: 'Left', title: 'Look at the point cloud from the left', method: 'setLeftView' },
    { key: 'right', label: 'Right', title: 'Look at the point cloud from the right', method: 'setRightView' }
]);

/**
 * What the points can be coloured by: the name Potree gives the attribute (its `activeAttributeName`) and the label.
 * `elevation` is computed from the height, so it is always there; the others are attributes of the cloud.
 */
export const COLOR_BY = Object.freeze([
    { name: 'rgba', label: 'Colour' },
    { name: 'elevation', label: 'Elevation' },
    { name: 'intensity', label: 'Intensity' },
    { name: 'classification', label: 'Classification' },
    { name: 'return number', label: 'Return number' }
]);

/**
 * Frames the point cloud from a standard view (Potree sets the angle and fits the cloud to the screen).
 * @param {any} viewer  the Potree viewer
 * @param {string} key  one of VIEWS
 * @returns {boolean} whether the view was set
 */
export function setView(viewer, key) {
    const view = VIEWS.find(v => v.key === key);
    if (!view || typeof viewer?.[view.method] !== 'function') return false;
    viewer[view.method]();
    return true;
}

/**
 * Starts the clip volume of Potree's icon: a box that follows the pointer until it is placed. What it does to the
 * points is the clip task (CLIP_TASKS); the clip method is the menu's.
 * @param {any} viewer
 * @returns {any} the volume
 */
export function startClipVolume(viewer) {
    return viewer.volumeTool.startInsertion({ clip: true });
}

/**
 * The clip volumes of a scene: the boxes (`volume.clip`) and the polygons of the menu's clipping tools.
 * @param {any} scene  the Potree scene
 * @returns {number}
 */
export function clipVolumeCount(scene) {
    return (scene?.volumes || []).filter((/** @type {any} */ v) => v.clip === true).length + clipPolygonCount(scene);
}

/**
 * The clip polygons of the menu's clipping tools, which the export does not take.
 * @param {any} scene  the Potree scene
 * @returns {number}
 */
export function clipPolygonCount(scene) {
    return (scene?.polygonClipVolumes || []).length;
}

/**
 * The clip boxes of a scene: the boxes with `clip` on, which are the ones the point shader clips by (a volume of another
 * shape does not clip).
 * @param {any} scene  the Potree scene
 * @param {Function} [boxClass]  Potree.BoxVolume
 * @returns {any[]}
 */
export function clipBoxesOf(scene, boxClass = globalThis.Potree?.BoxVolume) {
    return (scene?.volumes || []).filter((/** @type {any} */ v) => v.clip === true && typeof boxClass === 'function' && v instanceof boxClass);
}

/**
 * A clip box as the export takes it: its centre and its three edges as vectors with their full length, read from its
 * world matrix with no rounding. The scene is in the coordinates of the COPC (the point cloud has no offset, no scale and
 * no rotation: its geometry has the offset 0), so the numbers are the coordinates of the file. The unit cube of the box
 * ends at 0.5 on each side, so its edges are the columns of the matrix.
 * @param {any} box  a Potree BoxVolume
 * @returns {{ center: number[], axes: number[][] }}
 */
export function clipBoxParams(box) {
    box.updateMatrixWorld?.();
    const e = box.matrixWorld.elements;
    return { center: [e[12], e[13], e[14]], axes: [[e[0], e[1], e[2]], [e[4], e[5], e[6]], [e[8], e[9], e[10]]] };
}

/**
 * How the clip volumes combine on the screen: 'all' when the clip method of the viewer (the one the Clipping section of
 * the menu sets) is Inside all, else 'any'.
 * @param {any} viewer  the Potree viewer
 * @param {Record<string, number>} [clipMethod]  Potree.ClipMethod
 * @returns {'any' | 'all'}
 */
export function clipMatchOf(viewer, clipMethod = globalThis.Potree?.ClipMethod) {
    return clipMethod && viewer?.clipMethod === clipMethod.INSIDE_ALL ? 'all' : 'any';
}

/**
 * What the clip volumes do to the points: the clip task of Potree (the key of its ClipTask), the one the Clipping
 * section of the menu sets. Potree opens on Highlight; the viewer opens on Show inside (OPENING_CLIP_TASK), so a clip
 * box keeps what is in it. None, which the menu also offers, is not one of the toolbar's (CLIP_TASK_NONE names it when
 * the menu chose it).
 */
export const CLIP_TASKS = Object.freeze([
    { key: 'SHOW_INSIDE', label: 'Show inside', title: 'Show only the points inside the clip volumes' },
    { key: 'SHOW_OUTSIDE', label: 'Show outside', title: 'Hide the points inside the clip volumes' },
    { key: 'HIGHLIGHT', label: 'Highlight', title: 'Show every point and colour the ones inside the clip volumes' }
]);
export const CLIP_TASK_NONE = Object.freeze({ key: 'NONE', label: 'None', title: 'The clip volumes do nothing to the points' });
export const OPENING_CLIP_TASK = 'SHOW_INSIDE';

/**
 * The clip task a clip box is placed under, for the task chosen. Potree places a new box on the point under the
 * pointer, and finds it among the nodes it draws; with Show inside it draws no node outside the clip boxes, and the
 * new box starts as a unit box at the origin, far from the data: no point is found, the box never follows the pointer
 * and the click drops it at the origin. The box is placed with the points highlighted instead.
 * @param {string} key  a key of Potree.ClipTask
 * @returns {string}
 */
const placingTaskOf = key => (key === 'SHOW_INSIDE' ? 'HIGHLIGHT' : key);

/**
 * The viewers in which a clip box is placed: the task chosen and the one shown meanwhile (placingTaskOf).
 * @type {WeakMap<object, { chosen: string, shown: string }>}
 */
const placingClipTasks = new WeakMap();

/**
 * @param {any} viewer
 * @param {Record<string, number> | undefined} clipTask
 */
const shownClipTaskKey = (viewer, clipTask) => Object.keys(clipTask ?? {}).find(key => clipTask?.[key] === viewer?.clipTask) ?? '';

/**
 * The key of the clip task chosen for the viewer ('' when Potree has no name for it). While a clip box is placed it is
 * the task chosen, not the one the placing shows (placingTaskOf), so the toolbar and the menu show the choice.
 * @param {any} viewer  the Potree viewer
 * @param {Record<string, number>} [clipTask]  Potree.ClipTask
 * @returns {string}
 */
export function clipTaskKey(viewer, clipTask = globalThis.Potree?.ClipTask) {
    const key = shownClipTaskKey(viewer, clipTask);
    const placing = placingClipTasks.get(viewer);
    return placing && key === placing.shown ? placing.chosen : key;
}

/**
 * Sets what the clip volumes do, as the Clipping section of the menu does (Potree tells it with `cliptask_changed`).
 * While a clip box is placed the task is the choice, and the viewer shows the task of the placing until the box is
 * dropped; when that one does not change, the followers of the task are told the choice did.
 * @param {any} viewer  the Potree viewer
 * @param {string} key  a key of Potree.ClipTask
 * @param {Record<string, number>} [clipTask]  Potree.ClipTask
 * @returns {boolean} whether the key is one of Potree's
 */
export function setClipTask(viewer, key, clipTask = globalThis.Potree?.ClipTask) {
    if (clipTask?.[key] === undefined) return false;
    const placing = placingClipTasks.get(viewer);
    if (!placing) {
        viewer.setClipTask(clipTask[key]);
        return true;
    }
    const changed = placing.chosen !== key;
    placing.chosen = key;
    placing.shown = placingTaskOf(key);
    if (viewer.clipTask !== clipTask[placing.shown]) viewer.setClipTask(clipTask[placing.shown]);
    else if (changed) viewer.dispatchEvent({ type: 'cliptask_changed', viewer });
    return true;
}

/**
 * Makes the Clipping section of the menu show the clip task set from the toolbar: Potree's menu sets it, but does not
 * follow a change made elsewhere (its listener of `cliptask_changed` is empty). The radio of the task is checked and
 * told it changed, which is how the menu marks the active one.
 * @param {any} viewer  the Potree viewer
 * @param {ParentNode | null | undefined} root  the menu
 * @param {Record<string, number>} [clipTask]  Potree.ClipTask
 * @returns {() => void} stops following
 */
export function followClipTaskInMenu(viewer, root, clipTask = globalThis.Potree?.ClipTask) {
    const show = () => {
        const key = clipTaskKey(viewer, clipTask);
        /** @type {HTMLInputElement | null | undefined} */
        const radio = key ? root?.querySelector(`#cliptask_options input[value="${key}"]`) : null;
        if (!radio || radio.checked) return;
        radio.checked = true;
        radio.dispatchEvent(new Event('change', { bubbles: true }));
    };
    viewer.addEventListener('cliptask_changed', show);
    show();
    return () => viewer.removeEventListener('cliptask_changed', show);
}

/** The events of the scene that change the number of clip volumes. */
export const CLIP_EVENTS = Object.freeze(['volume_added', 'volume_removed', 'polygon_clip_volume_added', 'polygon_clip_volume_removed']);

/** The point formats of LAS 1.4 with a colour (RGB): a COPC cloud is of format 6, 7 or 8. */
const FORMATS_WITH_RGB = Object.freeze([2, 3, 5, 7, 8, 10]);

/**
 * Whether the range of an attribute is known and is more than one value. Potree declares every attribute of a COPC
 * cloud with the range [Infinity, -Infinity] and widens it with each node it loads.
 * @param {any} attribute  a Potree PointAttribute
 */
function varies(attribute) {
    const [min, max] = attribute?.range ?? [];
    return Number.isFinite(min) && Number.isFinite(max) && max > min;
}

/**
 * Whether the cloud has a colour: the range Potree fills for it, or else (Potree never fills the colour range of a
 * COPC cloud) the point format of the COPC header.
 * @param {any} pointcloud
 * @param {any} attribute  its `rgba` attribute
 */
function hasColour(pointcloud, attribute) {
    const [min, max] = attribute?.range ?? [];
    if (Number.isFinite(min) && Number.isFinite(max)) return max > min;
    return FORMATS_WITH_RGB.includes(pointcloud?.pcoGeometry?.copc?.header?.pointDataRecordFormat);
}

/**
 * What the cloud can be coloured by, in the order of COLOR_BY: elevation, the colour when the cloud has one, and the
 * attributes whose range, as far as the cloud is loaded, is more than one value (a range not yet known or of one
 * value would show one colour). The current colouring is always offered.
 * @param {any} pointcloud  a Potree point cloud
 * @param {string} [current]  the `activeAttributeName` of its material
 * @returns {{ name: string, label: string }[]}
 */
export function colorOptions(pointcloud, current) {
    return COLOR_BY.filter(option => {
        if (option.name === 'elevation' || option.name === current) return true;
        const attribute = pointcloud?.getAttribute?.(option.name);
        if (!attribute) return false;
        return option.name === 'rgba' ? hasColour(pointcloud, attribute) : varies(attribute);
    });
}

/**
 * What a cloud opens coloured by: its colour when it has one, else the elevation. Potree opens every cloud by its
 * colour, which a cloud without RGB (a LAS point format 0, a COPC of format 6) draws black, and Colour is then not
 * among the choices of the cloud (colorOptions).
 * @param {any} pointcloud  a Potree point cloud, as loaded (its nodes not yet)
 * @returns {'rgba' | 'elevation'}
 */
export function openingColorBy(pointcloud) {
    const attribute = pointcloud?.getAttribute?.('rgba');
    return attribute && hasColour(pointcloud, attribute) ? 'rgba' : 'elevation';
}

/**
 * The ranges the options are made of, as one value that changes when the loading of a node widens one of them.
 * @param {any} pointcloud
 * @returns {string}
 */
export function rangeSignature(pointcloud) {
    return COLOR_BY.map(option => (pointcloud?.getAttribute?.(option.name)?.range ?? []).join(',')).join(';');
}

/** What the toolbar says while a clip box follows the pointer (the style of libs/measureHints). */
export const CLIP_HINT = 'Click to place the clip box. Esc cancels.';

/**
 * Starts a clip volume and follows its placing: Escape cancels it (the box is removed and the pointer lets go of
 * it, as measureGestures lets go of a cancelled measure). The placing ends when the box is dropped, when another
 * insertion cancels it, when the box is removed, or with `stop` (the toolbar leaves). Meanwhile the viewer shows the
 * clip task of the placing (placingTaskOf) and the task chosen, in the toolbar or the menu, comes back at the end.
 * @param {any} viewer  the Potree viewer
 * @param {{ onEnd?: () => void, doc?: Document, clipTask?: Record<string, number> }} [options]  `onEnd`: called once,
 *   when the placing ends; `clipTask`: Potree.ClipTask
 * @returns {{ volume: any, cancel: () => void, stop: () => void } | null}  null when no volume was started
 */
export function placeClipVolume(viewer, { onEnd = () => {}, doc = document, clipTask = globalThis.Potree?.ClipTask } = {}) {
    // Before the task is held: the insertion ends the placing of a box before, which gives its task back
    const volume = startClipVolume(viewer);
    if (!volume) return null;
    const scene = viewer.scene;
    let placing = true;

    const chosen = clipTaskKey(viewer, clipTask);
    const held = { chosen, shown: chosen };
    placingClipTasks.set(viewer, held);
    setClipTask(viewer, held.chosen, clipTask);
    // A task set by the menu, which sets the viewer's own, is the choice too
    const onTaskChanged = () => {
        const key = shownClipTaskKey(viewer, clipTask);
        if (key && key !== held.shown) setClipTask(viewer, key, clipTask);
    };

    const stop = () => {
        if (!placing) return;
        placing = false;
        doc.removeEventListener('keydown', onKey);
        volume.removeEventListener?.('drop', stop);
        viewer.removeEventListener?.('cancel_insertions', stop);
        viewer.removeEventListener?.('cliptask_changed', onTaskChanged);
        scene?.removeEventListener?.('volume_removed', onRemoved);
        if (placingClipTasks.get(viewer) === held) {
            placingClipTasks.delete(viewer);
            setClipTask(viewer, held.chosen, clipTask);
        }
        onEnd();
    };
    const cancel = () => {
        if (!placing) return;
        stop();
        // Potree's end of an insertion detaches the box from the pointer; then it goes
        viewer.dispatchEvent?.({ type: 'cancel_insertions' });
        scene?.removeVolume?.(volume);
        // The input handler lets go of the box, so the next drag moves the camera
        try { viewer.inputHandler?.startDragging(null); } catch { /* no input handler */ }
    };
    /** @param {KeyboardEvent} e */
    const onKey = e => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        cancel();
    };
    /** @param {any} e */
    const onRemoved = e => { if (e.volume === volume) stop(); };

    doc.addEventListener('keydown', onKey);
    volume.addEventListener?.('drop', stop);
    viewer.addEventListener?.('cancel_insertions', stop);
    viewer.addEventListener?.('cliptask_changed', onTaskChanged);
    scene?.addEventListener?.('volume_removed', onRemoved);
    return { volume, cancel, stop };
}

/**
 * Colours the points by an attribute. The menu's material panel follows (its select and the controls of the attribute,
 * such as the range of the intensity) when it is built.
 * @param {any} pointcloud  a Potree point cloud
 * @param {string} name  the `name` of one of COLOR_BY
 * @param {any} [jquery]  jQuery, with the menu's selectmenu
 * @returns {boolean} whether the colour was set
 */
export function setColorBy(pointcloud, name, jquery = /** @type {any} */ (globalThis).$) {
    if (!pointcloud?.material || !COLOR_BY.some(option => option.name === name)) return false;
    pointcloud.material.activeAttributeName = name;
    // The menu's panel shows the controls of the attribute on its own change of the select: run it
    const select = jquery?.('#optMaterial');
    const menu = select?.length ? select.selectmenu('instance') : null;
    menu?.options?.change?.();
    return true;
}
