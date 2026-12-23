/**
 * ConstrainedOrbit - the navigation of geo scenes: the splat viewer's earth
 * controls, generalised. The heading turns around the scene's up axis, the tilt stays within a
 * range, the ground is grabbed by a pan, the wheel and a pinch zoom toward the point under the
 * pointer, and a marker shows the pivot of a gesture.
 *
 * The up axis is the scene's, read at every use through `getUp()`: the globe's is set by its
 * first framing, after the controls exist, and the splat viewer's moves with its tilt calibration.
 * camera.up is that up axis (no roll): setPose and update() reassert it.
 *
 * Two options shape it:
 *  - `tilt`: `{ min, max }` in degrees, the camera's elevation above the ground through the pivot
 *    it turns around (the unified viewer's geo scenes: 5° to 89°, GEO_TILT); or `{ pole }`, the
 *    splat viewer's limit of |view direction · up| (its view may also look up from below);
 *  - `buttons`: what the mouse buttons, one finger, two fingers and the wheel do (GEO_BUTTONS).
 *
 * The splat viewer adds the navigation of photogrammetry viewers on top (all off by default, so the
 * geo scenes keep theirs): `pick` finds the surface under a screen point; `pivot: 'centre'` turns
 * about the point at the middle of the view, on that surface, not about a point under the pointer;
 * `panPlane: 'view'` grabs the surface point under the pointer and pans on the plane through it
 * that faces the camera, so that point stays under the pointer at any depth; `rotatePerCanvas`
 * turns by a share of the canvas size; `wheelStep` and `easing` zoom in eased steps toward the
 * surface under the pointer; `doubleClickFocus` glides to a point double-clicked.
 *
 * The pose is the camera's, never a stored one: the heading and the tilt are read from it, so a
 * tween that moves the camera through setPose, and Giro3D's update() of every render, never meet
 * a stale state. It has the members Giro3D's view.setControls() and the viewer use (target,
 * enabled, update(), minDistance / maxDistance, scaleFactor, pivot(), stopAnimation(), the event
 * listener methods). 'start' and 'end' come only from the pointer, touch and the wheel; the
 * interface methods (orbit, pan, zoomAt, setFov, setPose) fire 'change' only.
 */
import { PRIMARY } from '@/libs/palette';
import { dragActions } from '@/libs/views/leftDrag';
import { groundPlaneHit, wheelNotches } from './navControls';

const DEG = Math.PI / 180;
// Radians of turn a pixel of drag
const ROTATE_SPEED = 0.005;
// Fraction of the distance to the point under the pointer a wheel notch moves the camera ('dolly')
const WHEEL_DOLLY = 0.15;
// The zoom of a wheel notch ('zoom') and of the double-click focus, as the free trackball's
const SCALE_FACTOR = 1.1;
// Fraction of the distance to the point grabbed a pixel of a middle-button drag moves the camera ('zoom')
const DRAG_ZOOM = 0.005;
// A point near the horizon is very far away: a zoom toward it is bounded at this many times the
// distance to the target
const FAR_ANCHOR = 3;

const CHANGE_EVENT = { type: 'change' };
const START_EVENT = { type: 'start' };
const END_EVENT = { type: 'end' };

/** The tilt range of the unified viewer's geo scenes: degrees above the ground. */
export const GEO_TILT = Object.freeze({ min: 5, max: 89 });

/**
 * The button map of the unified viewer's geo scenes: left-drag (and one finger) orbits, right-
 * and Ctrl+left-drag pan (setLeftDrag swaps the two for the mouse), two fingers pan, pinch and twist, the wheel zooms at the pointer and
 * Shift+wheel changes the field of view. An action is 'orbit' or 'pan'; `twoFinger` is what the
 * middle of two fingers does ('pan', or 'orbit' as the splat viewer); `wheel` is 'zoom' (zoomAt)
 * or 'dolly' (the splat viewer's step toward the pointer); `shiftWheel` is 'fov' or a wheel action.
 */
export const GEO_BUTTONS = Object.freeze({
    left: 'orbit', ctrlLeft: 'pan', shiftLeft: null, middle: 'pan', right: 'pan', touch: 'orbit',
    twoFinger: 'pan', twist: true, wheel: 'zoom', shiftWheel: 'fov'
});

const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);

// What a tilt option limits: the elevation above the ground (radians) or the view's pole
function tiltLimits(tilt) {
    if (tilt && typeof tilt.pole === 'number') {
        const limit = Math.asin(clamp(tilt.pole, -1, 1));
        return { pole: tilt.pole, min: -limit, max: limit };
    }
    const { min, max } = { ...GEO_TILT, ...tilt };
    return { pole: null, min: min * DEG, max: max * DEG };
}

export class ConstrainedOrbit {
    /**
     * @param libs - { THREE } of the viewer's three.js build.
     * @param camera - the camera to control.
     * @param domElement - the element to listen to.
     * @param scene - the three.js scene the pivot marker joins.
     * @param options - { getUp, tilt, buttons } and the wiring: `target` (a vector to share as the
     *   target: the splat viewer's OrbitControls one), `canNavigate` (read at every input on top
     *   of `enabled`), `listen: false` (the owner calls attach() with its own listener registry).
     *   The splat viewer's options: `pick(clientX, clientY)` (the surface point under a screen
     *   point, a new vector, or null), `pivot` ('pointer' | 'centre'), `panPlane` ('ground' |
     *   'view'), `rotatePerCanvas` (radians a drag across the whole canvas turns), `wheelStep`
     *   ({ fraction, throttleMs, floor() }: the share of the distance to the point under the pointer
     *   one wheel step moves, the time within which further wheel events are one step, and the
     *   least distance a step is a share of), `easing` (the share of an eased move left after a
     *   millisecond: 0.98) and `doubleClickFocus`; `now()` is the clock of the wheel steps.
     */
    constructor(libs, camera, domElement, scene, options = {}) {
        const { THREE } = libs;
        this.kind = 'constrained';
        this.THREE = THREE;
        this.camera = camera;
        this.domElement = domElement;
        this.scene = scene;
        const fixedUp = camera.up.clone();
        this.getUp = options.getUp || (() => fixedUp);
        this.tiltRange = tiltLimits(options.tilt);
        this.buttons = { ...GEO_BUTTONS, ...options.buttons };
        this.canNavigate = options.canNavigate || (() => true);
        this.pick = options.pick || null;
        this.pivotMode = options.pivot || 'pointer';
        this.panPlane = options.panPlane || 'ground';
        this.rotatePerCanvas = options.rotatePerCanvas ?? null;
        this.wheelStep = options.wheelStep ?? null;
        this.easing = options.easing ?? null;
        this.now = options.now || (() => performance.now());
        // Where an eased move (a wheel step, a double-click focus) is going: { camera, target }, or null
        this._goal = null;
        this._lastWheelStep = -Infinity;
        /** What the camera looks at, in the middle of the view; on the ground in a geo scene. */
        this.target = options.target || new THREE.Vector3();
        this.minDistance = 0;
        this.maxDistance = Infinity;
        this.minFov = 5;
        this.maxFov = 90;
        this.scaleFactor = SCALE_FACTOR;
        this._enabled = true;
        this._listeners = new Map();
        this._removers = [];

        // The gesture: its pointers, kind (null | 'orbit' | 'pan' | 'twofinger'), pivot and start
        this.pointers = new Map();
        this.gesture = null;
        this.gesturePivot = null;
        this.camStart = null;
        this.targetStart = null;
        this.lastX = 0;
        this.lastY = 0;
        this.lastDist = 0;
        this.lastAngle = 0;
        this.plane = new THREE.Plane();
        this._raycaster = new THREE.Raycaster();
        this._ray = new THREE.Ray();
        // What groundPlaneHit needs of a viewer: the element its events are relative to
        this._surface = { domElement };
        this._upV = new THREE.Vector3(0, 0, 1);
        this._v = [1, 2, 3, 4, 5, 6].map(() => new THREE.Vector3());
        this._q = [1, 2, 3].map(() => new THREE.Quaternion());
        this._prevPosition = new THREE.Vector3();
        this._prevQuaternion = new THREE.Quaternion();

        // Pivot marker, drawn on top
        this.marker = new THREE.Mesh(
            new THREE.SphereGeometry(1, 16, 16),
            new THREE.MeshBasicMaterial({ color: PRIMARY[300], transparent: true, opacity: 0.9, depthTest: false, depthWrite: false })
        );
        this.marker.renderOrder = 999;
        this.marker.visible = false;
        scene.add(this.marker);

        this._handlers = {
            pointerdown: e => this.onPointerDown(e),
            pointermove: e => this.onPointerMove(e),
            pointerup: e => this.onPointerUp(e),
            pointercancel: e => this.onPointerUp(e),
            contextmenu: e => this.onContextMenu(e),
            ...(options.doubleClickFocus && { dblclick: e => this.onDoubleClick(e) })
        };
        this._onWheel = e => this.onWheel(e);
        if (options.listen !== false) this.attach();
    }

    // ---- The members Giro3D and the viewer use -----------------------------------------

    /** Input is ignored while false (a measurement being drawn). */
    get enabled() { return this._enabled; }
    set enabled(value) { this._enabled = !!value; }

    /** Where the camera turns around between gestures (orbit, the keys): the target. */
    pivot() {
        return this.target;
    }

    /** Stops an eased move where it is (no inertia otherwise: nothing runs after a gesture). */
    stopAnimation() {
        this._goal = null;
    }

    /**
     * One frame of an eased move (`easing`): the camera and the target close the given share of the
     * way to where the move goes. Returns whether they moved.
     * @param {number} dt - seconds since the last frame
     */
    animate(dt) {
        const goal = this._goal;
        if (!goal) return false;
        const { camera, target } = this;
        const f = 1 - Math.pow(this.easing ?? 0, Math.max(dt, 0) * 1000);
        camera.position.lerp(goal.camera, f);
        target.lerp(goal.target, f);
        const eps = 1e-6 * Math.max(1, goal.camera.distanceTo(goal.target));
        if (camera.position.distanceTo(goal.camera) < eps && target.distanceTo(goal.target) < eps) this._settle();
        else this._changed();
        return true;
    }

    /**
     * Giro3D's View.update() calls it before every render: the camera looks at the target,
     * upright on the scene's up. 'change' (a new render) only when that moved the camera, or the
     * scene would render forever.
     */
    update() {
        const { camera } = this;
        this._prevPosition.copy(camera.position);
        this._prevQuaternion.copy(camera.quaternion);
        this._orient();
        this.updateMarker();
        const moved = camera.position.distanceToSquared(this._prevPosition) > 1e-18 * Math.max(1, camera.position.lengthSq())
            || 1 - Math.abs(camera.quaternion.dot(this._prevQuaternion)) > 1e-12;
        if (moved) this.dispatchEvent(CHANGE_EVENT);
    }

    /** The scene's up axis, normalised (a copy). */
    up() {
        const up = this._upV.copy(this.getUp());
        return up.lengthSq() > 1e-24 ? up.normalize() : up.set(0, 0, 1);
    }

    /** The camera's elevation above the ground through the target, seen from it (radians). */
    get tilt() {
        const offset = this._v[5].subVectors(this.camera.position, this.target);
        const d = offset.length();
        return d > 1e-12 ? Math.asin(clamp(offset.dot(this.up()) / d, -1, 1)) : 0;
    }

    /** The direction the camera looks along the ground, clockwise from north (radians). */
    get heading() {
        const { THREE } = this;
        const up = this.up();
        const ahead = this._v[5].subVectors(this.target, this.camera.position).projectOnPlane(up);
        if (ahead.lengthSq() < 1e-18 * Math.max(1, this.camera.position.lengthSq())) {
            // Straight down: the top of the screen
            ahead.set(0, 1, 0).applyQuaternion(this.camera.quaternion).projectOnPlane(up);
        }
        const north = northOf(THREE, up);
        const east = new THREE.Vector3().crossVectors(north, up);
        return Math.atan2(ahead.dot(east), ahead.dot(north));
    }

    // ---- The navigation interface -----------------------------------------

    /**
     * Places the camera: at `position` (kept when absent), looking at `target` (kept when
     * absent), with the field of view `fov` (degrees). The tilt is clamped to the range and the
     * distance to minDistance / maxDistance, the heading kept; a view straight down (no heading)
     * takes it from `up`, the direction at the top of the screen (north up on the globe), else
     * from the camera's own screen up. `save` is the free trackball's: here the pose is always
     * the camera's.
     */
    setPose({ position, target, fov, up } = {}, { save = false } = {}) {
        const { camera } = this;
        const sceneUp = this.up();
        if (target) this.target.copy(target);
        const offset = this._v[0].copy(position ?? camera.position).sub(this.target);
        const distance = offset.length();
        if (distance > 1e-12) {
            const wanted = clamp(distance, this.minDistance || 0, this.maxDistance || Infinity);
            const elevation = Math.asin(clamp(offset.dot(sceneUp) / distance, -1, 1));
            const tilt = clamp(elevation, this.tiltRange.min, this.tiltRange.max);
            const across = this._v[1].copy(offset).projectOnPlane(sceneUp);
            const vertical = across.length() < distance * 1e-9;
            if (vertical || tilt !== elevation || wanted !== distance) {
                if (vertical) {
                    // The camera stands on the other side of the target from the top of the screen
                    const top = this._v[2];
                    if (up) top.copy(up);
                    else top.set(0, 1, 0).applyQuaternion(camera.quaternion);
                    top.projectOnPlane(sceneUp);
                    if (top.lengthSq() < 1e-18) top.copy(northOf(this.THREE, sceneUp));
                    across.copy(top).normalize().negate();
                } else {
                    across.normalize();
                }
                offset.copy(across).multiplyScalar(Math.cos(tilt)).addScaledVector(sceneUp, Math.sin(tilt)).multiplyScalar(wanted);
            }
        }
        camera.position.copy(this.target).add(offset);
        if (typeof fov === 'number' && fov !== camera.fov) {
            camera.fov = fov;
            camera.updateProjectionMatrix();
        }
        this._changed();
        if (save) this.saveState();
    }

    /** The matrices a ray from the camera needs (a render refreshes them too). */
    saveState() {
        this.camera.updateMatrixWorld();
    }

    /**
     * Turns the camera around the pivot: `dx` radians of heading (the camera toward the right of
     * the screen), `dy` radians of tilt (the camera up), within the tilt range.
     */
    orbit(dx, dy) {
        this.rotateAbout(this.target.clone(), dx, dy);
        this._changed();
    }

    /**
     * Pans along the ground, the target with the camera: `dx` view heights (at the target) to
     * the right of the screen, `dy` ahead.
     */
    pan(dx, dy) {
        const { camera } = this;
        const up = this.up();
        const height = 2 * camera.position.distanceTo(this.target) * Math.tan(camera.fov * Math.PI / 360);
        const right = this._v[0].set(1, 0, 0).applyQuaternion(camera.quaternion).projectOnPlane(up);
        if (right.lengthSq() < 1e-18) return;
        right.normalize();
        const ahead = this._v[1].crossVectors(up, right);
        const offset = right.multiplyScalar(dx * height).addScaledVector(ahead, dy * height);
        camera.position.add(offset);
        this.target.add(offset);
        this._changed();
    }

    /**
     * Zooms toward `point` (the target by default): the camera and the target come closer to it,
     * the distance to the target divided by `factor` (above 1: closer), within minDistance and
     * maxDistance. The point stays where it is on the screen; the target stays on the ground.
     */
    zoomAt(point, factor) {
        const { camera } = this;
        const distance = camera.position.distanceTo(this.target);
        if (!(distance > 1e-12) || !(factor > 0)) return;
        const anchor = this._v[0].copy(point ?? this.target);
        const toAnchor = this._v[1].subVectors(anchor, camera.position);
        const far = FAR_ANCHOR * distance;
        if (toAnchor.length() > far) anchor.copy(camera.position).addScaledVector(toAnchor.normalize(), far);
        const ground = this._v[2].copy(this.target);
        const s = clamp(distance / factor, this.minDistance || 0, this.maxDistance || Infinity) / distance;
        camera.position.sub(anchor).multiplyScalar(s).add(anchor);
        this.target.sub(anchor).multiplyScalar(s).add(anchor);
        // The target back on the ground can be farther: _changed() clamps the distance again
        if (this.tiltRange.pole === null) this._groundTarget(ground);
        this._changed();
    }

    /** The field of view (degrees), within minFov and maxFov. */
    setFov(fov) {
        const { camera } = this;
        const value = clamp(fov, this.minFov, this.maxFov);
        if (value !== camera.fov) {
            camera.fov = value;
            camera.updateProjectionMatrix();
        }
        this._changed();
    }

    addEventListener(type, listener) {
        if (!this._listeners.has(type)) this._listeners.set(type, new Set());
        this._listeners.get(type).add(listener);
    }

    removeEventListener(type, listener) {
        const set = this._listeners.get(type);
        if (set) set.delete(listener);
    }

    hasEventListener(type, listener) {
        const set = this._listeners.get(type);
        return !!set && set.has(listener);
    }

    dispatchEvent(event) {
        const set = this._listeners.get(event.type);
        if (!set) return;
        [...set].forEach(listener => listener.call(this, { ...event, target: this }));
    }

    dispose() {
        this.reset();
        this._removers.splice(0).forEach(remove => remove());
        this.scene.remove(this.marker);
        this.marker.geometry.dispose();
        this.marker.material.dispose();
    }

    // ---- Input ---------------------------------------------------------------------------

    /**
     * Registers the element's listeners through `listen(target, type, fn, options)`: its own by
     * default (removed by dispose), or the owner's registry.
     */
    attach(listen = (target, type, fn, options) => {
        target.addEventListener(type, fn, options);
        this._removers.push(() => target.removeEventListener(type, fn, options));
    }) {
        Object.entries(this._handlers).forEach(([type, fn]) => listen(this.domElement, type, fn));
        listen(this.domElement, 'wheel', this._onWheel, { passive: false });
    }

    /** Ends any gesture: no pointer, no marker. */
    reset() {
        this.pointers.clear();
        this.gesture = null;
        this._hideMarker();
    }

    _active() {
        return this._enabled && !!this.canNavigate();
    }

    /** What the mouse drags do (a value of PREF.VIEWER_LEFT_DRAG), from the next press on; the touch and the other buttons keep theirs. */
    setLeftDrag(leftDrag) {
        Object.assign(this.buttons, dragActions(leftDrag));
    }

    // 'orbit' or 'pan', from the button map
    _actionFor(e) {
        const { buttons } = this;
        if (e.pointerType !== 'mouse') return buttons.touch;
        if (e.button === 2) return buttons.right;
        if (e.button === 1) return buttons.middle;
        if ((e.ctrlKey || e.metaKey) && buttons.ctrlLeft) return buttons.ctrlLeft;
        if (e.shiftKey && buttons.shiftLeft) return buttons.shiftLeft;
        return buttons.left;
    }

    /**
     * The ground point under a screen point: where its ray meets the plane through the target
     * perpendicular to the scene up (a new vector, or null).
     */
    groundPoint(clientX, clientY) {
        return groundPlaneHit(this.THREE, this._surface, this.camera, this, { clientX, clientY }, this.up());
    }

    /**
     * Where the ray through a screen point meets `plane`, the ray starting at the gesture's start
     * camera so a pan stays stable while the camera moves (a new vector, or null).
     */
    screenToPlaneFromStart(clientX, clientY, plane) {
        return this.screenToPlane(clientX, clientY, plane, this.camStart);
    }

    /**
     * Where the ray through a screen point meets `plane`, the ray starting at `origin` (the camera
     * by default) with the direction it has from the camera as it is (a new vector, or null).
     */
    screenToPlane(clientX, clientY, plane, origin = null) {
        const rect = this.domElement.getBoundingClientRect();
        const ndc = { x: ((clientX - rect.left) / (rect.width || 1)) * 2 - 1, y: -((clientY - rect.top) / (rect.height || 1)) * 2 + 1 };
        this._raycaster.setFromCamera(ndc, this.camera);
        this._ray.direction.copy(this._raycaster.ray.direction);
        this._ray.origin.copy(origin || this._raycaster.ray.origin);
        const hit = this._ray.intersectPlane(plane, this._v[0]);
        return hit ? hit.clone() : null;
    }

    /**
     * A gesture starts at a screen point. Geo scenes: the ground plane through the target, the
     * pivot under the point. With `panPlane: 'view'` a pan, a zoom drag and two fingers grab the
     * surface point under the point instead, on the plane through it that faces the camera (a
     * Shift pan: the level plane through it); with `pivot: 'centre'` an orbit turns about the
     * target, moved along the middle of the view onto the surface there.
     */
    beginGesture(clientX, clientY) {
        const { camera } = this;
        // An eased move ends where it was going: the gesture starts from there
        this._settle();
        this.camStart = camera.position.clone();
        this.targetStart = this.target.clone();
        this.lastX = clientX;
        this.lastY = clientY;
        const gesture = this.gesture;
        if (this.panPlane === 'view' && (gesture === 'pan' || gesture === 'groundPan' || gesture === 'zoom' || gesture === 'twofinger')) {
            const grab = this._grabPoint(clientX, clientY);
            this.plane.setFromNormalAndCoplanarPoint(gesture === 'groundPan' ? this.up() : this._viewDir(this._v[1]), grab);
            this.gesturePivot = grab;
            return;
        }
        if (this.pivotMode === 'centre' && gesture === 'orbit') {
            this._targetOnSurface();
            this.targetStart.copy(this.target);
            this.gesturePivot = this.target.clone();
            return;
        }
        this.plane.setFromNormalAndCoplanarPoint(this.up(), this.target);
        this.gesturePivot = this.groundPoint(clientX, clientY) || this.target.clone();
    }

    // The surface point under a screen point (`pick`), else the point there at the depth of the
    // target: on the plane through the target that faces the camera (a new vector)
    _grabPoint(clientX, clientY) {
        const hit = this.pick ? this.pick(clientX, clientY) : null;
        if (hit) return hit.clone();
        const facing = new this.THREE.Plane().setFromNormalAndCoplanarPoint(this._viewDir(this._v[1]), this.target);
        return this.screenToPlane(clientX, clientY, facing) || this.target.clone();
    }

    // The target slides along the middle of the view onto the surface there (`pick`); kept where it
    // is when nothing is there. The view does not change
    _targetOnSurface() {
        if (!this.pick) return;
        const rect = this.domElement.getBoundingClientRect();
        const hit = this.pick(rect.left + rect.width / 2, rect.top + rect.height / 2);
        if (!hit) return;
        const { camera, target } = this;
        const dir = this._viewDir(this._v[1]);
        const depth = this._v[2].subVectors(hit, camera.position).dot(dir);
        if (depth > 1e-9) target.copy(camera.position).addScaledVector(dir, depth);
    }

    // The target slides along the middle of the view onto the plane of the gesture, when the middle
    // of the view meets it ahead and not far past the target (a level plane seen at the horizon is
    // met very far away): after a pan on the plane through the point grabbed
    _targetOnPlane() {
        const { camera, target } = this;
        const dir = this._viewDir(this._v[1]);
        const along = dir.dot(this.plane.normal);
        if (Math.abs(along) < 1e-9) return;
        const depth = -this.plane.distanceToPoint(camera.position) / along;
        if (depth > 1e-9 && depth <= FAR_ANCHOR * camera.position.distanceTo(target)) target.copy(camera.position).addScaledVector(dir, depth);
    }

    // The direction the camera looks along (unit), into `out`
    _viewDir(out) {
        out.subVectors(this.target, this.camera.position);
        if (out.lengthSq() < 1e-24) return out.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
        return out.normalize();
    }

    // Radians of heading and of pitch a drag of (dx, dy) pixels turns
    _turnOf(dx, dy) {
        if (this.rotatePerCanvas === null) return [-dx * ROTATE_SPEED, dy * ROTATE_SPEED];
        const rect = this.domElement.getBoundingClientRect();
        return [-dx * this.rotatePerCanvas / (rect.width || 1), dy * this.rotatePerCanvas / (rect.height || 1)];
    }

    midpoint() {
        let x = 0, y = 0;
        this.pointers.forEach(p => { x += p.x; y += p.y; });
        const n = this.pointers.size || 1;
        return { x: x / n, y: y / n };
    }

    spread() {
        const [a, b] = [...this.pointers.values()];
        return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    }

    // The screen angle of the first two pointers (radians, clockwise: the screen's y is down)
    twistAngle() {
        const [a, b] = [...this.pointers.values()];
        return a && b ? Math.atan2(b.y - a.y, b.x - a.x) : 0;
    }

    onPointerDown(e) {
        if (!this._active()) return;
        try { this.domElement.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, action: this._actionFor(e) });
        if (this.pointers.size === 1) {
            this.dispatchEvent(START_EVENT);
            this.gesture = this.pointers.get(e.pointerId).action;
            this.beginGesture(e.clientX, e.clientY);
        } else if (this.pointers.size === 2) {
            this.gesture = 'twofinger';
            const mid = this.midpoint();
            this.lastDist = this.spread();
            this.lastAngle = this.twistAngle();
            this.beginGesture(mid.x, mid.y);
        }
        // Not prevented: the browser would then send no mousedown and mouseup for this press, which tell a click from a
        // drag to the tools that draw on the view (a point that is never placed, a right click that ends nothing)
    }

    onPointerMove(e) {
        if (!this._active() || !this.pointers.has(e.pointerId)) return;
        Object.assign(this.pointers.get(e.pointerId), { x: e.clientX, y: e.clientY });
        const one = this.pointers.size === 1;
        let moved = true;
        if ((this.gesture === 'pan' || this.gesture === 'groundPan') && one) {
            this.panTo(e.clientX, e.clientY);
            if (this.panPlane === 'view') this._targetOnPlane();
        } else if (this.gesture === 'orbit' && one) {
            const [yaw, pitch] = this._turnOf(e.clientX - this.lastX, e.clientY - this.lastY);
            this.rotateAbout(this.gesturePivot, yaw, pitch);
            this.lastX = e.clientX;
            this.lastY = e.clientY;
        } else if (this.gesture === 'zoom' && one) {
            // Down: closer to the point grabbed
            this.zoomToward(this.gesturePivot, (e.clientY - this.lastY) * DRAG_ZOOM);
            this.lastX = e.clientX;
            this.lastY = e.clientY;
        } else if (this.gesture === 'twofinger' && this.pointers.size >= 2) {
            this.twoFingers();
        } else {
            moved = false;
        }
        if (moved) this._changed();
        e.preventDefault();
    }

    onPointerUp(e) {
        if (!this.pointers.has(e.pointerId)) return;
        try { this.domElement.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
        this.pointers.delete(e.pointerId);
        if (this.pointers.size === 1) {
            // Two fingers down to one: a clean gesture from the remaining finger
            const p = this.pointers.values().next().value;
            this.gesture = p.action;
            this.beginGesture(p.x, p.y);
        } else if (this.pointers.size === 0) {
            this.gesture = null;
            this._hideMarker();
            this.dispatchEvent(END_EVENT);
        }
    }

    // Right-drag pans or orbits: no context menu over the view
    onContextMenu(e) {
        if (this._active()) e.preventDefault();
    }

    // A double-click on the surface glides there (`doubleClickFocus`): the point comes to the middle
    // of the view and the camera a wheel step closer to it; nothing on a miss
    onDoubleClick(e) {
        if (!this._active() || !this.pick) return;
        const point = this.pick(e.clientX, e.clientY);
        if (!point) return;
        this.dispatchEvent(START_EVENT);
        const goal = this._goalState();
        goal.camera.lerp(point, this.wheelStep?.fraction ?? 0.2);
        this._easeTo(goal.camera, point.clone());
        this.dispatchEvent(END_EVENT);
    }

    onWheel(e) {
        if (!this._active()) return;
        e.preventDefault();
        // Notches, not events: a trackpad sends many small deltas for one gesture, and Firefox
        // reports lines where Chrome reports pixels. Wheel up (negative delta) zooms in.
        const fov = e.shiftKey && this.buttons.shiftWheel === 'fov';
        const action = e.shiftKey && !fov ? this.buttons.shiftWheel : this.buttons.wheel;
        // A browser can turn Shift+wheel into a horizontal scroll
        const notches = wheelNotches(e.shiftKey ? { deltaMode: e.deltaMode, deltaY: e.deltaY || e.deltaX } : e);
        // No notch (a horizontal swipe): no input, so a flight goes on
        if (!notches) return;
        if (action === 'step') {
            this._wheelStepEvent(e.clientX, e.clientY, notches);
            return;
        }
        this.dispatchEvent(START_EVENT);
        if (fov) {
            this.setFov(this.camera.fov * Math.pow(this.scaleFactor, notches));
        } else if (action === 'dolly') {
            this.zoomToward(this.groundPoint(e.clientX, e.clientY) || this.target.clone(), -notches * WHEEL_DOLLY);
            this._changed();
        } else {
            this.zoomAt(this.groundPoint(e.clientX, e.clientY), Math.pow(this.scaleFactor, -notches));
        }
        this.dispatchEvent(END_EVENT);
    }

    // One wheel step ('step'): every event within `throttleMs` of the last step is part of it
    _wheelStepEvent(clientX, clientY, notches) {
        const time = this.now();
        if (time - this._lastWheelStep < (this.wheelStep?.throttleMs ?? 0)) return;
        this._lastWheelStep = time;
        this.dispatchEvent(START_EVENT);
        // Wheel up (a negative delta) steps closer
        this.wheelStepAt(clientX, clientY, -Math.sign(notches));
        this.dispatchEvent(END_EVENT);
    }

    /**
     * One wheel step at a screen point: the camera and the target move together toward the surface
     * point under it (`pick`; the target when there is none) by `fraction` of its distance, at least
     * of `floor()`, away from it for `direction` -1 (never farther than maxDistance), eased. The
     * target is then on the middle of the view at the distance of that point. A step adds to the
     * one under way.
     * @param {number} direction - 1 closer, -1 away
     */
    wheelStepAt(clientX, clientY, direction) {
        const goal = this._goalState();
        const point = (this.pick && this.pick(clientX, clientY)) || goal.target.clone();
        const toPoint = point.clone().sub(goal.camera);
        const distance = toPoint.length();
        if (!(distance > 1e-9)) return;
        const { fraction = 0.2, floor } = this.wheelStep || {};
        let step = direction * fraction * Math.max(distance, floor ? floor() : 0);
        if (direction < 0 && Number.isFinite(this.maxDistance)) step = Math.max(step, -Math.max(this.maxDistance - distance, 0));
        if (!step) return;
        const dir = goal.target.clone().sub(goal.camera).normalize();
        goal.camera.addScaledVector(toPoint.normalize(), step);
        goal.target.copy(goal.camera).addScaledVector(dir, goal.camera.distanceTo(point));
        this._easeTo(goal.camera, goal.target);
    }

    // Where the camera and the target are going: the end of an eased move, else where they are (copies)
    _goalState() {
        const goal = this._goal;
        return goal
            ? { camera: goal.camera.clone(), target: goal.target.clone() }
            : { camera: this.camera.position.clone(), target: this.target.clone() };
    }

    // Moves the camera and the target there: eased when `easing` is set, else at once
    _easeTo(camera, target) {
        if (this.easing === null) {
            this.camera.position.copy(camera);
            this.target.copy(target);
            this._changed();
            return;
        }
        this._goal = { camera, target };
    }

    // An eased move ends where it was going
    _settle() {
        const goal = this._goal;
        if (!goal) return;
        this._goal = null;
        this.camera.position.copy(goal.camera);
        this.target.copy(goal.target);
        this._changed();
    }

    // ---- Moves ---------------------------------------------------------------------------

    // Two fingers: their middle orbits (the splat viewer) or pans; their twist turns the heading;
    // their pinch zooms, about the ground point grabbed at the start
    twoFingers() {
        if (this.panPlane === 'view') {
            this._twoFingersOnView();
            return;
        }
        const mid = this.midpoint();
        const dist = this.spread();
        const angle = this.twistAngle();
        const pivot = this.gesturePivot;
        if (this.buttons.twoFinger === 'orbit') {
            this.rotateAbout(pivot, -(mid.x - this.lastX) * ROTATE_SPEED, (mid.y - this.lastY) * ROTATE_SPEED);
            if (this.lastDist > 0 && dist > 0) this.zoomToward(pivot, dist / this.lastDist - 1);
        } else {
            this._slide(this.groundPoint(this.lastX, this.lastY), this.groundPoint(mid.x, mid.y));
            if (this.buttons.twist && pivot) {
                // The angle's turn, the shorter way: the fingers turn the ground with them
                const turn = Math.atan2(Math.sin(angle - this.lastAngle), Math.cos(angle - this.lastAngle));
                this.rotateAbout(pivot, turn, 0);
            }
            if (this.lastDist > 0 && dist > 0) this.zoomAt(pivot, dist / this.lastDist);
        }
        this.lastX = mid.x;
        this.lastY = mid.y;
        this.lastDist = dist;
        this.lastAngle = angle;
    }

    // Two or more fingers with `panPlane: 'view'`: the surface point grabbed between them stays
    // between them as they move, and two of them pinch the camera toward it or away
    _twoFingersOnView() {
        const mid = this.midpoint();
        this._slide(this.screenToPlane(this.lastX, this.lastY, this.plane), this.screenToPlane(mid.x, mid.y, this.plane));
        const dist = this.spread();
        if (this.pointers.size === 2 && this.lastDist > 0 && dist > 0) this.zoomAt(this.gesturePivot, dist / this.lastDist);
        this.lastX = mid.x;
        this.lastY = mid.y;
        this.lastDist = dist;
    }

    // Moves the camera and the target so that the point `from` (under the fingers before) is where
    // `to` was (under them now); nothing when either is missing
    _slide(from, to) {
        if (!from || !to) return;
        const moved = from.sub(to);
        this.camera.position.add(moved);
        this.target.add(moved);
    }

    // Keeps the ground point grabbed at the start under the pointer
    panTo(clientX, clientY) {
        const hit = this.screenToPlaneFromStart(clientX, clientY, this.plane);
        if (!hit || !this.gesturePivot || !this.camStart) return;
        const moved = this._v[1].subVectors(hit, this.gesturePivot);
        this.camera.position.copy(this.camStart).sub(moved);
        this.target.copy(this.targetStart).sub(moved);
    }

    /**
     * Turns the camera and the target about `pivot`: `yaw` radians about the scene up (the camera
     * toward the right of the screen), `pitch` radians about the view's horizontal (the camera
     * up). With a pole, a pitch past it is dropped (the turn is yaw only); with a range, the pitch
     * stops at its ends, and the target goes back on the ground.
     */
    rotateAbout(pivot, yaw, pitch) {
        if (!pivot) return;
        const { camera, target } = this;
        const up = this.up();
        const [v1, , v3, v4] = this._v;
        const [q1, q2, q3] = this._q;
        const side = this._side(this._v[1]);
        const pole = this.tiltRange.pole;
        const turn = pole === null ? this._clampPitch(pivot, side, pitch) : pitch;
        const q = q3.copy(q1.setFromAxisAngle(up, yaw)).multiply(q2.setFromAxisAngle(side, -turn));
        const offP = v3.subVectors(camera.position, pivot).applyQuaternion(q);
        const offT = v4.subVectors(target, pivot).applyQuaternion(q);
        const newFwd = v1.copy(offT).sub(offP);
        if (pole !== null && newFwd.lengthSq() > 1e-12 && Math.abs(newFwd.normalize().dot(up)) > pole) {
            // Too close to a pole: yaw only
            const qy = q1.setFromAxisAngle(up, yaw);
            offP.subVectors(camera.position, pivot).applyQuaternion(qy);
            offT.subVectors(target, pivot).applyQuaternion(qy);
        }
        camera.position.copy(pivot).add(offP);
        target.copy(pivot).add(offT);
        if (pole === null) this._groundTarget(pivot);
    }

    // Dollies camera and target toward a point; amount > 0 moves closer (the splat viewer's zoom)
    zoomToward(point, amount) {
        if (!point || !amount) return;
        const { camera, target } = this;
        const toPoint = this._v[0].subVectors(point, camera.position);
        const distToPoint = toPoint.length();
        if (distToPoint < 1e-6) return;
        const dir = toPoint.multiplyScalar(1 / distToPoint);
        const distToTarget = camera.position.distanceTo(target) || distToPoint;
        // A cursor near the horizon hits the ground very far away: bound the step by the target distance
        const ref = Math.min(distToPoint, distToTarget * FAR_ANCHOR);
        let step = Math.max(-ref * 0.4, Math.min(ref * 0.4, ref * amount));
        if (step > 0) step = Math.min(step, distToPoint * 0.9);
        camera.position.addScaledVector(dir, step);
        target.addScaledVector(dir, step);
    }

    // The marker follows the pivot at a constant ~8 px radius
    updateMarker() {
        if (this.gesture && this.gesturePivot) {
            this.marker.position.copy(this.gesturePivot);
            this.marker.visible = true;
        }
        if (!this.marker.visible) return;
        const camera = this.camera;
        const h = this.domElement.clientHeight || 1;
        const worldPerPixel = (2 * Math.tan((camera.fov * Math.PI) / 360) * camera.position.distanceTo(this.marker.position)) / h;
        this.marker.scale.setScalar(Math.max(worldPerPixel * 8, 1e-4));
    }

    // ---- Internals -----------------------------------------------------------------------

    // A move ends: in a geo scene the distance within its limits, the camera upright on the
    // target, the marker, a render
    _changed() {
        if (this.tiltRange.pole === null) this._clampDistance();
        this._orient();
        this.updateMarker();
        this.dispatchEvent(CHANGE_EVENT);
    }

    // The camera within minDistance and maxDistance of the target, along the line from the target
    // (the tilt and the heading kept): a turn about the point under the pointer and the target
    // sliding back onto the ground change the distance, whatever the input
    _clampDistance() {
        const { camera, target } = this;
        const offset = this._v[5].subVectors(camera.position, target);
        const d = offset.length();
        if (!(d > 1e-12)) return;
        const wanted = clamp(d, this.minDistance || 0, this.maxDistance || Infinity);
        if (wanted !== d) camera.position.copy(target).addScaledVector(offset, wanted / d);
    }

    _hideMarker() {
        if (!this.marker.visible) return;
        this.marker.visible = false;
        // A scene that renders on demand must render to hide it
        this.dispatchEvent(CHANGE_EVENT);
    }

    // The camera looks at the target with the scene up up: no roll. Straight down (only a pose
    // from outside), the top of the screen stays where it is.
    _orient() {
        const { camera, target } = this;
        const up = this.up();
        const fwd = this._v[5].subVectors(target, camera.position);
        if (fwd.lengthSq() < 1e-24) {
            camera.up.copy(up);
            return;
        }
        if (Math.abs(fwd.normalize().dot(up)) > 1 - 1e-12) {
            camera.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
            camera.lookAt(target);
        } else {
            camera.up.copy(up);
            camera.lookAt(target);
        }
        camera.up.copy(up);
        camera.updateMatrixWorld();
    }

    // The view's horizontal (unit): the camera's right, level
    _side(out) {
        const up = this.up();
        const fwd = this._v[5].subVectors(this.target, this.camera.position);
        out.crossVectors(fwd, up);
        if (out.lengthSq() < 1e-12 * Math.max(1, fwd.lengthSq())) out.set(1, 0, 0).applyQuaternion(this.camera.quaternion).projectOnPlane(up);
        if (out.lengthSq() < 1e-24) out.set(1, 0, 0);
        return out.normalize();
    }

    // How far out of the tilt range a pitch of the camera and the target about `side` through
    // `pivot` would take them, as `out` = [the view's depression, the camera's elevation above
    // the ground through the pivot, seen from it] (radians; 0 inside). The depression is
    // measured from the view's heading, so a view turned past straight down is out of range too.
    _overshoot(pivot, side, pitch, out) {
        const { camera, target } = this;
        const up = this.up();
        const { min, max } = this.tiltRange;
        const q = this._q[0].setFromAxisAngle(side, -pitch);
        const cam = this._v[2].subVectors(camera.position, pivot).applyQuaternion(q);
        const fwd = this._v[3].subVectors(target, pivot).applyQuaternion(q).sub(cam);
        const ahead = this._v[4].crossVectors(up, side);
        const over = x => Math.max(0, min - x) + Math.max(0, x - max);
        out[0] = fwd.lengthSq() > 1e-24 ? over(Math.atan2(-fwd.dot(up), fwd.dot(ahead))) : 0;
        const d = cam.length();
        out[1] = d > 1e-12 ? over(Math.asin(clamp(cam.dot(up) / d, -1, 1))) : 0;
        return out;
    }

    // The part of `pitch` that keeps the tilt in range (or, out of it, takes it no farther out).
    // Each limit on its own: the distance clamp can leave the camera's elevation above a pivot
    // out of range, and a pitch that brings it back must not take the view out instead.
    _clampPitch(pivot, side, pitch) {
        if (!pitch) return 0;
        const start = this._overshoot(pivot, side, 0, [0, 0]).map(x => x + 1e-12);
        const at = [0, 0];
        const fits = p => {
            this._overshoot(pivot, side, p, at);
            return at[0] <= start[0] && at[1] <= start[1];
        };
        if (fits(pitch)) return pitch;
        let lo = 0, hi = 1;
        for (let i = 0; i < 40; i++) {
            const mid = (lo + hi) / 2;
            if (fits(mid * pitch)) lo = mid;
            else hi = mid;
        }
        return lo * pitch;
    }

    // The target slides along the view's centre ray onto the ground through `ground` (the view
    // is the same): a turn about an off-centre pivot or a zoom at the horizon lifts it off
    _groundTarget(ground) {
        const { camera, target } = this;
        const up = this.up();
        const dir = this._v[4].subVectors(target, camera.position);
        const along = dir.dot(up);
        if (Math.abs(along) < 1e-12) return;
        const t = (ground.clone().sub(camera.position).dot(up)) / along;
        if (t > 0) target.copy(camera.position).addScaledVector(dir, t);
    }
}

/** North on the ground of a point whose vertical is `up`: Z (the globe) or Y (a Z-up flat scene) along it. */
export function northOf(THREE, up) {
    const north = new THREE.Vector3(0, 0, 1).projectOnPlane(up);
    if (north.lengthSq() < 1e-6) north.set(0, 1, 0).projectOnPlane(up);
    return north.normalize();
}
