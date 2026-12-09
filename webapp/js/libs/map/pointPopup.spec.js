import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import { fromLonLat } from 'ol/proj';
import Observable from 'ol/Observable';
import Collection from 'ol/Collection';
import { showPointPopup, pointPopupHtml, pickPointPopups, setPointPopupShown, POPUP_BELOW_CLASS, POPUP_ARROW_SHIFT, POPUP_COVERS_CLASS, POPUP_SHOWN_CLASS } from './pointPopup';
import { copyText } from '@/composables/useCopyText';
import { readSource, ruleOf } from '@/specs/cssSource';
import { PRIMARY } from '@/libs/palette';

vi.mock('@/composables/useCopyText', () => ({ copyText: vi.fn(() => Promise.resolve()) }));

/** A point feature at map coordinates `coords` (Web Mercator) */
const pointAt = (coords, properties = {}) => new Feature({ geometry: new Point(coords), ...properties });
const noActions = () => ({ onEdit: vi.fn(), onDelete: vi.fn(), onMoved: vi.fn() });

/**
 * A map that has a size and puts every coordinate at `pixel` (or at the pixel `pixels` sets for that coordinate); its events
 * are real (an Observable), fired by hand with dispatchEvent, and its overlays a real Collection.
 */
function fakeMap({ size = [800, 600], pixel = [400, 300] } = {}) {
    const overlays = new Collection();
    return Object.assign(new Observable(), {
        overlays,
        pixel,
        /** @type {Map<number[], number[]>} */
        pixels: new Map(),
        addOverlay: vi.fn(overlay => overlays.push(overlay)),
        removeOverlay: overlay => overlays.remove(overlay),
        getOverlays: () => overlays,
        getSize: () => size,
        // A point's geometry hands out copies of its coordinates: they are matched by value
        // The map coordinate of a pointer event: its client position, as if the map were at its origin with 1 m per pixel
        getEventCoordinate: e => [e.clientX, e.clientY],
        getPixelFromCoordinate(coordinate) {
            const set = [...this.pixels].find(([c]) => String(c) === String(coordinate));
            return set ? set[1] : this.pixel;
        },
        getTargetElement: () => null
    });
}

/** Gives every element the size of a popup (jsdom has no layout) */
function popupSize(width, height) {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height);
}
afterEach(() => vi.restoreAllMocks());

describe('showPointPopup', () => {
    it('puts the popup of the point on the map and keeps it on the feature for cleanup', () => {
        const map = fakeMap();
        const coords = fromLonLat([9.25, 45.5]);
        const feature = pointAt(coords, { name: 'Gate', stroke: '#ff0000', description: 'North gate' });

        const { popupEl, popupOverlay } = showPointPopup(map, feature);

        expect(map.addOverlay).toHaveBeenCalledWith(popupOverlay);
        expect(popupOverlay.getPosition()).toEqual(coords);
        expect(popupEl.className).toBe('ol-point-popup');
        expect(popupEl.textContent).toContain('Gate');
        expect(popupEl.textContent).toContain('North gate');
        expect(popupEl.querySelector('.ol-point-popup-edit')).toBeNull();
        expect(feature.get('measureTooltipElement')).toBe(popupEl);
        expect(feature.get('measureTooltip')).toBe(popupOverlay);
    });

    it('leaves the coordinates out of a point with a description or a name: the copy button names them', () => {
        for (const properties of [{ description: 'Ciao a tutti' }, { name: 'Pippo' }, { name: 'Pippo', description: 'Ciao a tutti' }]) {
            const feature = pointAt(fromLonLat([31.138658, -23.940176]), properties);
            const { popupEl } = showPointPopup(fakeMap(), feature, noActions());
            expect(popupEl.querySelector('.ol-point-popup-coords')).toBeNull();
            expect(popupEl.textContent).not.toContain('-23.940176');
            expect(popupEl.querySelector('.ol-point-popup-copy').getAttribute('title')).toBe('Copy coordinates: -23.940176, 31.138658');
        }
    });

    it('shows the description under the name, and no empty text under a name alone', () => {
        const both = showPointPopup(fakeMap(), pointAt([0, 0], { name: 'Pippo', description: 'Ciao a tutti' }), noActions()).popupEl;
        expect(both.querySelector('.ol-point-popup-title').textContent).toBe('Pippo');
        expect(both.querySelector('.ol-point-popup-text').textContent.trim()).toBe('Ciao a tutti');
        const nameOnly = showPointPopup(fakeMap(), pointAt([0, 0], { name: 'Pippo' }), noActions()).popupEl;
        expect(nameOnly.querySelector('.ol-point-popup-text')).toBeNull();
    });

    it('renders the description as Markdown, sanitised: no raw HTML, no script, no image loaded', () => {
        const description = 'Loose sections at the north end. **Chock or restack** before the next delivery\n\n'
            + '<img src=x onerror="alert(1)"><script>alert(2)</script> ![far](https://example.com/a.png) [site](javascript:alert(3))';
        const { popupEl } = showPointPopup(fakeMap(), pointAt([0, 0], { name: 'Laydown C', description }), noActions());
        const text = popupEl.querySelector('.ol-point-popup-description');
        expect(text.querySelector('strong').textContent).toBe('Chock or restack');
        expect(text.textContent).not.toContain('**');
        expect(text.querySelector('script, img, [onerror]')).toBeNull();
        expect(text.querySelector('a[href^="javascript"]')).toBeNull();
    });

    it('has the copy button only for a point the user may not change', () => {
        const { popupEl } = showPointPopup(fakeMap(), pointAt([0, 0], { name: 'Gate' }), { ...noActions(), editable: false });
        expect([...popupEl.querySelectorAll('button')].map(b => b.getAttribute('aria-label'))).toEqual(['Copy coordinates']);
        const all = showPointPopup(fakeMap(), pointAt([0, 0], { name: 'Gate' }), noActions()).popupEl;
        expect([...all.querySelectorAll('button')].map(b => b.getAttribute('aria-label')))
            .toEqual(['Move point', 'Edit annotation', 'Copy coordinates', 'Delete point']);
    });

    it('shows the coordinates of a point with neither a name nor a description, with the same point in DMS as tooltip', () => {
        const { popupEl } = showPointPopup(fakeMap(), pointAt(fromLonLat([31.138658, -23.940176])), noActions());
        expect(popupEl.querySelector('.ol-point-popup-text').textContent.trim()).toBe('-23.940176, 31.138658');
        // The tooltip as the HTML writes it: its quotes escaped, so the seconds (") do not end the attribute
        expect(pointPopupHtml({ lat: -23.940176, lon: 31.138658 }))
            .toContain(`title="23\u00B056&#39;24.63&quot; S / 31\u00B008&#39;19.17&quot; E"`);
    });

    it('hides its icons from screen readers', () => {
        const { popupEl } = showPointPopup(fakeMap(), pointAt([0, 0], { name: 'Gate' }), noActions());
        const icons = [...popupEl.querySelectorAll('i')];
        expect(icons.length).toBeGreaterThan(0);
        for (const i of icons) expect(i.getAttribute('aria-hidden')).toBe('true');
    });

    it('adds the move, edit, copy and delete buttons, in this order, when it is given their handlers', () => {
        const { popupEl } = showPointPopup(fakeMap(), pointAt([0, 0], { name: 'Gate' }), noActions());
        expect([...popupEl.querySelectorAll('.ol-point-popup-actions button')].map(b => b.getAttribute('aria-label')))
            .toEqual(['Move point', 'Edit annotation', 'Copy coordinates', 'Delete point']);
    });

    it('gives the point to the handlers of its edit and delete buttons, and copies its coordinates', () => {
        const actions = noActions();
        const feature = pointAt(fromLonLat([31.136198, -23.939526]));
        const { popupEl } = showPointPopup(fakeMap(), feature, actions);
        /** @type {HTMLElement} */ (popupEl.querySelector('.ol-point-popup-edit')).click();
        expect(actions.onEdit).toHaveBeenCalledWith(feature);
        /** @type {HTMLElement} */ (popupEl.querySelector('.ol-point-popup-copy')).click();
        expect(copyText).toHaveBeenCalledWith('-23.939526, 31.136198');
        /** @type {HTMLElement} */ (popupEl.querySelector('.ol-point-popup-delete')).click();
        expect(actions.onDelete).toHaveBeenCalledWith(feature);
    });

    it('replaces the popup the point had: shown again after an edit, the point has one popup, with its buttons', () => {
        const map = fakeMap();
        const feature = pointAt([0, 0], { stroke: '#ffc107' });
        const first = showPointPopup(map, feature, noActions());
        document.body.appendChild(first.popupEl);
        feature.set('description', 'Ciao');

        const second = showPointPopup(map, feature, noActions());

        expect(map.getOverlays().getArray()).toEqual([second.popupOverlay]);
        expect(first.popupEl.isConnected).toBe(false);
        expect(second.popupEl.textContent).toContain('Ciao');
        expect(second.popupEl.querySelector('.ol-point-popup-edit')).not.toBeNull();
        expect(feature.get('measureTooltip')).toBe(second.popupOverlay);
    });

    it('is at the place the point has now, once it is moved', () => {
        const map = fakeMap();
        const feature = pointAt(fromLonLat([9, 45]));
        showPointPopup(map, feature, noActions());
        feature.getGeometry().setCoordinates(fromLonLat([10, 46]));

        const { popupEl, popupOverlay } = showPointPopup(map, feature, noActions());

        expect(popupOverlay.getPosition()).toEqual(fromLonLat([10, 46]));
        expect(popupEl.textContent).toContain('46.000000, 10.000000');
    });
});

describe('showPointPopup near the edges of the map', () => {
    const show = (map, coords = [1, 2]) => showPointPopup(map, pointAt(coords, { name: 'Gate' }));

    it('puts the popup above its point when there is room, with the arrow down', () => {
        popupSize(224, 80);
        const { popupOverlay, popupEl } = show(fakeMap({ pixel: [400, 300] }));
        expect(popupOverlay.getPositioning()).toBe('bottom-center');
        expect(popupOverlay.getOffset()).toEqual([0, -12]);
        expect(popupEl.classList.contains(POPUP_BELOW_CLASS)).toBe(false);
    });

    it('puts it below its point when the point is within the height of the popup of the top edge', () => {
        popupSize(224, 80);
        // 60 px from the top: 60 - 12 (the offset) - 80 (the popup) is above the map
        const { popupOverlay, popupEl } = show(fakeMap({ pixel: [400, 60] }));
        expect(popupOverlay.getPositioning()).toBe('top-center');
        expect(popupOverlay.getOffset()).toEqual([0, 12]);
        expect(popupEl.classList.contains(POPUP_BELOW_CLASS)).toBe(true);
    });

    // A phone turned and turned back left the point near the left edge: the popup centred on it was cut there
    it('moves right of a point near the left edge, its arrow still on the point, and back when the view moves', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [40, 300] });
        const { popupOverlay, popupEl } = show(map);
        expect(popupOverlay.getPositioning()).toBe('bottom-center');
        expect(popupOverlay.getOffset()).toEqual([72, -12]);
        expect(popupEl.style.getPropertyValue(POPUP_ARROW_SHIFT)).toBe('-72px');
        map.pixel = [400, 300];
        map.dispatchEvent('moveend');
        expect(popupOverlay.getOffset()).toEqual([0, -12]);
        expect(popupEl.style.getPropertyValue(POPUP_ARROW_SHIFT)).toBe('0px');
        // The arrow of the style is moved by that property
        const css = readSource(__dirname, '../../../css/ol-controls.css');
        expect(ruleOf(css, '.ol-point-popup::after')).toContain(`var(${POPUP_ARROW_SHIFT}, 0px)`);
        // Never wider than a phone, its description wrapped in its width (it ran on one line, wider than the screen)
        expect(ruleOf(css, '.ol-point-popup')).toMatch(/max-width: calc\(100vw - 1rem\);/);
        expect(ruleOf(css, '.ol-point-popup-description')).toMatch(/white-space: normal;/);
    });

    it('goes back above its point when the view moves and the point has room again', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [400, 60] });
        const { popupOverlay, popupEl } = show(map);
        expect(popupOverlay.getPositioning()).toBe('top-center');
        map.pixel = [400, 300];
        map.dispatchEvent('moveend');
        expect(popupOverlay.getPositioning()).toBe('bottom-center');
        expect(popupEl.classList.contains(POPUP_BELOW_CLASS)).toBe(false);
    });

    it('stops following the view once its overlay is off the map', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [400, 300] });
        const { popupOverlay } = show(map);
        map.removeOverlay(popupOverlay);
        map.pixel = [400, 10];
        map.dispatchEvent('moveend');
        expect(popupOverlay.getPositioning()).toBe('bottom-center');
    });

    it('waits for the first render when the map has no size yet', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [400, 60] });
        map.getSize = () => undefined;
        const { popupOverlay } = show(map);
        expect(popupOverlay.getPositioning()).toBe('bottom-center');
        map.getSize = () => [800, 600];
        map.dispatchEvent('postrender');
        expect(popupOverlay.getPositioning()).toBe('top-center');
    });
});

/**
 * The popup of a point next to the zoom buttons covered them (Zoom in and Zoom out took no tap), and on a phone the
 * popups were drawn over the open panel of layers, its sliders and buttons under them.
 */
describe('the popups of points and the controls of the map', () => {
    const show = (map, coords = [1, 2]) => showPointPopup(map, pointAt(coords, { name: 'Gate' }));
    /** An element whose box on the page is left, top, width, height (the map is at the origin of the page) */
    const boxed = (className, box) => {
        const element = document.createElement('div');
        element.className = className;
        const at = typeof box === 'function' ? box : () => box;
        vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() => {
            const [left, top, width, height] = at();
            return /** @type {DOMRect} */ ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} });
        });
        return element;
    };
    /** A map of `size` in a .map-container with its zoom buttons (8 to 40 across, 8 to 76 down) and `controls` beside it */
    function mapWithControls({ size = [800, 600], pixel = [400, 300] } = {}, ...controls) {
        const map = fakeMap({ size, pixel });
        const container = document.createElement('div');
        container.className = 'map-container';
        const target = document.createElement('div');
        const viewport = boxed('ol-viewport', [0, 0, ...size]);
        viewport.appendChild(boxed('ol-zoom ol-control', [8, 8, 32, 68]));
        target.appendChild(viewport);
        container.append(target, ...controls);
        document.body.appendChild(container);
        return Object.assign(map, { container, getTargetElement: () => target, getViewport: () => viewport });
    }
    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.replaceChildren();
    });

    it('moves past the zoom buttons a popup that would cover them, its arrow still on its point', () => {
        popupSize(224, 80);
        // Above its point at 40, 150 it would span 0 to 224 (held in the map) and 58 to 138: over the buttons
        const { popupOverlay, popupEl } = show(mapWithControls({ pixel: [40, 150] }));
        // Moved to start 8 px after them, at 48: 120 px from centred on its point
        expect(popupOverlay.getPositioning()).toBe('bottom-center');
        expect(popupOverlay.getOffset()).toEqual([120, -12]);
        expect(popupEl.style.getPropertyValue(POPUP_ARROW_SHIFT)).toBe('-120px');
        expect(popupEl.classList.contains(POPUP_COVERS_CLASS)).toBe(false);
    });

    it('is left out while no place beside its point keeps it off the open panel of layers, and back once the view gives it one', () => {
        popupSize(224, 80);
        // A phone: a map 260 wide (the popup is wider than the room left of the rail) with the panel of layers open over
        // its lower half, 200 to 350 down
        const panel = boxed('raster-opacity-panel map-bottom-panel', [8, 200, 188, 150]);
        const map = mapWithControls({ size: [260, 400], pixel: [130, 240] }, panel);
        const { popupEl } = show(map);
        // Above its point at 240 (148 to 228) and below it (252 to 332) it covers the panel
        expect(popupEl.classList.contains(POPUP_COVERS_CLASS)).toBe(true);
        // Its point higher up: above it (88 to 168), between the zoom buttons and the panel, it is shown again
        map.pixel = [130, 180];
        map.dispatchEvent('moveend');
        expect(popupEl.classList.contains(POPUP_COVERS_CLASS)).toBe(false);
        // Left out, not removed: it keeps its size, by which it is placed
        const css = readSource(__dirname, '../../../css/ol-controls.css');
        expect(ruleOf(css, '.ol-point-popup.ol-point-popup-covers')).toMatch(/visibility: hidden;/);
        // The box OpenLayers wraps it in took the tap meant for the button under it (Unfold layers)
        expect(ruleOf(css, '.ol-overlay-container:has(> .ol-point-popup-covers)')).toMatch(/pointer-events: none !important;/);
    });

    it('is placed again when a panel over the map changes, with no move of the view', () => {
        popupSize(224, 80);
        const resized = [];
        vi.stubGlobal('ResizeObserver', class {
            constructor(callback) { this.callback = callback; resized.push(this); }
            observe() {}
            unobserve() {}
            disconnect() {}
        });
        // The panel of layers folded to its header line (300 to 340 down), then unfolded (200 to 350)
        let panelBox = [8, 300, 188, 40];
        const panel = boxed('raster-opacity-panel map-bottom-panel', () => panelBox);
        const map = mapWithControls({ size: [260, 400], pixel: [130, 240] }, panel);
        const { popupEl } = show(map);
        expect(popupEl.classList.contains(POPUP_COVERS_CLASS)).toBe(false);
        panelBox = [8, 200, 188, 150];
        resized.forEach(observer => observer.callback([]));
        expect(popupEl.classList.contains(POPUP_COVERS_CLASS)).toBe(true);
    });

    it('stops watching the controls with the last popup of the map', () => {
        popupSize(224, 80);
        const disconnected = vi.fn();
        vi.stubGlobal('ResizeObserver', class {
            observe() {}
            unobserve() {}
            disconnect() { disconnected(); }
        });
        const map = mapWithControls();
        const { popupOverlay } = show(map);
        expect(disconnected).not.toHaveBeenCalled();
        map.removeOverlay(popupOverlay);
        expect(disconnected).toHaveBeenCalledTimes(1);
    });
});

describe('the popups of a map share one listener of the view', () => {
    const show = (map, coords) => showPointPopup(map, pointAt(coords, { name: 'Gate' }));
    const listenerCount = (map, type) => (map.getListeners(type) || []).length;

    it('registers one moveend listener for any number of popups, and re-places all of them on a move', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [400, 300] });
        const a = [1, 1], b = [2, 2], c = [3, 3];
        const popups = [show(map, a), show(map, b), show(map, c)];
        expect(listenerCount(map, 'moveend')).toBe(1);
        // a and c come near the top edge, b stays in the middle
        map.pixels.set(a, [100, 20]);
        map.pixels.set(c, [600, 50]);
        map.dispatchEvent('moveend');
        expect(popups.map(p => p.popupOverlay.getPositioning())).toEqual(['top-center', 'bottom-center', 'top-center']);
    });

    it('reads every popup size before it writes any placement', () => {
        const calls = [];
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => { calls.push('read'); return 224; });
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(80);
        const map = fakeMap({ pixel: [400, 300] });
        const popups = [show(map, [1, 1]), show(map, [2, 2]), show(map, [3, 3])];
        for (const { popupOverlay } of popups) {
            const set = popupOverlay.setPositioning.bind(popupOverlay);
            popupOverlay.setPositioning = p => { calls.push('write'); set(p); };
        }
        calls.length = 0;
        map.dispatchEvent('moveend');
        expect(calls).toEqual(['read', 'read', 'read', 'write', 'write', 'write']);
    });

    it('stops re-placing a popup whose overlay was removed, and keeps re-placing the others', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [400, 300] });
        const first = show(map, [1, 1]);
        const second = show(map, [2, 2]);
        map.removeOverlay(first.popupOverlay);
        map.pixel = [400, 10];
        map.dispatchEvent('moveend');
        expect(first.popupOverlay.getPositioning()).toBe('bottom-center');
        expect(second.popupOverlay.getPositioning()).toBe('top-center');
        expect(listenerCount(map, 'moveend')).toBe(1);
    });

    it('removes the moveend listener when the last popup leaves the map, and adds it again with a new popup', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [400, 300] });
        const first = show(map, [1, 1]);
        const second = show(map, [2, 2]);
        map.removeOverlay(first.popupOverlay);
        map.removeOverlay(second.popupOverlay);
        expect(listenerCount(map, 'moveend')).toBe(0);
        expect(listenerCount(map, 'postrender')).toBe(0);
        expect(map.overlays.hasListener('remove')).toBe(false);
        show(map, [3, 3]);
        expect(listenerCount(map, 'moveend')).toBe(1);
    });

    it('waits for one render for all the popups shown before the map has a size', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [400, 60] });
        map.getSize = () => undefined;
        const popups = [show(map, [1, 1]), show(map, [2, 2])];
        expect(listenerCount(map, 'postrender')).toBe(1);
        map.getSize = () => [800, 600];
        map.dispatchEvent('postrender');
        expect(popups.map(p => p.popupOverlay.getPositioning())).toEqual(['top-center', 'top-center']);
        expect(listenerCount(map, 'postrender')).toBe(0);
    });
});

/**
 * The popups of close points covered each other: on the orthophoto map "Picnic table: broken slat" was drawn over
 * "Gazebo: roof shingles lifted", whose text was cut and whose Copy coordinates button was under the other popup. The
 * popups keep off each other by the rule that keeps them off the controls: the one that comes first keeps its place, the
 * other one goes beside it or below its point, and is left out only when no place there is free.
 */
describe('the popups of close points', () => {
    // A map 800 x 600 (its rail 64 px: the popups may be from 0 to 736 across), popups 224 x 80
    const at = (map, pixel, name) => {
        const coords = [pixel[0], pixel[1]];
        map.pixels.set(coords, pixel);
        const feature = pointAt(coords, { name });
        return { feature, coords, ...showPointPopup(map, feature, noActions()) };
    };
    /** The box of a popup as OpenLayers draws it: centred on its point (plus its offset), above or below it */
    const boxOf = (popup, pixel) => {
        const [dx, dy] = popup.popupOverlay.getOffset();
        const below = popup.popupOverlay.getPositioning().startsWith('top');
        const left = pixel[0] + dx - 112;
        const top = below ? pixel[1] + dy : pixel[1] + dy - 80;
        return { left, top, right: left + 224, bottom: top + 80 };
    };
    const meet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const GAZEBO = [400, 300];
    const PICNIC = [420, 320];

    it('puts the popup of the later point beside the one before, never over it', () => {
        popupSize(224, 80);
        const map = fakeMap();
        const gazebo = at(map, GAZEBO, 'Gazebo');
        const picnic = at(map, PICNIC, 'Picnic table');

        // The gazebo keeps its place above its point; the picnic table goes to its left, 8 px clear of it
        expect(gazebo.popupOverlay.getOffset()).toEqual([0, -12]);
        expect(picnic.popupOverlay.getPositioning()).toBe('bottom-center');
        expect(picnic.popupOverlay.getOffset()).toEqual([-252, -12]);
        expect(picnic.popupEl.style.getPropertyValue(POPUP_ARROW_SHIFT)).toBe('252px');
        expect(meet(boxOf(gazebo, GAZEBO), boxOf(picnic, PICNIC))).toBe(false);
        for (const { popupEl } of [gazebo, picnic]) expect(popupEl.classList.contains(POPUP_COVERS_CLASS)).toBe(false);
    });

    it('puts it below its point where there is no room beside, and leaves out the one that has no free place', () => {
        popupSize(224, 80);
        // A map 300 wide: a popup has 236 px across, no room beside another one
        const map = fakeMap({ size: [300, 600] });
        const a = at(map, [118, 300], 'A');
        const b = at(map, [130, 310], 'B');
        const c = at(map, [125, 330], 'C');

        expect(a.popupOverlay.getPositioning()).toBe('bottom-center');
        expect(b.popupOverlay.getPositioning()).toBe('top-center');
        expect(meet(boxOf(a, [118, 300]), boxOf(b, [130, 310]))).toBe(false);
        // Above its point it covers A, below it B: left out, as a popup over a control is, its point still on the map
        expect(c.popupEl.classList.contains(POPUP_COVERS_CLASS)).toBe(true);
        expect([a, b].map(p => p.popupEl.classList.contains(POPUP_COVERS_CLASS))).toEqual([false, false]);

        // The view moves and C is clear of the others: it shows again
        map.pixels.set(c.coords, [125, 520]);
        map.dispatchEvent('moveend');
        expect(c.popupEl.classList.contains(POPUP_COVERS_CLASS)).toBe(false);
    });

    it('puts first the popup of the point the user picked last, whatever the order of the points', () => {
        popupSize(224, 80);
        const map = fakeMap();
        const gazebo = at(map, GAZEBO, 'Gazebo');
        const picnic = at(map, PICNIC, 'Picnic table');

        pickPointPopups(map, [picnic.feature]);

        expect(picnic.popupOverlay.getOffset()).toEqual([0, -12]);
        expect(gazebo.popupOverlay.getOffset()).toEqual([-212, -12]);
        expect(meet(boxOf(gazebo, GAZEBO), boxOf(picnic, PICNIC))).toBe(false);

        // Picked again later, the gazebo comes first again
        pickPointPopups(map, [gazebo.feature]);
        expect(gazebo.popupOverlay.getOffset()).toEqual([0, -12]);
        expect(picnic.popupOverlay.getOffset()).toEqual([-252, -12]);
    });

    it('keeps the rank of a point whose popup is shown again (after an edit)', () => {
        popupSize(224, 80);
        const map = fakeMap();
        const gazebo = at(map, GAZEBO, 'Gazebo');
        const picnic = at(map, PICNIC, 'Picnic table');
        pickPointPopups(map, [picnic.feature]);

        // The gazebo's popup made again (its name edited by another client, the permissions changed): not a pick
        const again = showPointPopup(map, gazebo.feature, noActions());
        expect(picnic.popupOverlay.getOffset()).toEqual([0, -12]);
        expect(again.popupOverlay.getOffset()).toEqual([-212, -12]);

        // Drawn, edited or moved by the user: picked
        const edited = showPointPopup(map, gazebo.feature, noActions(), { picked: true });
        expect(edited.popupOverlay.getOffset()).toEqual([0, -12]);
        expect(picnic.popupOverlay.getOffset()).toEqual([-252, -12]);
    });

    // The point of the gazebo is under the popup of the picnic table: a click on the gazebo's own popup selects it
    it('takes a click on a popup as a pick once the click is over, and a click on one of its buttons as no pick', () => {
        popupSize(224, 80);
        const map = fakeMap();
        const gazebo = at(map, GAZEBO, 'Gazebo');
        const picnic = at(map, PICNIC, 'Picnic table');
        pickPointPopups(map, [picnic.feature]);
        expect(gazebo.popupOverlay.getOffset()).toEqual([-212, -12]);

        // A press is no pick: nothing moves under the pointer
        gazebo.popupEl.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        expect(gazebo.popupOverlay.getOffset()).toEqual([-212, -12]);
        // Copy coordinates copies, and leaves the popups where they are
        /** @type {HTMLElement} */ (gazebo.popupEl.querySelector('.ol-point-popup-copy')).click();
        expect(gazebo.popupOverlay.getOffset()).toEqual([-212, -12]);

        /** @type {HTMLElement} */ (gazebo.popupEl.querySelector('.ol-point-popup-title')).click();
        expect(gazebo.popupOverlay.getOffset()).toEqual([0, -12]);
        expect(picnic.popupOverlay.getOffset()).toEqual([-252, -12]);
    });

    // Callouts shown on hover: the popups not shown have no size, and no other popup keeps off them
    it('keeps off no popup that is not shown', () => {
        // The gazebo's callout is not shown (display: none has no size)
        const hidden = element => element.textContent.includes('Gazebo') && !element.classList.contains(POPUP_SHOWN_CLASS);
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function () { return hidden(this) ? 0 : 224; });
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () { return hidden(this) ? 0 : 80; });
        const map = fakeMap();
        const gazebo = at(map, GAZEBO, 'Gazebo');
        const picnic = at(map, PICNIC, 'Picnic table');
        expect(picnic.popupOverlay.getOffset()).toEqual([0, -12]);
        expect(picnic.popupEl.classList.contains(POPUP_COVERS_CLASS)).toBe(false);

        // Shown (its point hovered), it is placed with the others; hidden again, the next popup does not keep off it
        setPointPopupShown(map, gazebo.feature, true);
        expect(gazebo.popupOverlay.getOffset()).toEqual([0, -12]);
        expect(picnic.popupOverlay.getOffset()).toEqual([-252, -12]);
        setPointPopupShown(map, gazebo.feature, false);
        // Above its point, over the place of the hidden gazebo popup (288..512 x 208..288) and clear of the picnic table's
        const bench = at(map, [410, 310], 'Bench');
        expect(bench.popupOverlay.getOffset()).toEqual([0, -12]);
        expect(meet(boxOf(bench, [410, 310]), boxOf(picnic, PICNIC))).toBe(false);
        expect(meet(boxOf(bench, [410, 310]), boxOf(gazebo, GAZEBO))).toBe(true);
    });

    // The popups of a file of many points are shown one by one: each new one is placed after the others as they are
    it('places the popup of a new point after the others as they are, as placing them all again would', () => {
        popupSize(224, 80);
        const map = fakeMap();
        const points = [[400, 300], [420, 320], [380, 310], [700, 500], [410, 290], [600, 200]];
        const popups = points.map((pixel, i) => at(map, pixel, `P${i}`));
        const one = popups.map(p => [p.popupOverlay.getPositioning(), p.popupOverlay.getOffset(), p.popupEl.classList.contains(POPUP_COVERS_CLASS)]);
        map.dispatchEvent('moveend');
        const all = popups.map(p => [p.popupOverlay.getPositioning(), p.popupOverlay.getOffset(), p.popupEl.classList.contains(POPUP_COVERS_CLASS)]);
        expect(one).toEqual(all);
        const shown = popups.map((p, i) => ({ p, pixel: points[i] })).filter(({ p }) => !p.popupEl.classList.contains(POPUP_COVERS_CLASS));
        for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
            expect(meet(boxOf(shown[i].p, shown[i].pixel), boxOf(shown[j].p, shown[j].pixel))).toBe(false);
        }
    });

    it('keeps the arrow of a popup out of the popup under it', () => {
        popupSize(224, 80);
        const map = fakeMap();
        const upper = at(map, [400, 200], 'Upper');
        // Above its point the lower popup would start 4 px under the upper one (188), on the arrow of the upper one (8 px)
        const lower = at(map, [400, 284], 'Lower');
        expect(upper.popupOverlay.getOffset()).toEqual([0, -12]);
        expect(lower.popupOverlay.getOffset()).not.toEqual([0, -12]);
        const [u, l] = [boxOf(upper, [400, 200]), boxOf(lower, [400, 284])];
        expect(Math.max(l.top - u.bottom, u.left - l.right, l.left - u.right)).toBeGreaterThanOrEqual(8);
        // 4 px further down the popups are apart by the arrow, and the lower one keeps its place above its point
        const other = fakeMap();
        at(other, [400, 200], 'Upper');
        expect(at(other, [400, 288], 'Lower').popupOverlay.getOffset()).toEqual([0, -12]);
    });
});

describe('the move handle of a point popup', () => {
    // happy-dom has no pointer capture: the handle's calls are recorded
    const captured = new Set();
    beforeEach(() => {
        captured.clear();
        Object.assign(HTMLElement.prototype, {
            setPointerCapture: id => captured.add(id),
            releasePointerCapture: id => captured.delete(id),
            hasPointerCapture: id => captured.has(id)
        });
    });
    afterEach(() => {
        delete HTMLElement.prototype.setPointerCapture;
        delete HTMLElement.prototype.releasePointerCapture;
        delete HTMLElement.prototype.hasPointerCapture;
    });

    function shown() {
        const actions = noActions();
        const feature = pointAt([1000, 2000]);
        const { popupEl, popupOverlay } = showPointPopup(fakeMap(), feature, actions);
        const handle = /** @type {HTMLElement} */ (popupEl.querySelector('.ol-point-popup-move'));
        const pointer = (type, x, y, init = {}) => handle.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 7, button: 0, bubbles: true, cancelable: true, ...init }));
        return { actions, feature, popupEl, popupOverlay, handle, pointer };
    }
    const at = feature => feature.getGeometry().getCoordinates();

    it('moves the point and its popup by the distance the pointer moves, and reports the move on release', () => {
        const { actions, feature, popupEl, popupOverlay, pointer } = shown();
        pointer('pointerdown', 10, 10);
        expect(captured.has(7)).toBe(true);
        expect(popupEl.classList.contains('ol-point-popup-moving')).toBe(true);
        pointer('pointermove', 110, 60);
        expect(at(feature)).toEqual([1100, 2050]);
        expect(popupOverlay.getPosition()).toEqual([1100, 2050]);
        expect(actions.onMoved).not.toHaveBeenCalled();
        pointer('pointerup', 110, 60);
        expect(actions.onMoved).toHaveBeenCalledWith(feature, [1000, 2000]);
        expect(at(feature)).toEqual([1100, 2050]);
        expect(captured.has(7)).toBe(false);
        expect(popupEl.classList.contains('ol-point-popup-moving')).toBe(false);
    });

    it('puts the point back on Esc while it drags, and reports no move', () => {
        const { actions, feature, popupOverlay, pointer } = shown();
        pointer('pointerdown', 10, 10);
        pointer('pointermove', 60, 10);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        expect(at(feature)).toEqual([1000, 2000]);
        expect(popupOverlay.getPosition()).toEqual([1000, 2000]);
        pointer('pointerup', 60, 10);
        expect(actions.onMoved).not.toHaveBeenCalled();
    });

    it('puts the point back when the pointer is cancelled (a touch the browser took over)', () => {
        const { actions, feature, pointer } = shown();
        pointer('pointerdown', 10, 10);
        pointer('pointermove', 60, 10);
        pointer('pointercancel', 60, 10);
        expect(at(feature)).toEqual([1000, 2000]);
        expect(actions.onMoved).not.toHaveBeenCalled();
    });

    it('reports no move for a press without a move, or for another button than the main one', () => {
        const { actions, feature, pointer } = shown();
        pointer('pointerdown', 10, 10);
        pointer('pointerup', 10, 10);
        pointer('pointerdown', 10, 10, { button: 2 });
        pointer('pointermove', 60, 10, { button: 2 });
        pointer('pointerup', 60, 10, { button: 2 });
        expect(at(feature)).toEqual([1000, 2000]);
        expect(actions.onMoved).not.toHaveBeenCalled();
    });

    it('follows only the pointer that started the drag', () => {
        const { feature, pointer } = shown();
        pointer('pointerdown', 10, 10);
        pointer('pointermove', 500, 500, { pointerId: 8 });
        expect(at(feature)).toEqual([1000, 2000]);
    });
});

describe('the colour of a popup comes from a file', () => {
    const INJECTED = 'red;position:fixed;inset:0;z-index:99999;background:url(https://evil/x)';

    it('is the accent of the point when it is a hexadecimal colour', () => {
        const html = pointPopupHtml({ lat: 1, lon: 2, name: 'Gate', accent: '#12ab34' });
        expect(html).toContain('border-left-color:#12ab34');
    });

    it('is the default accent for style text: nothing of it reaches the markup', () => {
        const html = pointPopupHtml({ lat: 1, lon: 2, name: 'Gate', accent: INJECTED });
        expect(html).not.toContain('position:fixed');
        expect(html).not.toContain('evil');
        expect(html).toContain(`border-left-color:${PRIMARY[500]}`);
    });

    it('is the default accent for a popup made from a feature whose stroke is style text', () => {
        const feature = pointAt([0, 0], { name: 'Gate', stroke: INJECTED });
        const { popupEl } = showPointPopup(fakeMap(), feature, noActions());
        expect(popupEl.innerHTML).not.toContain('position:fixed');
        expect(popupEl.querySelector('.ol-point-popup-header').getAttribute('style')).toBe(`border-left-color:${PRIMARY[500]}`);
    });
});

describe('the callout of a point in the dark theme', () => {
    const css = readSource(__dirname, '../../../css/ol-controls.css');

    it('takes the surface colour of the theme for its box and both arrows, not white', () => {
        expect(ruleOf(css, '.ol-point-popup')).toMatch(/background:\s*var\(--ddb-bg-surface\)/);
        expect(ruleOf(css, '.ol-point-popup::after')).toMatch(/border-top:\s*0\.5rem solid var\(--ddb-bg-surface\)/);
        expect(ruleOf(css, '.ol-point-popup-below::after')).toMatch(/border-bottom:\s*0\.5rem solid var\(--ddb-bg-surface\)/);
    });
});
