// @ts-check
/**
 * useMapViewState - MapCore under a view (the map viewer): the view state is the parent's, the
 * map shows it and reports what the user changes in it.
 *
 * - The parent's state is applied to the map: the opacity, visibility and plant-health parameters
 *   of every layer, the split mode and dividers, the map position, the basemap and the elevation
 *   model of the analysis tools. The layers themselves and their order come from the `files` the
 *   parent derives from the same state (the rows of the layer list follow them), so the order is
 *   never applied here.
 * - Every change the user makes on the map (opacity, visibility, reorder, split, dividers, plant
 *   health, pan and zoom, basemap, elevation model) is emitted as the complete new state
 *   (`update:view`); the parent applies its rules and passes the result back. A pan is reported
 *   too: the parent keeps the position of the map but does not count it as a change.
 *
 * Hashes and the base file always come from the parent's state: the parent owns them, the map
 * only knows the files it draws. A base that is drawn as a raster but is no layer (a GeoImage) is a row of
 * the map and no layer of the state: its row is left out of the layers, and its style is the `vizParams` of the
 * base, which the map applies and reports like the style of a layer.
 *
 * The dates of the layers and the timeline (whether it is on, and its current stop) are the parent's, like the
 * hashes: the map only reports them as it was given them, and a stop it shows that is not the parent's is reported.
 *
 * The map's own controls keep working as on any map: this binding only translates between them
 * and the state, both ways, and never emits a state that matches the parent's. Nothing is
 * reported before the map shows the state's layers: until then what it shows is not a state.
 *
 * The position of a state is put on the map once: when the state brings another one than the last the map was given or
 * reported (a view opened, another view, Back). A pan, a zoom or an animation is reported at its end only, so a state
 * that comes meanwhile for another reason (a stop of the timeline) still has the position from before it, and leaves
 * the map where the user has it.
 *
 * The dataset map has no view of its own: `datasetMapState` is what it shows as a state (its georasters as the map draws
 * them, the top one the base), for a view saved from it or a report made from it.
 *
 *   const binding = useMapViewState({ view: () => props.view, emit, ...features });
 */
import { watch, onScopeDispose } from 'vue';
import { unByKey } from 'ol/Observable';
import { MAX_LAYERS, MAX_SPLIT_LAYERS, VIEW_VERSION, georasterState, sameView, sameStop, samePosition, splitFor, baseWithStyle } from '@/libs/views/viewState';
import { sameVizParams } from '@/libs/map/rasterLayers';

/** @typedef {import('@/libs/views/viewState').ViewState} ViewState */
/** @typedef {import('@/libs/views/viewState').MapPosition} MapPosition */

/**
 * @param {any} view  an OpenLayers View
 * @returns {MapPosition|null}
 */
function positionOf(view) {
    const center = view.getCenter();
    const zoom = view.getZoom();
    if (!center || zoom === undefined) return null;
    return { center: [center[0], center[1]], zoom, rotation: view.getRotation() };
}

/** @param {string[]} a @param {string[]} b  the same paths, in any order (paths are unique) */
const sameSet = (a, b) => a.length === b.length && a.every(p => b.includes(p));

/**
 * @param {object} ctx
 * @param {() => ViewState|null} ctx.view            the parent's state, null on other maps
 * @param {(event: string, ...args: any[]) => void} ctx.emit
 * @param {import('vue').Ref<any>} ctx.map
 * @param {import('vue').Ref<any[]>} ctx.rasterLayerList   top-first rows (useRasterLayers)
 * @param {import('vue').Ref<number>} ctx.rasterOpacity     the opacity of a lone raster
 * @param {import('vue').Ref<boolean>} ctx.splitMode
 * @param {import('vue').Ref<number[]>} ctx.splitPositions
 * @param {(enabled: boolean, positions: number[]) => void} ctx.setSplit
 * @param {import('vue').Ref<Record<string, any>>} ctx.vizParamsByPath
 * @param {() => void} ctx.refreshRasterLayers
 * @param {import('vue').Ref<string>} ctx.selectedBasemap   what the map draws
 * @param {(name: string|null) => void} ctx.applyBasemap    draws a basemap without saving it as the preference
 * @param {import('vue').Ref<string|null>} ctx.analysisTargetPath   the elevation model chosen, null until a tool chose one
 * @param {() => string|null} ctx.defaultAnalysisTarget     the one a tool picks when none was chosen
 * @param {(path: string) => boolean} ctx.restoreAnalysisTarget   chooses it without a question or a panel; whether it did
 * @param {() => string|null} [ctx.timelineCurrent]   the stop the map shows now while the timeline is on; missing, or null: the parent's
 */
export function useMapViewState(ctx) {
    const {
        view, emit, map, rasterLayerList, rasterOpacity, splitMode, splitPositions, setSplit, vizParamsByPath,
        refreshRasterLayers, selectedBasemap, applyBasemap, analysisTargetPath, defaultAnalysisTarget, restoreAnalysisTarget,
        timelineCurrent = () => null
    } = ctx;
    let moveKey = null;
    let shownPaths = '';
    // The parent's state lists the layers in another order than the rows, and the map has not
    // rebuilt them yet: the rows are the old order, not a reorder by the user
    let orderPending = false;
    // The position of the last state that was put on the map or reported from it
    /** @type {MapPosition|null} */
    let knownPosition = null;

    /** The path of the base file when the map draws it as a raster that is no layer of the state, else null. @param {ViewState|null} target */
    const baseOnlyPath = target => (target && !target.layers.some(l => l.path === target.base.path) ? target.base.path : null);
    // Every row of the map, and the rows that are layers of the state (the base that is no layer is left out)
    const drawnPaths = () => rasterLayerList.value.map(r => r.path);
    const rowPaths = () => {
        const baseOnly = baseOnlyPath(view());
        return drawnPaths().filter(p => p !== baseOnly);
    };
    const targetPaths = (/** @type {ViewState} */ target) => target.layers.map(l => l.path);
    /** The rows are the state's layers in the state's order. @param {ViewState} target */
    const inOrder = target => {
        const rows = rowPaths();
        return rows.length === target.layers.length && rows.every((p, i) => p === target.layers[i].path);
    };

    // The elevation model the state records when the map cannot draw it (it is no raster of the map): kept in the states
    // reported, so the view does not show as changed and a later report does not forget it, until a model is chosen
    /** @type {string|null} */
    let heldTarget = null;

    /** The elevation model chosen on the map: nothing when it is the one the tools pick anyway. */
    function chosenTarget() {
        const path = analysisTargetPath.value;
        if (!path) return null;
        return path === defaultAnalysisTarget() ? null : path;
    }

    /** The elevation model the state records. */
    function analysisTarget() {
        const path = analysisTargetPath.value;
        if (!path) return heldTarget;
        // The model the state records stays recorded when it became the one the tools pick (a layer above it is missing): the
        // user did not change it, and the view must not show as changed
        return path === view()?.analysis.target ? path : chosenTarget();
    }

    /** The state the map shows now. @param {ViewState} target */
    function currentState(target) {
        const hashes = new Map(target.layers.map(l => [l.path, l.hash]));
        const dates = new Map(target.layers.map(l => [l.path, l.date]));
        const position = map.value ? positionOf(map.value.getView()) : null;
        const baseOnly = baseOnlyPath(target);
        return {
            v: VIEW_VERSION,
            base: baseWithStyle(target.base, baseOnly ? vizParamsByPath.value[baseOnly] : null),
            layers: rasterLayerList.value.filter(r => r.path !== baseOnly).map(r => {
                const viz = vizParamsByPath.value[r.path];
                const date = dates.get(r.path);
                return {
                    path: r.path,
                    hash: hashes.get(r.path) ?? '',
                    opacity: r.opacity,
                    visible: r.visible !== false,
                    vizParams: viz && Object.keys(viz).length ? { ...viz } : null,
                    ...(date ? { date } : {})
                };
            }),
            split: { enabled: splitMode.value, positions: splitMode.value ? [...splitPositions.value] : [] },
            view: position || target.view,
            display: { basemap: selectedBasemap.value || null },
            analysis: { target: analysisTarget() },
            ...(target.timeline ? { timeline: { current: timelineCurrent() ?? target.timeline.current } } : {})
        };
    }

    // The map has caught up with the state's layers (a layer added or removed by the parent
    // shows after the file list is rebuilt): before that, what it shows is not a state
    /** @param {ViewState} target */
    function caughtUp(target) {
        if (orderPending) return false;
        const rows = rowPaths();
        if (!sameSet(rows, targetPaths(target))) return false;
        return !splitMode.value || splitPositions.value.length === rows.length - 1;
    }

    function reportChange() {
        const target = view();
        if (!target || !caughtUp(target)) return;
        const current = currentState(target);
        if (sameView(current, target) && samePosition(current.view, target.view) && sameStop(current, target)) return;
        knownPosition = current.view;
        emit('update:view', current);
    }

    /** @param {ViewState} target */
    function applyLayers(target) {
        const byPath = new Map(target.layers.map(l => [l.path, l]));
        const rows = rasterLayerList.value;
        // The opacity of a map with one raster is the single one; the row holds it as well
        if (rows.length === 1 && byPath.has(rows[0].path) && rasterOpacity.value !== byPath.get(rows[0].path).opacity) {
            rasterOpacity.value = byPath.get(rows[0].path).opacity;
        }
        const differs = (/** @type {any} */ r) => {
            const l = byPath.get(r.path);
            return !!l && (l.opacity !== r.opacity || l.visible !== (r.visible !== false));
        };
        if (rows.some(differs)) {
            rasterLayerList.value = rows.map(r => {
                const l = byPath.get(r.path);
                return differs(r) ? { ...r, opacity: l.opacity, visible: l.visible } : r;
            });
        }

        const viz = { ...vizParamsByPath.value };
        let vizChanged = false;
        const baseOnly = baseOnlyPath(target);
        const styled = baseOnly ? [...target.layers, { path: baseOnly, vizParams: target.base.vizParams ?? null }] : target.layers;
        for (const l of styled) {
            if (sameVizParams(viz[l.path], l.vizParams)) continue;
            if (l.vizParams) viz[l.path] = { ...l.vizParams };
            else delete viz[l.path];
            vizChanged = true;
        }
        if (vizChanged) {
            vizParamsByPath.value = viz;
            refreshRasterLayers();
        }

        // Dividers are for the bands of the rows that are drawn: only once the rows are the state's
        if (sameSet(rowPaths(), targetPaths(target))) {
            const { enabled, positions } = target.split;
            const same = enabled === splitMode.value && positions.length === splitPositions.value.length
                && positions.every((p, i) => Math.abs(p - splitPositions.value[i]) < 1e-9);
            if (!same) setSplit(enabled, positions);
        }
    }

    /**
     * A state without a position leaves the map where the file fits it, and one with the position the map was last given
     * or reported leaves it where it is.
     * @param {ViewState} target
     */
    function applyPosition(target) {
        const olView = map.value && map.value.getView();
        if (!olView || !target.view || samePosition(knownPosition, target.view)) return;
        knownPosition = target.view;
        if (samePosition(positionOf(olView), target.view)) return;
        olView.setCenter(target.view.center);
        olView.setZoom(target.view.zoom);
        olView.setRotation(target.view.rotation);
    }

    // A state without an elevation model uses the one the tools pick: a model chosen before
    // (by the user, or by the state of another view) gives way to it
    /** @param {ViewState} target */
    function applyAnalysisTarget(target) {
        const wanted = target.analysis.target;
        heldTarget = null;
        if (wanted === chosenTarget()) return;
        const path = wanted ?? defaultAnalysisTarget();
        // Each application tries again: the model may be drawn by the time the layers are
        if (path && !restoreAnalysisTarget(path) && wanted) heldTarget = wanted;
    }

    function apply() {
        const target = view();
        if (!target) return;
        applyLayers(target);
        applyPosition(target);
        // A state without a basemap draws the user's preference
        applyBasemap(target.display.basemap);
        applyAnalysisTarget(target);
    }

    watch(view, target => {
        orderPending = !!target && sameSet(rowPaths(), targetPaths(target)) && !inOrder(target);
        apply();
    });

    // A rebuilt layer list with other files: the parent changed the layers, its state applies
    // to the new ones; the same files in another order, an opacity change and the like are the user's
    watch(rasterLayerList, () => {
        const target = view();
        if (!target) return;
        const paths = drawnPaths().sort().join('\n');
        const rebuilt = orderPending && inOrder(target);
        if (rebuilt) orderPending = false;
        if (rebuilt || paths !== shownPaths) {
            shownPaths = paths;
            apply();
        }
        reportChange();
    });
    // A model chosen is the state's model: the one the map could not draw is let go
    watch(analysisTargetPath, path => { if (path) heldTarget = null; });
    watch([rasterOpacity, splitMode, splitPositions, vizParamsByPath, selectedBasemap, analysisTargetPath], reportChange);

    watch(map, m => {
        unByKey(moveKey);
        moveKey = null;
        knownPosition = null;
        if (!m) return;
        if (view()) apply();
        // lifetime: paired (removed when the map changes and with the owner)
        moveKey = m.on('moveend', reportChange);
    }, { immediate: true });
    onScopeDispose(() => unByKey(moveKey));

    /**
     * What the dataset map shows, as a view: its georasters (at most the layers a view can have) with their settings, the
     * position, the basemap and the elevation model; null when it shows no georaster. The map splits any number of
     * rasters, a view only up to MAX_SPLIT_LAYERS: over that the view is saved with the split off. The dataset map has no
     * timeline.
     * @returns {ViewState|null}
     */
    function datasetMapState() {
        const entry = georasterState(rasterLayerList.value.slice(0, MAX_LAYERS).map(r => ({ path: r.path })));
        if (!entry) return null;
        // The dataset map has no timeline
        const target = { ...entry };
        delete target.timeline;
        const state = currentState(target);
        state.layers = state.layers.slice(0, MAX_LAYERS);
        const split = state.split.enabled && state.layers.length <= MAX_SPLIT_LAYERS;
        if (!split || state.split.positions.length !== state.layers.length - 1) state.split = splitFor(state.layers.length, split);
        return state;
    }

    return { applyView: apply, datasetMapState };
}
