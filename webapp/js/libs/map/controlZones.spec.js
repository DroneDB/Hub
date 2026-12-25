/**
 * The columns of controls of a map in the height it has: the rows of buttons each column zone holds, and the reserves of
 * the map widened to the columns a low map needs. The heights are those of the rail of the standalone map of an
 * orthophoto in Chromium: 156 px at 740 x 360, 183 px at 844 x 390, 773 px at 1500 x 950. And the panel over the bottom
 * of the map, which goes down to the bottom row where it fits.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { bottomPanelFits, createControlZones, fitBottomPanel, fitControlZones, zoneReach, zoneRows } from './controlZones';

describe('zoneRows', () => {
    it('holds as many rows of 2.25rem as fit with the 0.75rem of the edges of a group, and one at least', () => {
        // A phone turned: the map's four buttons fill the 156 px of the rail of 740 x 360 (4 x 36 + 12)
        expect(zoneRows(156)).toBe(4);
        expect(zoneRows(155)).toBe(3);
        expect(zoneRows(183)).toBe(4);
        expect(zoneRows(192)).toBe(5);
        expect(zoneRows(773)).toBe(21);
        expect(zoneRows(20)).toBe(1);
        expect(zoneRows(0)).toBe(1);
        // In px of the rem of the page
        expect(zoneRows(156 * 1.25, 20)).toBe(4);
    });
});

/** Gives an element the box [left, top, right, bottom] of the window */
function place(element, [left, top, right, bottom]) {
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(/** @type {DOMRect} */ ({
        left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON() {}
    }));
    return element;
}

/** A group of buttons (an .ol-control) in a zone, at `box` */
function group(zone, box) {
    const element = document.createElement('div');
    element.className = 'ol-control';
    zone.appendChild(element);
    return place(element, box);
}

describe('zoneReach', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });

    it('measures how far the shown controls of a zone reach into the map from its edge', () => {
        const container = place(document.createElement('div'), [0, 132, 740, 360]);
        const rail = document.createElement('div');
        const left = document.createElement('div');
        container.append(rail, left);
        expect(zoneReach(rail, container, 'right')).toBe(0);
        // The map's buttons, and the Measure toggle in a column of its own to their left
        group(rail, [684, 140, 732, 296]);
        group(rail, [628, 140, 676, 188]);
        // A group that is hidden has no box
        group(rail, [0, 0, 0, 0]);
        expect(zoneReach(rail, container, 'right')).toBe(112);
        group(left, [8, 238, 56, 286]);
        group(left, [64, 238, 112, 286]);
        expect(zoneReach(left, container, 'left')).toBe(112);
    });
});

describe('fitControlZones', () => {
    /** @type {any[]} */
    let resizeObservers;
    /** @type {any[]} */
    let mutationObservers;

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.head.replaceChildren();
        document.body.replaceChildren();
    });

    function stubObservers() {
        resizeObservers = [];
        mutationObservers = [];
        vi.stubGlobal('ResizeObserver', class {
            constructor(callback) { this.callback = callback; this.observed = []; resizeObservers.push(this); }
            observe(element) { this.observed.push(element); }
            disconnect() { this.observed = []; this.disconnected = true; }
        });
        vi.stubGlobal('MutationObserver', class {
            constructor(callback) { this.callback = callback; this.observed = []; mutationObservers.push(this); }
            observe(element, options) { this.observed.push({ element, options }); }
            disconnect() { this.observed = []; this.disconnected = true; }
        });
    }

    /** A map of 740 x 228 with its zones, in a .map-container whose style gives the reserves of css/ol-controls.css */
    function mapWithZones() {
        const style = document.createElement('style');
        style.textContent = '.map-container { --map-rail-reserve: 4rem; --map-left-reserve: 4rem; }';
        document.head.appendChild(style);
        const container = place(document.createElement('div'), [0, 132, 740, 360]);
        container.className = 'map-container';
        const target = document.createElement('div');
        const stop = document.createElement('div');
        target.appendChild(stop);
        container.appendChild(target);
        document.body.appendChild(container);
        const map = /** @type {any} */ ({ getTargetElement: () => target, getOverlayContainerStopEvent: () => stop });
        const zones = createControlZones(map);
        // The rail from 8 px to 4rem above the bottom of the map, the left column from 6.25rem to 4rem above it
        vi.spyOn(zones.topRight, 'clientHeight', 'get').mockReturnValue(156);
        vi.spyOn(zones.topLeft, 'clientHeight', 'get').mockReturnValue(64);
        return { container, map, zones };
    }

    it('gives each column zone the rows it holds, and keeps the reserves while each column is one control wide', () => {
        stubObservers();
        const { container, map, zones } = mapWithZones();
        group(zones.topRight, [684, 140, 732, 296]);
        group(zones.topLeft, [8, 238, 56, 286]);
        fitControlZones(map, zones);
        expect(zones.topRight.style.getPropertyValue('--zone-rows')).toBe('4');
        expect(zones.topLeft.style.getPropertyValue('--zone-rows')).toBe('1');
        // 0.5rem of inset, a control of 3rem and 0.5rem of air: the 4rem of the style
        expect(container.style.getPropertyValue('--map-rail-reserve')).toBe('');
        expect(container.style.getPropertyValue('--map-left-reserve')).toBe('');
        // The two columns of controls, watched for their size and for what they hold
        expect(resizeObservers[0].observed).toEqual([zones.topRight, zones.topLeft]);
        expect(mutationObservers[0].observed.map(o => o.element)).toEqual([zones.topRight, zones.topLeft]);
        expect(mutationObservers[0].observed[0].options).toEqual({ childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
    });

    it('widens the reserve of a column that takes a second column of controls, and gives it back when it fits again', () => {
        stubObservers();
        const { container, map, zones } = mapWithZones();
        group(zones.topRight, [684, 140, 732, 296]);
        const measure = group(zones.topRight, [628, 140, 676, 188]);
        const selection = group(zones.topLeft, [8, 238, 56, 286]);
        group(zones.topLeft, [64, 238, 112, 286]);
        const stop = fitControlZones(map, zones);
        // 112 px of controls and 8 of air
        expect(container.style.getPropertyValue('--map-rail-reserve')).toBe('120px');
        expect(container.style.getPropertyValue('--map-left-reserve')).toBe('120px');
        // The map grows: the rail holds the Measure toggle under the map's buttons, the left column its two groups
        vi.spyOn(zones.topRight, 'clientHeight', 'get').mockReturnValue(232);
        place(measure, [684, 304, 732, 352]);
        zones.topLeft.lastElementChild.remove();
        place(selection, [8, 238, 56, 322]);
        resizeObservers[0].callback([]);
        expect(zones.topRight.style.getPropertyValue('--zone-rows')).toBe('6');
        expect(container.style.getPropertyValue('--map-rail-reserve')).toBe('');
        expect(container.style.getPropertyValue('--map-left-reserve')).toBe('');
        // A group added to a column is told by the mutation observer
        group(zones.topRight, [572, 140, 620, 188]);
        mutationObservers[0].callback([]);
        expect(container.style.getPropertyValue('--map-rail-reserve')).toBe('176px');
        stop();
        expect(resizeObservers[0].disconnected).toBe(true);
        expect(mutationObservers[0].disconnected).toBe(true);
        expect(container.style.getPropertyValue('--map-rail-reserve')).toBe('');
    });

    it('writes a value only when it changes, so its own writes do not fit again for ever', () => {
        stubObservers();
        const { map, zones } = mapWithZones();
        group(zones.topRight, [684, 140, 732, 296]);
        fitControlZones(map, zones);
        const set = vi.spyOn(zones.topRight.style, 'setProperty');
        mutationObservers[0].callback([]);
        expect(set).not.toHaveBeenCalled();
    });

    it('does nothing for a map outside a .map-container, or without the observers', () => {
        stubObservers();
        const target = document.createElement('div');
        const zones = { topRight: document.createElement('div'), topLeft: document.createElement('div') };
        const stop = fitControlZones(/** @type {any} */ ({ getTargetElement: () => target }), zones);
        expect(resizeObservers).toEqual([]);
        expect(() => stop()).not.toThrow();
        vi.stubGlobal('ResizeObserver', undefined);
        const { map, zones: inMap } = mapWithZones();
        expect(() => fitControlZones(map, inMap)()).not.toThrow();
        expect(inMap.topRight.style.getPropertyValue('--zone-rows')).toBe('');
    });
});

/**
 * A .map-container `width` px wide with the Layers panel `panel` px wide over its bottom and the attribution `attribution` px
 * wide in its corner
 */
function mapWithPanel({ width = 1400, panel = 610, attribution = 48, legend = false } = {}) {
    const style = document.createElement('style');
    style.textContent = '.map-container { --map-scale-reserve: 21rem; }';
    document.head.appendChild(style);
    const container = place(document.createElement('div'), [0, 0, width, 800]);
    container.className = 'map-container';
    const bottom = place(document.createElement('div'), [(width - panel) / 2, 700, (width + panel) / 2, 740]);
    bottom.className = 'map-bottom-panel';
    const info = document.createElement('div');
    info.className = 'ol-attribution ol-control ol-uncollapsible';
    place(info, [width - attribution, 780, width, 800]);
    container.append(info, bottom);
    if (legend) container.appendChild(Object.assign(document.createElement('div'), { className: 'raster-legend' }));
    document.body.appendChild(container);
    return { container, panel: bottom, map: /** @type {any} */ ({ getTargetElement: () => container }) };
}

describe('the panel over the bottom of the map', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.head.replaceChildren();
        document.body.replaceChildren();
    });

    // 21rem of the settings button and the scale bar and 0.5rem of air: a panel 610 px wide centred starts there from
    // a map 1298 px wide
    it.each([
        ['it fits between the scale bar and the attribution', {}, true],
        ['the map is as narrow as it can be for it', { width: 1298 }, true],
        ['it would reach the scale bar', { width: 1297 }, false],
        ['the map is a phone, the panel stretched over it', { width: 390, panel: 318 }, false],
        ['a colour legend uses the row', { legend: true }, false],
        ['a long attribution reaches it', { attribution: 390 }, false],
        ['the map has no attribution', { attribution: 0 }, true],
        ['the panel is not on show', { panel: 0 }, false]
    ])('goes to the bottom row when %s: %o', (_, options, fits) => {
        expect(bottomPanelFits(mapWithPanel(options).container)).toBe(fits);
    });

    it('is marked while it fits, told of each move once, and left as it was when the map goes', () => {
        const sizes = [];
        vi.stubGlobal('ResizeObserver', class {
            constructor(callback) { this.callback = callback; this.observed = []; sizes.push(this); }
            observe(element) { this.observed.push(element); }
            disconnect() { this.observed = []; }
        });
        const { container, panel, map } = mapWithPanel();
        const moved = vi.fn();
        const stop = fitBottomPanel(map, moved);
        expect(container.hasAttribute('data-panel-low')).toBe(true);
        expect(sizes[0].observed).toEqual([container, container.querySelector('.ol-attribution'), panel]);
        sizes[0].callback([]);
        expect(moved).toHaveBeenCalledTimes(1);
        expect(container.style.getPropertyValue('--map-attribution-reserve')).toBe('48px');
        // The attribution of another basemap is longer
        const attribution = container.querySelector('.ol-attribution');
        place(attribution, [1400 - 390, 780, 1400, 800]);
        sizes[0].callback([]);
        expect(container.hasAttribute('data-panel-low')).toBe(false);
        expect(container.style.getPropertyValue('--map-attribution-reserve')).toBe('390px');
        expect(moved).toHaveBeenCalledTimes(2);
        place(attribution, [1400 - 48, 780, 1400, 800]);
        sizes[0].callback([]);
        stop();
        expect(container.hasAttribute('data-panel-low')).toBe(false);
        expect(container.style.getPropertyValue('--map-attribution-reserve')).toBe('');
        expect(sizes[0].observed).toEqual([]);
    });

    it('is found again when the panel is made again (the layers in place of the one opacity control)', async () => {
        const sizes = [];
        vi.stubGlobal('ResizeObserver', class {
            constructor() { this.observed = []; sizes.push(this); }
            observe(element) { this.observed.push(element); }
            disconnect() { this.observed = []; }
        });
        const { container, panel, map } = mapWithPanel();
        const stop = fitBottomPanel(map);
        panel.remove();
        await vi.waitFor(() => expect(container.hasAttribute('data-panel-low')).toBe(false));
        expect(sizes[0].observed).not.toContain(panel);
        stop();
    });
});
