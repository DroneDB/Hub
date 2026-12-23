/**
 * "Save map image": what the picture is made from (read from the live map when the user asks), that one picture is made at
 * a time, that the button works again after a failure, and that a picture that ends after the map closed changes nothing.
 * The drawing itself (the engine, the overlays) is tested with libs/reports/snapshots/mapImage.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { effectScope } from 'vue';
import { Vector as VectorLayer, Tile as TileLayer, Group as LayerGroup } from 'ol/layer';
import { OSM, Vector as VectorSource } from 'ol/source';
import { Style } from 'ol/style';
import { downloadBlob } from '@/libs/download';
import { notify } from '@/libs/notify';
import {
    ANNOTATIONS_HIDDEN_CLASS, LABELS_ON_HOVER_CLASS, LABEL_BELOW_CLASS, LABEL_HOVER_ONLY_CLASS, LABEL_LEFT_OUT_CLASS, LABEL_OPEN_CLASS
} from '@/libs/map/measureLabel';
import { drawMeasurementLabels } from '@/libs/reports/snapshots/snapshotOverlays';
import { measurementLabels, overlayLayersOf, rastersOnShow, timelineLabelOf, useMapImage } from './useMapImage';

const mocks = vi.hoisted(() => ({ renderMapImage: vi.fn() }));
vi.mock('@/libs/reports/snapshots/mapImage', () => ({
    renderMapImage: mocks.renderMapImage,
    mapImageFileName: name => `${name}_2026-12-15.png`
}));
vi.mock('@/libs/download', () => ({ downloadBlob: vi.fn() }));
vi.mock('@/libs/notify', () => ({ notify: { warn: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

const BLOB = new Blob(['png'], { type: 'image/png' });

/** A row of the layer list; `source: null` is a layer held until the default bands of its raster are read. */
const raster = (path, { visible = true, opacity = 1, placeholder = null, source = { vizParams: null } } = {}) => ({
    path,
    placeholder,
    olLayer: { file: { path: `ddb://acme/site/${path}`, entry: { path, polygon_geom: {} } }, getVisible: () => visible, getOpacity: () => opacity, getSource: () => source }
});

describe('rastersOnShow', () => {
    it.each([
        ['the style the user chose', { colormap: 'viridis' }],
        ['the default bands of the raster, which the user did not choose', { bands: '3,2,1' }],
        ['no style', undefined]
    ])('are the visible rasters that draw, bottom first, with their opacity and the style their tiles are drawn with: %s', (_, vizParams) => {
        // Top first, as the rows of the layer list are
        const rows = [
            raster('c.tif', { opacity: 0.5 }), raster('b.tif', { visible: false }), raster('p.tif', { placeholder: { kind: 'missing' } }),
            raster('h.tif', { source: null }), raster('a.tif', { source: { vizParams } })
        ];
        const picked = rastersOnShow(rows, null);
        expect(picked.map(r => r.file.path)).toEqual(['ddb://acme/site/a.tif', 'ddb://acme/site/c.tif']);
        expect(picked.map(r => r.opacity)).toEqual([1, 0.5]);
        expect(picked.map(r => r.vizParams)).toEqual([vizParams ?? null, null]);
        expect(picked[0].file.entry.path).toBe('a.tif');
    });

    it('with the timeline on are the current layer only (the one it leaves is still visible on the map), and a file that is no layer of the view', () => {
        const all = [raster('base.tif'), raster('c.tif'), raster('b.tif'), raster('a.tif')];
        const shown = { current: 'b.tif', layers: new Set(['a.tif', 'b.tif', 'c.tif']) };
        expect(rastersOnShow(all, shown).map(r => r.file.entry.path)).toEqual(['b.tif', 'base.tif']);
    });
});

describe('timelineLabelOf', () => {
    it.each([
        [{ date: '2026-02-01', name: 'Flight 2' }, '2026-02-01 · Flight 2'],
        [{ date: null, name: 'Flight 2' }, 'Flight 2']
    ])('is the date and the layer name of the stop %j', (stop, text) => {
        expect(timelineLabelOf(stop)).toBe(text);
    });
});

describe('overlayLayersOf', () => {
    const vector = (options = {}) => new VectorLayer({ source: new VectorSource(), style: new Style(), ...options });

    it('makes new layers over the vector layers that show, with the same source and style, and none of the others', () => {
        const shown = vector({ opacity: 0.7 });
        const hidden = vector({ visible: false });
        const inHiddenGroup = vector();
        const group = new LayerGroup({ layers: [inHiddenGroup], visible: false });
        const nested = vector();
        const tiles = new TileLayer({ source: new OSM() });
        const map = { getLayerGroup: () => new LayerGroup({ layers: [tiles, shown, hidden, group, new LayerGroup({ layers: [nested] })] }) };

        const made = overlayLayersOf(map);

        expect(made).toHaveLength(2);
        expect(made.map(l => l.getSource())).toEqual([shown.getSource(), nested.getSource()]);
        expect(made[0]).not.toBe(shown);
        expect(made[0].getStyle()).toBe(shown.getStyle());
        expect(made[0].getOpacity()).toBe(0.7);
        // Disposing what was made leaves the live map's source as it was
        made.forEach(l => l.dispose());
        expect(shown.getSource().disposed).toBe(false);
    });
});

describe('measurementLabels', () => {
    const label = (html, className) => {
        const element = document.createElement('div');
        element.className = className;
        element.innerHTML = html;
        return element;
    };
    const feature = (element, { type = 'length', position = [10, 20], offset = [0, -12] } = {}) => {
        const values = { measurementType: type, measureTooltipElement: element, measureTooltip: { getPosition: () => position, getOffset: () => offset } };
        return { get: key => values[key] };
    };
    const controls = (features, { visible = () => true } = {}) => ({
        getLayer: () => ({ getSource: () => ({ getFeatures: () => features }) }),
        isFeatureVisible: visible
    });
    // A map 100 x 80 px centred on [0, 0], 2 m for a pixel
    const viewport = classes => ({
        getViewport: () => ({ classList: { contains: c => classes.includes(c) } }),
        getPixelFromCoordinate: ([x, y]) => [50 + x / 2, 40 - y / 2],
        getCoordinateFromPixel: ([x, y]) => [(x - 50) * 2, (40 - y) * 2]
    });

    const texts = (name, value) => `<span class="ol-label-name">${name}</span><span class="ol-label-value">${value}</span>`;
    const length = label(texts('Fence', '12.5 m'), 'ol-label');
    const area = label(texts('', '300 m²'), 'ol-label');
    const hoverOnly = label(texts('', '9 m³'), `ol-label ${LABEL_HOVER_ONLY_CLASS}`);
    const point = label(texts('Gate', ''), 'ol-label');
    const unnamed = label(texts('', '45.1, 10.2'), 'ol-label');

    it('are the name and the value of a length, the value of an area, the name of a point or its coordinates, where their label is', () => {
        const found = measurementLabels(viewport([]), controls([feature(length), feature(area, { position: [1, 2] }), feature(point, { type: 'point' }), feature(unnamed, { type: 'point' })]));
        expect(found).toEqual([
            { coordinate: [10, 44], text: 'Fence: 12.5 m', edge: 'bottom' },
            { coordinate: [1, 26], text: '300 m²', edge: 'bottom' },
            { coordinate: [10, 44], text: 'Gate', edge: 'bottom' },
            { coordinate: [10, 44], text: '45.1, 10.2', edge: 'bottom' }
        ]);
    });

    it('are drawn on an image of more pixels at the side and the distance they have on the screen', () => {
        const below = label(texts('Below', ''), `ol-label ${LABEL_BELOW_CLASS}`);
        const found = measurementLabels(viewport([]), controls([feature(length, { offset: [-30, -12] }), feature(below, { type: 'point', offset: [5, 34] })]));
        const drawn = [];
        const ctx = { save() {}, restore() {}, strokeText() {}, fillText(...args) { drawn.push([...args, this.textBaseline]); } };
        // Twice the pixels of the screen: their anchor (55, 30 on the screen) is at 110, 60
        drawMeasurementLabels(/** @type {any} */ (ctx), found, { center: [0, 0], resolution: 1, rotation: 0, width: 200, height: 160 });
        expect(drawn).toEqual([['Fence: 12.5 m', 110 - 60, 60 - 24, 'bottom'], ['Below', 110 + 10, 60 + 68, 'top']]);
    });

    it('leave out what the map does not show now: a label that shows on hover, one left out, every one of a map that shows them on hover only, and all while hidden', () => {
        const covered = label(texts('Covered', ''), `ol-label ${LABEL_LEFT_OUT_CLASS}`);
        const opened = label(texts('Opened', ''), `ol-label ${LABEL_HOVER_ONLY_CLASS} ${LABEL_OPEN_CLASS}`);
        expect(measurementLabels(viewport([]), controls([feature(hoverOnly), feature(covered, { type: 'point' })]))).toEqual([]);
        expect(measurementLabels(viewport([LABELS_ON_HOVER_CLASS]), controls([feature(length), feature(point, { type: 'point' }), feature(opened, { type: 'point' })])))
            .toEqual([{ coordinate: [10, 44], text: 'Opened', edge: 'bottom' }]);
        expect(measurementLabels(viewport([ANNOTATIONS_HIDDEN_CLASS]), controls([feature(length), feature(opened)]))).toEqual([]);
    });

    it('leave out a measurement whose group is hidden, one that is no measurement yet and a map that has no measure control', () => {
        const hiddenElement = label(texts('', '1 m'), 'ol-label');
        hiddenElement.style.display = 'none';
        expect(measurementLabels(viewport([]), controls([feature(length)], { visible: () => false }))).toEqual([]);
        expect(measurementLabels(viewport([]), controls([feature(hiddenElement)]))).toEqual([]);
        expect(measurementLabels(viewport([]), controls([feature(length, { type: '' })]))).toEqual([]);
        expect(measurementLabels(viewport([]), null)).toEqual([]);
    });
});

describe('useMapImage', () => {
    let scope;
    let busyOf;
    const errors = [];

    const fakeMap = () => ({
        getSize: () => [1400, 900],
        getView: () => ({ getCenter: () => [100, 200], getResolution: () => 5, getRotation: () => 0.5 }),
        getViewport: () => document.createElement('div'),
        getLayerGroup: () => new LayerGroup({ layers: [] })
    });

    const make = (overrides = {}) => scope.run(() => {
        const image = useMapImage({
            map: () => fakeMap(),
            rows: () => [raster('a.tif')],
            shown: () => null,
            basemap: () => 'osm',
            measureControls: () => null,
            timelineStop: () => null,
            scaleUnits: () => 'imperial',
            viewName: () => '',
            dataset: () => ({ ds: 'site', info: async () => [{ properties: { meta: { name: { data: 'North pit' } } } }] }),
            ...overrides
        });
        busyOf = () => image.busy.value;
        return image;
    });

    beforeEach(() => {
        scope = effectScope();
        mocks.renderMapImage.mockReset().mockResolvedValue({ blob: BLOB, note: null });
        vi.mocked(downloadBlob).mockClear();
        Object.values(notify).forEach(fn => fn.mockClear());
        errors.length = 0;
        vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args));
    });

    afterEach(() => {
        scope.stop();
        vi.restoreAllMocks();
    });

    it('draws what the live map shows, at its size, and saves the picture under the name of the dataset when the view has none', async () => {
        const { saveMapImage } = make({ timelineStop: () => ({ name: 'Flight 2', date: '2026-02-01' }) });
        await saveMapImage();
        expect(mocks.renderMapImage).toHaveBeenCalledOnce();
        const input = mocks.renderMapImage.mock.calls[0][0];
        expect(input).toMatchObject({
            size: { width: 1400, height: 900 },
            view: { center: [100, 200], resolution: 5, rotation: 0.5 },
            basemap: { name: 'osm' },
            scaleUnits: 'imperial',
            timelineLabel: '2026-02-01 · Flight 2',
            labels: []
        });
        expect(input.rasters.map(r => r.file.entry.path)).toEqual(['a.tif']);
        expect(input.dateText).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(input.extraLayers()).toEqual([]);
        expect(downloadBlob).toHaveBeenCalledWith(BLOB, 'North pit_2026-12-15.png');
        expect(busyOf()).toBe(false);
    });

    it('names the file after the view when it has a name', async () => {
        await make({ viewName: () => 'Survey May' }).saveMapImage();
        expect(downloadBlob).toHaveBeenCalledWith(BLOB, 'Survey May_2026-12-15.png');
    });

    it('draws no timeline label when the timeline is off', async () => {
        await make().saveMapImage();
        expect(mocks.renderMapImage.mock.calls[0][0].timelineLabel).toBeNull();
    });

    it('makes one picture for two quick clicks', async () => {
        const { saveMapImage } = make();
        const first = saveMapImage();
        expect(busyOf()).toBe(true);
        const second = saveMapImage();
        await Promise.all([first, second]);
        expect(mocks.renderMapImage).toHaveBeenCalledOnce();
        expect(downloadBlob).toHaveBeenCalledOnce();
    });

    it.each([
        ['fails', new Error('boom')],
        ['takes more than 30 s', new Error('The map did not finish drawing in 30 s')]
    ])('tells the user why when the picture %s, writes the cause once, and works again', async (_, error) => {
        mocks.renderMapImage.mockRejectedValueOnce(error);
        const { saveMapImage } = make();
        await saveMapImage();
        expect(busyOf()).toBe(false);
        expect(downloadBlob).not.toHaveBeenCalled();
        expect(notify.error).toHaveBeenCalledOnce();
        expect(notify.error.mock.calls[0][0]).toContain(error.message);
        expect(errors).toHaveLength(1);
        expect(errors[0][1]).toBe(error);
        await saveMapImage();
        expect(downloadBlob).toHaveBeenCalledOnce();
    });

    it('saves the picture and tells the user when the basemap is left out', async () => {
        mocks.renderMapImage.mockResolvedValueOnce({ blob: BLOB, note: 'Basemap not shown: provider does not allow export' });
        await make().saveMapImage();
        expect(downloadBlob).toHaveBeenCalledOnce();
        expect(notify.warn).toHaveBeenCalledWith('Basemap not shown: provider does not allow export', expect.anything());
        expect(notify.error).not.toHaveBeenCalled();
    });

    it('does nothing when the map is not built', async () => {
        await make({ map: () => null }).saveMapImage();
        expect(mocks.renderMapImage).not.toHaveBeenCalled();
        expect(busyOf()).toBe(false);
    });

    it('stops the picture when the map closes, and its answer changes nothing', async () => {
        let finish;
        let signal;
        mocks.renderMapImage.mockImplementationOnce(input => {
            signal = input.signal;
            return new Promise(resolve => { finish = resolve; });
        });
        const pending = make().saveMapImage();
        await vi.waitFor(() => expect(signal).toBeDefined());
        scope.stop();
        expect(signal.aborted).toBe(true);
        finish({ blob: BLOB, note: 'Basemap not shown: provider does not allow export' });
        await pending;
        expect(downloadBlob).not.toHaveBeenCalled();
        expect(notify.warn).not.toHaveBeenCalled();
    });

    it('raises no error when the picture it stopped ends with a failure', async () => {
        let fail;
        mocks.renderMapImage.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
        const pending = make().saveMapImage();
        await vi.waitFor(() => expect(fail).toBeDefined());
        scope.stop();
        fail(new DOMException('The render was aborted', 'AbortError'));
        await pending;
        expect(notify.error).not.toHaveBeenCalled();
        expect(errors).toEqual([]);
    });
});
