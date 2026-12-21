/**
 * The map of the Set Coordinate System dialog: the outlines of the files over the basemap of the user, the view moved to them,
 * a word of what it waits for while it has none, and the map let go with the dialog. OpenLayers' map is replaced by a stand-in
 * that records what the component asks of it (the layers and outlines are real).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { toLonLat } from 'ol/proj';

const olMap = vi.hoisted(() => ({ current: null, size: [400, 240] }));

vi.mock('ol', async () => {
    class FakeView {
        constructor(options) { this.options = options; this.fit = vi.fn(); }
    }
    class FakeMap {
        constructor(options) {
            this.options = options;
            this.view = options.view;
            this.setTarget = vi.fn();
            this.dispose = vi.fn();
            this.updateSize = vi.fn();
            this.size = olMap.size;
            this.getSize = () => this.size;
            this.getView = () => this.view;
            this.getLayers = () => ({ removeAt: vi.fn(), insertAt: vi.fn() });
            olMap.current = this;
        }
    }
    return { Map: FakeMap, View: FakeView };
});

const { default: RasterCrsMap } = await import('./RasterCrsMap.vue');

const ring = (lon, lat) => [[lon, lat], [lon + 0.1, lat], [lon + 0.1, lat - 0.1], [lon, lat - 0.1], [lon, lat]];
let wrapper;
let observed;
const outlines = () => olMap.current.options.layers[1].getSource().getFeatures();

beforeEach(() => {
    localStorage.clear();
    olMap.size = [400, 240];
    globalThis.ResizeObserver = class {
        constructor(callback) { this.callback = callback; observed = this; this.disconnect = vi.fn(); }
        observe() {}
    };
});
afterEach(() => { wrapper?.unmount(); wrapper = null; });

const render = (props = {}) => {
    wrapper = mount(RasterCrsMap, { props: { footprints: [], loading: false, ...props } });
    return flushPromises();
};

describe('RasterCrsMap', () => {
    it('draws an outline for each file, over a basemap that is the first layer, and moves the view to all of them', async () => {
        await render({ footprints: [{ path: 'a.tif', ring: ring(175.1, -40.7) }, { path: 'b.tif', ring: ring(175.5, -41) }] });
        expect(outlines().map(f => f.get('path'))).toEqual(['a.tif', 'b.tif']);
        const corner = toLonLat(outlines()[0].getGeometry().getCoordinates()[0][0]);
        expect(corner[0]).toBeCloseTo(175.1, 6);
        expect(corner[1]).toBeCloseTo(-40.7, 6);
        expect(olMap.current.options.layers).toHaveLength(2);
        const [extent] = olMap.current.view.fit.mock.calls.at(-1);
        expect(extent[0]).toBeLessThan(extent[2]);
        // The outlines of the first file and of the last are inside it
        const [first, last] = [outlines()[0], outlines()[1]].map(f => f.getGeometry().getExtent());
        expect(extent[0]).toBeLessThanOrEqual(first[0]);
        expect(extent[2]).toBeGreaterThanOrEqual(last[2]);
    });

    it('draws the outlines again, and no others, when they change', async () => {
        await render({ footprints: [{ path: 'a.tif', ring: ring(175.1, -40.7) }] });
        await wrapper.setProps({ footprints: [{ path: 'c.tif', ring: ring(10, 45) }] });
        expect(outlines().map(f => f.get('path'))).toEqual(['c.tif']);
        await wrapper.setProps({ footprints: [] });
        expect(outlines()).toEqual([]);
    });

    it('says what it waits for while it has no outline, and that it loads', async () => {
        await render();
        expect(wrapper.find('.raster-crs-map-status').text()).toBe('Preview a coordinate system to see where the files will be.');
        await wrapper.setProps({ loading: true });
        expect(wrapper.find('.raster-crs-map-status').text()).toContain('Loading the preview');
        await wrapper.setProps({ loading: false, footprints: [{ path: 'a.tif', ring: ring(1, 1) }] });
        expect(wrapper.find('.raster-crs-map-status').exists()).toBe(false);
    });

    it('moves the view when the outlines change and the map has a size, not when its box only changes size', async () => {
        // The dialog is still opening: the map has no size yet
        olMap.size = [0, 0];
        const a = { path: 'a.tif', ring: ring(175.1, -40.7) };
        await render({ footprints: [a] });
        const map = olMap.current;
        expect(map.view.fit).not.toHaveBeenCalled();
        map.size = [400, 240];
        observed.callback();
        expect(map.view.fit).toHaveBeenCalledTimes(1);
        // The user zooms in; a warning or a scroll bar changes the size of the box: the zoom stays
        map.size = [380, 240];
        observed.callback();
        expect(map.updateSize).toHaveBeenCalledTimes(2);
        expect(map.view.fit).toHaveBeenCalledTimes(1);
        // The same outlines from a new preview keep the view; other outlines move it
        await wrapper.setProps({ footprints: [{ ...a, ring: ring(175.1, -40.7) }] });
        expect(map.view.fit).toHaveBeenCalledTimes(1);
        await wrapper.setProps({ footprints: [a, { path: 'b.tif', ring: ring(10, 45) }] });
        expect(map.view.fit).toHaveBeenCalledTimes(2);
    });

    it('follows the size of its box, and is let go of with the dialog', async () => {
        await render({ footprints: [{ path: 'a.tif', ring: ring(1, 1) }] });
        const map = olMap.current;
        observed.callback();
        expect(map.updateSize).toHaveBeenCalled();
        wrapper.unmount();
        wrapper = null;
        expect(observed.disconnect).toHaveBeenCalled();
        expect(map.setTarget).toHaveBeenCalledWith(null);
        expect(map.dispose).toHaveBeenCalled();
    });
});
