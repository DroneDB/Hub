/**
 * The image of the map the user saves: its size (twice the screen's, at most 4096 on a side), the plan the engine is
 * asked to draw (the live view and layers), the overlays it carries, the PNG, the basemap that is left out when its
 * provider does not allow export, the timeout, and that every canvas is given back.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderMapImage, mapImageSize, mapImageFileName } from './mapImage';
import { BASEMAP_NOT_SHOWN } from './mapSnapshot';
import { RENDER_TIMEOUT_MS } from './olEngine';

/** A canvas whose context records what is drawn; with `taint` it refuses to be encoded, as a canvas with a foreign tile does. */
function fakeCanvas({ taint = false } = {}) {
    const calls = [];
    const ctx = new Proxy({}, {
        get: (target, name) => {
            if (name === 'measureText') return text => ({ width: text.length * 6 });
            if (!(name in target)) target[name] = (...args) => calls.push([name, ...args]);
            return target[name];
        },
        set: (target, name, value) => { target[name] = value; return true; }
    });
    const canvas = {
        calls, types: [],
        getContext: () => ctx,
        toBlob(callback, type) {
            canvas.types.push(type);
            if (taint) throw new DOMException('The canvas has been tainted', 'SecurityError');
            callback(new Blob(['image'], { type }));
        }
    };
    return canvas;
}

function fakeEngine({ taintedWithBasemap = false, tileFailsWithBasemap = false } = {}) {
    const calls = [];
    const disposed = [];
    return {
        calls, disposed,
        draw: vi.fn(async (plan, options) => {
            calls.push({ plan, options });
            const canvas = fakeCanvas({ taint: taintedWithBasemap && !!plan.basemap });
            return { canvas, basemapFailed: tileFailsWithBasemap && !!plan.basemap, attribution: plan.basemap ? '© OpenStreetMap' : '', dispose: () => disposed.push(canvas) };
        })
    };
}

const texts = canvas => canvas.calls.filter(c => c[0] === 'fillText' || c[0] === 'strokeText').map(c => c[1]);
const input = (extra = {}) => ({
    size: { width: 1400, height: 900 },
    view: { center: [1113194, 5621521], resolution: 4.7, rotation: 0.4 },
    rasters: [{ file: { path: 'ddb://x/a.tif', entry: {} }, opacity: 1, vizParams: null }],
    basemap: { name: 'osm' },
    extraLayers: () => [],
    labels: [{ coordinate: [1113194, 5621521], text: 'Pile 1' }],
    scaleUnits: 'metric', dateText: '2026-12-15', timelineLabel: '2026-05-01 Flight 3',
    ...extra
});

describe('mapImageSize', () => {
    it.each([
        [1400, 900, 2800, 1800],
        [3000, 1500, 4096, 2048],
        [2048, 1000, 4096, 2000],
        [4096, 4096, 4096, 4096],
        [5000, 300, 4096, 246],
        [320, 200, 640, 400]
    ])('%i x %i is drawn at %i x %i, the same area at the pixel ratio', (width, height, outWidth, outHeight) => {
        const size = mapImageSize(width, height);
        expect([size.width, size.height]).toEqual([outWidth, outHeight]);
        expect(size.pixelRatio).toBeLessThanOrEqual(2);
        expect(Math.max(size.width, size.height)).toBeLessThanOrEqual(4096);
        expect(size.width).toBe(Math.round(width * size.pixelRatio));
    });

    it('refuses a map that has no size', () => {
        expect(() => mapImageSize(0, 100)).toThrow();
        expect(() => mapImageSize(NaN, 100)).toThrow();
    });
});

describe('mapImageFileName', () => {
    it('is the name made safe and the local date, as a PNG', () => {
        expect(mapImageFileName('Site: A/B', new Date(2026, 11, 5))).toBe('Site_ A_B_2026-12-05.png');
    });

    it('has a name even for a name that is empty', () => {
        expect(mapImageFileName('', new Date(2026, 0, 31))).toBe('map_2026-01-31.png');
    });
});

describe('renderMapImage', () => {
    it('asks the engine for the live view at the size of the screen, at the pixel ratio of the image, and gives back a PNG', async () => {
        const engine = fakeEngine();
        const extraLayers = () => [];
        const result = await renderMapImage(input({ engine, extraLayers }));
        const [{ plan, options }] = engine.calls;
        expect(plan).toMatchObject({ width: 1400, height: 900, frame: null, items: [], basemap: { name: 'osm' }, view: { center: [1113194, 5621521], resolution: 4.7, rotation: 0.4 } });
        expect(plan.rasters).toHaveLength(1);
        expect(plan.extraLayers).toBe(extraLayers);
        expect(options.pixelRatio).toBe(2);
        expect(engine.disposed[0].types).toEqual(['image/png']);
        expect(result.blob).toBeInstanceOf(Blob);
        expect(result.note).toBeNull();
    });

    it('draws the overlays on the image: the measurement labels, the date, the timeline layer, the scale, the north and the attribution', async () => {
        const engine = fakeEngine();
        await renderMapImage(input({ engine }));
        const [canvas] = engine.disposed;
        expect(texts(canvas)).toEqual(expect.arrayContaining(['Pile 1', '2026-12-15', '2026-05-01 Flight 3', 'N', '© OpenStreetMap']));
        expect(texts(canvas).some(t => /^\d+ (m|km)$/.test(t))).toBe(true);
    });

    it('measures the scale in the units it is given', async () => {
        const engine = fakeEngine();
        await renderMapImage(input({ engine, scaleUnits: 'imperial' }));
        expect(texts(engine.disposed[0]).some(t => / (ft|mi)$/.test(t))).toBe(true);
    });

    it('draws a map without a basemap or labels and no attribution', async () => {
        const engine = fakeEngine();
        const result = await renderMapImage(input({ engine, basemap: null, labels: [], timelineLabel: null }));
        expect(engine.calls).toHaveLength(1);
        expect(engine.calls[0].plan.basemap).toBeNull();
        expect(result.note).toBeNull();
        expect(texts(engine.disposed[0])).not.toContain('© OpenStreetMap');
        expect(texts(engine.disposed[0])).not.toContain('Pile 1');
    });

    it.each([
        ['a tainted canvas', { taintedWithBasemap: true }],
        ['a tile that did not load', { tileFailsWithBasemap: true }]
    ])('draws again without the basemap, with its note, for %s', async (_, flags) => {
        const engine = fakeEngine(flags);
        const result = await renderMapImage(input({ engine }));
        expect(engine.calls.map(c => !!c.plan.basemap)).toEqual([true, false]);
        expect(result.note).toBe(BASEMAP_NOT_SHOWN);
        expect(result.blob).toBeInstanceOf(Blob);
        // The second drawing is the same view and the same layers, and makes the live layers anew
        expect(engine.calls[1].plan.view).toEqual(engine.calls[0].plan.view);
        expect(engine.calls[1].plan.extraLayers).toBe(engine.calls[0].plan.extraLayers);
        expect(engine.calls[1].options.pixelRatio).toBe(2);
        expect(engine.disposed).toHaveLength(2);
        expect(texts(engine.disposed[1])).not.toContain('© OpenStreetMap');
    });

    it('has one time limit from the click: the drawing without the basemap gets what the first left', async () => {
        vi.useFakeTimers({ now: 1_000_000 });
        try {
            const engine = fakeEngine({ tileFailsWithBasemap: true });
            const draw = engine.draw.getMockImplementation();
            // Each drawing takes 12 s; the click was 3 s before the drawing started (the code and the name were read)
            engine.draw.mockImplementation(async (plan, options) => {
                vi.advanceTimersByTime(12000);
                return draw(plan, options);
            });
            await renderMapImage(input({ engine, startedAt: Date.now() - 3000 }));
            expect(engine.calls.map(c => c.options.timeoutMs)).toEqual([RENDER_TIMEOUT_MS - 3000, RENDER_TIMEOUT_MS - 15000]);
            // The error of a timeout names the whole limit, not what was left of it
            expect(engine.calls.map(c => c.options.limitMs)).toEqual([RENDER_TIMEOUT_MS, RENDER_TIMEOUT_MS]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('rejects with the error of the engine, as a timeout, and draws nothing again', async () => {
        const engine = { draw: vi.fn(async () => { throw new Error('The map did not finish drawing in 30 s'); }) };
        await expect(renderMapImage(input({ engine }))).rejects.toThrow('did not finish drawing');
        expect(engine.draw).toHaveBeenCalledTimes(1);
    });

    it('gives the canvas back when it cannot be encoded', async () => {
        const canvases = [];
        const engine = { draw: vi.fn(async () => { const canvas = fakeCanvas({ taint: true }); canvases.push(canvas); return { canvas, basemapFailed: false, attribution: '', dispose: () => canvas.released = true }; }) };
        await expect(renderMapImage(input({ engine, basemap: null }))).rejects.toMatchObject({ name: 'SecurityError' });
        expect(canvases.every(c => c.released)).toBe(true);
    });

    it('does not draw for a signal that is aborted', async () => {
        const engine = fakeEngine();
        const controller = new AbortController();
        controller.abort();
        await expect(renderMapImage(input({ engine, signal: controller.signal }))).rejects.toMatchObject({ name: 'AbortError' });
        expect(engine.draw).not.toHaveBeenCalled();
    });
});
