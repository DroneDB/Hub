// @ts-check
/**
 * useMapTimeline - the timeline of a map view: its visible layers shown one at a time, in the order of their dates, with
 * a slider, Previous, Next and Play.
 *
 * Whether the timeline is on, its current stop and the dates of the layers are the state of the view, which the parent
 * owns: the user's changes (turn it on or off, a stop, a date) are reported as a complete new state (`setView`) made by the
 * rules of libs/views/layerRules, and the parent hands the settled state back (a layer hidden or removed moves the stop).
 * What the map shows of it is `shown`, which useRasterLayers applies without touching the rows (the eyes and the opacities
 * are as they were when the timeline turns off).
 *
 * A stop that changes keeps the layer it leaves on the map, below the new one, until the new layer has drawn its tiles
 * (the map reports it: a frame after the change, then `rendercomplete`), for at most TILE_WAIT_MS. Only the current layer and
 * that one are visible, so no other layer asks for tiles. Play goes on DWELL_MS after the current layer has loaded, or
 * TILE_WAIT_MS after it was shown when it has not, skips the layers that cannot be drawn (their stops stay), and pauses at the
 * last stop; Play at the last stop starts from the first. The user's own move (slider, Previous, Next) pauses it. The
 * timers and the listeners end when the timeline turns off and with the owner.
 *
 *   const timeline = useMapTimeline({ view: () => props.view, rows, map, splitMode, setView, onChange });
 */
import { ref, computed, watch } from 'vue';
import { useTimerGroup } from '@/composables/useTimers';
import { useListenerBag } from '@/composables/useEventListener';
import { timelineStops as stopsOf, layerDate, dateFromPath } from '@/libs/views/timelineStops';
import { startTimeline, stopTimeline, setTimelineCurrent, setLayerDate } from '@/libs/views/layerRules';
import { placeholderText } from '@/libs/map/layerPlaceholders';

/** @typedef {import('@/libs/views/viewState').ViewState} ViewState */
/** @typedef {{ path: string, name: string, date: string|null, drawable: boolean, placeholder: any }} TimelineStop */

/** How long Play stays on a stop after its layer has loaded. */
export const DWELL_MS = 2000;
/** The longest wait for the tiles of a stop: Play goes on, and the layer it left goes, after this. */
export const TILE_WAIT_MS = 5000;

/**
 * Whether a raster row is on show as far as the timeline goes: every row while it is off; while it is on, the current
 * layer and a file that is no layer of the view. The layer a stop left, still drawn while the next one loads, is not.
 * @param {{ current: string, layers: Set<string> } | null} shown  what the map shows of the timeline (`timelineShown`)
 * @param {string} path  the path of the row
 */
export const timelineShowsRow = (shown, path) => !shown || !shown.layers.has(path) || path === shown.current;

/**
 * @param {object} ctx
 * @param {() => ViewState|null} ctx.view  the parent's state, null on the dataset map (no timeline there)
 * @param {import('vue').Ref<any[]>} ctx.rows  the rows of the layer list, top first (name, path, olLayer, placeholder)
 * @param {import('vue').Ref<any>} ctx.map  the OpenLayers map
 * @param {() => boolean} ctx.splitMode  split compare and the timeline are never on together
 * @param {(state: ViewState) => void} ctx.setView  reports a new state of the view
 * @param {() => void} [ctx.onChange]  after what the map shows of the timeline changed (the layers are restyled)
 */
export function useMapTimeline({ view, rows, map, splitMode, setView, onChange = () => {} }) {
    const listeners = useListenerBag();
    // Two timers that never run together: Play's next step, and the end of the wait for the layer that was left
    const timers = { advance: useTimerGroup(), hold: useTimerGroup() };

    const current = ref(/** @type {string|null} */ (null));
    // The layer the last move left, still drawn below the current one
    const previous = ref(/** @type {string|null} */ (null));
    const playing = ref(false);
    // The current layer has drawn its tiles (true at once for a stop that is not drawn: there is nothing to wait for)
    const loaded = ref(false);
    // The stop shown last on this page, for the next time the timeline turns on
    let lastShown = /** @type {string|null} */ (null);
    let stopTracking = () => {};

    const on = computed(() => !!view()?.timeline && !splitMode());
    const available = computed(() => stopsOf(view()?.layers ?? []).length >= 2);

    /** @type {import('vue').ComputedRef<TimelineStop[]>} */
    const stops = computed(() => stopsOf(view()?.layers ?? []).map(layer => {
        const row = rows.value.find(r => r.path === layer.path);
        return {
            path: layer.path,
            name: row?.name ?? layer.path,
            date: layerDate(layer),
            drawable: !!row?.olLayer && !row.placeholder,
            placeholder: row?.placeholder ?? null
        };
    }));
    const index = computed(() => stops.value.findIndex(s => s.path === current.value));
    const currentStop = computed(() => stops.value[index.value] ?? null);
    // What a stop that cannot be drawn says (it follows the build of its file)
    const status = computed(() => (currentStop.value?.placeholder ? placeholderText(currentStop.value.placeholder) : ''));

    /** What the map shows while the timeline is on (see useRasterLayers `timeline`), else null. */
    const shown = computed(() => {
        const state = view();
        if (!state || !on.value || !current.value) return null;
        return { current: current.value, previous: previous.value, layers: new Set(state.layers.map(l => l.path)) };
    });
    watch(shown, () => onChange(), { flush: 'sync' });

    /** The dates of the layers of the view, for the rows of the panel: the date the user set, and the one in the path. */
    const layerDates = computed(() => {
        const state = view();
        if (!state || !on.value) return null;
        return Object.fromEntries(state.layers.map(l => [l.path, { set: l.date ?? '', inPath: dateFromPath(l.path) ?? '' }]));
    });

    /** The path of the stop after `from` that can be drawn, or null. @param {number} from */
    function nextDrawable(from) {
        return stops.value.slice(from + 1).find(s => s.drawable)?.path ?? null;
    }

    function release() {
        timers.hold.clear();
        previous.value = null;
    }

    function pause() {
        playing.value = false;
        timers.advance.clear();
    }

    /** Plays on: after the dwell when the current layer has loaded, else after the longest wait for its tiles. */
    function arm() {
        timers.advance.clear();
        if (!playing.value) return;
        timers.advance(advance, loaded.value ? DWELL_MS : TILE_WAIT_MS);
    }

    function markLoaded() {
        if (loaded.value) return;
        loaded.value = true;
        stopTracking();
        release();
        arm();
    }

    /** Waits for the map to draw the tiles of the current layer: a frame after the change, then the map's rendercomplete. */
    function track() {
        stopTracking();
        const stop = currentStop.value;
        loaded.value = !stop?.drawable;
        if (loaded.value) release();
        const olMap = map.value;
        if (!stop?.drawable || !olMap) return;
        let drawn = false;
        stopTracking = listeners.ol([
            olMap.on('postrender', () => { drawn = true; }),
            olMap.on('rendercomplete', () => { if (drawn) markLoaded(); })
        ]);
    }

    /** Shows a stop: the layer it leaves stays below it while the new one loads. @param {string} path */
    function show(path) {
        const old = current.value;
        current.value = path;
        lastShown = path;
        const next = stops.value.find(s => s.path === path);
        const left = stops.value.find(s => s.path === old);
        release();
        if (old && old !== path && left?.drawable && next?.drawable) {
            previous.value = old;
            timers.hold(release, TILE_WAIT_MS);
        }
        track();
        arm();
    }

    /** Goes to a stop and tells the view. @param {string} path */
    function goTo(path) {
        const state = view();
        if (!state || !on.value || path === current.value || !stops.value.some(s => s.path === path)) return;
        show(path);
        const next = setTimelineCurrent(state, path);
        if (next !== state) setView(next);
    }

    /** A step of Play: the next stop that can be drawn; the last one ends it. */
    function advance() {
        if (!playing.value) return;
        const path = nextDrawable(index.value);
        if (!path) {
            pause();
            return;
        }
        goTo(path);
        if (nextDrawable(index.value) === null) pause();
    }

    /** The user chooses a stop (the slider, Previous, Next): Play pauses and the stop is shown. @param {string} path */
    function select(path) {
        pause();
        goTo(path);
    }

    /** @param {number} step */
    function move(step) {
        const target = stops.value[index.value + step];
        if (target) select(target.path);
    }

    function togglePlay() {
        if (!on.value) return;
        if (playing.value) {
            pause();
            return;
        }
        if (nextDrawable(index.value) === null) {
            // At the last stop: from the first one that can be drawn, if it is another stop
            const first = stops.value.find(s => s.drawable);
            if (!first || first.path === current.value) return;
            goTo(first.path);
        }
        playing.value = true;
        arm();
    }

    /** Turns the timeline on, at the stop shown last on this page, or off. */
    function toggle() {
        const state = view();
        if (!state) return;
        const next = state.timeline ? stopTimeline(state) : startTimeline(state, lastShown);
        if (next !== state) setView(next);
    }

    /** Turns it off when it is on (opening an analysis tool). */
    function exit() {
        const state = view();
        if (state?.timeline) setView(stopTimeline(state));
    }

    /**
     * Sets the date of a layer, or takes the date the user set away (the date in its path is back).
     * @param {string} path @param {string|null} date  YYYY-MM-DD
     */
    function changeDate(path, date) {
        const state = view();
        if (!state) return;
        const next = setLayerDate(state, path, date);
        if (next !== state) setView(next);
    }

    function enter() {
        const wanted = view()?.timeline?.current;
        const first = stops.value.find(s => s.path === wanted) ?? stops.value[0];
        current.value = null;
        if (first) show(first.path);
    }

    function leave() {
        pause();
        release();
        stopTracking();
        current.value = null;
        loaded.value = false;
    }

    watch(on, isOn => (isOn ? enter() : leave()), { immediate: true });
    // The view settled the stop in another place (its layer was hidden or removed, another file took its place)
    watch(() => view()?.timeline?.current, path => {
        if (on.value && path && path !== current.value) show(path);
    });
    // The layer of the stop is made again (its file finished building): its tiles are waited for anew
    watch(() => currentStop.value?.drawable, () => {
        if (on.value && current.value) {
            track();
            arm();
        }
    });

    return {
        timelineOn: on,
        timelineAvailable: available,
        timelineStops: stops,
        timelineIndex: index,
        timelinePlaying: playing,
        timelineStatus: status,
        timelineShown: shown,
        timelineDates: layerDates,
        // The stop the map shows while the timeline is on, for the state it reports; null when it is off
        timelineCurrent: () => (on.value ? current.value : null),
        toggleTimeline: toggle,
        exitTimeline: exit,
        selectTimelineStop: select,
        timelinePrevious: () => move(-1),
        timelineNext: () => move(1),
        toggleTimelinePlay: togglePlay,
        changeLayerDate: changeDate
    };
}
