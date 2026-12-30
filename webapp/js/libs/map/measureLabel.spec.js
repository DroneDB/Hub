import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import LineString from 'ol/geom/LineString';
import Polygon from 'ol/geom/Polygon';
import { fromLonLat } from 'ol/proj';
import Observable from 'ol/Observable';
import Collection from 'ol/Collection';
import {
    showLabel, updateLabel, pickLabels, setLabelOpen, placeLabels, placeHoveredLabel,
    LABEL_BELOW_CLASS, LABEL_ARROW_SHIFT, LABEL_LEFT_OUT_CLASS, LABEL_OPEN_CLASS, LABEL_HOVERED_CLASS, LABEL_ACCENT, LABELS_ON_HOVER_CLASS
} from './measureLabel';
import { copyText } from '@/composables/useCopyText';
import { readSource, ruleOf } from '@/specs/cssSource';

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

describe('showLabel', () => {
    it('puts the label of the point on the map and keeps it on the feature for cleanup', () => {
        const map = fakeMap();
        const coords = fromLonLat([9.25, 45.5]);
        const feature = pointAt(coords, { name: 'Gate', stroke: '#ff0000', description: 'North gate' });

        const { element, overlay } = showLabel(map, feature);

        expect(map.addOverlay).toHaveBeenCalledWith(overlay);
        expect(overlay.getPosition()).toEqual(coords);
        expect(element.className).toBe('ol-label');
        expect(element.textContent).toContain('Gate');
        expect(element.textContent).toContain('North gate');
        expect(element.querySelector('.ol-label-edit')).toBeNull();
        expect(feature.get('measureTooltipElement')).toBe(element);
        expect(feature.get('measureTooltip')).toBe(overlay);
    });

    it('leaves the coordinates out of a point with a description or a name: the copy button names them', () => {
        for (const properties of [{ description: 'Ciao a tutti' }, { name: 'Pippo' }, { name: 'Pippo', description: 'Ciao a tutti' }]) {
            const feature = pointAt(fromLonLat([31.138658, -23.940176]), properties);
            const { element } = showLabel(fakeMap(), feature, noActions());
            expect(element.querySelector('.ol-label-value').textContent).toBe(properties.name ? '' : '-23.940176, 31.138658');
            expect(element.querySelector('.ol-label-copy').getAttribute('title')).toBe('Copy coordinates: -23.940176, 31.138658');
        }
    });

    it('shows the name of a point, no value beside it, and its description', () => {
        const both = showLabel(fakeMap(), pointAt([0, 0], { name: 'Pippo', description: 'Ciao a tutti' }), noActions()).element;
        expect(both.querySelector('.ol-label-name').textContent).toBe('Pippo');
        expect(both.querySelector('.ol-label-value').textContent).toBe('');
        expect(both.querySelector('.ol-label-description').textContent.trim()).toBe('Ciao a tutti');
    });

    it('shows the name and the value of a line or an area: edit and delete for who may change it, no button for a reader', () => {
        const line = () => new Feature({ geometry: new LineString([[0, 0], [10, 0]]), measurementType: 'length', name: 'Fence', tooltipText: '10.0 m' });
        const { element, overlay } = showLabel(fakeMap(), line(), noActions());
        expect(element.querySelector('.ol-label-name').textContent).toBe('Fence');
        expect(element.querySelector('.ol-label-value').textContent).toBe('10.0 m');
        expect(overlay.getPosition()).toEqual([10, 0]);
        expect([...element.querySelectorAll('button')].map(b => b.getAttribute('aria-label'))).toEqual(['Edit annotation', 'Delete annotation']);
        expect(showLabel(fakeMap(), line(), { ...noActions(), editable: false }).element.querySelector('button')).toBeNull();
    });

    it('writes the texts and the place again after a change, and keeps its buttons and their handlers', () => {
        const actions = noActions();
        const ring = [[0, 0], [10, 0], [10, 10], [0, 0]];
        const feature = new Feature({ geometry: new Polygon([ring]), measurementType: 'area', tooltipText: '50 m²' });
        const { element, overlay } = showLabel(fakeMap(), feature, actions);
        const [edit] = element.querySelectorAll('button');

        feature.getGeometry().setCoordinates([ring.map(([x, y]) => [x * 2, y * 2])]);
        feature.setProperties({ name: 'Roof', tooltipText: '200 m²', description: 'South side', stroke: '#12ab34' });
        updateLabel(feature);

        expect(element.querySelector('.ol-label-name').textContent).toBe('Roof');
        expect(element.querySelector('.ol-label-value').textContent).toBe('200 m²');
        expect(element.querySelector('.ol-label-description').textContent.trim()).toBe('South side');
        expect(element.style.getPropertyValue(LABEL_ACCENT)).toBe('#12ab34');
        expect(overlay.getPosition().slice(0, 2)).toEqual(feature.getGeometry().getInteriorPoint().getCoordinates().slice(0, 2));
        expect(element.querySelector('button')).toBe(edit);
        edit.click();
        expect(actions.onEdit).toHaveBeenCalledWith(feature);
    });

    it('is made hidden for a measurement of a hidden group', () => {
        const feature = pointAt([0, 0]);
        feature.setStyle([]);
        expect(showLabel(fakeMap(), feature, noActions()).element.style.display).toBe('none');
    });

    it('renders the description as Markdown, sanitised: no raw HTML, no script, no image loaded', () => {
        const description = 'Loose sections at the north end. **Chock or restack** before the next delivery\n\n'
            + '<img src=x onerror="alert(1)"><script>alert(2)</script> ![far](https://example.com/a.png) [site](javascript:alert(3))';
        const { element } = showLabel(fakeMap(), pointAt([0, 0], { name: 'Laydown C', description }), noActions());
        const text = element.querySelector('.ol-label-description');
        expect(text.querySelector('strong').textContent).toBe('Chock or restack');
        expect(text.textContent).not.toContain('**');
        expect(text.querySelector('script, img, [onerror]')).toBeNull();
        expect(text.querySelector('a[href^="javascript"]')).toBeNull();
    });

    it('has the copy button only for a point the user may not change', () => {
        const { element } = showLabel(fakeMap(), pointAt([0, 0], { name: 'Gate' }), { ...noActions(), editable: false });
        expect([...element.querySelectorAll('button')].map(b => b.getAttribute('aria-label'))).toEqual(['Copy coordinates']);
        const all = showLabel(fakeMap(), pointAt([0, 0], { name: 'Gate' }), noActions()).element;
        expect([...all.querySelectorAll('button')].map(b => b.getAttribute('aria-label')))
            .toEqual(['Move point', 'Edit annotation', 'Copy coordinates', 'Delete point']);
    });

    it('shows the coordinates of a point with neither a name nor a description, with the same point in DMS as tooltip', () => {
        const { element } = showLabel(fakeMap(), pointAt(fromLonLat([31.138658, -23.940176])), noActions());
        expect(element.querySelector('.ol-label-value').textContent).toBe('-23.940176, 31.138658');
        expect(element.querySelector('.ol-label-value').getAttribute('title')).toBe(`23\u00B056'24.63" S / 31\u00B008'19.17" E`);
    });

    it('hides its icons from screen readers', () => {
        const { element } = showLabel(fakeMap(), pointAt([0, 0], { name: 'Gate' }), noActions());
        const icons = [...element.querySelectorAll('i')];
        expect(icons.length).toBeGreaterThan(0);
        for (const i of icons) expect(i.getAttribute('aria-hidden')).toBe('true');
    });

    it('gives the point to the handlers of its edit and delete buttons, and copies its coordinates', () => {
        const actions = noActions();
        const feature = pointAt(fromLonLat([31.136198, -23.939526]));
        const { element } = showLabel(fakeMap(), feature, actions);
        /** @type {HTMLElement} */ (element.querySelector('.ol-label-edit')).click();
        expect(actions.onEdit).toHaveBeenCalledWith(feature);
        /** @type {HTMLElement} */ (element.querySelector('.ol-label-copy')).click();
        expect(copyText).toHaveBeenCalledWith('-23.939526, 31.136198');
        /** @type {HTMLElement} */ (element.querySelector('.ol-label-delete')).click();
        expect(actions.onDelete).toHaveBeenCalledWith(feature);
    });

    it('replaces the label the point had: shown again after an edit, the point has one label, with its buttons', () => {
        const map = fakeMap();
        const feature = pointAt([0, 0], { stroke: '#ffc107' });
        const first = showLabel(map, feature, noActions());
        document.body.appendChild(first.element);
        feature.set('description', 'Ciao');

        const second = showLabel(map, feature, noActions());

        expect(map.getOverlays().getArray()).toEqual([second.overlay]);
        expect(first.element.isConnected).toBe(false);
        expect(second.element.textContent).toContain('Ciao');
        expect(second.element.querySelector('.ol-label-edit')).not.toBeNull();
        expect(feature.get('measureTooltip')).toBe(second.overlay);
    });

    it('is at the place the point has now, once it is moved', () => {
        const map = fakeMap();
        const feature = pointAt(fromLonLat([9, 45]));
        showLabel(map, feature, noActions());
        feature.getGeometry().setCoordinates(fromLonLat([10, 46]));

        const { element, overlay } = showLabel(map, feature, noActions());

        expect(overlay.getPosition()).toEqual(fromLonLat([10, 46]));
        expect(element.textContent).toContain('46.000000, 10.000000');
    });
});

describe('the labels near the edges of the map', () => {
    const show = (map, coords = [1, 2]) => showLabel(map, pointAt(coords, { name: 'Gate' }));

    it('puts the popup above its point when there is room, with the arrow down', () => {
        popupSize(224, 80);
        const { overlay, element } = show(fakeMap({ pixel: [400, 300] }));
        expect(overlay.getPositioning()).toBe('bottom-center');
        expect(overlay.getOffset()).toEqual([0, -12]);
        expect(element.classList.contains(LABEL_BELOW_CLASS)).toBe(false);
    });

    it('puts it below its point when the point is within the height of the popup of the top edge', () => {
        popupSize(224, 80);
        // 60 px from the top: 60 - 12 (the offset) - 80 (the popup) is above the map
        const { overlay, element } = show(fakeMap({ pixel: [400, 60] }));
        expect(overlay.getPositioning()).toBe('top-center');
        expect(overlay.getOffset()).toEqual([0, 12]);
        expect(element.classList.contains(LABEL_BELOW_CLASS)).toBe(true);
    });

    // A phone turned and turned back left the point near the left edge: the popup centred on it was cut there
    it('moves right of a point near the left edge, its arrow still on the point, and back when the view moves', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [40, 300] });
        const { overlay, element } = show(map);
        expect(overlay.getPositioning()).toBe('bottom-center');
        expect(overlay.getOffset()).toEqual([72, -12]);
        expect(element.style.getPropertyValue(LABEL_ARROW_SHIFT)).toBe('-72px');
        map.pixel = [400, 300];
        map.dispatchEvent('moveend');
        expect(overlay.getOffset()).toEqual([0, -12]);
        expect(element.style.getPropertyValue(LABEL_ARROW_SHIFT)).toBe('0px');
        // The arrow of the style is moved by that property
        const css = readSource(__dirname, '../../../css/map-labels.css');
        expect(ruleOf(css, '.ol-label::after')).toContain(`var(${LABEL_ARROW_SHIFT}, 0px)`);
        // Never wider than a phone, its description wrapped in its width (it ran on one line, wider than the screen)
        expect(ruleOf(css, '.ol-label')).toMatch(/max-width: calc\(100vw - 1rem\);/);
        expect(ruleOf(css, '.ol-label-description')).toMatch(/white-space: normal;/);
    });

    it('goes back above its point when the view moves and the point has room again', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [400, 60] });
        const { overlay, element } = show(map);
        expect(overlay.getPositioning()).toBe('top-center');
        map.pixel = [400, 300];
        map.dispatchEvent('moveend');
        expect(overlay.getPositioning()).toBe('bottom-center');
        expect(element.classList.contains(LABEL_BELOW_CLASS)).toBe(false);
    });

    it('stops following the view once its overlay is off the map', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [400, 300] });
        const { overlay } = show(map);
        map.removeOverlay(overlay);
        map.pixel = [400, 10];
        map.dispatchEvent('moveend');
        expect(overlay.getPositioning()).toBe('bottom-center');
    });

    it('waits for the first render when the map has no size yet', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [400, 60] });
        map.getSize = () => undefined;
        const { overlay } = show(map);
        expect(overlay.getPositioning()).toBe('bottom-center');
        map.getSize = () => [800, 600];
        map.dispatchEvent('postrender');
        expect(overlay.getPositioning()).toBe('top-center');
    });
});

/**
 * The popup of a point next to the zoom buttons covered them (Zoom in and Zoom out took no tap), and on a phone the
 * popups were drawn over the open panel of layers, its sliders and buttons under them.
 */
describe('the labels and the controls of the map', () => {
    const show = (map, coords = [1, 2]) => showLabel(map, pointAt(coords, { name: 'Gate' }));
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
        const { overlay, element } = show(mapWithControls({ pixel: [40, 150] }));
        // Past them it would start at 48, 120 px from centred on its point: more than its arrow follows (112 - 12). Below its
        // point, from 162 down, it is under them
        expect(overlay.getPositioning()).toBe('top-center');
        expect(overlay.getOffset()).toEqual([72, 12]);
        // Its point at 60: past them is a move of 100, the most its arrow follows
        const near = show(mapWithControls({ pixel: [60, 150] }));
        expect(near.overlay.getPositioning()).toBe('bottom-center');
        expect(near.overlay.getOffset()).toEqual([100, -12]);
        expect(near.element.style.getPropertyValue(LABEL_ARROW_SHIFT)).toBe('-100px');
        for (const label of [element, near.element]) expect(label.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(false);
    });

    it('is left out while no place beside its point keeps it off the open panel of layers, and back once the view gives it one', () => {
        popupSize(224, 80);
        // A phone: a map 260 wide (the popup is wider than the room left of the rail) with the panel of layers open over
        // its lower half, 200 to 350 down
        const panel = boxed('raster-opacity-panel map-bottom-panel', [8, 200, 188, 150]);
        const map = mapWithControls({ size: [260, 400], pixel: [130, 240] }, panel);
        const { element } = show(map);
        // Above its point at 240 (148 to 228) and below it (252 to 332) it covers the panel
        expect(element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(true);
        // Its point higher up: above it (88 to 168), between the zoom buttons and the panel, it is shown again
        map.pixel = [130, 180];
        map.dispatchEvent('moveend');
        expect(element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(false);
        // Left out, not removed: it keeps its size, by which it is placed
        const css = readSource(__dirname, '../../../css/map-labels.css');
        expect(ruleOf(css, '.ol-label.ol-label-left-out')).toMatch(/visibility: hidden;/);
        // The box OpenLayers wraps it in took the tap meant for the button under it (Unfold layers)
        expect(css).toContain('.ol-overlay-container:has(> .ol-label-left-out),');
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
        const { element } = show(map);
        expect(element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(false);
        panelBox = [8, 200, 188, 150];
        resized.forEach(observer => observer.callback([]));
        expect(element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(true);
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
        const { overlay } = show(map);
        expect(disconnected).not.toHaveBeenCalled();
        map.removeOverlay(overlay);
        expect(disconnected).toHaveBeenCalledTimes(1);
    });
});

describe('the labels of a map share one listener of the view', () => {
    const show = (map, coords) => showLabel(map, pointAt(coords, { name: 'Gate' }));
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
        expect(popups.map(p => p.overlay.getPositioning())).toEqual(['top-center', 'bottom-center', 'top-center']);
    });

    it('reads every popup size before it writes any placement', () => {
        const calls = [];
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => { calls.push('read'); return 224; });
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(80);
        const map = fakeMap({ pixel: [400, 300] });
        const popups = [show(map, [1, 1]), show(map, [2, 2]), show(map, [3, 3])];
        for (const { overlay } of popups) {
            const set = overlay.setPositioning.bind(overlay);
            overlay.setPositioning = p => { calls.push('write'); set(p); };
        }
        calls.length = 0;
        map.pixel = [400, 20];
        map.dispatchEvent('moveend');
        // The second is below its point already
        expect(calls).toEqual(['read', 'read', 'read', 'write', 'write']);
        // Placed again where they are, nothing is written
        calls.length = 0;
        map.dispatchEvent('moveend');
        expect(calls).toEqual(['read', 'read', 'read']);
    });

    it('stops re-placing a popup whose overlay was removed, and keeps re-placing the others', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [400, 300] });
        const first = show(map, [1, 1]);
        const second = show(map, [2, 2]);
        map.removeOverlay(first.overlay);
        map.pixel = [400, 10];
        map.dispatchEvent('moveend');
        expect(first.overlay.getPositioning()).toBe('bottom-center');
        expect(second.overlay.getPositioning()).toBe('top-center');
        expect(listenerCount(map, 'moveend')).toBe(1);
    });

    it('removes the moveend listener when the last popup leaves the map, and adds it again with a new popup', () => {
        popupSize(224, 80);
        const map = fakeMap({ pixel: [400, 300] });
        const first = show(map, [1, 1]);
        const second = show(map, [2, 2]);
        map.removeOverlay(first.overlay);
        map.removeOverlay(second.overlay);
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
        expect(popups.map(p => p.overlay.getPositioning())).toEqual(['top-center', 'top-center']);
        expect(listenerCount(map, 'postrender')).toBe(0);
    });
});

/**
 * The popups of close points covered each other: on the orthophoto map "Picnic table: broken slat" was drawn over
 * "Gazebo: roof shingles lifted", whose text was cut and whose Copy coordinates button was under the other popup. The
 * popups keep off each other by the rule that keeps them off the controls: the one that comes first keeps its place, the
 * other one goes beside it, no further than its arrow reaches its point, or below its point, and is left out only when no
 * place there is free.
 */
describe('the labels of close points', () => {
    // A map 800 x 600 (its rail 64 px: the popups may be from 0 to 736 across), popups 224 x 80
    const at = (map, pixel, name) => {
        const coords = [pixel[0], pixel[1]];
        map.pixels.set(coords, pixel);
        const feature = pointAt(coords, { name });
        return { feature, coords, ...showLabel(map, feature, noActions()) };
    };
    /** The box of a popup as OpenLayers draws it: centred on its point (plus its offset), above or below it */
    const boxOf = (popup, pixel) => {
        const [dx, dy] = popup.overlay.getOffset();
        const below = popup.overlay.getPositioning().startsWith('top');
        const left = pixel[0] + dx - 112;
        const top = below ? pixel[1] + dy : pixel[1] + dy - 80;
        return { left, top, right: left + 224, bottom: top + 80 };
    };
    const meet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const GAZEBO = [400, 300];
    const PICNIC = [420, 320];

    it('puts the popup of the later point below it, where beside the one before it would be too far from its point', () => {
        popupSize(224, 80);
        const map = fakeMap();
        const gazebo = at(map, GAZEBO, 'Gazebo');
        const picnic = at(map, PICNIC, 'Picnic table');

        // The gazebo keeps its place above its point; clear of it the picnic table would be 252 px to the left of its point,
        // next to what is there
        expect(gazebo.overlay.getOffset()).toEqual([0, -12]);
        expect(picnic.overlay.getOffset()).toEqual([0, 12]);
        expect(meet(boxOf(gazebo, GAZEBO), boxOf(picnic, PICNIC))).toBe(false);
        for (const { element } of [gazebo, picnic]) expect(element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(false);
    });

    it('puts it below its point where there is no room beside, and leaves out the one that has no free place', () => {
        popupSize(224, 80);
        // A map 300 wide: a popup has 236 px across, no room beside another one
        const map = fakeMap({ size: [300, 600] });
        const a = at(map, [118, 300], 'A');
        const b = at(map, [130, 310], 'B');
        const c = at(map, [125, 330], 'C');

        expect(a.overlay.getPositioning()).toBe('bottom-center');
        expect(b.overlay.getPositioning()).toBe('top-center');
        expect(meet(boxOf(a, [118, 300]), boxOf(b, [130, 310]))).toBe(false);
        // Above its point it covers A, below it B: left out, as a popup over a control is, its point still on the map
        expect(c.element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(true);
        expect([a, b].map(p => p.element.classList.contains(LABEL_LEFT_OUT_CLASS))).toEqual([false, false]);

        // The view moves and C is clear of the others: it shows again
        map.pixels.set(c.coords, [125, 520]);
        map.dispatchEvent('moveend');
        expect(c.element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(false);
    });

    it('puts first the popup of the point the user picked last, whatever the order of the points', () => {
        popupSize(224, 80);
        const map = fakeMap();
        const gazebo = at(map, GAZEBO, 'Gazebo');
        const picnic = at(map, PICNIC, 'Picnic table');
        const shown = () => [gazebo, picnic].map(p => (p.element.classList.contains(LABEL_LEFT_OUT_CLASS) ? null : p.overlay.getOffset()));

        pickLabels(map, [picnic.feature]);

        // Above the gazebo's point is the picnic table's popup, and so is below it: the gazebo's is left out
        expect(shown()).toEqual([null, [0, -12]]);

        // Picked again later, the gazebo comes first again
        pickLabels(map, [gazebo.feature]);
        expect(shown()).toEqual([[0, -12], [0, 12]]);
    });

    it('keeps the rank of a point whose popup is shown again (after an edit)', () => {
        popupSize(224, 80);
        const map = fakeMap();
        const gazebo = at(map, GAZEBO, 'Gazebo');
        const picnic = at(map, PICNIC, 'Picnic table');
        pickLabels(map, [picnic.feature]);

        // The gazebo's popup made again (its name edited by another client, the permissions changed): not a pick
        const again = showLabel(map, gazebo.feature, noActions());
        expect(picnic.overlay.getOffset()).toEqual([0, -12]);
        expect(again.element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(true);

        // Drawn, edited or moved by the user: picked
        const edited = showLabel(map, gazebo.feature, noActions(), { picked: true });
        expect(edited.element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(false);
        expect(edited.overlay.getOffset()).toEqual([0, -12]);
        expect(picnic.overlay.getOffset()).toEqual([0, 12]);
    });

    // Labels shown on hover: the labels not shown have no size, and no other label keeps off them
    it('keeps off no popup that is not shown', () => {
        // The gazebo's label is not shown (display: none has no size)
        const hidden = element => element.textContent.includes('Gazebo') && !element.classList.contains(LABEL_OPEN_CLASS);
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function () { return hidden(this) ? 0 : 224; });
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () { return hidden(this) ? 0 : 80; });
        const map = fakeMap();
        const gazebo = at(map, GAZEBO, 'Gazebo');
        const picnic = at(map, PICNIC, 'Picnic table');
        expect(picnic.overlay.getOffset()).toEqual([0, -12]);
        expect(picnic.element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(false);

        // Shown (selected in the list), it is placed with the others; hidden again, the next label does not keep off it
        setLabelOpen(gazebo.feature, true);
        placeLabels(map);
        expect(gazebo.overlay.getOffset()).toEqual([0, -12]);
        expect(picnic.overlay.getOffset()).toEqual([0, 12]);
        setLabelOpen(gazebo.feature, false);
        placeLabels(map);
        // Gone again, it takes no room: the picnic table is back over its own point
        expect(picnic.overlay.getOffset()).toEqual([0, -12]);
    });

    // The labels of a file are made one by one and placed once, or each time: the places are the same
    it('places labels made one by one as one pass over all of them does', () => {
        popupSize(224, 80);
        const map = fakeMap();
        const points = [[400, 300], [420, 320], [380, 310], [700, 500], [410, 290], [600, 200]];
        const popups = points.map((pixel, i) => at(map, pixel, `P${i}`));
        const one = popups.map(p => [p.overlay.getPositioning(), p.overlay.getOffset(), p.element.classList.contains(LABEL_LEFT_OUT_CLASS)]);
        map.dispatchEvent('moveend');
        const all = popups.map(p => [p.overlay.getPositioning(), p.overlay.getOffset(), p.element.classList.contains(LABEL_LEFT_OUT_CLASS)]);
        expect(one).toEqual(all);
        const shown = popups.map((p, i) => ({ p, pixel: points[i] })).filter(({ p }) => !p.element.classList.contains(LABEL_LEFT_OUT_CLASS));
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
        expect(upper.overlay.getOffset()).toEqual([0, -12]);
        expect(lower.overlay.getOffset()).not.toEqual([0, -12]);
        const [u, l] = [boxOf(upper, [400, 200]), boxOf(lower, [400, 284])];
        expect(Math.max(l.top - u.bottom, u.left - l.right, l.left - u.right)).toBeGreaterThanOrEqual(8);
        // 4 px further down the popups are apart by the arrow, and the lower one keeps its place above its point
        const other = fakeMap();
        at(other, [400, 200], 'Upper');
        expect(at(other, [400, 288], 'Lower').overlay.getOffset()).toEqual([0, -12]);
    });
});

describe('the move handle of the label of a point', () => {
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
        const { element, overlay } = showLabel(fakeMap(), feature, actions);
        const handle = /** @type {HTMLElement} */ (element.querySelector('.ol-label-move'));
        const pointer = (type, x, y, init = {}) => handle.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 7, button: 0, bubbles: true, cancelable: true, ...init }));
        return { actions, feature, element, overlay, handle, pointer };
    }
    const at = feature => feature.getGeometry().getCoordinates();

    it('moves the point and its popup by the distance the pointer moves, and reports the move on release', () => {
        const { actions, feature, element, overlay, pointer } = shown();
        pointer('pointerdown', 10, 10);
        expect(captured.has(7)).toBe(true);
        expect(element.classList.contains('ol-label-moving')).toBe(true);
        pointer('pointermove', 110, 60);
        expect(at(feature)).toEqual([1100, 2050]);
        expect(overlay.getPosition()).toEqual([1100, 2050]);
        expect(actions.onMoved).not.toHaveBeenCalled();
        pointer('pointerup', 110, 60);
        expect(actions.onMoved).toHaveBeenCalledWith(feature, [1000, 2000]);
        expect(at(feature)).toEqual([1100, 2050]);
        expect(captured.has(7)).toBe(false);
        expect(element.classList.contains('ol-label-moving')).toBe(false);
    });

    it('puts the point back on Esc while it drags, and reports no move', () => {
        const { actions, feature, overlay, pointer } = shown();
        pointer('pointerdown', 10, 10);
        pointer('pointermove', 60, 10);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        expect(at(feature)).toEqual([1000, 2000]);
        expect(overlay.getPosition()).toEqual([1000, 2000]);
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

describe('the colour of a label comes from a file', () => {
    const INJECTED = 'red;position:fixed;inset:0;z-index:99999;background:url(https://evil/x)';

    it('is the accent of the label only when it is a hexadecimal colour', () => {
        const feature = pointAt([0, 0], { name: 'Gate', stroke: '#12ab34' });
        const { element } = showLabel(fakeMap(), feature, noActions());
        expect(element.style.getPropertyValue(LABEL_ACCENT)).toBe('#12ab34');

        feature.set('stroke', INJECTED);
        updateLabel(feature);

        // The default of the style takes its place (var(--ol-label-accent, ...))
        expect(element.style.getPropertyValue(LABEL_ACCENT)).toBe('');
        expect(element.outerHTML).not.toContain('evil');
        expect(element.outerHTML).not.toContain('position:fixed');
    });
});

/** A label of any kind: open it grows from where it was, and it takes its place among the others */
describe('the labels of a map together', () => {
    const sized = () => popupSize(120, 24);
    const boxOf = ({ overlay }, [x, y], [width, height] = [120, 24]) => {
        const [dx, dy] = overlay.getOffset();
        const top = overlay.getPositioning().startsWith('top') ? y + dy : y + dy - height;
        return { left: x + dx - width / 2, top, right: x + dx + width / 2, bottom: top + height };
    };
    const meet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

    it('leaves out a label whose anchor is outside the map, without measuring it, until the view brings it back', () => {
        const read = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(120);
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(24);
        const map = fakeMap({ pixel: [900, 300] });

        const { element } = showLabel(map, pointAt([1, 2], { name: 'Gate' }));

        expect(element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(true);
        expect(read).not.toHaveBeenCalled();
        map.pixel = [400, 300];
        map.dispatchEvent('moveend');
        expect(element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(false);
    });

    /** A map of 800 x 600 whose view starts at the pixel `origin` of its coordinates, 1 px each */
    function pannedMap(origin) {
        const map = fakeMap();
        return Object.assign(map, {
            origin,
            getPixelFromCoordinate: ([x, y]) => [x - map.origin[0], y - map.origin[1]],
            getCoordinateFromPixel: ([x, y]) => [x + map.origin[0], y + map.origin[1]]
        });
    }

    it.each([
        ['a line', new LineString([[0, 300], [5000, 300]]), [5000, 300]],
        ['an area', new Polygon([[[0, 0], [5000, 0], [5000, 5000], [0, 5000], [0, 0]]]), [2500, 2500]]
    ])('hangs the label of %s from the part in view while its usual place is outside, at rest and under the pointer', (_, geometry, usual) => {
        sized();
        const map = pannedMap([100, 100]);
        const feature = new Feature({ geometry, measurementType: geometry instanceof Polygon ? 'area' : 'length', tooltipText: '5 km' });
        const label = showLabel(map, feature);
        const inView = () => {
            const { left, top, right, bottom } = boxOf(label, map.getPixelFromCoordinate(label.overlay.getPosition()));
            return !label.element.classList.contains(LABEL_LEFT_OUT_CLASS) && left >= 0 && top >= 0 && right <= 800 - 64 && bottom <= 600;
        };
        const onIt = () => geometry.intersectsCoordinate(label.overlay.getPosition());
        expect([inView(), onIt()]).toEqual([true, true]);

        setLabelOpen(feature, true, true);
        placeHoveredLabel(map, feature);
        expect([inView(), onIt()]).toEqual([true, true]);

        // The usual place comes into view: the label hangs from it again
        map.origin = [usual[0] - 400, usual[1] - 300];
        map.dispatchEvent('moveend');
        expect(label.overlay.getPosition().slice(0, 2)).toEqual(usual);

        // Nothing of it in view
        map.origin = [9000, 9000];
        map.dispatchEvent('moveend');
        expect(label.element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(true);
    });

    it('never puts the label of a point and that of an area over each other', () => {
        sized();
        const map = fakeMap();
        const coords = [400, 300];
        const interior = [410, 305];
        const area = new Feature({ geometry: new Polygon([[[0, 0], [1, 0], [1, 1], [0, 0]]]), measurementType: 'area', tooltipText: '1 m²' });
        map.pixels.set(coords, coords);
        map.pixels.set(area.getGeometry().getInteriorPoint().getCoordinates(), interior);

        const point = showLabel(map, pointAt(coords, { name: 'Gate' }));
        const label = showLabel(map, area);

        expect(label.element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(false);
        expect(meet(boxOf(point, coords), boxOf(label, interior))).toBe(false);
    });

    it('starts a label below its anchor under the reference drawn there', () => {
        sized();
        const { overlay } = showLabel(fakeMap({ pixel: [400, 20] }), pointAt([1, 2], { name: 'Gate', ref: 'A-1' }));
        expect(overlay.getPositioning()).toBe('top-center');
        expect(overlay.getOffset()).toEqual([0, 34]);
    });

    it('grows an open label from where it was, keeps it there until it closes, and places the others around it', () => {
        // Open: 200 x 100, at rest 120 x 24
        const size = (element, rest, open) => (element.classList.contains(LABEL_OPEN_CLASS) ? open : rest);
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function () { return size(this, 120, 200); });
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () { return size(this, 24, 100); });
        const map = fakeMap();
        const [low, high] = [[400, 300], [530, 250]];
        map.pixels.set(low, low);
        map.pixels.set(high, high);
        const feature = pointAt(low, { name: 'Gate' });
        const gate = showLabel(map, feature);
        const other = showLabel(map, pointAt(high, { name: 'Hut' }));
        expect(other.overlay.getOffset()).toEqual([0, -12]);

        setLabelOpen(feature, true);
        placeLabels(map);

        // The same bottom edge over its point: it grows up, under the pointer that opened it
        expect(gate.overlay.getPositioning()).toBe('bottom-center');
        expect(gate.overlay.getOffset()).toEqual([0, -12]);
        expect(meet(boxOf(gate, low, [200, 100]), boxOf(other, high))).toBe(false);

        // A pan that leaves it whole in the map: the label stays on its side and at its place while open
        map.pixels.set(low, [400, 120]);
        map.dispatchEvent('moveend');
        expect(gate.overlay.getPositioning()).toBe('bottom-center');
        expect(gate.overlay.getOffset()).toEqual([0, -12]);

        // Its point near the top of the map, where the label would be cut: it goes below its point
        map.pixels.set(low, [400, 60]);
        map.dispatchEvent('moveend');
        expect(gate.overlay.getPositioning()).toBe('top-center');
        expect(gate.overlay.getOffset()).toEqual([0, 12]);

        setLabelOpen(feature, false);
        placeLabels(map);
        expect(gate.overlay.getPositioning()).toBe('bottom-center');
        expect(gate.overlay.getOffset()).toEqual([0, -12]);
    });

    /** The state of labels: [positioning, offset, left out] of each */
    const stateOf = labels => labels.map(({ overlay, element }) => [overlay.getPositioning(), overlay.getOffset(), element.classList.contains(LABEL_LEFT_OUT_CLASS)]);
    /** A map with a label at each pixel (120 x 24 at rest, 200 x 100 open) and a view whose resolution is `zoom.resolution` */
    function labelsAt(pixels) {
        const size = (element, rest, open) => (element.classList.contains(LABEL_OPEN_CLASS) ? open : rest);
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function () { return size(this, 120, 200); });
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () { return size(this, 24, 100); });
        const zoom = { resolution: 1 };
        const map = Object.assign(fakeMap(), { getView: () => ({ getResolution: () => zoom.resolution }) });
        const labels = pixels.map((pixel, i) => {
            map.pixels.set(pixel, pixel);
            const feature = pointAt(pixel, { name: `L${i}` });
            return { feature, coords: pixel, ...showLabel(map, feature) };
        });
        return { map, zoom, labels };
    }
    const hover = (map, feature, on) => {
        setLabelOpen(feature, on, on);
        placeHoveredLabel(map, feature);
    };

    it('opens the label under the pointer over the others, which stay where they are, and puts it back when it closes', () => {
        // The second is moved aside by the first, the third is below its point, the last has no place at all
        const { map, labels } = labelsAt([[400, 300], [490, 300], [430, 300], [420, 300]]);
        const rest = stateOf(labels);
        expect(rest.map(([, , leftOut]) => leftOut)).toEqual([false, false, false, true]);
        const writes = labels.map(({ overlay }) => vi.spyOn(overlay, 'setOffset'));
        const looked = vi.spyOn(map, 'getPixelFromCoordinate');

        labels.forEach((label, i) => {
            writes.forEach(write => write.mockClear());
            hover(map, label.feature, true);
            const open = stateOf(labels);
            expect(open[i][2]).toBe(false);
            // On the side it was on, from the place it had
            if (!rest[i][2]) expect(open[i]).toEqual(rest[i]);
            expect(open.toSpliced(i, 1)).toEqual(rest.toSpliced(i, 1));
            expect(label.element.classList.contains(LABEL_HOVERED_CLASS)).toBe(true);

            hover(map, label.feature, false);
            expect(stateOf(labels)[i][2]).toBe(rest[i][2]);
            if (!rest[i][2]) expect(stateOf(labels)[i]).toEqual(rest[i]);
            writes.forEach((write, other) => { if (other !== i) expect(write).not.toHaveBeenCalled(); });
        });
        // Each label alone, when it opened and when it closed: no pass over the others, for the one left out at rest either
        expect(looked).toHaveBeenCalledTimes(2 * labels.length);
        const css = readSource(__dirname, '../../../css/map-labels.css');
        const level = name => Number(/z-index:\s*(\d+)/.exec(ruleOf(css, `.ol-overlay-container:has(> .${name})`))[1]);
        expect(level(LABEL_HOVERED_CLASS)).toBeGreaterThan(level(LABEL_OPEN_CLASS));
    });

    it('gives the others their room back when a label they were all placed around closes', () => {
        const { map, labels } = labelsAt([[400, 300], [530, 250], [400, 220]]);
        const rest = stateOf(labels);
        expect(rest).toEqual(labels.map(() => ['bottom-center', [0, -12], false]));
        hover(map, labels[0].feature, true);
        // A zoom with the pointer over it: the second is moved aside, the third left out
        map.dispatchEvent('moveend');
        expect(stateOf(labels).slice(1)).toEqual([['bottom-center', [38, -12], false], [expect.anything(), expect.anything(), true]]);

        hover(map, labels[0].feature, false);

        expect(stateOf(labels)).toEqual(rest);
    });

    it('places the open labels again after a zoom, not after a pan, and leaves out one that has no place then', () => {
        const { map, zoom, labels } = labelsAt([[400, 400], [500, 340]]);
        const [first, second] = labels;
        labels.forEach(({ feature }) => setLabelOpen(feature, true));
        pickLabels(map, [second.feature, first.feature]);
        // Clear of the first (300 to 500 across) by a move of 108? No: past its arrow. Below its point it is over it too
        expect(stateOf(labels)).toEqual([['bottom-center', [0, -12], false], [expect.anything(), expect.anything(), true]]);

        // The map fits them: they are far apart
        zoom.resolution = 0.5;
        map.pixels.set(second.coords, [590, 340]);
        map.dispatchEvent('moveend');
        expect(stateOf(labels)).toEqual([['bottom-center', [0, -12], false], ['bottom-center', [18, -12], false]]);
        // A pan keeps the places
        map.pixels.set(first.coords, [300, 400]);
        map.pixels.set(second.coords, [490, 340]);
        map.dispatchEvent('moveend');
        expect(second.overlay.getOffset()).toEqual([18, -12]);
        // A zoom that parts them gives it its own place
        zoom.resolution = 0.25;
        map.pixels.set(second.coords, [600, 340]);
        map.dispatchEvent('moveend');
        expect(second.overlay.getOffset()).toEqual([0, -12]);
    });

    it('shows the label under the pointer even where none is free beside its annotation: at the nearest place off the controls', () => {
        const { map, labels } = labelsAt([[60, 300], [400, 300]]);
        // A panel over the left of the map: no place beside the point is off it; the nearest is over it, 8 px clear
        const target = document.createElement('div');
        const container = document.createElement('div');
        container.className = 'map-container';
        const panel = document.createElement('div');
        panel.className = 'ol-control';
        const box = (left, top, right, bottom) => () => /** @type {DOMRect} */ ({ left, top, right, bottom, width: right - left, height: bottom - top });
        vi.spyOn(panel, 'getBoundingClientRect').mockImplementation(box(0, 150, 600, 350));
        vi.spyOn(target, 'getBoundingClientRect').mockImplementation(box(0, 0, 800, 600));
        container.append(target, panel);
        document.body.append(container);
        Object.assign(map, { getTargetElement: () => target });
        map.dispatchEvent('moveend');
        expect(stateOf(labels)[0][2]).toBe(true);

        hover(map, labels[0].feature, true);

        const [left, top] = [60 + labels[0].overlay.getOffset()[0] - 100, 300 + labels[0].overlay.getOffset()[1]];
        expect(stateOf(labels)[0][2]).toBe(false);
        expect(left).toBe(0);
        expect(labels[0].overlay.getPositioning().startsWith('top') ? top : top - 100).toBe(42);
        container.remove();
    });

    it('places a label that would grow out of the map inside it', () => {
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(120);
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () { return this.classList.contains(LABEL_OPEN_CLASS) ? 100 : 24; });
        const map = fakeMap({ pixel: [400, 60] });
        const feature = pointAt([1, 2], { name: 'Gate' });
        const { overlay } = showLabel(map, feature);

        setLabelOpen(feature, true);
        placeLabels(map);

        // At rest over the point, 24 to 48; open and 100 high it would start at -52: moved down until its top is in the map
        expect(overlay.getOffset()).toEqual([0, 40]);
    });

    it('takes no room for a label shown on hover only, until it is open', () => {
        sized();
        const viewport = document.createElement('div');
        viewport.classList.add(LABELS_ON_HOVER_CLASS);
        const map = Object.assign(fakeMap(), { getViewport: () => viewport });
        const coords = [400, 300];
        const hidden = showLabel(map, pointAt(coords, { name: 'Gate' }));
        const feature = pointAt(coords, { name: 'Hut' });
        const open = showLabel(map, feature);

        setLabelOpen(feature, true);
        placeLabels(map);

        expect(open.overlay.getOffset()).toEqual([0, -12]);
        expect(hidden.element.classList.contains(LABEL_LEFT_OUT_CLASS)).toBe(false);
    });

    it('keeps a press on a button to itself, and lets the map have the others', () => {
        const { element } = showLabel(fakeMap(), pointAt([0, 0], { name: 'Gate' }), noActions());
        const seen = vi.fn();
        const viewport = document.createElement('div');
        viewport.appendChild(element);
        viewport.addEventListener('pointerdown', seen);

        element.querySelector('.ol-label-name').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        element.querySelector('.ol-label-copy').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

        expect(seen).toHaveBeenCalledTimes(1);
    });
});

describe('the label of an annotation in both themes', () => {
    const css = readSource(__dirname, '../../../css/map-labels.css');

    it('is dark, as the panels over the map, its arrows too, with text that reads on it', () => {
        expect(ruleOf(css, '.ol-label')).toMatch(/--ol-label-background:\s*rgba\(var\(--ddb-shade-rgb\), 0\.85\)/);
        expect(ruleOf(css, '.ol-label')).toMatch(/color:\s*var\(--ddb-text-on-dark\)/);
        expect(ruleOf(css, '.ol-label::after')).toMatch(/border-top:\s*0\.5rem solid var\(--ol-label-background\)/);
        expect(ruleOf(css, '.ol-label-below::after')).toMatch(/border-bottom:\s*0\.5rem solid var\(--ol-label-background\)/);
    });

    it('takes no pointer event while a tool, the edit mode, a drawing or a selection has the pointer', () => {
        expect(css).toMatch(/\.ol-labels-inert \.ol-overlay-container:has\(> \.ol-label\),\s*\.map-container:has\(\.ol-selection button\.active\) \.ol-overlay-container:has\(> \.ol-label\) \{\s*pointer-events: none !important;/);
    });
});
