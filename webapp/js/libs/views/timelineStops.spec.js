import { describe, it, expect } from 'vitest';
import { defaultState, newLayer } from './viewState';
import { dateFromPath, layerDate, timelineStops, normalizeTimeline, nearestEarlierStop } from './timelineStops';

/** A view of the paths (top first), the timeline on at `current` when given. */
function view(paths, current = null) {
    const s = defaultState({ path: paths[0], hash: 'h' }, { baseIsGeoraster: true });
    s.layers = paths.map(p => newLayer(p));
    if (current) s.timeline = { current };
    return s;
}
const paths = list => list.map(l => l.path);

describe('dateFromPath', () => {
    it.each([
        ['2026-06-01/ortho.tif', '2026-06-01'],
        ['site_20260302.tif', '2026-03-02'],
        ['flights/2026_03_02/ortho.tif', '2026-03-02'],
        ['ortho.2026.03.02.tif', '2026-03-02'],
        ['ortho.tif', null],
        ['20261345.tif', null],
        ['IMG_1202603021.tif', null],
        ['2026-02-30/a.tif', null],
        ['1989-12-31.tif', null],
        ['2100-01-01.tif', null],
        ['2026-03_02.tif', null],
        ['12026-03-02.tif', null],
        ['2026-03-021.tif', null]
    ])('reads %s as %s', (path, date) => {
        expect(dateFromPath(path)).toBe(date);
    });

    it('looks in the file name first, then in the folders from the nearest one up', () => {
        expect(dateFromPath('2026-01-01/2026-02-02/ortho_2026-03-03.tif')).toBe('2026-03-03');
        expect(dateFromPath('2026-01-01/2026-02-02/ortho.tif')).toBe('2026-02-02');
        expect(dateFromPath('2026-01-01/b/ortho.tif')).toBe('2026-01-01');
    });

    it('takes the first match that is a real date', () => {
        expect(dateFromPath('x_20261345_20260302.tif')).toBe('2026-03-02');
    });
});

describe('layerDate', () => {
    it('is the date the user set, else the one in the path, else none', () => {
        expect(layerDate(newLayer('2026-06-01/o.tif', { date: '2025-05-05' }))).toBe('2025-05-05');
        expect(layerDate(newLayer('2026-06-01/o.tif'))).toBe('2026-06-01');
        expect(layerDate(newLayer('o.tif'))).toBeNull();
    });
});

describe('timelineStops', () => {
    it('orders the visible layers by date, keeps the layer order of equal dates and puts the undated last', () => {
        const layers = ['2026-06-01/ortho.tif', 'ortho.tif', 'site_20260302.tif', 'b/2026-06-01.tif', 'other.tif'].map(p => newLayer(p));
        expect(paths(timelineStops(layers))).toEqual(['site_20260302.tif', '2026-06-01/ortho.tif', 'b/2026-06-01.tif', 'ortho.tif', 'other.tif']);
    });

    it('leaves out hidden layers and puts a date the user set in its place', () => {
        const layers = [newLayer('a.tif', { date: '2026-09-09' }), newLayer('2026-06-01/b.tif'), newLayer('c.tif', { visible: false, date: '2020-01-01' })];
        expect(paths(timelineStops(layers))).toEqual(['2026-06-01/b.tif', 'a.tif']);
    });

    it('does not change the layers', () => {
        const layers = ['b_20260302.tif', 'a_20260101.tif'].map(p => newLayer(p));
        timelineStops(layers);
        expect(paths(layers)).toEqual(['b_20260302.tif', 'a_20260101.tif']);
    });
});

describe('nearestEarlierStop', () => {
    const stops = list => list.map(path => ({ path }));

    it('is the stop before the one that went, else the first', () => {
        const before = stops(['a', 'b', 'c', 'd']);
        expect(nearestEarlierStop(stops(['a', 'b', 'd']), before, 'c')).toBe('b');
        expect(nearestEarlierStop(stops(['a', 'd']), before, 'c')).toBe('a');
        expect(nearestEarlierStop(stops(['b', 'c', 'd']), before, 'a')).toBe('b');
        expect(nearestEarlierStop(stops(['b', 'c']), [], 'x')).toBe('b');
        expect(nearestEarlierStop([], before, 'a')).toBeNull();
    });
});

describe('normalizeTimeline', () => {
    const dated = ['f_20260101.tif', 'f_20260201.tif', 'f_20260301.tif', 'f_20260401.tif'];

    it('returns a state that needs nothing as it is', () => {
        const off = view(dated);
        expect(normalizeTimeline(off)).toBe(off);
        const on = view(dated, 'f_20260201.tif');
        expect(normalizeTimeline(on)).toBe(on);
    });

    it('turns the timeline off below two visible layers', () => {
        const s = view(dated, 'f_20260201.tif');
        s.layers.forEach((l, i) => { l.visible = i === 0; });
        expect(normalizeTimeline(s).timeline).toBeUndefined();
    });

    it('moves a current stop that is hidden to the nearest earlier stop, else to the first', () => {
        const before = view(dated, 'f_20260301.tif');
        const hidden = { ...before, layers: before.layers.map(l => (l.path === 'f_20260301.tif' ? { ...l, visible: false } : l)) };
        expect(normalizeTimeline(hidden, { previous: before }).timeline).toEqual({ current: 'f_20260201.tif' });
        const first = view(dated, 'f_20260101.tif');
        const hiddenFirst = { ...first, layers: first.layers.map(l => (l.path === 'f_20260101.tif' ? { ...l, visible: false } : l)) };
        expect(normalizeTimeline(hiddenFirst, { previous: first }).timeline).toEqual({ current: 'f_20260201.tif' });
        // Nothing to say where it was: the first stop
        expect(normalizeTimeline({ ...before, timeline: { current: 'unknown.tif' } }).timeline).toEqual({ current: 'f_20260101.tif' });
    });

    it('keeps one of the split and the timeline: the split, unless the caller has just turned the timeline on', () => {
        const both = { ...view(dated, 'f_20260201.tif'), split: { enabled: true, positions: [0.25, 0.5, 0.75] } };
        expect(normalizeTimeline(both).timeline).toBeUndefined();
        expect(normalizeTimeline(both).split.enabled).toBe(true);
        const kept = normalizeTimeline(both, { preferTimeline: true });
        expect(kept.timeline).toEqual({ current: 'f_20260201.tif' });
        expect(kept.split).toEqual({ enabled: false, positions: [] });
    });
});
