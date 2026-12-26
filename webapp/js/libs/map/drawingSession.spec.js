/**
 * The drawing session of the 2D map tools: Esc abandons the shape, Enter, a double click and
 * a right click finish it, a right-drag does not, Space adds the point of the crosshair, and the tool lock
 * is taken once and given back once. It runs on a real OpenLayers map.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import OlMap from 'ol/Map';
import View from 'ol/View';
import Draw from 'ol/interaction/Draw';
import DragPan from 'ol/interaction/DragPan';
import { Vector as VectorSource } from 'ol/source';
import { createToolLock, startDrawingSession, endSessionOf, drawingOwnsContextMenu, hasDrawingSession } from './drawingSession';

let map;
let target;
let source;
let toolbar;
let session;

beforeEach(() => {
    target = document.createElement('div');
    document.body.appendChild(target);
    map = new OlMap({ target, view: new View({ center: [1000, 2000], zoom: 3 }) });
    source = new VectorSource();
    toolbar = { setToolsDisabled: vi.fn() };
});
afterEach(() => {
    session?.end();
    session = null;
    map.setTarget(undefined);
    target.remove();
});

const start = (options = {}) => {
    session = startDrawingSession({ map, type: 'LineString', source, toolbar, ...options });
    return session;
};
const drawOf = () => map.getInteractions().getArray().find(i => i instanceof Draw);
const key = (k, on = document.body, init = {}) => on.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
const pointer = (type, x, y, button = 2) => map.getViewport().dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button, bubbles: true, cancelable: true }));
const rightClick = (x = 50, y = 50, upX = x, upY = y) => { pointer('pointerdown', x, y); pointer('pointerup', upX, upY); };
// The user's two first points of a line, from the keyboard (the same code path as the points of a click)
const addPoint = (x, y) => session.draw.appendCoordinates([[x, y]]);
const geometries = () => source.getFeatures().map(f => f.getGeometry().getCoordinates());

describe('the session', () => {
    it('adds the Draw interaction, locks the toolbar once, and takes both away at the end', () => {
        start();
        expect(drawOf()).toBe(session.draw);
        expect(toolbar.setToolsDisabled).toHaveBeenCalledTimes(1);
        expect(toolbar.setToolsDisabled).toHaveBeenLastCalledWith(true);
        const onEnd = vi.fn();
        session.options.onEnd = onEnd;
        session.end();
        session.end();
        expect(drawOf()).toBeUndefined();
        expect(toolbar.setToolsDisabled).toHaveBeenCalledTimes(2);
        expect(toolbar.setToolsDisabled).toHaveBeenLastCalledWith(false);
        expect(onEnd).toHaveBeenCalledTimes(1);
        expect(onEnd).toHaveBeenCalledWith('abort');
    });

    it('shows the crosshair at the centre of the map while it runs, and makes the map reachable with Tab', () => {
        start();
        expect(map.getViewport().querySelector('.map-crosshair')).not.toBeNull();
        expect(map.getViewport().getAttribute('tabindex')).toBe('0');
        session.end();
        expect(map.getViewport().querySelector('.map-crosshair')).toBeNull();
        expect(map.getViewport().hasAttribute('tabindex')).toBe(false);
    });

    it('says how to finish and cancel (one hint text)', () => {
        start();
        expect(session.hint).toBe('Click the points of the line. Double-click, right-click or Enter finishes; Esc cancels. Space adds the point at the crosshair.');
    });
});

describe('the tool lock', () => {
    it('is held once and released once however it is asked', () => {
        const t = { setToolsDisabled: vi.fn() };
        const lock = createToolLock(() => t);
        lock.hold();
        lock.hold();
        expect(t.setToolsDisabled).toHaveBeenCalledTimes(1);
        lock.release();
        lock.release();
        expect(t.setToolsDisabled.mock.calls).toEqual([[true], [false]]);
    });

    it('does nothing without a toolbar', () => {
        const lock = createToolLock(null);
        lock.hold();
        expect(lock.held).toBe(false);
        expect(() => lock.release()).not.toThrow();
    });
});

describe('Esc (abandon)', () => {
    it('drops the half-drawn line: the source has no new feature, and the session ends', () => {
        start();
        addPoint(10, 10);
        addPoint(20, 20);
        expect(session.drawing).toBe(true);
        key('Escape');
        expect(source.getFeatures()).toHaveLength(0);
        expect(session.active).toBe(false);
        expect(drawOf()).toBeUndefined();
        expect(toolbar.setToolsDisabled).toHaveBeenLastCalledWith(false);
    });

    it('works with the focus anywhere, also in a field', () => {
        start();
        const input = document.body.appendChild(document.createElement('input'));
        key('Escape', input);
        expect(session.active).toBe(false);
        input.remove();
    });

    it('abortDrawing() drops the shape and leaves the session armed', () => {
        start();
        addPoint(10, 10);
        addPoint(20, 20);
        session.abortDrawing();
        expect(session.drawing).toBe(false);
        expect(session.active).toBe(true);
        expect(source.getFeatures()).toHaveLength(0);
    });
});

describe('finishing', () => {
    it('Enter finishes the line with the points placed: one feature, no point that followed the pointer', () => {
        start();
        addPoint(10, 10);
        addPoint(20, 20);
        addPoint(30, 25);
        key('Enter');
        expect(geometries()).toEqual([[[10, 10], [20, 20], [30, 25]]]);
        expect(session.drawing).toBe(false);
        expect(session.active).toBe(true);
    });

    it('a right click (a release within 4 px of the press) finishes the line', () => {
        start();
        addPoint(10, 10);
        addPoint(20, 20);
        rightClick(50, 50, 52, 53);
        expect(geometries()).toEqual([[[10, 10], [20, 20]]]);
    });

    it('a right-drag of 20 px does not finish it', () => {
        start();
        addPoint(10, 10);
        addPoint(20, 20);
        rightClick(50, 50, 70, 50);
        expect(source.getFeatures()).toHaveLength(0);
        expect(session.drawing).toBe(true);
    });

    it('a left click does not finish it', () => {
        start();
        addPoint(10, 10);
        addPoint(20, 20);
        pointer('pointerdown', 50, 50, 0);
        pointer('pointerup', 50, 50, 0);
        expect(source.getFeatures()).toHaveLength(0);
    });

    it('a double click finishes the line that is still open', () => {
        start();
        addPoint(10, 10);
        addPoint(20, 20);
        // Its two presses of the main button, in one place
        pointer('pointerdown', 30, 30, 0);
        pointer('pointerdown', 32, 31, 0);
        map.dispatchEvent({ type: 'dblclick', map, coordinate: [0, 0], pixel: [0, 0] });
        expect(geometries()).toEqual([[[10, 10], [20, 20]]]);
    });

    it('a dblclick of OpenLayers whose two presses were apart is not a double click: the line stays open', () => {
        start();
        addPoint(10, 10);
        addPoint(20, 20);
        pointer('pointerdown', 30, 30, 0);
        pointer('pointerdown', 30 + 13, 30, 0);
        map.dispatchEvent({ type: 'dblclick', map, coordinate: [0, 0], pixel: [0, 0] });
        expect(source.getFeatures()).toHaveLength(0);
        expect(session.drawing).toBe(true);
    });

    it('a line of one point is dropped, not kept: a feature that has no length', () => {
        start();
        addPoint(10, 10);
        key('Enter');
        expect(source.getFeatures()).toHaveLength(0);
        expect(session.drawing).toBe(false);
        start();
        addPoint(10, 10);
        rightClick();
        expect(source.getFeatures()).toHaveLength(0);
    });

    it('a polygon needs three points', () => {
        // The map has no size here: a pixel is a tenth of a map unit, as OpenLayers asks for it to snap to a vertex
        map.getPixelFromCoordinate = c => [c[0] / 10, c[1] / 10];
        start({ type: 'Polygon' });
        addPoint(0, 0);
        addPoint(1000, 0);
        key('Enter');
        expect(source.getFeatures()).toHaveLength(0);
        addPoint(0, 0);
        addPoint(1000, 0);
        addPoint(1000, 1000);
        key('Enter');
        expect(geometries()).toEqual([[[[0, 0], [1000, 0], [1000, 1000], [0, 0]]]]);
    });

    it('with once, the session ends after the shape', async () => {
        const onEnd = vi.fn();
        start({ once: true, onEnd });
        addPoint(10, 10);
        addPoint(20, 20);
        key('Enter');
        expect(onEnd).toHaveBeenCalledWith('finish');
        expect(session.active).toBe(false);
        expect(toolbar.setToolsDisabled).toHaveBeenLastCalledWith(false);
        await vi.waitFor(() => expect(drawOf()).toBeUndefined());
    });

    it('tells the owner when a shape ends, before the source has it', () => {
        const seen = [];
        start({ onDrawEnd: e => seen.push([e.feature.getGeometry().getCoordinates(), source.getFeatures().length]) });
        addPoint(10, 10);
        addPoint(20, 20);
        key('Enter');
        expect(seen).toEqual([[[[10, 10], [20, 20]], 0]]);
    });
});

describe('the keyboard crosshair', () => {
    it('Space adds the centre of the view as the next vertex', () => {
        start();
        key(' ');
        map.getView().setCenter([1500, 2500]);
        key(' ');
        key('Enter');
        expect(geometries()).toEqual([[[1000, 2000], [1500, 2500]]]);
    });

    it('Space on a Point tool places the centre as the point; Enter does too', () => {
        const points = [];
        start({ type: 'Point', source: undefined, onDrawEnd: e => points.push(e.feature.getGeometry().getCoordinates()) });
        key(' ');
        map.getView().setCenter([5, 6]);
        key('Enter');
        expect(points).toEqual([[1000, 2000], [5, 6]]);
    });

    it('Space and Enter on a box: the first corner, then the opposite one', () => {
        start({ type: 'Box' });
        key(' ');
        expect(session.drawing).toBe(true);
        map.getView().setCenter([1100, 2050]);
        key('Enter');
        expect(source.getFeatures()).toHaveLength(1);
        expect(source.getFeatures()[0].getGeometry().getExtent()).toEqual([1000, 2000, 1100, 2050]);
        expect(session.drawing).toBe(false);
    });

    // In the map too, where the panels are: the player of a video plays and pauses with them, its slider moves
    it.each(['button', 'input', 'video'])('leaves Space and Enter to the %s that has the focus', tag => {
        start();
        const control = target.appendChild(document.createElement(tag));
        for (const k of [' ', 'Enter']) {
            expect(key(k, control)).toBe(true);
            expect(session.drawing).toBe(false);
        }
    });

    it('takes the keys when the map has the focus', () => {
        start();
        key(' ', map.getViewport());
        expect(session.drawing).toBe(true);
    });

    it('does not take Space without the crosshair', () => {
        start({ crosshair: false });
        key(' ');
        expect(session.drawing).toBe(false);
        expect(map.getViewport().querySelector('.map-crosshair')).toBeNull();
    });
});

describe('the context menu', () => {
    it('is still kept from the page when the right click that ends a once session sends its contextmenu after the release', () => {
        start({ once: true });
        addPoint(10, 10);
        addPoint(20, 20);
        rightClick();
        expect(session.active).toBe(false);
        const late = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        map.getViewport().dispatchEvent(late);
        expect(late.defaultPrevented).toBe(true);
        // Only that one: the next menu is the page's
        const next = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        map.getViewport().dispatchEvent(next);
        expect(next.defaultPrevented).toBe(false);
    });

    it('belongs to the tool for the map owner while a session runs, and once after the right click that ended it', () => {
        expect(drawingOwnsContextMenu(map)).toBe(false);
        start({ once: true });
        expect(drawingOwnsContextMenu(map)).toBe(true);
        addPoint(10, 10);
        addPoint(20, 20);
        rightClick();
        expect(session.active).toBe(false);
        // The contextmenu that follows the release
        expect(drawingOwnsContextMenu(map)).toBe(true);
        // The next one is the page's
        expect(drawingOwnsContextMenu(map)).toBe(false);
    });

    it('is the page\'s again after a session that ended with Esc, and after the late menu waited too long', () => {
        start();
        session.end();
        expect(drawingOwnsContextMenu(map)).toBe(false);

        const now = vi.spyOn(performance, 'now');
        try {
            start({ once: true });
            addPoint(10, 10);
            addPoint(20, 20);
            now.mockReturnValue(1000);
            rightClick();
            expect(session.active).toBe(false);
            now.mockReturnValue(2000);
            expect(drawingOwnsContextMenu(map)).toBe(false);
        } finally {
            now.mockRestore();
        }
    });

    it('stays away from the map while the session runs and comes back after it', () => {
        start();
        const during = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        map.getViewport().dispatchEvent(during);
        expect(during.defaultPrevented).toBe(true);
        session.end();
        const after = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        map.getViewport().dispatchEvent(after);
        expect(after.defaultPrevented).toBe(false);
    });
});

/**
 * The same session on a map that is rendered (a size, a frame) and real pointer events, through OpenLayers' own
 * handling of the pointer: a view of 400 × 300 px at 1 map unit per pixel centred on [0, 0], so the pixel [x, y]
 * is the coordinate [x - 200, 150 - y].
 */
describe('on a rendered map, with the pointer', () => {
    beforeEach(() => {
        // OpenLayers tells a click from a double click with a timer of 250 ms
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        map.getView().setResolution(1);
        map.getView().setCenter([0, 0]);
        map.setSize([400, 300]);
        map.getViewport().getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON() {} });
        map.renderSync();
    });
    afterEach(() => vi.useRealTimers());

    const ptr = (type, x, y, button, buttons) => map.getViewport().dispatchEvent(new PointerEvent(type, {
        pointerId: 1, isPrimary: true, pointerType: 'mouse', button, buttons, clientX: x, clientY: y, bubbles: true, cancelable: true
    }));
    const leftClick = (x, y) => {
        ptr('pointermove', x, y, -1, 0);
        ptr('pointerdown', x, y, 0, 1);
        ptr('pointerup', x, y, 0, 0);
        vi.advanceTimersByTime(300);
    };
    // A click with no wait after it: the next one within 250 ms makes a dblclick of OpenLayers, wherever it is
    const quickClick = (x, y) => {
        ptr('pointermove', x, y, -1, 0);
        ptr('pointerdown', x, y, 0, 1);
        ptr('pointerup', x, y, 0, 0);
    };
    const rightPress = (x, y) => ptr('pointerdown', x, y, 2, 2);
    const rightRelease = (x, y) => ptr('pointerup', x, y, 2, 0);
    const realRightClick = (x, y) => { rightPress(x, y); rightRelease(x, y); vi.advanceTimersByTime(300); };
    const rightDrag = (x, y, ...moves) => {
        rightPress(x, y);
        moves.forEach(([mx, my]) => ptr('pointermove', mx, my, -1, 2));
        const [ux, uy] = moves.at(-1);
        rightRelease(ux, uy);
        vi.advanceTimersByTime(300);
    };

    it('clicks of the main button draw the line, and a right click finishes it and starts no other', () => {
        start();
        leftClick(100, 100);
        leftClick(200, 100);
        realRightClick(250, 150);
        expect(geometries()).toEqual([[[-100, 50], [0, 50]]]);
        // The right button did not start the next line where it was pressed
        expect(session.drawing).toBe(false);
        expect(session.sketch).toBeNull();
        expect(session.active).toBe(true);
    });

    it('keeps the first point clicked just after the tool\'s button (within 250 ms): the two clicks are no double click', () => {
        // The click on the button of the tool reaches the viewport too (the controls are in it), before the session
        quickClick(390, 10);
        start();
        quickClick(100, 100);
        vi.advanceTimersByTime(300);
        expect(session.drawing).toBe(true);
        leftClick(200, 100);
        realRightClick(250, 150);
        expect(geometries()).toEqual([[[-100, 50], [0, 50]]]);
    });

    it('two quick clicks in two places are two points, not a double click that ends the line', () => {
        start();
        quickClick(100, 100);
        quickClick(200, 100);
        vi.advanceTimersByTime(300);
        leftClick(200, 200);
        expect(source.getFeatures()).toHaveLength(0);
        realRightClick(250, 150);
        expect(geometries()).toEqual([[[-100, 50], [0, 50], [0, -50]]]);
    });

    it('a double click in one place finishes the line there, and starts no other', () => {
        start();
        leftClick(100, 100);
        quickClick(200, 100);
        quickClick(200, 100);
        vi.advanceTimersByTime(300);
        expect(geometries()).toEqual([[[-100, 50], [0, 50]]]);
        expect(session.drawing).toBe(false);
        expect(session.active).toBe(true);
    });

    // The double click that finishes the shape is also a dblclick of OpenLayers, after the release that finished it
    it.each([
        ['a tool that goes on (Measure Length)', false],
        ['a tool that ends with its shape (the profile, the stockpile outline)', true]
    ])('the double click that finishes a line does not zoom the map: %s', (_, once) => {
        start({ once });
        const resolution = map.getView().getResolution();
        leftClick(100, 100);
        leftClick(200, 100);
        quickClick(250, 150);
        quickClick(250, 150);
        vi.advanceTimersByTime(300);
        // The zoom of OpenLayers is animated: the view's target resolution is already the new one
        expect(geometries()).toEqual([[[-100, 50], [0, 50], [50, 0]]]);
        expect(map.getView().getAnimating()).toBe(false);
        expect(map.getView().getResolution()).toBe(resolution);
        expect(session.active).toBe(!once);
    });

    it('the map zooms on a double click again once the session has ended', async () => {
        start({ once: true });
        leftClick(100, 100);
        quickClick(200, 100);
        quickClick(200, 100);
        vi.advanceTimersByTime(300);
        expect(session.active).toBe(false);
        // The zoom comes back once OpenLayers is done with the double click that ended the session
        await Promise.resolve();
        quickClick(300, 200);
        quickClick(300, 200);
        expect(map.getView().getAnimating()).toBe(true);
    });

    // The release that ends the tool is followed by the click and the dblclick of the same press: they are the tool's too
    it.each([
        ['a double click that finishes a line', {}, () => { leftClick(100, 100); quickClick(200, 100); quickClick(200, 100); }],
        ['the second corner of a rectangle', { type: 'Box' }, () => { leftClick(100, 100); quickClick(200, 150); }],
        ['a pick', { type: 'Point' }, () => quickClick(100, 100)]
    ])('the map owner is told that every click is the tool\'s, up to the last one: %s', async (_, options, draw) => {
        start({ once: true, ...options });
        const owned = [];
        map.on(['click', 'dblclick'], () => { owned.push(hasDrawingSession(map)); });
        draw();
        expect(session.active).toBe(false);
        expect(owned.length).toBeGreaterThan(0);
        expect(owned).not.toContain(false);

        await Promise.resolve();
        expect(hasDrawingSession(map)).toBe(false);
    });

    it('a tool that starts as another ends with its shape keeps the clicks of the map', async () => {
        let next;
        start({ type: 'Point', once: true, onEnd: () => { next = startDrawingSession({ map, type: 'Point', source }); } });
        quickClick(100, 100);
        await Promise.resolve();
        expect(hasDrawingSession(map)).toBe(true);
        next.end();
        expect(hasDrawingSession(map)).toBe(false);
    });

    it('a right click places no point (Inspect, the point annotation, the eraser), a left click does', () => {
        const points = [];
        start({ type: 'Point', source: undefined, onDrawEnd: e => points.push(e.feature.getGeometry().getCoordinates()) });
        realRightClick(100, 100);
        expect(points).toEqual([]);
        leftClick(300, 50);
        expect(points).toEqual([[100, 100]]);
    });

    it('a right-drag pans the map while a line is drawn, and does not finish it', () => {
        start();
        leftClick(100, 100);
        leftClick(200, 100);
        // Pressed at 300, then 330 and 360: the map follows the pointer from its first move, 30 px to the right
        rightDrag(300, 150, [330, 150], [360, 150]);
        expect(map.getView().getCenter()).toEqual([-30, 0]);
        expect(source.getFeatures()).toHaveLength(0);
        expect(session.drawing).toBe(true);
    });

    it('the pan of the right button goes with the session', () => {
        start();
        expect(map.getInteractions().getArray().filter(i => i instanceof DragPan)).toHaveLength(2);
        session.end();
        expect(map.getInteractions().getArray().filter(i => i instanceof DragPan)).toHaveLength(1);
        rightDrag(300, 150, [330, 150], [360, 150]);
        expect(map.getView().getCenter()).toEqual([0, 0]);
    });
});

describe('Esc and the page', () => {
    it('is left to a dialog: the shape and the session stay, the key is not taken', () => {
        start();
        addPoint(10, 10);
        addPoint(20, 20);
        const dialog = document.body.appendChild(document.createElement('div'));
        dialog.setAttribute('role', 'dialog');
        const button = dialog.appendChild(document.createElement('button'));
        const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        button.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
        expect(session.active).toBe(true);
        expect(session.drawing).toBe(true);
        dialog.setAttribute('aria-modal', 'true');
        dialog.removeAttribute('role');
        key('Escape', button);
        expect(session.active).toBe(true);
        dialog.remove();
    });

    it('still cancels when the map itself is in the dialog', () => {
        const dialog = document.body.appendChild(document.createElement('div'));
        dialog.setAttribute('role', 'dialog');
        dialog.appendChild(target);
        start();
        addPoint(10, 10);
        addPoint(20, 20);
        key('Escape', map.getViewport());
        expect(session.active).toBe(false);
        expect(source.getFeatures()).toHaveLength(0);
        document.body.appendChild(target);
        dialog.remove();
    });

    it('with a shape drawn, the key is the shape\'s; with none, the tool ends and the page hears the key too', () => {
        const heard = vi.fn();
        document.addEventListener('keydown', heard);
        start();
        addPoint(10, 10);
        addPoint(20, 20);
        const first = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        document.body.dispatchEvent(first);
        expect(first.defaultPrevented).toBe(true);
        expect(heard).not.toHaveBeenCalled();
        expect(session.active).toBe(false);

        start();
        const second = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
        document.body.dispatchEvent(second);
        expect(session.active).toBe(false);
        expect(second.defaultPrevented).toBe(false);
        expect(heard).toHaveBeenCalledTimes(1);
        document.removeEventListener('keydown', heard);
    });
});

describe('one session per map', () => {
    it('a session that starts ends the one that runs on its map, which hears "stop"', () => {
        const onEnd = vi.fn();
        const first = startDrawingSession({ map, type: 'Polygon', source, toolbar, onEnd });
        const second = start({ type: 'Point', source: undefined });
        expect(first.active).toBe(false);
        expect(onEnd).toHaveBeenCalledWith('stop');
        expect(map.getInteractions().getArray().filter(i => i instanceof Draw)).toEqual([second.draw]);
        // The lock: taken by the first, given back, taken by the second
        expect(toolbar.setToolsDisabled.mock.calls).toEqual([[true], [false], [true]]);
        // Ending the first again does nothing to the second
        first.end();
        expect(second.active).toBe(true);
        expect(drawOf()).toBe(second.draw);
    });

    it('a session on another map is left alone', () => {
        const otherTarget = document.body.appendChild(document.createElement('div'));
        const other = new OlMap({ target: otherTarget, view: new View({ center: [0, 0], zoom: 2 }) });
        const there = startDrawingSession({ map: other, type: 'LineString' });
        start();
        expect(there.active).toBe(true);
        expect(session.active).toBe(true);
        there.end();
        other.setTarget(undefined);
        otherTarget.remove();
    });
});

describe('endSessionOf', () => {
    it('ends the session that runs on the map, with the shape being drawn, its keys and its lock', () => {
        const onEnd = vi.fn();
        start({ onEnd });
        addPoint(0, 0);
        addPoint(100, 0);

        endSessionOf(map);

        expect(session.active).toBe(false);
        expect(onEnd).toHaveBeenCalledWith('abort');
        expect(drawOf()).toBeUndefined();
        expect(geometries()).toEqual([]);
        expect(toolbar.setToolsDisabled.mock.calls).toEqual([[true], [false]]);
        const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
        document.body.dispatchEvent(space);
        expect(space.defaultPrevented).toBe(false);
    });

    it('does nothing for a map with no session, or no map', () => {
        expect(() => endSessionOf(map)).not.toThrow();
        expect(() => endSessionOf(null)).not.toThrow();
    });
});

