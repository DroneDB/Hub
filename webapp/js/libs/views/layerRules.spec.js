import { describe, it, expect } from 'vitest';
import { defaultState, newLayer, MAX_LAYERS, MAX_SPLIT_LAYERS, validateState } from './viewState';
import {
    addLayer, removeLayer, moveLayer, replaceLayer, startSplit, startTimeline, stopTimeline, setLayerDate, setTimelineCurrent, setLayerVisible
} from './layerRules';

const dsm = { path: 'dsm.tif', hash: 'h-dsm' };

/** A view of georaster files, the first one the base, split off, or on with equal bands. */
function view(paths, { split = false, baseIsGeoraster = true } = {}) {
    const s = defaultState(baseIsGeoraster ? { path: paths[0], hash: `h-${paths[0]}` } : { path: 'sites.gpkg', hash: 'h-g' }, { baseIsGeoraster });
    s.layers = paths.map(p => newLayer(p, { hash: `h-${p}` }));
    return split ? startSplit(s) : s;
}
const paths = s => s.layers.map(l => l.path);

describe('addLayer', () => {
    it('puts the new layer on top and keeps the split off', () => {
        const s = addLayer(view(['dsm.tif']), { path: 'ortho.tif', hash: 'h' });
        expect(paths(s)).toEqual(['ortho.tif', 'dsm.tif']);
        expect(s.layers[0].hash).toBe('h');
        expect(s.split).toEqual({ enabled: false, positions: [] });
        expect(s.base).toEqual({ path: 'dsm.tif', hash: 'h-dsm.tif' });
    });

    it('resets the bands to equal widths when the split is on', () => {
        const s = view(['a.tif', 'b.tif', 'c.tif'], { split: true });
        s.split.positions = [0.2, 0.9];
        expect(addLayer(s, { path: 'd.tif' }).split).toEqual({ enabled: true, positions: [0.25, 0.5, 0.75] });
    });

    it('adds the first layer to a view whose base is not a georaster', () => {
        const s = addLayer(view([], { baseIsGeoraster: false }), { path: 'a.tif' });
        expect(paths(s)).toEqual(['a.tif']);
        expect(s.split.enabled).toBe(false);
    });

    it('refuses a file that is already a layer and a seventh layer', () => {
        const s = view(['a.tif', 'b.tif']);
        expect(addLayer(s, { path: 'b.tif' })).toBe(s);
        const full = view(Array.from({ length: MAX_LAYERS }, (_, i) => `f${i}.tif`));
        expect(addLayer(full, { path: 'extra.tif' })).toBe(full);
    });

    it('leaves the input as it was', () => {
        const s = view(['a.tif']);
        addLayer(s, { path: 'b.tif' });
        expect(paths(s)).toEqual(['a.tif']);
    });
});

describe('removeLayer', () => {
    it('resets the bands to equal widths with the split on', () => {
        const s = view(['a.tif', 'b.tif', 'c.tif'], { split: true });
        s.split.positions = [0.2, 0.9];
        expect(removeLayer(s, 1).split).toEqual({ enabled: true, positions: [0.5] });
    });

    it('turns the split off and shows the layer when one is left', () => {
        const s = view(['a.tif', 'b.tif'], { split: true });
        s.layers[1].visible = false;
        const r = removeLayer(s, 0);
        expect(paths(r)).toEqual(['b.tif']);
        expect(r.layers[0].visible).toBe(true);
        expect(r.split).toEqual({ enabled: false, positions: [] });
    });

    it('leaves the split off', () => {
        const s = view(['a.tif', 'b.tif', 'c.tif']);
        expect(removeLayer(s, 0).split).toEqual({ enabled: false, positions: [] });
    });

    it('keeps a hidden layer hidden while several remain', () => {
        const s = view(['a.tif', 'b.tif', 'c.tif']);
        s.layers[1].visible = false;
        expect(removeLayer(s, 0).layers[0].visible).toBe(false);
    });

    it('never removes the last layer or a layer that is not there', () => {
        const one = view(['a.tif']);
        expect(removeLayer(one, 0)).toBe(one);
        const two = view(['a.tif', 'b.tif']);
        expect(removeLayer(two, 2)).toBe(two);
        expect(removeLayer(two, -1)).toBe(two);
    });

    it('keeps the base when another layer goes', () => {
        const s = view(['a.tif', 'b.tif', 'c.tif']);
        expect(removeLayer(s, 2).base).toEqual({ path: 'a.tif', hash: 'h-a.tif' });
        expect(removeLayer(s, 1).base).toEqual(s.base);
    });

    it('makes the first remaining layer the base when the base goes', () => {
        const s = view(['ortho.tif', 'dsm.tif', 'dtm.tif']);
        s.base = { path: 'dsm.tif', hash: 'h-dsm.tif' };
        const r = removeLayer(s, 1);
        expect(paths(r)).toEqual(['ortho.tif', 'dtm.tif']);
        expect(r.base).toEqual({ path: 'ortho.tif', hash: 'h-ortho.tif' });
        const first = removeLayer(view(['a.tif', 'b.tif']), 0);
        expect(first.base).toEqual({ path: 'b.tif', hash: 'h-b.tif' });
    });

    it('leaves a base that is not a georaster alone', () => {
        const s = view(['a.tif', 'b.tif'], { baseIsGeoraster: false });
        expect(removeLayer(s, 0).base).toEqual(s.base);
    });

    it('drops the elevation model that went with the layer, and only then', () => {
        const s = view(['a.tif', 'b.tif', 'c.tif']);
        s.analysis.target = 'b.tif';
        expect(removeLayer(s, 1).analysis.target).toBeNull();
        expect(removeLayer(s, 0).analysis.target).toBe('b.tif');
    });

    it('gives a valid state', () => {
        const s = view(['a.tif', 'b.tif', 'c.tif'], { split: true });
        expect(validateState(removeLayer(s, 0)).error).toBeNull();
        expect(validateState(removeLayer(removeLayer(s, 0), 0)).error).toBeNull();
    });
});

describe('moveLayer', () => {
    it('keeps the band widths and the input', () => {
        const s = view(['a.tif', 'b.tif'], { split: true });
        s.split.positions = [0.3];
        const moved = moveLayer(s, 1, 0);
        expect(paths(moved)).toEqual(['b.tif', 'a.tif']);
        expect(moved.split.positions).toEqual([0.3]);
        expect(paths(s)).toEqual(['a.tif', 'b.tif']);
    });

    it('ignores moves that go nowhere', () => {
        const s = view(['a.tif', 'b.tif']);
        expect(moveLayer(s, 0, 0)).toBe(s);
        expect(moveLayer(s, 0, 2)).toBe(s);
        expect(moveLayer(s, -1, 0)).toBe(s);
    });

    it('does not change the base file', () => {
        const s = view(['a.tif', 'b.tif']);
        expect(moveLayer(s, 0, 1).base).toEqual(s.base);
    });
});

describe('replaceLayer', () => {
    it('replaces a layer in place, keeping its opacity and visibility and dropping its style', () => {
        const s = view(['a.tif', 'b.tif'], { split: true });
        s.split.positions = [0.3];
        s.layers[1].opacity = 0.5;
        s.layers[1].visible = false;
        s.layers[1].vizParams = { formula: 'NDVI' };
        const r = replaceLayer(s, 1, { path: 'c.tif', hash: 'h2' });
        expect(r.layers[1]).toEqual({ path: 'c.tif', hash: 'h2', opacity: 0.5, visible: false, vizParams: null });
        expect(r.split.positions).toEqual([0.3]);
        expect(r.base).toEqual(s.base);
    });

    it('makes the new file the base when the base is replaced', () => {
        const s = view(['a.tif', 'b.tif']);
        const r = replaceLayer(s, 0, { path: 'c.tif', hash: 'h2' });
        expect(r.base).toEqual({ path: 'c.tif', hash: 'h2' });
    });

    it('drops the elevation model of the replaced layer unless the same file is picked again', () => {
        const s = view(['a.tif', 'b.tif']);
        s.analysis.target = 'b.tif';
        expect(replaceLayer(s, 1, { path: 'c.tif' }).analysis.target).toBeNull();
        expect(replaceLayer(s, 1, { path: 'b.tif', hash: 'new' }).analysis.target).toBe('b.tif');
        expect(replaceLayer(s, 0, { path: 'c.tif' }).analysis.target).toBe('b.tif');
    });

    it('refuses a file that is another layer and a layer that is not there', () => {
        const s = view(['a.tif', 'b.tif']);
        expect(replaceLayer(s, 0, { path: 'b.tif' })).toBe(s);
        expect(replaceLayer(s, 5, { path: 'c.tif' })).toBe(s);
    });
});

describe('startSplit', () => {
    it('turns the split on with equal bands from two layers', () => {
        expect(startSplit(view(['a.tif', 'b.tif', 'c.tif'])).split).toEqual({ enabled: true, positions: [1 / 3, 2 / 3] });
    });

    it('does nothing below two layers', () => {
        const s = view(['a.tif']);
        expect(startSplit(s)).toBe(s);
        expect(startSplit(view([], { baseIsGeoraster: false })).split.enabled).toBe(false);
    });

    it('is how a view picked from "Compare to" ends up split after the first pick', () => {
        const picked = startSplit(addLayer(defaultState(dsm, { baseIsGeoraster: true }), { path: 'ortho.tif' }));
        expect(paths(picked)).toEqual(['ortho.tif', 'dsm.tif']);
        expect(picked.split).toEqual({ enabled: true, positions: [0.5] });
    });
});

/** Georaster paths named by date, in that order from the top. */
const dated = ['s_20260101.tif', 's_20260201.tif', 's_20260301.tif', 's_20260401.tif'];
const files = n => Array.from({ length: n }, (_, i) => `f${i}.tif`);
const valid = s => expect(validateState(s).error).toBeNull();

describe('the layer limits', () => {
    it('adds layers up to the limit of a view and turns the split off when the layers go over its limit', () => {
        const full = view(files(MAX_LAYERS - 1));
        valid(addLayer(full, { path: 'extra.tif' }));
        expect(addLayer(full, { path: 'extra.tif' }).layers).toHaveLength(MAX_LAYERS);

        const split = view(files(MAX_SPLIT_LAYERS), { split: true });
        const over = addLayer(split, { path: 'extra.tif' });
        expect(over.layers).toHaveLength(MAX_SPLIT_LAYERS + 1);
        expect(over.split).toEqual({ enabled: false, positions: [] });
        valid(over);
        // Below the limit it stays on
        expect(addLayer(view(files(MAX_SPLIT_LAYERS - 1), { split: true }), { path: 'extra.tif' }).split.enabled).toBe(true);
    });

    it('starts the split up to its limit only, and turns the timeline off when it starts', () => {
        const over = view(files(MAX_SPLIT_LAYERS + 1));
        expect(startSplit(over)).toBe(over);
        const s = startTimeline(view(files(3)));
        const split = startSplit(s);
        expect(split.timeline).toBeUndefined();
        expect(split.split.enabled).toBe(true);
        valid(split);
    });
});

describe('startTimeline and stopTimeline', () => {
    it('turns the timeline on at the layer shown last when it is visible, else at the first stop, and the split off', () => {
        const s = view(dated, { split: true });
        const first = startTimeline(s);
        expect(first.timeline).toEqual({ current: 's_20260101.tif' });
        expect(first.split).toEqual({ enabled: false, positions: [] });
        valid(first);
        expect(startTimeline(s, 's_20260301.tif').timeline).toEqual({ current: 's_20260301.tif' });
        expect(startTimeline(s, 'unknown.tif').timeline).toEqual({ current: 's_20260101.tif' });
        s.layers[2].visible = false;
        expect(startTimeline(s, 's_20260301.tif').timeline).toEqual({ current: 's_20260101.tif' });
    });

    it('needs two visible layers', () => {
        const one = view(['a.tif']);
        expect(startTimeline(one)).toBe(one);
        const hidden = view(['a.tif', 'b.tif']);
        hidden.layers[1].visible = false;
        expect(startTimeline(hidden)).toBe(hidden);
    });

    it('is turned off by stopTimeline, which leaves the layers as they were', () => {
        const s = startTimeline(view(dated));
        const off = stopTimeline(s);
        expect(off.timeline).toBeUndefined();
        expect(off.layers).toEqual(s.layers);
        valid(off);
        expect(stopTimeline(off)).toBe(off);
    });
});

describe('setLayerDate and setTimelineCurrent', () => {
    it('moves the stop to its place with a date, and brings the date of the path back when it is removed', () => {
        const s = startTimeline(view(['a_20260101.tif', 'b_20260201.tif', 'c.tif']));
        const dated2 = setLayerDate(s, 'c.tif', '2025-12-31');
        expect(dated2.layers[2].date).toBe('2025-12-31');
        valid(dated2);
        const back = setLayerDate(dated2, 'c.tif', null);
        expect('date' in back.layers[2]).toBe(false);
        expect(back.layers).toEqual(s.layers);
    });

    it('refuses a date that is not real, a layer that is not there and a date that is already set', () => {
        const s = view(['a.tif', 'b.tif']);
        expect(setLayerDate(s, 'a.tif', '2026-02-30')).toBe(s);
        expect(setLayerDate(s, 'a.tif', 'tomorrow')).toBe(s);
        expect(setLayerDate(s, 'z.tif', '2026-01-01')).toBe(s);
        expect(setLayerDate(s, 'a.tif', null)).toBe(s);
        const set = setLayerDate(s, 'a.tif', '2026-01-01');
        expect(setLayerDate(set, 'a.tif', '2026-01-01')).toBe(set);
    });

    it('shows a stop that is a visible layer only, and only while the timeline is on', () => {
        const off = view(dated);
        expect(setTimelineCurrent(off, 's_20260201.tif')).toBe(off);
        const on = startTimeline(off);
        expect(setTimelineCurrent(on, 's_20260301.tif').timeline).toEqual({ current: 's_20260301.tif' });
        expect(setTimelineCurrent(on, 'unknown.tif')).toBe(on);
        const hidden = setLayerVisible(on, 's_20260301.tif', false);
        expect(setTimelineCurrent(hidden, 's_20260301.tif')).toBe(hidden);
    });
});

describe('the timeline when layers change', () => {
    const on = (current, list = dated) => startTimeline(view(list), current);

    it('takes the date of a layer away with it, and turns the timeline off below two visible layers', () => {
        let s = setLayerDate(on('s_20260201.tif', ['a.tif', 'b.tif', 'c.tif']), 'b.tif', '2026-05-05');
        s = removeLayer(s, 1);
        expect(s.layers.some(l => 'date' in l)).toBe(false);
        expect(s.timeline).toBeDefined();
        const off = removeLayer(s, 0);
        expect(off.layers).toHaveLength(1);
        expect(off.timeline).toBeUndefined();
        valid(off);
    });

    it('shows the nearest earlier stop when the current layer is removed, else the first', () => {
        const s = on('s_20260301.tif');
        const removed = removeLayer(s, 2);
        expect(removed.timeline).toEqual({ current: 's_20260201.tif' });
        valid(removed);
        expect(removeLayer(on('s_20260101.tif'), 0).timeline).toEqual({ current: 's_20260201.tif' });
    });

    it('drops the date the user set when another file replaces a layer, and the new file takes the stop of the current one', () => {
        const base = setLayerDate(on('s_20260301.tif'), 's_20260301.tif', '2026-03-05');
        const other = replaceLayer(base, 2, { path: 'new_20260101.tif', hash: 'n' });
        expect('date' in other.layers[2]).toBe(false);
        expect(other.timeline).toEqual({ current: 'new_20260101.tif' });
        valid(other);
        const notCurrent = replaceLayer(base, 0, { path: 'zzz.tif' });
        expect(notCurrent.timeline).toEqual({ current: 's_20260301.tif' });
        expect(notCurrent.layers[2].date).toBe('2026-03-05');
        valid(notCurrent);
    });

    it('makes a layer that is added a stop without changing the current one', () => {
        const s = addLayer(on('s_20260301.tif'), { path: 'a_20250101.tif' });
        expect(s.timeline).toEqual({ current: 's_20260301.tif' });
        expect(s.layers).toHaveLength(dated.length + 1);
        valid(s);
    });

    it('counts the stops of the visible layers, and follows the current one when it is hidden', () => {
        let s = on('s_20260301.tif');
        s = setLayerVisible(s, 's_20260401.tif', false);
        s = setLayerVisible(s, 's_20260301.tif', false);
        expect(s.timeline).toEqual({ current: 's_20260201.tif' });
        valid(s);
        // A layer that is shown joins the stops and leaves the stop shown as it is
        const shown = setLayerVisible(s, 's_20260301.tif', true);
        expect(shown.timeline).toEqual({ current: 's_20260201.tif' });
        // Hiding down to one visible layer turns the timeline off
        const one = setLayerVisible(setLayerVisible(s, 's_20260201.tif', false), 's_20260301.tif', false);
        expect(one.layers.filter(l => l.visible)).toHaveLength(1);
        expect(one.timeline).toBeUndefined();
        valid(one);
    });

    it('leaves a state alone when the visibility does not change', () => {
        const s = on('s_20260301.tif');
        expect(setLayerVisible(s, 's_20260301.tif', true)).toBe(s);
        expect(setLayerVisible(s, 'unknown.tif', false)).toBe(s);
    });
});
