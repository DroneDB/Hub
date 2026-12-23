// @ts-check
/**
 * usePhotogrammetry - what the dataset page knows of photogrammetry: the tool in the catalogue and the processing
 * nodes, read once for each dataset object and shared by the Tasks tab, the context menu and the window.
 *
 *   const photogrammetry = usePhotogrammetry(dataset, () => permissions.value);   // setup
 *   photogrammetryOffer(dataset, permissions);                                    // { visible, disabledReason }
 *   await openPhotogrammetry({ dialogs, dataset, paths, trackHeavyTask });
 */
import { shallowReactive, toRaw, watch } from 'vue';
import { can } from '@/libs/datasetPermissions';
import { loadPickerRows, userNodesEnabled } from '@/libs/processingNodes/pickerRows';
import { lazyComponent } from '@/libs/lazyComponent';
import { notify } from '@/libs/notify';
import taskMonitor from '@/libs/tasks/taskMonitor';

const PhotogrammetryDialog = lazyComponent(() => import(/* webpackChunkName: "dataset-dialogs" */ '@/features/dataset/dialogs/PhotogrammetryDialog.vue'));

const TOOL_ID = 'photogrammetry';
const NOT_OFFERED = Object.freeze({ visible: false, disabledReason: '' });

/** Why the tool is disabled, in the words of the server. @param {{ disabledMessage?: string }|null|undefined} tool */
export const photogrammetryDisabledMessage = tool => tool?.disabledMessage || 'Photogrammetry is not available.';

/** A read made once; one that failed is made again when asked again. */
function readOnce(/** @type {() => Promise<void>} */ read, /** @type {(e: unknown) => void} */ onError) {
    /** @type {Promise<void>|null} */
    let pending = null;
    return () => (pending ??= read().catch(e => {
        pending = null;
        onError(e);
    }));
}

function createStore(/** @type {any} */ dataset) {
    const state = shallowReactive({ tools: /** @type {any[]} */ ([]), nodes: /** @type {import('@/libs/processingNodes/pickerRows').PickerRow[]} */ ([]) });
    const readNodes = async () => { state.nodes = await loadPickerRows(dataset.registry, dataset.org); };
    const loadTools = readOnce(async () => { state.tools = await dataset.getTaskTools() || []; },
        e => console.error('Failed to load task tools:', e));
    const loadNodes = readOnce(readNodes, e => console.warn('Failed to load processing nodes:', e));

    return {
        get tools() { return state.tools; },
        get tool() { return state.tools.find(t => t.id === TOOL_ID) || null; },
        get nodes() { return state.nodes; },
        loadTools,
        /** The tool and the nodes. The nodes need a signed-in user: only for one who may build. */
        load: () => Promise.all([loadTools(), loadNodes()]),
        /** Reads the rows again (the state of a stored node changes). Resolves to whether there are new rows. */
        async refreshNodes() {
            if (!userNodesEnabled(dataset.registry)) return false;
            try {
                await readNodes();
                return true;
            } catch (e) {
                console.warn('Failed to reload processing nodes:', e);
                return false;
            }
        }
    };
}

/** @type {WeakMap<object, ReturnType<typeof createStore>>} */
const stores = new WeakMap();

/** The shared state of a dataset; asks nothing by itself. @param {any} dataset */
export function photogrammetryOf(dataset) {
    const key = toRaw(dataset);
    let store = stores.get(key);
    if (!store) {
        store = createStore(key);
        stores.set(key, store);
    }
    return store;
}

/**
 * The shared state, read as soon as the user may build in the dataset. A reader asks nothing: the nodes need a
 * signed-in user, and the 401 would send an anonymous visitor of a shared dataset to Login.
 * @param {any} dataset
 * @param {() => import('@/libs/datasetPermissions').Permissions|null|undefined} permissions
 */
export function usePhotogrammetry(dataset, permissions) {
    const store = photogrammetryOf(dataset);
    watch(() => can('entry.build', permissions() ?? undefined), may => { if (may) store.load(); }, { immediate: true });
    return store;
}

/**
 * Whether "Run photogrammetry" is offered, and why it is disabled when it is: the user may build, the tool is in the
 * catalogue and not hidden, and there is a node. Not offered until both are read.
 * @param {any} dataset
 * @param {import('@/libs/datasetPermissions').Permissions|null|undefined} permissions
 */
export function photogrammetryOffer(dataset, permissions) {
    if (!dataset || !can('entry.build', permissions ?? undefined)) return NOT_OFFERED;
    const { tool, nodes } = photogrammetryOf(dataset);
    if (!tool || tool.hidden || !nodes.length) return NOT_OFFERED;
    return { visible: true, disabledReason: tool.disabled ? photogrammetryDisabledMessage(tool) : '' };
}

/**
 * Opens the photogrammetry window on the given source paths. A task it starts is followed by the caller's
 * `trackHeavyTask`, which outlives the window. Resolves to whether a task was started, once the task list has it.
 * @param {{ dialogs: ReturnType<typeof import('./useDialogs').useDialogs>, dataset: any, paths: string[],
 *   trackHeavyTask: ReturnType<typeof import('./useHeavyTask').useHeavyTask>['trackHeavyTask'] }} options
 */
export async function openPhotogrammetry({ dialogs, dataset, paths, trackHeavyTask }) {
    const started = await dialogs.open(PhotogrammetryDialog, { dataset, paths });
    if (!started) return false;
    // Not awaited: the task runs for as long as it takes
    trackHeavyTask(dataset, started.taskId, { params: started.params }).catch(e => {
        if (e && e.status === 403) {
            notify.error(e.message || photogrammetryDisabledMessage(photogrammetryOf(dataset).tool), { summary: 'Not available' });
        } else {
            console.warn('Photogrammetry task ended with error:', e.message);
        }
    });
    await taskMonitor.forceRefresh(dataset);
    return true;
}
