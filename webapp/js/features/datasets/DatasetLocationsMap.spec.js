/**
 * The overview map shows a pin per dataset with a location and none for the others, opens a
 * popup for a pin (kept off the controls of the map), resets its view, shows the names of the datasets on demand, zooms
 * into a cluster and cleans up with the page. OpenLayers' map is replaced by a stand-in that records
 * what the component asks of it (the pins, layers and styles are real).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { toLonLat } from 'ol/proj';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const olMap = vi.hoisted(() => ({ current: null }));

vi.mock('ol', async () => {
    const { default: Observable } = await vi.importActual('ol/Observable');
    class FakeView {
        constructor(options) {
            this.options = options; this.fit = vi.fn(); this.animate = vi.fn();
            this.getCenter = () => this.options.center;
            // Map units per pixel: a world view until a test zooms in
            this.resolution = 10000;
            this.getResolution = () => this.resolution;
        }
    }
    class FakeMap extends Observable {
        constructor(options) {
            super();
            this.options = options;
            this.overlays = [];
            this.target = options.target;
            this.view = options.view;
            this.addOverlay = vi.fn(overlay => this.overlays.push(overlay));
            this.removeOverlay = vi.fn();
            this.setTarget = vi.fn();
            this.dispose = vi.fn();
            this.updateSize = vi.fn();
            this.setPixelRatio = vi.fn();
            this.renderSync = vi.fn();
            this.getView = () => this.view;
            // The size the fit pads by, and the element that carries the reserve tokens
            this.size = [1000, 500];
            this.getSize = () => this.size;
            this.getTargetElement = () => this.target;
            // Where the pin of the popup is on the map (the centre of the view is at the centre of the map); the viewport
            // is the target here. A coordinate from a pixel names the pixel
            this.pixel = [400, 300];
            this.getPixelFromCoordinate = coordinate => (coordinate === this.view.getCenter() ? [this.size[0] / 2, this.size[1] / 2] : this.pixel);
            this.getCoordinateFromPixel = pixel => ['at', ...pixel];
            this.getViewport = () => this.target;
            this.hit = null;
            this.forEachFeatureAtPixel = vi.fn((pixel, callback, o) => {
                const layer = options.layers[1];
                return o.layerFilter(layer) ? this.hit : undefined;
            });
            olMap.current = this;
        }
        getLayers() { return { removeAt: vi.fn(), insertAt: vi.fn() }; }
    }
    return { Map: FakeMap, View: FakeView };
});
vi.mock('ol/Overlay', () => ({
    default: class FakeOverlay {
        constructor(options) {
            this.options = options;
            this.position = undefined;
            this.setPosition = vi.fn(position => { this.position = position; });
            this.setPositioning = vi.fn();
            this.setOffset = vi.fn();
        }
        getPosition() { return this.position; }
    }
}));
const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('vue-router', () => ({ useRouter: () => router }));

const { default: DatasetLocationsMap } = await import('./DatasetLocationsMap.vue');
const { FIT_OPTIONS } = await import('@/libs/map/mapUtils');
const { bboxExtent } = await import('@/libs/map/mapUtils');

const group = (org, datasets, orgName) => ({ org, orgName, datasets });
const ds = (slug, bbox, name) => ({ slug, name, bbox });

let wrapper;
let observed;
// Where a test mounts the map (a page around it), else nowhere in the document
let attachTo;
beforeEach(() => {
    router.push.mockClear();
    localStorage.clear();
    globalThis.ResizeObserver = class {
        constructor(callback) { this.callback = callback; observed = this; this.disconnect = vi.fn(); }
        observe() {}
    };
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    attachTo?.remove();
    attachTo = undefined;
});

function render(props = {}) {
    wrapper = mount(DatasetLocationsMap, {
        attachTo,
        props: { groups: [], loading: false, ...props },
        global: {
            plugins: [PrimeVue],
            stubs: { RouterLink: { props: ['to'], template: '<a class="rl" :data-to="JSON.stringify(to)"><slot /></a>' } }
        }
    });
    return wrapper;
}
const map = () => olMap.current;
const pinSource = () => map().options.layers[1].getSource().getSource();
const slugs = () => pinSource().getFeatures().map(f => f.get('slug')).sort();
/** What the pointer finds on the map: a cluster of the pins with these slugs. */
const pointAt = (...ofSlugs) => {
    const members = pinSource().getFeatures().filter(f => ofSlugs.includes(f.get('slug')));
    map().hit = { get: () => members };
};

describe('DatasetLocationsMap canvas ratio', () => {
    afterEach(() => vi.unstubAllGlobals());

    it.each([[3, 2], [2, 2], [1.5, 1.5], [1, 1]])('draws at min(devicePixelRatio, 2): %s gives %s', async (dpr, applied) => {
        vi.stubGlobal('devicePixelRatio', dpr);
        render();
        await flushPromises();
        expect(map().options.pixelRatio).toBe(applied);
    });

    it('applies the ratio again when the screen changes, and stops with the page', async () => {
        let onChange;
        const stop = vi.fn();
        vi.stubGlobal('matchMedia', () => ({ addEventListener: (type, fn) => { onChange = fn; }, removeEventListener: stop }));
        vi.stubGlobal('devicePixelRatio', 1);
        render();
        await flushPromises();
        vi.stubGlobal('devicePixelRatio', 2);
        onChange();
        expect(map().setPixelRatio).toHaveBeenCalledWith(2);
        wrapper.unmount();
        wrapper = null;
        expect(stop).toHaveBeenCalled();
    });
});

describe('DatasetLocationsMap pins', () => {
    it('creates the map with the basemap as layer 0 and a pin for each dataset with a location', async () => {
        render({ groups: [group('acme', [ds('a', [10, 40, 12, 42], 'A'), ds('b', null, 'B'), ds('c', [0, 0, 0, 0], 'C')])] });
        await flushPromises();
        expect(map().options.layers).toHaveLength(4);
        expect(map().options.layers[0].getSource).toBeTypeOf('function'); // the basemap tiles
        expect(slugs()).toEqual(['a']);
        expect(map().options.target).toBe(wrapper.find('.dlm-map').element);
    });

    it('pins a dataset at its point when it has one, not at the centre of its box', async () => {
        // New York and Rome: the centre of the box is in the Atlantic
        render({ groups: [group('acme', [{ slug: 'two', bbox: [-74, 40.5, 12.6, 42], point: [12.5, 41.9] }, ds('one', [10, 40, 12, 42])])] });
        await flushPromises();
        const pin = slug => pinSource().getFeatures().find(f => f.get('slug') === slug).getGeometry().getCoordinates();
        const [x, y] = pin('two');
        const [lon, lat] = toLonLat([x, y]);
        expect(lon).toBeCloseTo(12.5, 6);
        expect(lat).toBeCloseTo(41.9, 6);
        expect(pinSource().getFeatures().find(f => f.get('slug') === 'two').get('bbox')).toEqual([-74, 40.5, 12.6, 42]);
    });

    it('adds the pins of groups as they arrive and starts again from a new set', async () => {
        render({ groups: [group('a', [ds('a1', [10, 40, 12, 42])])] });
        await flushPromises();
        expect(slugs()).toEqual(['a1']);
        await wrapper.setProps({ groups: [group('a', [ds('a1', [10, 40, 12, 42])]), group('b', [ds('b1', [20, 30, 21, 31])])] });
        expect(slugs()).toEqual(['a1', 'b1']);
        await wrapper.setProps({ groups: [group('c', [ds('c1', [1, 1, 2, 2])])] });
        expect(slugs()).toEqual(['c1']);
        await wrapper.setProps({ groups: [] });
        expect(slugs()).toEqual([]);
    });

    it('fits the view to the pins while the user has not moved the map', async () => {
        render({ groups: [group('a', [ds('a1', [10, 40, 12, 42]), ds('a2', [20, 30, 21, 31])])] });
        await flushPromises();
        const [extent, options] = map().view.fit.mock.lastCall;
        expect(extent).toEqual(pinSource().getExtent());
        // 10% of the map (1000 x 500) around the pins and the reserves of the rail (4rem) and the bottom controls (4rem)
        expect(options).toEqual({ ...FIT_OPTIONS, padding: [50, 164, 114, 100], duration: 0 });

        map().view.fit.mockClear();
        await wrapper.setProps({ groups: [group('a', [ds('a1', [10, 40, 12, 42]), ds('a2', [20, 30, 21, 31])]), group('b', [ds('b1', [50, 50, 51, 51])])] });
        expect(map().view.fit).toHaveBeenCalledTimes(1);

        // The final fit animates once everything has arrived
        await wrapper.setProps({ loading: true });
        map().view.fit.mockClear();
        await wrapper.setProps({ loading: false });
        expect(map().view.fit.mock.lastCall[1]).toEqual({ ...FIT_OPTIONS, padding: [50, 164, 114, 100] });
    });

    it('pads the fit by 10% of the map and the reserves read from the map, not by fixed pixels', async () => {
        render({ groups: [group('a', [ds('a1', [10, 40, 12, 42]), ds('a2', [20, 30, 21, 31])])] });
        await flushPromises();
        // The element that carries the tokens must be in the document for its computed style
        const target = document.createElement('div');
        target.style.setProperty('--map-rail-reserve', '100px');
        target.style.setProperty('--map-bottom-reserve', '30px');
        document.body.appendChild(target);
        map().target = target;
        map().size = [800, 600];
        map().view.fit.mockClear();
        await wrapper.find('.dlm-tools button').trigger('click');
        expect(map().view.fit.mock.lastCall[1].padding).toEqual([60, 180, 90, 80]);
        target.remove();
    });

    it('marks the map as a map-container, which defines the reserve tokens', async () => {
        render();
        await flushPromises();
        expect(wrapper.find('.dlm-map-wrap').classes()).toContain('map-container');
    });

    it('stops following the pins once the user touches the map', async () => {
        render({ groups: [group('a', [ds('a1', [10, 40, 12, 42])]), group('b', [ds('b1', [20, 30, 21, 31])])] });
        await flushPromises();
        await wrapper.find('.dlm-map').trigger('pointerdown');
        map().view.fit.mockClear();
        await wrapper.setProps({ groups: [group('a', [ds('a1', [10, 40, 12, 42])]), group('b', [ds('b1', [20, 30, 21, 31])]), group('c', [ds('c1', [60, 60, 61, 61])])] });
        expect(map().view.fit).not.toHaveBeenCalled();
    });

    it('zooms to a place, not to an extent, for a single pin', async () => {
        render({ groups: [group('a', [ds('a1', [10, 40, 12, 42])])] });
        await flushPromises();
        expect(map().view.fit).not.toHaveBeenCalled();
        expect(map().view.animate).toHaveBeenCalledWith(expect.objectContaining({ zoom: 13, center: pinSource().getFeatures()[0].getGeometry().getCoordinates() }));
    });
});

describe('DatasetLocationsMap without a location', () => {
    it('pins only the datasets that have one and lists none of the others', async () => {
        render({ groups: [group('acme', [ds('a', [1, 1, 2, 2], 'A'), ds('none', null, 'No place')], 'Acme')] });
        await flushPromises();
        expect(pinSource().getFeatures().map(f => f.get('slug'))).toEqual(['a']);
        expect(wrapper.text()).not.toContain('No place');
    });
});

describe('DatasetLocationsMap states', () => {
    it('says so when there is nothing to show, but not while it is still loading', async () => {
        render({ groups: [], loading: true });
        await flushPromises();
        expect(wrapper.find('.dlm-empty').exists()).toBe(false);
        expect(wrapper.find('.dlm-status').exists()).toBe(true);
        await wrapper.setProps({ loading: false });
        expect(wrapper.find('.dlm-empty').exists()).toBe(true);
        expect(wrapper.find('.dlm-status').exists()).toBe(false);
    });

    it('shows a legend of the organizations only when there are several', async () => {
        render({ groups: [group('a', [ds('a1', [1, 1, 2, 2])], 'Org A')] });
        await flushPromises();
        expect(wrapper.find('.dlm-legend').exists()).toBe(false);
        await wrapper.setProps({ groups: [group('a', [ds('a1', [1, 1, 2, 2])], 'Org A'), group('b', [ds('b1', [3, 3, 4, 4])], 'Org B')] });
        expect(wrapper.findAll('.dlm-legend li').map(li => li.text())).toEqual(['Org A', 'Org B']);
    });

    it('shows the logo of an organization in the legend beside its colour, and nothing more for one without a logo', async () => {
        render({ groups: [
            { ...group('a', [ds('a1', [1, 1, 2, 2])], 'Org A'), logoUrl: '/orgs/a/logo?v=1' },
            group('b', [ds('b1', [3, 3, 4, 4])], 'Org B')
        ] });
        await flushPromises();
        const [first, second] = wrapper.findAll('.dlm-legend li');
        expect(first.find('img').attributes('src')).toBe('/orgs/a/logo?v=1');
        expect(first.find('.dlm-swatch').exists()).toBe(true);
        expect(second.find('img').exists()).toBe(false);
        expect(second.find('.org-logo').exists()).toBe(false);
    });

    it('keeps the colours of the legend apart after the set was narrowed to one organization and widened again', async () => {
        const groups = [
            group('a', [ds('a1', [1, 1, 2, 2])], 'Org A'),
            group('b', [ds('b1', [3, 3, 4, 4])], 'Org B'),
            group('c', [ds('c1', [5, 5, 6, 6])], 'Org C')
        ];
        render({ groups: [groups[2]] });
        await flushPromises();
        await wrapper.setProps({ groups: [] });
        await wrapper.setProps({ groups });
        const swatches = wrapper.findAll('.dlm-legend .dlm-swatch').map(s => s.element.style.background);
        expect(swatches).toHaveLength(3);
        expect(new Set(swatches).size).toBe(3);
    });

    it('colours each organization the same whatever order the groups arrive in', async () => {
        const a = group('a', [ds('a1', [1, 1, 2, 2])], 'Org A');
        const b = group('b', [ds('b1', [3, 3, 4, 4])], 'Org B');
        const c = group('c', [ds('c1', [5, 5, 6, 6])], 'Org C');
        const swatchesOf = async arrivals => {
            render({ groups: [], organizations: ['c', 'a', 'b'] });
            await flushPromises();
            for (let i = 1; i <= arrivals.length; i++) await wrapper.setProps({ groups: arrivals.slice(0, i) });
            const swatches = Object.fromEntries(wrapper.findAll('.dlm-legend li').map(li =>
                [li.text(), li.find('.dlm-swatch').element.style.background]));
            wrapper.unmount();
            wrapper = null;
            return swatches;
        };
        const first = await swatchesOf([a, b, c]);
        const second = await swatchesOf([c, b, a]);
        expect(Object.keys(first)).toHaveLength(3);
        expect(second).toEqual(first);
        expect(new Set(Object.values(first)).size).toBe(3);
    });
});

/**
 * A phone in portrait: the map is 358 x 560 px (its rail 64 px, the fallback of the token), the zoom buttons of
 * OpenLayers at its top left (8 to 40 px across, 8 to 76 px down) and the popup 224 x 240 px.
 */
describe('DatasetLocationsMap popup and the controls of the map', () => {
    const groups = [group('acme', [ds('a', [10, 40, 12, 42], 'Dataset A')], 'Acme')];
    const ZOOM = [8, 8, 32, 68];
    let boxes;
    let popupSize;
    beforeEach(() => {
        boxes = new Map([['dlm-map', [0, 0, 358, 560]], ['ol-zoom', ZOOM]]);
        popupSize = [224, 240];
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
            const box = [...boxes].find(([name]) => this.classList.contains(name))?.[1] ?? [0, 0, 0, 0];
            const [left, top, width, height] = typeof box === 'function' ? box() : box;
            return /** @type {DOMRect} */ ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} });
        });
        const sizeOf = index => function () { return this.classList.contains('dlm-popup') ? popupSize[index] : 0; };
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(sizeOf(0));
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(sizeOf(1));
    });
    afterEach(() => { vi.restoreAllMocks(); });

    /** Renders the map on a phone with the zoom buttons in it, and opens the popup of the pin at `pixel` */
    async function openAt(pixel, mapSize = [358, 560], ...controls) {
        render({ groups });
        await flushPromises();
        map().size = mapSize;
        boxes.set('dlm-map', [0, 0, ...mapSize]);
        for (const name of ['ol-zoom', ...controls]) {
            const control = document.createElement('div');
            control.className = `${name} ol-control`;
            map().target.appendChild(control);
        }
        map().pixel = pixel;
        // A single pin: the first fit animated the view to it
        map().view.animate.mockClear();
        pointAt('a');
        map().dispatchEvent({ type: 'click', pixel });
        await flushPromises();
        return map().overlays[0];
    }
    const popup = () => wrapper.find('.dlm-popup');

    // On a phone the popup of a cluster covered the zoom buttons, which could not be tapped while it was open
    it('is moved right, just past the zoom buttons, with its arrow back on its pin; shown whole, the map stays', async () => {
        // Centred on its pin at 122 it would span 10 to 234 across and 46 to 286 down, over the buttons (8 to 40, 8 to
        // 76): moved 38 px it starts 8 px after them and ends at 272, before the rail
        const overlay = await openAt([122, 300]);
        expect(overlay.setPositioning).toHaveBeenLastCalledWith('bottom-center');
        expect(overlay.setOffset).toHaveBeenLastCalledWith([38, -14]);
        expect(popup().attributes('style')).toContain('--dlm-popup-arrow-shift: -38px');
        expect(popup().classes()).not.toContain('dlm-popup-below');
        expect(map().view.animate).not.toHaveBeenCalled();
    });

    it('moves the map, as little as it takes and 20 px inside its edge, to show a popup that runs past it', async () => {
        // A map 300 high: no room above the pin at 250, so below it, 264 to 504: 204 px past the map, and 20 more
        await openAt([170, 250], [358, 300]);
        expect(popup().classes()).toContain('dlm-popup-below');
        expect(map().view.animate).toHaveBeenCalledTimes(1);
        expect(map().view.animate).toHaveBeenCalledWith({ center: ['at', 179, 150 + 224], duration: 200 });
    });

    it('stays above its pin, as it was, when it covers no control', async () => {
        const overlay = await openAt([170, 300]);
        expect(overlay.setOffset).toHaveBeenLastCalledWith([0, -14]);
        expect(popup().attributes('style')).toContain('--dlm-popup-arrow-shift: 0px');
    });

    it('goes below its pin when there is no room beside the buttons', async () => {
        // A map 300 px wide: the room ends at 236 and the popup past the buttons would end at 272
        const overlay = await openAt([122, 300], [300, 560]);
        expect(overlay.setPositioning).toHaveBeenLastCalledWith('top-center');
        expect(overlay.setOffset).toHaveBeenLastCalledWith([0, 14]);
        expect(popup().classes()).toContain('dlm-popup-below');
    });

    it('centres its pin when no place beside it keeps the controls free', async () => {
        // 300 x 400, a popup of 224 x 180 and a control at the bottom left too: above the pin it covers the zoom
        // buttons, below it the other control, and there is no room beside either
        boxes.set('dlm-bottom-control', [8, 320, 32, 72]);
        popupSize = [224, 180];
        const overlay = await openAt([122, 200], [300, 400], 'dlm-bottom-control');
        expect(map().view.animate).toHaveBeenCalledTimes(1);
        expect(map().view.animate).toHaveBeenCalledWith({ center: overlay.getPosition(), duration: 200 });
    });

    it('is placed again when the view has moved, without moving the map again', async () => {
        const overlay = await openAt([122, 300]);
        map().pixel = [170, 300];
        map().dispatchEvent({ type: 'moveend' });
        await flushPromises();
        expect(overlay.setOffset).toHaveBeenLastCalledWith([0, -14]);
        expect(popup().attributes('style')).toContain('--dlm-popup-arrow-shift: 0px');
        // No room above its pin after the move: below it, and the user's move is not undone
        map().pixel = [170, 250];
        map().dispatchEvent({ type: 'moveend' });
        await flushPromises();
        expect(overlay.setPositioning).toHaveBeenLastCalledWith('top-center');
        expect(map().view.animate).not.toHaveBeenCalled();
    });

    /**
     * A phone turned from 740 x 360 to 844 x 390: the map grew and OpenLayers kept its centre, so the pin, at the top edge
     * of the map where the popup had been brought into view, fell 6 px above it. The draw at the new size ends a move of
     * the view, which closed the popup as a move of the user would, before it could be placed again.
     */
    it('stays open, placed again and brought into view, when a change of the map\'s size takes its pin out of the map', async () => {
        const overlay = await openAt([170, 300]);
        map().size = [358, 600];
        boxes.set('dlm-map', [0, 0, 358, 600]);
        map().pixel = [170, -40];
        map().dispatchEvent({ type: 'moveend' });
        await flushPromises();
        expect(wrapper.find('.dlm-popup-name').exists()).toBe(true);
        expect(overlay.setPosition).not.toHaveBeenCalledWith(undefined);
        // Below its pin (no room above it), from -40 + 14 = -26: the map moves 46 px to show it whole 20 px inside the top
        expect(overlay.setPositioning).toHaveBeenLastCalledWith('top-center');
        expect(map().view.animate).toHaveBeenCalledWith({ center: ['at', 179, 300 - 46], duration: 200 });
    });

    it('is placed once for a change of size, by the move the draw at the new size ends, and closes on a move of the user after it', async () => {
        const overlay = await openAt([170, 300]);
        // The draw at the new size ends a move of the view (OpenLayers' moveend), as it does in the browser
        map().renderSync.mockImplementation(() => map().dispatchEvent({ type: 'moveend' }));
        map().size = [358, 600];
        boxes.set('dlm-map', [0, 0, 358, 600]);
        map().pixel = [170, -40];
        observed.callback();
        await flushPromises();
        expect(wrapper.find('.dlm-popup-name').exists()).toBe(true);
        // One move to show the popup (the view, which still follows the pins, is fitted to them too, at once)
        expect(map().view.animate.mock.calls.filter(([options]) => options.duration === 200)).toEqual([[{ center: ['at', 179, 300 - 46], duration: 200 }]]);
        // The user drags the pin out of the map at that size: the popup closes
        map().view.animate.mockClear();
        map().pixel = [170, 640];
        map().dispatchEvent({ type: 'moveend' });
        await flushPromises();
        expect(wrapper.find('.dlm-popup-name').exists()).toBe(false);
        expect(overlay.setPosition).toHaveBeenLastCalledWith(undefined);
        expect(map().view.animate).not.toHaveBeenCalled();
    });

    // A phone turned: the popup is placed for the new size (once the map has drawn at it), and the map moves to show it
    it('is placed again, and brought into view, when the map changes size', async () => {
        const overlay = await openAt([170, 300]);
        expect(map().view.animate).not.toHaveBeenCalled();
        map().pixel = [170, 250];
        map().size = [358, 300];
        boxes.set('dlm-map', [0, 0, 358, 300]);
        observed.callback();
        await flushPromises();
        expect(map().renderSync).toHaveBeenCalledTimes(1);
        expect(overlay.setPositioning).toHaveBeenLastCalledWith('top-center');
        expect(map().view.animate).toHaveBeenCalledWith({ center: ['at', 179, 150 + 224], duration: 200 });
    });

    /**
     * A phone turned to landscape, 740 x 360: the page (56 px down, below the header, 304 high) scrolls, and holds the
     * map 714 x 278 at 232 px down, so only its top 128 px are on the screen. The popup of a pin opened there ran past
     * the bottom of the screen, with its "Open" buttons: nothing brought the rest of the map on the screen.
     */
    it('scrolls the page to show the whole map, then places the popup in the part on the screen and shows it there', async () => {
        vi.stubGlobal('innerWidth', 740);
        vi.stubGlobal('innerHeight', 360);
        vi.stubGlobal('visualViewport', undefined);
        attachTo = document.createElement('div');
        attachTo.className = 'dlm-page';
        attachTo.style.overflowX = 'auto';
        attachTo.style.overflowY = 'auto';
        document.body.appendChild(attachTo);
        let scrolled = 0;
        vi.spyOn(attachTo, 'scrollTop', 'get').mockImplementation(() => scrolled);
        vi.spyOn(attachTo, 'scrollTop', 'set').mockImplementation(value => { scrolled = value; });
        vi.spyOn(attachTo, 'clientWidth', 'get').mockReturnValue(740);
        vi.spyOn(attachTo, 'clientHeight', 'get').mockReturnValue(304);
        boxes.set('dlm-page', [0, 56, 740, 304]);

        render({ groups });
        await flushPromises();
        map().size = [714, 278];
        boxes.set('dlm-map', () => [13, 232 - scrolled, 714, 278]);
        const zoom = document.createElement('div');
        zoom.className = 'ol-zoom ol-control';
        map().target.appendChild(zoom);
        boxes.set('ol-zoom', () => [21, 240 - scrolled, 32, 68]);
        map().view.animate.mockClear();
        map().pixel = [300, 100];
        pointAt('a');
        map().dispatchEvent({ type: 'click', pixel: [300, 100] });
        await flushPromises();
        vi.unstubAllGlobals();

        // The map ends at 232 + 278 = 510, the page at 360: scrolled 150 px, the whole map on the screen (82 to 360)
        expect(scrolled).toBe(150);
        // There, the pin at 100 has no room above it (100 - 14 - 240 < 0): below it, 114 to 354, past the 278 of the map
        // by 76, and the map is moved 96 px
        const overlay = map().overlays[0];
        expect(overlay.setPositioning).toHaveBeenLastCalledWith('top-center');
        expect(map().view.animate).toHaveBeenCalledWith({ center: ['at', 357, 139 + 96], duration: 200 });
    });

    it('draws nothing again for a change of size while no popup is open', async () => {
        render({ groups });
        await flushPromises();
        observed.callback();
        expect(map().renderSync).not.toHaveBeenCalled();
    });

    // A zoom in with the popup open took its pin out of the map: the popup, at the edge of the map, covered the buttons
    it('closes when a move of the view takes its pin out of the map', async () => {
        const overlay = await openAt([122, 300]);
        map().pixel = [122, -60];
        map().dispatchEvent({ type: 'moveend' });
        await flushPromises();
        expect(wrapper.find('.dlm-popup-name').exists()).toBe(false);
        expect(overlay.setPosition).toHaveBeenLastCalledWith(undefined);
    });
});

// A phone turned to landscape (740 x 360): the map kept a least height of 20rem below a header of 232 px and ran 190 px
// past the bottom of the screen, in a page that clips and does not scroll; its lower part could not be reached
describe('DatasetLocationsMap height', () => {
    const read = file => readFileSync(path.resolve(__dirname, file), 'utf8');

    it('has no least height of its own: its page gives it its height', () => {
        const css = read('DatasetLocationsMap.vue').match(/<style[^>]*>([\s\S]*?)<\/style>/)[1];
        const wrap = css.match(/\n\.dlm-map-wrap \{([^}]*)\}/)[1];
        expect(wrap).not.toMatch(/min-height/);
        expect(wrap).toMatch(/flex: 1;/);
    });

    it('takes the rest of a column that scrolls, at least 20rem and never more than the column (fill-column, app.scss)', () => {
        const scss = read('../../../css/app.scss');
        // Under #app, so it outranks the content area's overflow: hidden on a page
        const column = scss.match(/\n#app \{[\s\S]*?\n {4}\.fill-column \{([\s\S]*?)\n {4}\}/)?.[1] ?? '';
        expect(column).toMatch(/^\s*overflow-y: auto;/);
        const fill = column.match(/> \.fill-rest \{([^}]*)\}/)?.[1] ?? '';
        expect(fill).toMatch(/flex: 1 1 0;/);
        // 100%: the height of the column inside its padding, so all of the map is on the screen once it is scrolled to
        expect(fill).toMatch(/min-height: min\(20rem, 100%\);/);
    });
});

describe('DatasetLocationsMap buttons', () => {
    const groups = [group('a', [ds('a1', [10, 40, 12, 42], 'One')]), group('b', [ds('b1', [20, 30, 21, 31], 'Two')])];
    const labelLayer = () => map().options.layers[3];
    const namesButton = () => wrapper.find('button[aria-label="Show the names of the datasets"]');

    it('brings back the view of every pin, closes the popup and follows the pins again', async () => {
        render({ groups });
        await flushPromises();
        pointAt('a1');
        map().dispatchEvent({ type: 'click', pixel: [1, 1] });
        await flushPromises();
        await wrapper.find('.dlm-map').trigger('pointerdown');
        map().view.fit.mockClear();

        await wrapper.find('button[aria-label="Reset view"]').trigger('click');
        expect(map().view.fit).toHaveBeenCalledWith(pinSource().getExtent(), { ...FIT_OPTIONS, padding: [50, 164, 114, 100] });
        expect(wrapper.find('.dlm-popup-name').exists()).toBe(false);

        map().view.fit.mockClear();
        await wrapper.setProps({ groups: [...groups, group('c', [ds('c1', [60, 60, 61, 61])])] });
        expect(map().view.fit).toHaveBeenCalledTimes(1);
    });

    it('shows the names of the datasets on demand, decluttered, and remembers the choice', async () => {
        render({ groups });
        await flushPromises();
        expect(labelLayer().getVisible()).toBe(false);
        expect(labelLayer().getDeclutter()).toBeTruthy();
        expect(labelLayer().getSource()).toBe(map().options.layers[1].getSource());
        expect(namesButton().attributes('aria-pressed')).toBe('false');

        await namesButton().trigger('click');
        expect(labelLayer().getVisible()).toBe(true);
        expect(namesButton().attributes('aria-pressed')).toBe('true');
        expect(namesButton().classes()).toContain('active');
        wrapper.unmount();

        render({ groups });
        await flushPromises();
        expect(labelLayer().getVisible()).toBe(true);
        await namesButton().trigger('click');
        expect(labelLayer().getVisible()).toBe(false);
    });
});

describe('DatasetLocationsMap interaction', () => {
    const groups = [group('acme', [ds('a', [10, 40, 12, 42], 'Dataset A'), ds('b', [30, 40, 32, 42], 'Dataset B')], 'Acme <b>Inc</b>')];

    it('shows the logo of the organization in the popup of a pin', async () => {
        render({ groups: [{ ...group('acme', [ds('a', [10, 40, 12, 42], 'Dataset A')], 'Acme'), logoUrl: '/orgs/acme/logo?v=1' }] });
        await flushPromises();
        pointAt('a');
        map().dispatchEvent({ type: 'click', pixel: [5, 5] });
        await flushPromises();
        const org = wrapper.find('.dlm-popup .dlm-popup-org');
        expect(org.find('img').attributes('src')).toBe('/orgs/acme/logo?v=1');
        expect(org.text()).toBe('Acme');
    });

    it('opens a popup with the dataset and its organization, as text, for a single pin', async () => {
        render({ groups: [group('acme', [ds('a', [10, 40, 12, 42], '<img src=x onerror=alert(1)>')], 'Acme <b>Inc</b>')] });
        await flushPromises();
        pointAt('a');
        map().dispatchEvent({ type: 'click', pixel: [5, 5] });
        await flushPromises();
        const popup = wrapper.find('.dlm-popup');
        expect(popup.find('.dlm-popup-name').text()).toBe('<img src=x onerror=alert(1)>');
        expect(popup.find('.dlm-popup-org').text()).toBe('Acme <b>Inc</b>');
        expect(popup.find('img').exists()).toBe(false);
        expect(map().overlays[0].setPosition).toHaveBeenCalledWith(pinSource().getFeatures()[0].getGeometry().getCoordinates());
    });

    // On a phone the popup of a pin near the top left came under the zoom buttons, which covered the first dataset name
    it('draws the popup over the controls of the map, not under them', async () => {
        render({ groups });
        await flushPromises();
        expect(map().overlays[0].options).toMatchObject({ stopEvent: true, insertFirst: false });
    });

    it('opens the dataset from the popup', async () => {
        render({ groups });
        await flushPromises();
        pointAt('b');
        map().dispatchEvent({ type: 'click', pixel: [5, 5] });
        await flushPromises();
        await wrapper.find('.dlm-popup button.p-button').trigger('click');
        expect(router.push).toHaveBeenCalledWith({ path: '/r/acme/b' });
    });

    it('closes the popup on a click elsewhere on the map and on Escape', async () => {
        render({ groups });
        await flushPromises();
        pointAt('a');
        map().dispatchEvent({ type: 'click', pixel: [1, 1] });
        await flushPromises();
        expect(wrapper.find('.dlm-popup-name').exists()).toBe(true);
        map().hit = null;
        map().dispatchEvent({ type: 'click', pixel: [2, 2] });
        await flushPromises();
        expect(wrapper.find('.dlm-popup-name').exists()).toBe(false);
        expect(map().overlays[0].setPosition).toHaveBeenLastCalledWith(undefined);

        pointAt('a');
        map().dispatchEvent({ type: 'click', pixel: [1, 1] });
        await flushPromises();
        await wrapper.find('.dlm-popup-close').trigger('keydown', { key: 'Escape' });
        expect(wrapper.find('.dlm-popup-name').exists()).toBe(false);
    });

    it('zooms into a cluster of pins that zooming can separate', async () => {
        render({ groups });
        await flushPromises();
        map().view.fit.mockClear();
        pointAt('a', 'b');
        map().dispatchEvent({ type: 'click', pixel: [5, 5] });
        await flushPromises();
        expect(map().view.fit).toHaveBeenCalledTimes(1);
        const [extent, options] = map().view.fit.mock.lastCall;
        expect(extent).toEqual(pinSource().getExtent());
        expect(options).toBe(FIT_OPTIONS);
        expect(wrapper.find('.dlm-popup-name').exists()).toBe(false);
    });

    it('lists the datasets of a cluster that zooming cannot separate', async () => {
        render({ groups: [group('acme', [ds('a', [10, 40, 10.00001, 40.00001], 'Dataset A'), ds('b', [10, 40, 10.00001, 40.00001], 'Dataset B')])] });
        await flushPromises();
        map().view.fit.mockClear();
        pointAt('a', 'b');
        map().dispatchEvent({ type: 'click', pixel: [5, 5] });
        await flushPromises();
        expect(map().view.fit).not.toHaveBeenCalled();
        expect(wrapper.findAll('.dlm-popup-name').map(n => n.text())).toEqual(['Dataset A', 'Dataset B']);
    });

    // Two pins on the equator, `metres` apart in Web Mercator units
    const pinsApart = metres => {
        const lon = 10 + metres / 111319.49079327357;
        return [group('acme', [ds('a', [10, 0, 10, 0], 'Dataset A'), ds('b', [lon, 0, lon, 0], 'Dataset B')])];
    };
    const clickCluster = async () => {
        map().view.fit.mockClear();
        pointAt('a', 'b');
        map().dispatchEvent({ type: 'click', pixel: [5, 5] });
        await flushPromises();
    };

    it('lists the datasets of a cluster wider than its distance at the closest zoom, which the fit cannot split', async () => {
        // A cluster gathers pins up to twice its distance (40 px) apart: 30 m is 60 px at 0.5 m per pixel
        render({ groups: pinsApart(30) });
        await flushPromises();
        await clickCluster();
        expect(map().view.fit).not.toHaveBeenCalled();
        expect(wrapper.findAll('.dlm-popup-name').map(n => n.text())).toEqual(['Dataset A', 'Dataset B']);
    });

    it('lists the datasets of any cluster once the view is at the closest zoom', async () => {
        render({ groups: pinsApart(100) });
        await flushPromises();
        await clickCluster();
        expect(map().view.fit).toHaveBeenCalledTimes(1);
        expect(wrapper.find('.dlm-popup-name').exists()).toBe(false);

        map().view.resolution = FIT_OPTIONS.minResolution;
        await clickCluster();
        expect(map().view.fit).not.toHaveBeenCalled();
        expect(wrapper.findAll('.dlm-popup-name').map(n => n.text())).toEqual(['Dataset A', 'Dataset B']);
    });

    it('draws the box of the dataset under the pointer, and takes it away', async () => {
        render({ groups });
        await flushPromises();
        const boxes = () => map().options.layers[2].getSource().getFeatures();
        pointAt('a');
        map().dispatchEvent({ type: 'pointermove', pixel: [5, 5], dragging: false });
        await flushPromises();
        expect(boxes()).toHaveLength(1);
        expect(boxes()[0].getGeometry().getExtent()).toEqual(bboxExtent([10, 40, 12, 42]));
        map().hit = null;
        map().dispatchEvent({ type: 'pointermove', pixel: [50, 50], dragging: false });
        await flushPromises();
        expect(boxes()).toHaveLength(0);
    });

    it('keeps the box of the open popup, and draws none for a cluster', async () => {
        render({ groups });
        await flushPromises();
        const boxes = () => map().options.layers[2].getSource().getFeatures();
        pointAt('b');
        map().dispatchEvent({ type: 'click', pixel: [5, 5] });
        await flushPromises();
        map().hit = null;
        map().dispatchEvent({ type: 'pointermove', pixel: [50, 50], dragging: false });
        await flushPromises();
        expect(boxes()[0].getGeometry().getExtent()).toEqual(bboxExtent([30, 40, 32, 42]));
        pointAt('a', 'b');
        map().dispatchEvent({ type: 'pointermove', pixel: [5, 5], dragging: false });
        await flushPromises();
        expect(boxes()).toHaveLength(1);
    });

    it('keeps the popup open while more groups arrive, if its dataset is still there', async () => {
        render({ groups });
        await flushPromises();
        pointAt('a');
        map().dispatchEvent({ type: 'click', pixel: [5, 5] });
        await flushPromises();
        await wrapper.setProps({ groups: [...groups, group('other', [ds('o', [50, 50, 51, 51])])] });
        expect(wrapper.find('.dlm-popup-name').exists()).toBe(true);
        await wrapper.setProps({ groups: [group('other', [ds('o', [50, 50, 51, 51])])] });
        expect(wrapper.find('.dlm-popup-name').exists()).toBe(false);
    });
});

describe('DatasetLocationsMap cleanup', () => {
    it('removes the overlay and the observer and disposes the map when it goes away', async () => {
        render({ groups: [group('a', [ds('a1', [1, 1, 2, 2])])] });
        await flushPromises();
        const created = map();
        wrapper.unmount();
        wrapper = null;
        expect(observed.disconnect).toHaveBeenCalled();
        expect(created.removeOverlay).toHaveBeenCalledWith(created.overlays[0]);
        expect(created.setTarget).toHaveBeenCalledWith(null);
        expect(created.dispose).toHaveBeenCalled();
        // Its listeners are gone: a click on the disposed map does nothing
        created.hit = null;
        expect(() => created.dispatchEvent({ type: 'click', pixel: [1, 1] })).not.toThrow();
        expect(created.forEachFeatureAtPixel).not.toHaveBeenCalled();
    });
});
