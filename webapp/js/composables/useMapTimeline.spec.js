/**
 * The timeline of a map view as the map runs it: the stops come from the state of the view, a stop that changes is reported
 * as a new state, Play goes on by the clock of the map's tiles, and every timer and listener ends with the timeline.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { effectScope, ref, shallowRef, nextTick } from 'vue';
import Observable from 'ol/Observable';
import { defaultState, newLayer } from '@/libs/views/viewState';
import { setLayerVisible, startSplit } from '@/libs/views/layerRules';
import { useMapTimeline, DWELL_MS, TILE_WAIT_MS } from './useMapTimeline';

// Dated by their names: the stops are in the order a, b, c, d
const PATHS = ['2026-01-01/a.tif', '2026-02-01/b.tif', '2026-03-01/c.tif', '2026-04-01/d.tif'];
const [A, B, C, D] = PATHS;

function setup({ paths = PATHS, current: start = A, missing = [], timelineOn = true } = {}) {
    const base = defaultState({ path: paths[0], hash: '' }, { baseIsGeoraster: true });
    const initial = { ...base, layers: paths.map(p => newLayer(p)), ...(timelineOn ? { timeline: { current: start } } : {}) };
    const state = ref(initial);
    const map = shallowRef(new Observable());
    const rows = ref(paths.map(path => ({ path, name: path, olLayer: missing.includes(path) ? null : {}, placeholder: missing.includes(path) ? { kind: 'missing', text: `Missing: ${path}` } : null })));
    const split = ref(false);
    // The parent applies what the map reports
    const setView = vi.fn(next => { state.value = next; });
    const onChange = vi.fn();
    const scope = effectScope();
    const timeline = scope.run(() => useMapTimeline({ view: () => state.value, rows, map, splitMode: () => split.value, setView, onChange }));
    // What the map does when a frame has drawn all the tiles that were asked for
    const drawTiles = () => {
        map.value.dispatchEvent('postrender');
        map.value.dispatchEvent('rendercomplete');
    };
    const shown = () => timeline.timelineShown.value;
    const current = () => timeline.timelineCurrent();
    return { timeline, state, map, rows, split, setView, onChange, scope, drawTiles, shown, current };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useMapTimeline stops', () => {
    it('shows the stop of the view, in the order of the dates, and nothing else', () => {
        const t = setup({ paths: [C, A, B], current: B });
        expect(t.timeline.timelineStops.value.map(s => s.path)).toEqual([A, B, C]);
        expect(t.current()).toBe(B);
        expect(t.shown()).toMatchObject({ current: B, previous: null });
        expect([...t.shown().layers].sort()).toEqual([A, B, C]);
    });

    it('is off, and shows nothing, when the view has no timeline or the split is on', () => {
        const off = setup({ timelineOn: false });
        expect(off.shown()).toBeNull();
        expect(off.timeline.timelineAvailable.value).toBe(true);
        const on = setup();
        on.split.value = true;
        expect(on.shown()).toBeNull();
        expect(on.current()).toBeNull();
    });

    // The timeline turns on with the split off, at the stop shown last on this page
    it('turns on at the stop it showed last, and the view says the split is off', () => {
        const t = setup({ timelineOn: false });
        t.timeline.toggleTimeline();
        expect(t.setView).toHaveBeenCalledTimes(1);
        expect(t.state.value.timeline.current).toBe(A);
        t.timeline.selectTimelineStop(C);
        t.timeline.toggleTimeline();
        expect(t.state.value.timeline).toBeUndefined();
        t.timeline.toggleTimeline();
        expect(t.state.value.timeline.current).toBe(C);

        const withSplit = setup({ timelineOn: false });
        withSplit.state.value = startSplit(withSplit.state.value);
        withSplit.timeline.toggleTimeline();
        expect(withSplit.state.value.split.enabled).toBe(false);
        expect(withSplit.state.value.timeline.current).toBe(A);
    });

    it('goes to the nearest earlier stop when the view hides the current layer, and the others join and leave the stops', async () => {
        const t = setup({ current: C });
        t.state.value = setLayerVisible(t.state.value, C, false);
        await nextTick();
        expect(t.current()).toBe(B);
        expect(t.timeline.timelineStops.value.map(s => s.path)).toEqual([A, B, D]);
        // A layer that is shown again does not take the stop
        t.state.value = setLayerVisible(t.state.value, C, true);
        await nextTick();
        expect(t.current()).toBe(B);
        expect(t.timeline.timelineStops.value).toHaveLength(4);
    });

    it('says what a stop that cannot be drawn says', () => {
        const t = setup({ current: B, missing: [B] });
        expect(t.timeline.timelineStatus.value).toBe(`Missing: ${B}`);
        t.timeline.selectTimelineStop(C);
        expect(t.timeline.timelineStatus.value).toBe('');
    });
});

describe('useMapTimeline moves', () => {
    it('reports a stop as a new state of the view, and the user\'s move pauses Play', () => {
        const t = setup();
        t.timeline.toggleTimelinePlay();
        expect(t.timeline.timelinePlaying.value).toBe(true);
        t.timeline.timelineNext();
        expect(t.timeline.timelinePlaying.value).toBe(false);
        expect(t.current()).toBe(B);
        expect(t.state.value.timeline.current).toBe(B);
        t.timeline.timelinePrevious();
        expect(t.current()).toBe(A);
        // Before the first and after the last stop there is none to go to
        t.setView.mockClear();
        t.timeline.timelinePrevious();
        expect(t.setView).not.toHaveBeenCalled();
    });

    it('sets and takes away the date of a layer through the view', () => {
        const t = setup();
        t.timeline.changeLayerDate(A, '2026-05-01');
        expect(t.state.value.layers.find(l => l.path === A).date).toBe('2026-05-01');
        expect(t.timeline.timelineStops.value.map(s => s.path)).toEqual([B, C, D, A]);
        t.timeline.changeLayerDate(A, null);
        expect(t.state.value.layers.find(l => l.path === A).date).toBeUndefined();
        expect(t.timeline.timelineStops.value[0].path).toBe(A);
    });

    it('leaves the timeline when asked to (an analysis tool opens), and says so once', () => {
        const t = setup();
        t.timeline.exitTimeline();
        expect(t.state.value.timeline).toBeUndefined();
        t.setView.mockClear();
        t.timeline.exitTimeline();
        expect(t.setView).not.toHaveBeenCalled();
    });
});

describe('useMapTimeline Play', () => {
    const stopsAfter = async (t, ms) => {
        vi.advanceTimersByTime(ms);
        await nextTick();
        return t.current();
    };

    it('goes to the next stop DWELL_MS after the layer has drawn its tiles', async () => {
        const t = setup();
        t.timeline.toggleTimelinePlay();
        t.drawTiles();
        expect(await stopsAfter(t, DWELL_MS - 1)).toBe(A);
        expect(await stopsAfter(t, 1)).toBe(B);
    });

    // Slow tiles do not hold it for ever
    it('goes on TILE_WAIT_MS after the stop was shown when its tiles have not drawn', async () => {
        const t = setup();
        t.timeline.toggleTimelinePlay();
        expect(await stopsAfter(t, TILE_WAIT_MS - 1)).toBe(A);
        expect(await stopsAfter(t, 1)).toBe(B);
    });

    it('goes past a layer that cannot be drawn, which keeps its stop', async () => {
        const t = setup({ missing: [B] });
        t.timeline.toggleTimelinePlay();
        t.drawTiles();
        expect(await stopsAfter(t, DWELL_MS)).toBe(C);
        expect(t.timeline.timelineStops.value.map(s => s.path)).toContain(B);
    });

    it('pauses at the last stop, and Play at the last stop starts again from the first', async () => {
        const t = setup({ current: C });
        t.timeline.toggleTimelinePlay();
        t.drawTiles();
        expect(await stopsAfter(t, DWELL_MS)).toBe(D);
        expect(t.timeline.timelinePlaying.value).toBe(false);
        // Nothing is left to run
        expect(vi.getTimerCount()).toBe(1);
        vi.advanceTimersByTime(TILE_WAIT_MS);

        t.timeline.toggleTimelinePlay();
        expect(t.current()).toBe(A);
        expect(t.timeline.timelinePlaying.value).toBe(true);
    });

    it('goes through every stop and ends', async () => {
        const t = setup();
        t.timeline.toggleTimelinePlay();
        const seen = [t.current()];
        for (let i = 0; i < PATHS.length - 1; i++) {
            t.drawTiles();
            seen.push(await stopsAfter(t, DWELL_MS));
        }
        expect(seen).toEqual(PATHS);
        expect(t.timeline.timelinePlaying.value).toBe(false);
    });

    it('is paused by the button, and no step comes after', async () => {
        const t = setup();
        t.timeline.toggleTimelinePlay();
        t.drawTiles();
        t.timeline.toggleTimelinePlay();
        expect(await stopsAfter(t, DWELL_MS * 3)).toBe(A);
    });
});

describe('useMapTimeline previous layer', () => {
    it('stays below the new one until the new one has drawn its tiles', () => {
        const t = setup();
        t.timeline.selectTimelineStop(B);
        expect(t.shown()).toMatchObject({ current: B, previous: A });
        // A frame that has not finished its tiles does not release it, nor a completion that came before the change
        t.map.value.dispatchEvent('rendercomplete');
        expect(t.shown().previous).toBe(A);
        t.drawTiles();
        expect(t.shown()).toMatchObject({ current: B, previous: null });
    });

    it('goes after TILE_WAIT_MS at most, when the tiles are slow', () => {
        const t = setup();
        t.timeline.selectTimelineStop(B);
        vi.advanceTimersByTime(TILE_WAIT_MS - 1);
        expect(t.shown().previous).toBe(A);
        vi.advanceTimersByTime(1);
        expect(t.shown().previous).toBeNull();
    });

    it('is kept for no other layer than the one before: only two layers are asked to show', () => {
        const t = setup();
        t.timeline.selectTimelineStop(B);
        t.timeline.selectTimelineStop(C);
        expect(t.shown()).toMatchObject({ current: C, previous: B });
    });

    it('is none for a stop that cannot be drawn: there is nothing to wait for', () => {
        const t = setup({ missing: [B] });
        t.timeline.selectTimelineStop(B);
        expect(t.shown()).toMatchObject({ current: B, previous: null });
    });

    it('tells the map to restyle its layers whenever what it shows changes', () => {
        const t = setup();
        t.onChange.mockClear();
        t.timeline.selectTimelineStop(B);
        expect(t.onChange).toHaveBeenCalled();
    });
});

describe('useMapTimeline timers and listeners', () => {
    const listening = t => t.map.value.hasListener('rendercomplete') || t.map.value.hasListener('postrender');

    it('end when the timeline turns off', async () => {
        const t = setup();
        t.timeline.selectTimelineStop(B);
        t.timeline.toggleTimelinePlay();
        expect(listening(t)).toBe(true);
        expect(vi.getTimerCount()).toBeGreaterThan(0);
        t.timeline.exitTimeline();
        await nextTick();
        expect(t.timeline.timelinePlaying.value).toBe(false);
        expect(listening(t)).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('end when the split compare turns on', async () => {
        const t = setup();
        t.timeline.toggleTimelinePlay();
        t.split.value = true;
        await nextTick();
        expect(listening(t)).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('end with the page', () => {
        const t = setup();
        t.timeline.selectTimelineStop(B);
        t.timeline.toggleTimelinePlay();
        t.scope.stop();
        expect(listening(t)).toBe(false);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('wait for the tiles of a layer that was a placeholder when its file has been built', async () => {
        const t = setup({ missing: [A] });
        t.timeline.toggleTimelinePlay();
        expect(listening(t)).toBe(false);
        t.rows.value = t.rows.value.map(r => (r.path === A ? { ...r, olLayer: {}, placeholder: null } : r));
        await nextTick();
        expect(listening(t)).toBe(true);
    });
});
