import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { EarthControls, SPLAT_EARTH } from './earthControls';

const W = 800;
const H = 600;
const UP = new THREE.Vector3(0, 0, 1);

/**
 * Z-up scene, the camera 10 up and 10 back looking at the origin (the target), a canvas of
 * width x height. The splats are a roof: the level plane z = `roof` (3 by default, above the plane
 * of the target, which is what the navigation used to grab), with nothing right of `missRightOf`
 * px (sky).
 */
function makeEarth({ enabled = true, roof = 3, missRightOf = Infinity, width = W, height = H, camera: at = [0, -10, 10] } = {}) {
    const camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 1000);
    camera.up.copy(UP);
    camera.position.set(...at);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const rig = { THREE, camera, controls: { target: new THREE.Vector3(0, 0, 0) }, sceneUp: UP.clone(), boundsDiagonal: 20 };
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width, height });
    canvas.setPointerCapture = vi.fn();
    canvas.releasePointerCapture = vi.fn();
    const scene = new THREE.Scene();
    const onInteract = vi.fn();
    const roofPlane = new THREE.Plane(UP.clone(), -roof);
    const raycaster = new THREE.Raycaster();
    const pick = vi.fn((x, y) => {
        if (x > missRightOf) return null;
        camera.updateMatrixWorld();
        raycaster.setFromCamera(new THREE.Vector2((x / width) * 2 - 1, -(y / height) * 2 + 1), camera);
        const hit = raycaster.ray.intersectPlane(roofPlane, new THREE.Vector3());
        return hit && hit.distanceTo(camera.position) < 1000 ? hit : null;
    });
    let time = 0;
    const earth = new EarthControls(rig, canvas, scene, { enabled: () => enabled, onInteract, pick });
    earth.orbit.now = () => time;
    earth.attach((target, type, fn, options) => target.addEventListener(type, fn, options));
    const tick = ms => { time += ms; };
    return { earth, rig, camera, canvas, onInteract, pick, tick };
}

/** Where a world point is drawn on the canvas, in px. */
function screenOf(camera, point, width = W, height = H) {
    camera.updateMatrixWorld();
    const v = point.clone().project(camera);
    return { x: ((v.x + 1) / 2) * width, y: ((1 - v.y) / 2) * height };
}
const pxApart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function pointer(type, x, y, { button = 0, pointerType = 'mouse', pointerId = 1, shiftKey = false, ctrlKey = false } = {}) {
    return new PointerEvent(type, {
        clientX: x, clientY: y, button, buttons: 1 << button, pointerId, pointerType, shiftKey, ctrlKey,
        isPrimary: pointerId === 1, bubbles: true, cancelable: true
    });
}

/** A drag from (x, y) by (dx, dy) in `steps` moves. */
function drag(canvas, x, y, dx, dy, options = {}, { steps = 20 } = {}) {
    canvas.dispatchEvent(pointer('pointerdown', x, y, options));
    for (let i = 1; i <= steps; i++) canvas.dispatchEvent(pointer('pointermove', x + (dx * i) / steps, y + (dy * i) / steps, options));
    canvas.dispatchEvent(pointer('pointerup', x + dx, y + dy, options));
}

function wheel(canvas, fields) {
    const e = Object.assign(new Event('wheel', { bubbles: true, cancelable: true }), { deltaMode: 0, clientX: W / 2, clientY: H / 2, ...fields });
    canvas.dispatchEvent(e);
    return e;
}

const dblclick = (canvas, x, y) => canvas.dispatchEvent(new MouseEvent('dblclick', { clientX: x, clientY: y, bubbles: true }));

/** Frames of 1/60 s until an eased move is over. */
function settle(earth) {
    for (let i = 0; i < 600 && earth.animate(1 / 60); i++) { /* easing */ }
}

const flat = v => new THREE.Vector3(v.x, v.y, 0);
const headingTurn = (before, after) => flat(before).angleTo(flat(after)) * 180 / Math.PI;
// The pitch of the view above the scene's horizon, in degrees
const pitch = (camera, target) => Math.asin(target.clone().sub(camera.position).normalize().dot(UP)) * 180 / Math.PI;

describe('right-drag: the splat point grabbed stays under the pointer', () => {
    it('holds a roof point under the pointer through the whole drag, the view direction kept', () => {
        const { camera, rig, canvas, pick } = makeEarth();
        const dir = rig.controls.target.clone().sub(camera.position).normalize();
        const grabbed = pick(300, 250).clone();
        canvas.dispatchEvent(pointer('pointerdown', 300, 250, { button: 2 }));
        for (let i = 1; i <= 20; i++) {
            const at = { x: 300 + (150 * i) / 20, y: 250 + (80 * i) / 20 };
            canvas.dispatchEvent(pointer('pointermove', at.x, at.y, { button: 2 }));
            // The roof is 3 above the plane the navigation used to grab: that point slid off the pointer
            expect(pxApart(screenOf(camera, grabbed), at)).toBeLessThan(0.5);
        }
        canvas.dispatchEvent(pointer('pointerup', 450, 330, { button: 2 }));
        expect(rig.controls.target.clone().sub(camera.position).normalize().distanceTo(dir)).toBeLessThan(1e-9);
    });

    it('turns about the depth it grabbed afterwards: the target is on the middle of the view at that depth', () => {
        const { camera, rig, canvas, pick } = makeEarth();
        const grabbed = pick(300, 250).clone();
        drag(canvas, 300, 250, 150, 80, { button: 2 });
        const dir = rig.controls.target.clone().sub(camera.position).normalize();
        const depth = grabbed.clone().sub(camera.position).dot(dir);
        expect(camera.position.distanceTo(rig.controls.target)).toBeCloseTo(depth, 6);
    });

    it('grabs the sky at the depth of the target, so a drag near the horizon moves the camera by its pixels, not across the scene', () => {
        // Low over the ground, looking at the target 10 away just under the horizon; the press finds no splat
        const { camera, canvas } = makeEarth({ missRightOf: -1, camera: [0, -10, 0.1] });
        const start = camera.position.clone();
        drag(canvas, 400, 297, 0, -4, { button: 2 });
        // 4 px of a 60° view 600 px high at the target's distance (10): 0.077. The ground under the
        // pointer was 21 to 57 away, and the camera moved by tens
        expect(camera.position.distanceTo(start)).toBeCloseTo(4 * 2 * 10 * Math.tan(Math.PI / 6) / 600, 2);
    });

    it('pans on the level plane through the point grabbed with Shift + left drag: the camera keeps its height', () => {
        const { camera, canvas, pick } = makeEarth();
        const grabbed = pick(350, 330).clone();
        const height = camera.position.z;
        drag(canvas, 350, 330, 120, -60, { shiftKey: true });
        expect(camera.position.z).toBeCloseTo(height, 9);
        expect(pxApart(screenOf(camera, grabbed), { x: 470, y: 270 })).toBeLessThan(0.5);
    });
});

describe('a level pan seen at the horizon', () => {
    it('keeps the target where it was when the middle of the view meets the level plane far past it', () => {
        // Looking along the ground from 0.1 above the target: the level plane through a point grabbed
        // 0.5 below the target meets the middle of the view 60 away
        const { camera, canvas, rig } = makeEarth({ roof: -0.5, camera: [0, -10, 0.1] });
        const distance = camera.position.distanceTo(rig.controls.target);
        drag(canvas, 400, 340, 30, 0, { shiftKey: true });
        expect(camera.position.distanceTo(rig.controls.target)).toBeLessThanOrEqual(3 * distance);
    });
});

describe('left-drag: the orbit turns about the splat point at the middle of the view', () => {
    it('keeps that point in the middle and at its distance, wherever the drag starts', () => {
        for (const [x, y] of [[400, 300], [150, 480], [690, 90]]) {
            const { camera, canvas, pick, rig } = makeEarth();
            const centre = pick(W / 2, H / 2).clone();
            const distance = camera.position.distanceTo(centre);
            drag(canvas, x, y, 120, 50);
            // Turned about the roof point in the middle, not about the ground under the pointer
            expect(pxApart(screenOf(camera, centre), { x: W / 2, y: H / 2 })).toBeLessThan(0.5);
            expect(camera.position.distanceTo(centre)).toBeCloseTo(distance, 6);
            expect(rig.controls.target.distanceTo(centre)).toBeLessThan(1e-6);
        }
    });

    it('turns about the target where no splat is in the middle of the view', () => {
        const { camera, canvas, rig } = makeEarth({ missRightOf: -1 });
        const target = rig.controls.target.clone();
        const distance = camera.position.distanceTo(target);
        drag(canvas, 200, 200, 80, 0);
        expect(rig.controls.target.distanceTo(target)).toBeLessThan(1e-9);
        expect(camera.position.distanceTo(target)).toBeCloseTo(distance, 9);
    });

    it('turns by a share of the canvas: 0.8 of a turn across its width or its height', () => {
        const turned = (width, dx, dy) => {
            const { camera, canvas, rig } = makeEarth({ width, missRightOf: -1 });
            const before = camera.position.clone().sub(rig.controls.target);
            const pitchBefore = pitch(camera, rig.controls.target);
            drag(canvas, width / 2, H / 2, dx, dy);
            return { heading: headingTurn(before, camera.position.clone().sub(rig.controls.target)), pitch: pitch(camera, rig.controls.target) - pitchBefore };
        };
        // 100 px of an 800 px canvas: 36°; of a 1600 px canvas: 18° (the old fixed rate turned 28.6° on both)
        expect(turned(800, 100, 0).heading).toBeCloseTo(36, 6);
        expect(turned(1600, 100, 0).heading).toBeCloseTo(18, 6);
        // 30 px of a 600 px canvas: 14.4° of pitch, the view farther down for a drag down
        expect(turned(800, 0, 30).pitch).toBeCloseTo(-14.4, 6);
    });

    // What each drag does, with the left button as the user prefers it: one finger orbits either way
    it.each([
        ['rotate', { left: 'orbit', ctrlLeft: 'pan', right: 'pan', finger: 'orbit' }],
        ['pan', { left: 'pan', ctrlLeft: 'orbit', right: 'orbit', finger: 'orbit' }]
    ])('left drag set to "%s"', (leftDrag, expected) => {
        const inputs = { left: {}, ctrlLeft: { ctrlKey: true }, right: { button: 2 }, finger: { pointerType: 'touch' } };
        const done = Object.fromEntries(Object.entries(inputs).map(([name, options]) => {
            const { earth, camera, rig, canvas } = makeEarth();
            earth.setLeftDrag(leftDrag);
            const direction = () => rig.controls.target.clone().sub(camera.position).normalize();
            const before = direction();
            drag(canvas, 300, 300, 100, 0, options);
            return [name, direction().distanceTo(before) < 1e-9 ? 'pan' : 'orbit'];
        }));
        expect(done).toEqual(expected);
    });

    it('stops short of the pole, and can still look up from below the ground', () => {
        const { earth, camera, rig, canvas } = makeEarth({ missRightOf: -1 });
        expect(earth.orbit.tiltRange.pole).toBe(SPLAT_EARTH.tilt.pole);
        expect(pitch(camera, rig.controls.target)).toBeCloseTo(-45, 9);
        drag(canvas, 400, 300, 0, 300);
        expect(Math.abs(Math.sin(pitch(camera, rig.controls.target) * Math.PI / 180))).toBeLessThanOrEqual(SPLAT_EARTH.tilt.pole);
        const below = makeEarth({ missRightOf: -1 });
        drag(below.canvas, 400, 300, 0, -260);
        expect(pitch(below.camera, below.rig.controls.target)).toBeGreaterThan(60);
        expect(below.camera.position.z).toBeLessThan(0);
    });
});

describe('the wheel: eased steps toward the splat point under the pointer', () => {
    it('moves a fifth of the way to that point a notch, the point staying under the pointer', () => {
        const { earth, camera, canvas, pick } = makeEarth();
        const point = pick(560, 210).clone();
        const before = camera.position.distanceTo(point);
        wheel(canvas, { deltaY: -100, clientX: 560, clientY: 210 });
        settle(earth);
        expect(camera.position.distanceTo(point)).toBeCloseTo(before * 0.8, 6);
        expect(pxApart(screenOf(camera, point), { x: 560, y: 210 })).toBeLessThan(0.5);
    });

    it('takes every wheel event within 30 ms as one step: a trackpad zooms like a notch', () => {
        const { earth, camera, canvas, pick, tick } = makeEarth();
        const point = pick(400, 300).clone();
        const before = camera.position.distanceTo(point);
        for (let i = 0; i < 6; i++) { wheel(canvas, { deltaY: -4 }); tick(5); }
        settle(earth);
        expect(camera.position.distanceTo(point)).toBeCloseTo(before * 0.8, 6);
        tick(30);
        wheel(canvas, { deltaY: -4 });
        settle(earth);
        expect(camera.position.distanceTo(point)).toBeCloseTo(before * 0.64, 6);
    });

    it('eases: 1 - 0.98^ms of the way a frame, and a press ends the move where it was going', () => {
        const { earth, camera, canvas, pick } = makeEarth();
        const point = pick(400, 300).clone();
        const before = camera.position.distanceTo(point);
        wheel(canvas, { deltaY: -100 });
        expect(camera.position.distanceTo(point)).toBeCloseTo(before, 9);
        earth.animate(1 / 60);
        const share = (before - camera.position.distanceTo(point)) / (before * 0.2);
        expect(share).toBeCloseTo(1 - Math.pow(0.98, 1000 / 60), 6);
        canvas.dispatchEvent(pointer('pointerdown', 400, 300, { button: 2 }));
        expect(camera.position.distanceTo(point)).toBeCloseTo(before * 0.8, 6);
        expect(earth.animate(1 / 60)).toBe(false);
    });

    it('steps with Shift as without, also when the browser turns Shift+wheel into a horizontal scroll', () => {
        for (const fields of [{ deltaY: -100, shiftKey: true }, { deltaY: 0, deltaX: -100, shiftKey: true }]) {
            const { earth, camera, canvas, pick } = makeEarth();
            const point = pick(400, 300).clone();
            const before = camera.position.distanceTo(point);
            wheel(canvas, fields);
            settle(earth);
            expect(camera.position.distanceTo(point)).toBeCloseTo(before * 0.8, 6);
        }
    });

    it('steps toward the target where no splat is under the pointer, and away for a wheel down', () => {
        const { earth, camera, canvas, rig } = makeEarth({ missRightOf: -1 });
        const target = rig.controls.target.clone();
        const before = camera.position.distanceTo(target);
        wheel(canvas, { deltaY: -100, clientX: 700, clientY: 100 });
        settle(earth);
        expect(camera.position.distanceTo(target)).toBeCloseTo(before * 0.8, 6);
        const zoomOut = makeEarth({ missRightOf: -1 });
        wheel(zoomOut.canvas, { deltaY: 100 });
        settle(zoomOut.earth);
        expect(zoomOut.camera.position.distanceTo(target)).toBeCloseTo(before * 1.2, 6);
    });

    it('never takes the camera farther than three radii of the scene from the point', () => {
        const { earth, camera, canvas, pick, tick } = makeEarth();
        earth.fit(20);
        const point = pick(400, 300).clone();
        for (let i = 0; i < 40; i++) { wheel(canvas, { deltaY: 100 }); tick(40); settle(earth); }
        expect(camera.position.distanceTo(point)).toBeLessThanOrEqual(30 + 1e-6);
        expect(camera.position.distanceTo(point)).toBeGreaterThan(29);
    });

    it('goes through a point instead of slowing down for ever close to it', () => {
        const { earth, camera, canvas, pick, tick } = makeEarth();
        const point = pick(400, 300).clone();
        for (let i = 0; i < 200; i++) { wheel(canvas, { deltaY: -100 }); tick(40); settle(earth); }
        // Past the roof point it looked at: the camera is under the roof
        expect(camera.position.z).toBeLessThan(point.z);
    });
});

describe('double-click, two fingers, the middle button', () => {
    it('glides to a point double-clicked: it comes to the middle of the view, a fifth closer', () => {
        const { earth, camera, canvas, pick, rig } = makeEarth();
        const point = pick(600, 200).clone();
        const before = camera.position.distanceTo(point);
        dblclick(canvas, 600, 200);
        settle(earth);
        expect(pxApart(screenOf(camera, point), { x: W / 2, y: H / 2 })).toBeLessThan(0.5);
        expect(camera.position.distanceTo(point)).toBeCloseTo(before * 0.8, 6);
        expect(rig.controls.target.distanceTo(point)).toBeLessThan(1e-6);
    });

    it('does nothing on a double-click where no splat is', () => {
        const { earth, camera, canvas } = makeEarth({ missRightOf: -1 });
        const start = camera.position.clone();
        dblclick(canvas, 600, 200);
        settle(earth);
        expect(camera.position.equals(start)).toBe(true);
    });

    it('pans with the point between two fingers and pinches toward it', () => {
        const { camera, canvas, pick, rig } = makeEarth();
        const grabbed = pick(400, 300).clone();
        // How deep in the view the point is (the pan moves the camera across the view, not along it)
        const depth = () => grabbed.clone().sub(camera.position).dot(rig.controls.target.clone().sub(camera.position).normalize());
        const before = depth();
        const touch = { pointerType: 'touch' };
        canvas.dispatchEvent(pointer('pointerdown', 350, 300, { ...touch, pointerId: 1 }));
        canvas.dispatchEvent(pointer('pointerdown', 450, 300, { ...touch, pointerId: 2 }));
        // The middle moves by (60, 30) and the fingers spread to twice as far apart
        for (let i = 1; i <= 10; i++) {
            canvas.dispatchEvent(pointer('pointermove', 350 + i, 300 + 3 * i, { ...touch, pointerId: 1 }));
            canvas.dispatchEvent(pointer('pointermove', 450 + 11 * i, 300 + 3 * i, { ...touch, pointerId: 2 }));
        }
        expect(pxApart(screenOf(camera, grabbed), { x: 460, y: 330 })).toBeLessThan(0.5);
        expect(depth()).toBeCloseTo(before / 2, 6);
    });

    it('zooms toward the point pressed on a middle-drag down', () => {
        const { camera, canvas, pick } = makeEarth();
        const point = pick(300, 400).clone();
        const before = camera.position.distanceTo(point);
        drag(canvas, 300, 400, 0, 20, { button: 1 }, { steps: 1 });
        expect(camera.position.distanceTo(point)).toBeCloseTo(before * 0.9, 6);
        expect(pxApart(screenOf(camera, point), { x: 300, y: 400 })).toBeLessThan(0.5);
    });
});

describe('the viewer around it', () => {
    it('tells the viewer that the user took over on a press, a wheel step and a double-click', () => {
        const { canvas, onInteract, tick } = makeEarth();
        drag(canvas, 400, 300, 10, 0, { button: 2 });
        wheel(canvas, { deltaY: -100 });
        tick(100);
        dblclick(canvas, 400, 300);
        expect(onInteract).toHaveBeenCalledTimes(3);
    });

    it('is left alone when orbit mode is off', () => {
        const { earth, camera, canvas, onInteract } = makeEarth({ enabled: false });
        const start = camera.position.clone();
        drag(canvas, 400, 300, 100, 50, { button: 2 });
        drag(canvas, 400, 300, 100, 50);
        const e = wheel(canvas, { deltaY: -100 });
        dblclick(canvas, 600, 200);
        settle(earth);
        expect(camera.position.equals(start)).toBe(true);
        expect(e.defaultPrevented).toBe(false);
        expect(onInteract).not.toHaveBeenCalled();
    });

    it('stops a move under way on a new framing and on reset', () => {
        const { earth, camera, canvas } = makeEarth();
        wheel(canvas, { deltaY: -100 });
        earth.animate(1 / 60);
        const at = camera.position.clone();
        earth.fit(20);
        expect(earth.animate(1 / 60)).toBe(false);
        expect(camera.position.equals(at)).toBe(true);
        wheel(canvas, { deltaY: -100, clientX: 300 });
        earth.reset();
        expect(earth.animate(1 / 60)).toBe(false);
    });

    it('shares the target of OrbitControls', () => {
        const { earth, rig } = makeEarth();
        expect(earth.orbit.target).toBe(rig.controls.target);
    });
});
