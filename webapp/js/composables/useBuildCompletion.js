// @ts-check
/**
 * useBuildCompletion - a view that waits for a build. One composable on the BuildManager's
 * `buildStateChanged` event, so no view polls on its own: a tile, a viewer opened while its file builds.
 *
 *   const { buildState, building, percent } = useBuildCompletion(() => dataset.value, () => [entry.value.path],
 *       ({ filePath, succeeded }) => { if (succeeded) load(); });
 *
 * `dataset` and `paths` are values, refs or getters (a viewer has its dataset once its entry loaded). `onEnd` runs once
 * per build of one of the paths that ends (Succeeded, Failed or Deleted: a terminal state, libs/tasks/taskStates), with
 * `{ filePath, state, succeeded, dataset }`. The composable follows the dataset's builds (BuildManager.registerDataset,
 * counted, so the dataset page that follows it too is not disturbed) and lets go when the owner's scope ends.
 *
 * It also gives the build the view shows, reactively: `buildState` ({ path, currentState, endedMark? } of the first path that
 * has a build, or null), `building` (that build is active) and `percent` (how far it is, or null).
 *
 * A view that waits for the file of a build (a viewer, a layer of the map) passes `{ once: true }`: each ended build of a
 * path then reaches `onEnd` once, from its event or from its state. A build that ended before the page had the task list
 * of the dataset has no event (the first list only loads), so it is seen as a state, when that list comes. With `waiting`,
 * an end is handed over only while the view waits for that path; one that came while it did not is handed over by
 * `catchUp()` (the view calls it once it waits: its check found the file building while the build ended), else by the
 * next change of the build.
 */
import { computed, getCurrentScope, onScopeDispose, toValue, watch } from 'vue';
import BuildManager from '@/libs/build/buildManager';
import { datasetKey, isActiveState, isTerminalState } from '@/libs/tasks/taskStates';

/**
 * @typedef {object} BuildEnd
 * @property {string} filePath
 * @property {string} state  the terminal state of the build
 * @property {boolean} succeeded
 * @property {any} dataset
 */

/**
 * The ended build of a path as one key: its state and the moment the page saw it end (none for a build that had ended
 * when the page first read the task list). The event of an end and the state after it give the same key.
 * @param {string} path @param {string} state @param {number | undefined} endedMark
 */
const endKey = (path, state, endedMark) => `${path}\n${state}\n${endedMark ?? ''}`;

/**
 * @param {any} dataset  the ddb Dataset, a ref or a getter of it (null until there is one)
 * @param {string[] | import('vue').Ref<string[]> | (() => string[])} paths  the dataset paths of the files that wait for a build
 * @param {(end: BuildEnd) => void} [onEnd]
 * @param {{ once?: boolean, waiting?: (path: string) => boolean }} [options]  `once`: each ended build reaches onEnd once,
 *   from its event or from its state; `waiting`: whether the view waits for the path now (an end it does not wait for is kept)
 */
export function useBuildCompletion(dataset, paths, onEnd, { once = false, waiting = () => true } = {}) {
    const currentDataset = () => toValue(dataset) ?? null;
    const watched = () => (toValue(paths) ?? []).filter(Boolean);

    // The ended builds handed to onEnd (`once`)
    const handed = new Set();
    /**
     * Hands an ended build to onEnd: always without `once`; with it, once per build and only while the view waits for it.
     * @param {any} ds @param {string} filePath @param {string} state @param {number | undefined} endedMark
     */
    function hand(ds, filePath, state, endedMark) {
        if (once) {
            const key = endKey(filePath, state, endedMark);
            if (handed.has(key) || !waiting(filePath)) return;
            handed.add(key);
        }
        onEnd?.({ filePath, state, succeeded: state === 'Succeeded', dataset: ds });
    }

    /** @param {{ dataset: any, filePath: string, newState: string | null, buildInfo?: { endedMark?: number } | null }} event */
    function onBuildStateChanged(event) {
        const ds = currentDataset();
        if (!ds || !event.dataset || datasetKey(event.dataset) !== datasetKey(ds)) return;
        if (!watched().includes(event.filePath) || !event.newState || !isTerminalState(event.newState)) return;
        hand(event.dataset, event.filePath, event.newState, event.buildInfo?.endedMark);
    }

    /** The ended builds of the paths as the BuildManager has them now. */
    function endedBuilds() {
        const ds = currentDataset();
        if (!ds) return [];
        return watched().map(path => BuildManager.getBuildState(ds, path))
            .filter(job => !!job && isTerminalState(job.currentState));
    }

    /** Hands over the ended builds of the paths that were not handed over yet (`once`). */
    function catchUp() {
        const ds = currentDataset();
        if (!once || !ds) return;
        for (const job of endedBuilds()) hand(ds, job.path, job.currentState, job.endedMark);
    }
    // A build that ended before the page had its task list is seen as a state, not as an event
    const stopEnds = once
        ? watch(() => endedBuilds().map(job => endKey(job.path, job.currentState, job.endedMark)).join('\t'), catchUp, { immediate: true })
        : () => {};

    // The dataset's builds are followed, and their events listened to, while the view has the dataset (a tile of a file
    // that is not built by libddb has none, so it adds no listener)
    let followed = null;
    function follow(ds) {
        if (followed === ds) return;
        if (followed) BuildManager.unregisterDataset(followed);
        if (!followed && ds) BuildManager.on('buildStateChanged', onBuildStateChanged);
        if (followed && !ds) BuildManager.off('buildStateChanged', onBuildStateChanged);
        followed = ds;
        if (ds) BuildManager.registerDataset(ds);
    }
    const stopWatching = watch(currentDataset, follow, { immediate: true });

    // Each poll gives the BuildManager a new map: the build is the previous object while its path, state and end are the
    // same, so a view that shows it (every tile of a folder) does not render again on a poll that changed nothing
    const buildState = computed(previous => {
        const ds = currentDataset();
        if (!ds) return null;
        for (const path of watched()) {
            const state = BuildManager.getBuildState(ds, path);
            if (!state) continue;
            return previous && previous.path === state.path && previous.currentState === state.currentState
                && previous.endedMark === state.endedMark ? previous : state;
        }
        return null;
    });
    const building = computed(() => !!buildState.value && isActiveState(buildState.value.currentState));
    const percent = computed(() => {
        const ds = currentDataset();
        return ds && buildState.value ? BuildManager.getBuildProgress(ds, buildState.value.path) : null;
    });

    function stop() {
        stopWatching();
        stopEnds();
        follow(null);
    }
    if (getCurrentScope()) onScopeDispose(stop);

    return { buildState, building, percent, stop, catchUp };
}
