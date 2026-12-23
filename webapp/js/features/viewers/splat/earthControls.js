/**
 * Orbit navigation of the splat viewer (the preference value 'earth'), as photogrammetry viewers
 * navigate a splat:
 *  - a left-drag or one finger orbits about the point at the middle of the view, on the splats
 *    there, by a share of the canvas size;
 *  - a right-drag or a Ctrl+left-drag grabs the splat point under the pointer and pans: that point
 *    stays under the pointer, whatever its depth; Shift+left-drag pans on the level plane through it.
 *    The user may have the two buttons the other way round (setLeftDrag);
 *  - the wheel steps toward the splat point under the pointer, eased, one step per notch;
 *  - a double-click glides to the point clicked;
 *  - two fingers pan with the point between them and pinch toward it; a middle-drag zooms toward
 *    the point pressed.
 * A marker shows the point turned about or grabbed.
 *
 * The shared constrained orbit of the 3D viewers with the splat viewer's options. It moves the
 * camera position and the OrbitControls target (shared with it); the orientation stays the rig's,
 * which looks at that target every frame (syncYawPitch).
 */
import { ConstrainedOrbit } from '@/features/viewers/unified/constrainedOrbit';

// Pitch stops ~5° from straight up/down so the view cannot flip over
const POLE = 0.996;
// A drag across the whole canvas turns 0.8 of a full turn: about 0.18° a pixel on a 1600 px canvas
const TURN_PER_CANVAS = 2 * Math.PI * 0.8;
// The wheel takes the camera no farther than three times the radius of the scene from a point
const MAX_DISTANCE_RADII = 3;
// A wheel step close to a point still moves this share of the scene's diagonal, so the camera goes
// through it instead of slowing down for ever
const WHEEL_FLOOR = 0.005;

/** The constrained orbit's options of the splat viewer's orbit mode (without the hooks). */
export const SPLAT_EARTH = Object.freeze({
    tilt: Object.freeze({ pole: POLE }),
    buttons: Object.freeze({
        left: 'orbit', ctrlLeft: 'pan', shiftLeft: 'groundPan', middle: 'zoom', right: 'pan', touch: 'orbit',
        twoFinger: 'pan', twist: false, wheel: 'step', shiftWheel: 'step'
    }),
    pivot: 'centre',
    panPlane: 'view',
    rotatePerCanvas: TURN_PER_CANVAS,
    // A fifth of the distance a step, one step per 30 ms of wheel events (a trackpad sends dozens)
    wheelStep: Object.freeze({ fraction: 0.2, throttleMs: 30 }),
    // An eased move closes 1 - 0.98^ms of the way a frame: ~29 % at 60 fps, done in ~150 ms
    easing: 0.98,
    doubleClickFocus: true
});

export class EarthControls {
    /**
     * @param {import('./cameraRig').CameraRig} rig
     * @param {any} canvas  the renderer's canvas
     * @param {any} scene   gets the pivot marker
     * @param {object} hooks
     * @param {() => boolean} hooks.enabled
     * @param {() => void} hooks.onInteract
     * @param {(clientX: number, clientY: number) => any} [hooks.pick]  the splat point under a screen point (a vector), or null
     */
    constructor(rig, canvas, scene, { enabled, onInteract, pick }) {
        this.rig = rig;
        this.orbit = new ConstrainedOrbit({ THREE: rig.THREE }, rig.camera, canvas, scene, {
            ...SPLAT_EARTH,
            wheelStep: { ...SPLAT_EARTH.wheelStep, floor: () => rig.boundsDiagonal * WHEEL_FLOOR },
            getUp: () => rig.sceneUp,
            target: rig.controls.target,
            canNavigate: enabled,
            pick: pick || null,
            // The viewer registers the listeners (attach)
            listen: false
        });
        // lifetime: owner (the orbit goes with these controls). A press, a wheel step or a double-click takes over
        this.orbit.addEventListener('start', () => onInteract());
    }

    /** What the mouse drags do (a value of PREF.VIEWER_LEFT_DRAG). @param {string} leftDrag */
    setLeftDrag(leftDrag) { this.orbit.setLeftDrag(leftDrag); }

    /** The marker of the pivot. */
    get marker() { return this.orbit.marker; }

    /** The point the gesture turns about or grabbed (null before a gesture). */
    get pivot() { return this.orbit.gesturePivot; }

    /** Registers the canvas listeners through `listen(target, type, fn, options)`. */
    attach(listen) {
        this.orbit.attach(listen);
    }

    /**
     * The scene was framed: the farthest the wheel takes the camera from a point follows its size
     * (`diagonal`, the diagonal of the box it was framed on), and a move under way stops.
     * @param {number} diagonal
     */
    fit(diagonal) {
        this.orbit.maxDistance = MAX_DISTANCE_RADII * diagonal / 2;
        this.orbit.stopAnimation();
    }

    /** One frame of an eased move (a wheel step, a double-click); whether the camera moved. */
    animate(dt) {
        return this.orbit.animate(dt);
    }

    /** Stops a move under way where it is (a presentation takes the camera). */
    stopAnimation() {
        this.orbit.stopAnimation();
    }

    /** Leaves orbit mode: no gesture, no marker, no move under way. */
    reset() {
        this.orbit.stopAnimation();
        this.orbit.reset();
    }

    dispose() {
        this.orbit.dispose();
    }

    // The marker follows the pivot at a constant ~8 px radius
    updateMarker() {
        this.orbit.updateMarker();
    }
}
