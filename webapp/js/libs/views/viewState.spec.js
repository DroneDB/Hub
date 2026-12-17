import { describe, it, expect } from 'vitest';
import {
    isSafeLayerPath, equalPositions, newLayer, defaultState, buildEntryState, validateState, workingState,
    sameView, sameStop, samePosition, baseWithStyle, MAX_LAYERS, MAX_SPLIT_LAYERS, VIEW_VERSION
} from './viewState';

const base = { path: 'odm_dem/dsm.tif', hash: 'h-dsm' };

/** A valid view of a georaster base with an orthophoto on top. */
function twoLayers() {
    const s = defaultState(base, { baseIsGeoraster: true });
    s.layers = [newLayer('odm_orthophoto/o.tif', { hash: 'h-o', opacity: 0.8 }), ...s.layers];
    return s;
}

/** A valid view of `count` layers with the timeline on at the second one. */
function withTimeline(count = 3) {
    const s = defaultState(base, { baseIsGeoraster: true });
    s.layers = Array.from({ length: count }, (_, i) => newLayer(`f${i}.tif`, { hash: `h${i}` }));
    s.base = { path: 'f0.tif', hash: 'h0' };
    s.timeline = { current: 'f1.tif' };
    return s;
}

describe('isSafeLayerPath', () => {
    it('accepts dataset-relative paths', () => {
        expect(isSafeLayerPath('a/b c/ortho.tif')).toBe(true);
        expect(isSafeLayerPath('ortho.tif')).toBe(true);
    });

    it('rejects paths that could leave the dataset', () => {
        for (const p of ['/etc/passwd', '../other/x.tif', 'a/../../x.tif', 'ddb://host/org/ds/x.tif', 'a\\b.tif', 'a//b.tif', '', null]) {
            expect(isSafeLayerPath(p)).toBe(false);
        }
    });
});

describe('equalPositions', () => {
    it('divides the map into n equal bands', () => {
        expect(equalPositions(3)).toEqual([1 / 3, 2 / 3]);
        expect(equalPositions(1)).toEqual([]);
    });
});

describe('newLayer', () => {
    it('is opaque, visible and unstyled by default', () => {
        expect(newLayer('a.tif')).toEqual({ path: 'a.tif', hash: '', opacity: 1, visible: true, vizParams: null });
    });
});

describe('defaultState', () => {
    it('shows a georaster base as its only layer', () => {
        expect(defaultState(base, { baseIsGeoraster: true })).toEqual({
            v: VIEW_VERSION,
            base,
            layers: [{ path: base.path, hash: 'h-dsm', opacity: 1, visible: true, vizParams: null }],
            split: { enabled: false, positions: [] },
            view: null,
            display: { basemap: null },
            analysis: { target: null }
        });
    });

    it('has no layer when the base is not a georaster', () => {
        const s = defaultState({ path: 'sites.gpkg', hash: 'h' }, { baseIsGeoraster: false });
        expect(s.layers).toEqual([]);
        expect(s.base).toEqual({ path: 'sites.gpkg', hash: 'h' });
    });

    it('does not share the base object with its caller', () => {
        const b = { ...base };
        const s = defaultState(b, { baseIsGeoraster: true });
        b.path = 'changed';
        expect(s.base.path).toBe(base.path);
    });
});

describe('buildEntryState', () => {
    it('lists the base first, then the added files in order, split on with equal bands', () => {
        const s = buildEntryState(base, ['b/x.tif', 'c/y.tif'], { baseIsGeoraster: true });
        expect(s.layers.map(l => l.path)).toEqual([base.path, 'b/x.tif', 'c/y.tif']);
        expect(s.layers[0].hash).toBe('h-dsm');
        expect(s.split).toEqual({ enabled: true, positions: equalPositions(3) });
        expect(validateState(s).error).toBeNull();
    });

    it('leaves the split off for one layer', () => {
        expect(buildEntryState(base, [], { baseIsGeoraster: true }).split).toEqual({ enabled: false, positions: [] });
        expect(buildEntryState(base, [base.path], { baseIsGeoraster: true }).layers).toHaveLength(1);
    });

    it('leaves out paths that are unsafe, repeated, not text or over the limit', () => {
        const many = Array.from({ length: 20 }, (_, i) => `f${i}.tif`);
        const s = buildEntryState(base, ['../x.tif', 'a.tif', 'a.tif', 42, null, '/abs.tif', ...many], { baseIsGeoraster: true });
        expect(s.layers.map(l => l.path)).toEqual([base.path, 'a.tif', ...many.slice(0, MAX_LAYERS - 2)]);
        expect(s.layers).toHaveLength(MAX_LAYERS);
        expect(validateState(s).error).toBeNull();
    });

    it('splits up to the split limit and opens more files on the timeline at the first stop, split off', () => {
        const files = n => Array.from({ length: n }, (_, i) => `f${i}.tif`);
        const split = buildEntryState(base, files(MAX_SPLIT_LAYERS - 1), { baseIsGeoraster: true });
        expect(split.split.enabled).toBe(true);
        expect(split.timeline).toBeUndefined();
        const dated = ['2026-03-02/f1.tif', '2025-01-01/f2.tif', ...files(MAX_SPLIT_LAYERS - 1)];
        const timeline = buildEntryState(base, dated, { baseIsGeoraster: true });
        expect(timeline.layers).toHaveLength(MAX_SPLIT_LAYERS + 2);
        expect(timeline.split).toEqual({ enabled: false, positions: [] });
        expect(timeline.timeline).toEqual({ current: '2025-01-01/f2.tif' });
        expect(validateState(timeline).error).toBeNull();
    });

    it('starts a base that is not a georaster with the added files only', () => {
        const vector = { path: 'sites.gpkg', hash: 'h' };
        const s = buildEntryState(vector, ['sites.gpkg', 'a.tif', 'b.tif'], { baseIsGeoraster: false });
        expect(s.layers.map(l => l.path)).toEqual(['a.tif', 'b.tif']);
        expect(s.split.enabled).toBe(true);
        expect(validateState(s).error).toBeNull();
    });

    it('gives one added file to a vector base without a split', () => {
        const s = buildEntryState({ path: 'sites.gpkg', hash: 'h' }, ['a.tif'], { baseIsGeoraster: false });
        expect(s.layers).toHaveLength(1);
        expect(s.split.enabled).toBe(false);
    });
});

describe('validateState', () => {
    it('accepts the default states and a state with several layers', () => {
        expect(validateState(defaultState(base, { baseIsGeoraster: true })).error).toBeNull();
        expect(validateState(defaultState(base, { baseIsGeoraster: false })).error).toBeNull();
        expect(validateState(twoLayers())).toEqual({ error: null, newerVersion: false });
    });

    it('accepts a split with increasing dividers, a position, a basemap and an elevation model', () => {
        const s = twoLayers();
        s.split = { enabled: true, positions: [0.3] };
        s.view = { center: [1.5, 2.5], zoom: 17, rotation: 0.1 };
        s.display.basemap = 'satellite';
        s.analysis.target = base.path;
        expect(validateState(s).error).toBeNull();
    });

    it('accepts the style of a base that is no layer, and a state without one (a view saved before it existed)', () => {
        const image = { path: 'bands/merged.tif', hash: 'h-m' };
        const plain = defaultState(image, { baseIsGeoraster: false });
        expect(validateState(plain).error).toBeNull();
        expect(validateState({ ...plain, base: { ...image, vizParams: { formula: 'NDVI', colormap: 'rdylgn', rescale: '-0.062,0.353' } } }).error).toBeNull();
        expect(validateState({ ...plain, base: { ...image, vizParams: null } }).error).toBeNull();
    });

    it('rejects a base style that is not an object', () => {
        const image = { path: 'bands/merged.tif', hash: 'h-m' };
        for (const vizParams of ['NDVI', 3, true, ['NDVI']]) {
            const state = { ...defaultState(image, { baseIsGeoraster: false }), base: { ...image, vizParams } };
            expect(validateState(state).error, JSON.stringify(vizParams)).toBe('the base file style is not valid');
        }
    });

    it('rejects broken states', () => {
        const cases = [
            s => { s.base = null; },
            s => { s.base.path = '../x.tif'; },
            s => { s.base.hash = 3; },
            s => { s.layers = null; },
            s => { s.layers = Array.from({ length: MAX_LAYERS + 1 }, (_, i) => ({ ...s.layers[0], path: `f${i}.tif` })); },
            s => { s.layers[1].path = s.layers[0].path; },
            s => { s.layers[0].path = '../x.tif'; },
            s => { s.layers[0].hash = null; },
            s => { s.layers[0].opacity = 2; },
            s => { s.layers[0].opacity = '1'; },
            s => { delete s.layers[0].visible; },
            s => { s.layers[0].vizParams = 'NDVI'; },
            s => { s.split.enabled = true; s.split.positions = [0.5, 0.7]; },
            s => { s.split.enabled = true; s.split.positions = [1]; },
            s => { s.split.enabled = true; s.split.positions = [0]; },
            s => { s.split.positions = [0.5]; },
            s => { s.split = null; },
            s => { s.view = { center: [0], zoom: 1, rotation: 0 }; },
            s => { s.view = undefined; },
            s => { s.display = {}; },
            s => { s.analysis = null; },
            s => { s.analysis.target = 'other.tif'; },
            s => { s.v = 0; }
        ];
        for (const mutate of cases) {
            const s = twoLayers();
            mutate(s);
            expect(validateState(s).error, mutate.toString()).not.toBeNull();
        }
        expect(validateState(null).error).not.toBeNull();
        expect(validateState([]).error).not.toBeNull();
    });

    it('rejects a timeline that is not valid, and a split or a layer count over its limit', () => {
        const cases = [
            s => { s.split = { enabled: true, positions: [1 / 3, 2 / 3] }; },
            s => { s.layers[0].visible = false; s.layers[2].visible = false; },
            s => { s.timeline = { current: 'unknown.tif' }; },
            s => { s.layers[1].visible = false; },
            s => { s.timeline = { current: 3 }; },
            s => { s.timeline = 'f1.tif'; },
            s => { s.layers = Array.from({ length: MAX_LAYERS + 1 }, (_, i) => newLayer(`g${i}.tif`)); s.timeline = { current: 'g1.tif' }; },
            s => { s.timeline = undefined; s.layers = Array.from({ length: MAX_SPLIT_LAYERS + 1 }, (_, i) => newLayer(`g${i}.tif`)); s.split = { enabled: true, positions: Array.from({ length: MAX_SPLIT_LAYERS }, (_, i) => (i + 1) / (MAX_SPLIT_LAYERS + 1)) }; },
            s => { s.layers[0].date = '2026-02-30'; },
            s => { s.layers[0].date = '2026-2-3'; },
            s => { s.layers[0].date = 20260302; }
        ];
        for (const mutate of cases) {
            const s = withTimeline();
            mutate(s);
            expect(validateState(s).error, mutate.toString()).not.toBeNull();
        }
    });

    it('accepts a timeline, the dates the user set, and a view without them (null counts as none)', () => {
        const s = withTimeline();
        s.layers[0].date = '2026-03-02';
        expect(validateState(s).error).toBeNull();
        s.layers[0].date = null;
        expect(validateState(s).error).toBeNull();
        s.timeline = null;
        expect(validateState(s).error).toBeNull();
        expect(validateState(withTimeline(MAX_LAYERS)).error).toBeNull();
    });

    it('rejects a split on a single layer and dividers that are not increasing', () => {
        const one = defaultState(base, { baseIsGeoraster: true });
        one.split = { enabled: true, positions: [] };
        expect(validateState(one).error).not.toBeNull();
        const three = twoLayers();
        three.layers.push(newLayer('c.tif'));
        three.split = { enabled: true, positions: [0.7, 0.3] };
        expect(validateState(three).error).not.toBeNull();
    });

    it('does not accept an elevation model when there are no layers', () => {
        const s = defaultState({ path: 'sites.gpkg', hash: '' }, { baseIsGeoraster: false });
        s.analysis.target = 'a.tif';
        expect(validateState(s).error).not.toBeNull();
    });

    it('flags a later version without judging it', () => {
        expect(validateState({ v: VIEW_VERSION + 1, anything: true })).toEqual({ error: null, newerVersion: true });
    });
});

describe('workingState', () => {
    it('keeps the working fields and drops identity, name and audit fields', () => {
        const item = { ...twoLayers(), uid: 'v_1', name: 'n', createdBy: 'a', updatedAt: 'x', extra: 1 };
        expect(Object.keys(workingState(item)).sort()).toEqual(['analysis', 'base', 'display', 'layers', 'split', 'v', 'view']);
    });
});

describe('sameView', () => {
    it('ignores the map position, the audit fields and tiny number noise', () => {
        const a = twoLayers();
        const b = { ...twoLayers(), view: { center: [1, 2], zoom: 3, rotation: 0 }, name: 'x', updatedAt: 'now' };
        b.layers[0].opacity = 0.8000001;
        expect(sameView(a, b)).toBe(true);
    });

    it('sees a change of a layer setting, the order, the visibility, the split and the elevation model', () => {
        const changes = [
            s => { s.layers[0].opacity = 0.6; },
            s => { s.layers[0].visible = false; },
            s => { s.layers[0].vizParams = { preset: 'ndvi' }; },
            s => { s.layers.reverse(); },
            s => { s.split = { enabled: true, positions: [0.5] }; },
            s => { s.analysis.target = base.path; },
            s => { s.base = { path: 'odm_orthophoto/o.tif', hash: 'h-o' }; }
        ];
        for (const change of changes) {
            const b = twoLayers();
            change(b);
            expect(sameView(twoLayers(), b), change.toString()).toBe(false);
        }
    });

    it('counts the style of a base that is no layer, and not a style that draws nothing', () => {
        const image = { path: 'bands/merged.tif', hash: 'h-m' };
        const plain = defaultState(image, { baseIsGeoraster: false });
        const styled = { ...plain, base: { ...image, vizParams: { formula: 'NDVI', colormap: 'rdylgn' } } };
        expect(sameView(plain, styled)).toBe(false);
        expect(sameView(styled, { ...plain, base: { ...image, vizParams: { formula: 'VARI', colormap: 'rdylgn' } } })).toBe(false);
        expect(sameView(styled, { ...plain, base: { ...image, vizParams: { colormap: 'rdylgn', formula: 'NDVI' } } })).toBe(true);
        // A view saved without a style, and a map that has none to report, are the same view
        expect(sameView(plain, { ...plain, base: { ...image, vizParams: {} } })).toBe(true);
        expect(sameView(plain, { ...plain, base: { ...image, vizParams: null } })).toBe(true);
    });

    it('treats a state without a basemap as matching any basemap', () => {
        const b = twoLayers();
        b.display.basemap = 'satellite';
        expect(sameView(twoLayers(), b)).toBe(true);
        const c = twoLayers();
        c.display.basemap = 'osm';
        expect(sameView(c, b)).toBe(false);
        expect(sameView(c, { ...c, display: { basemap: 'osm' } })).toBe(true);
    });
});

describe('sameView with the timeline', () => {
    it('does not count a stop that changes, but counts the timeline being on and the dates', () => {
        const a = withTimeline();
        const stop = withTimeline();
        stop.timeline.current = 'f2.tif';
        expect(sameView(a, stop)).toBe(true);
        expect(sameStop(a, stop)).toBe(false);
        expect(sameStop(a, withTimeline())).toBe(true);

        const off = withTimeline();
        delete off.timeline;
        expect(sameView(a, off)).toBe(false);
        const dated = withTimeline();
        dated.layers[2].date = '2026-03-02';
        expect(sameView(a, dated)).toBe(false);
        const other = withTimeline();
        other.layers[2].date = '2026-03-03';
        expect(sameView(dated, other)).toBe(false);
    });

    it('treats a view saved before the timeline as the same as one that says none (absent, null, undefined)', () => {
        const old = twoLayers();
        for (const none of [undefined, null]) {
            const b = { ...twoLayers(), timeline: none };
            b.layers = b.layers.map(l => ({ ...l, date: none }));
            expect(sameView(old, b)).toBe(true);
            expect(sameStop(old, b)).toBe(true);
        }
    });
});

describe('workingState with the timeline', () => {
    it('keeps the timeline when it is on and has no key for it when it is off', () => {
        expect(workingState(withTimeline()).timeline).toEqual({ current: 'f1.tif' });
        expect('timeline' in workingState({ ...twoLayers(), timeline: null })).toBe(false);
        expect('timeline' in workingState(twoLayers())).toBe(false);
    });
});

describe('baseWithStyle', () => {
    const image = { path: 'bands/merged.tif', hash: 'h-m' };

    it('adds the style only when it draws something, and copies it', () => {
        const style = { formula: 'NDVI' };
        const styled = baseWithStyle(image, style);
        expect(styled).toEqual({ ...image, vizParams: { formula: 'NDVI' } });
        expect(styled.vizParams).not.toBe(style);
        for (const none of [null, undefined, {}]) expect(baseWithStyle(image, none)).toEqual(image);
    });

    it('replaces the style of the base it is given', () => {
        expect(baseWithStyle({ ...image, vizParams: { formula: 'NDVI' } }, null)).toEqual(image);
        expect(baseWithStyle({ ...image, vizParams: { formula: 'NDVI' } }, { bands: '3,2,1' }).vizParams).toEqual({ bands: '3,2,1' });
    });
});

describe('samePosition', () => {
    it('compares positions to 3 decimals, and a position with none', () => {
        const a = { center: [10.0001, 20], zoom: 5, rotation: 0 };
        expect(samePosition(a, { center: [10.0002, 20], zoom: 5, rotation: 0 })).toBe(true);
        expect(samePosition(a, { center: [10.1, 20], zoom: 5, rotation: 0 })).toBe(false);
        expect(samePosition(null, null)).toBe(true);
        expect(samePosition(a, null)).toBe(false);
    });
});
