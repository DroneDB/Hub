// @ts-check
/**
 * useViewerBuild - what a viewer does with a file that cannot open yet because its build is missing, running, on hold or
 * failed. The viewer asks the availability check, and hands the result of a file that cannot open to
 * `setAvailability`; the composable gives `notice`, which ViewerShell shows (the build state, 'Building… 40 %', and the
 * Build / Rebuild button for somebody who may build), and calls `reload` when the build ends (useBuildCompletion on the
 * BuildManager's event: no poll and no taskMonitor subscription of its own), so the viewer loads the file by itself.
 *
 *   const buildWait = useViewerBuild({ dataset, path: () => entry.value?.path, permissions, reload });
 *   // in load(): if (!availability.available) { buildWait.setAvailability(availability); return; }
 *   // template: <ViewerShell :build="buildWait.notice.value" @build="buildWait.build">
 */
import { computed, ref, toValue, watch } from 'vue';
import BuildManager from '@/libs/build/buildManager';
import { isTerminalState } from '@/libs/tasks/taskStates';
import { activeBuildState, BUILD_WORDS } from '@/libs/build/entryBuild';
import { formatNumber } from '@/libs/format';
import { useBuildCompletion } from '@/composables/useBuildCompletion';
import { can, NO_PERMISSIONS } from '@/libs/datasetPermissions';

/** The statuses of the availability check that are a build state the viewer waits on (the others are errors). */
export const BUILD_WAIT_STATUSES = Object.freeze(['building', 'queued', 'notBuilt', 'rebuild', 'not-generated', 'blocked', 'failed', 'unknown']);

/** The statuses of a build under way: it waits for its turn, or it runs. */
const UNDER_WAY_STATUSES = Object.freeze(['queued', 'building']);

/** @param {string | undefined} status */
const isUnderWay = status => UNDER_WAY_STATUSES.includes(/** @type {string} */ (status));

/** @param {{ status?: string } | null | undefined} availability */
export const isBuildWait = availability => !!availability && BUILD_WAIT_STATUSES.includes(/** @type {string} */ (availability.status));

/**
 * @typedef {object} ViewerBuildNotice
 * @property {'building' | 'queued' | 'notBuilt' | 'rebuild' | 'not-generated' | 'blocked' | 'failed' | 'unknown'} status
 * @property {string} title
 * @property {string} text
 * @property {number | null} percent  how far a running build is (0-100), or null
 * @property {boolean} canBuild  the Build / Rebuild button is offered (the permissions allow a build, nothing is starting)
 * @property {string} actionLabel  'Build' for a file never built, 'Rebuild' otherwise
 * @property {string} error  why the build could not be started, or ''
 * @property {ViewerAlternative | null} link  another viewer that shows the file (offered when this one cannot), or null
 */

/**
 * @typedef {object} ViewerAlternative
 * @property {string} label
 * @property {string} icon
 * @property {any} to  the route of the other viewer
 */

/**
 * The words of a build that could not generate the output a viewer needs: the output, and why in the words of the tool
 * that failed (the availability check read them from the build log).
 * @param {{ output?: string, reason?: string }} result
 * @returns {[string, string]}
 */
export function notGeneratedWords({ output, reason } = {}) {
    const what = output || 'output of this viewer';
    const why = reason ? ` The tool that makes it reported: ${reason.replace(/\.?$/, '.')}` : '';
    return [`The ${what} could not be generated`, `The build of this file could not make its ${what}.${why} A rebuild fails the same way.`];
}

/**
 * The words of a build that failed, with why when its build task says (the availability check read it from the task's
 * error).
 * @param {string} [reason]
 * @returns {string}
 */
export function failedText(reason) {
    return reason ? `The build of this file failed: ${reason.replace(/\.?$/, '.')}` : 'The build of this file failed.';
}

/**
 * The state of the build the notice shows: a build under way now (this page started it, or the task list says so) by the
 * one rule of the views, from the build job the page follows and the entry the check read (activeBuildState): 'queued'
 * while it waits for its turn, 'building' while it runs. Otherwise what the check found, except that a build the check
 * found under way whose job the page then saw fail has failed (the latest word wins).
 * @param {{ status?: string, entry?: any }} result  the availability result of a file that cannot open yet
 * @param {import('@/libs/build/entryBuild').BuildJob | null | undefined} job  the build job of the file the page follows
 * @returns {ViewerBuildNotice['status']}
 */
export function noticeStatus(result, job) {
    const phase = activeBuildState(job, result.entry);
    if (phase) return phase;
    if (isUnderWay(result.status) && job?.currentState === 'Failed') return 'failed';
    return /** @type {ViewerBuildNotice['status']} */ (result.status);
}

/**
 * @param {object} options
 * @param {any} options.dataset  the ddb Dataset, a ref or a getter of it (null until it loaded)
 * @param {() => string | null | undefined} options.path  the dataset path of the file
 * @param {import('@/libs/datasetPermissions').Permissions | import('vue').Ref<import('@/libs/datasetPermissions').Permissions> | (() => import('@/libs/datasetPermissions').Permissions)} [options.permissions]
 *   the dataset's permissions (a ref or getter of them, from useViewerEntry); none offers no build
 * @param {() => Promise<void> | void} options.reload  loads the file again: lists it, checks it, opens it (called when the build ends)
 * @param {() => ViewerAlternative | null} [options.alternative]  another viewer of the file, offered when the build could
 *   not generate what this one needs
 */
export function useViewerBuild({ dataset, path, permissions = NO_PERMISSIONS, reload, alternative = () => null }) {
    const currentDataset = () => toValue(dataset) ?? null;
    const mayBuild = () => can('entry.build', toValue(permissions));

    /** The availability result of a file that cannot open yet, or null. */
    const availability = ref(null);
    const startError = ref('');
    let reloading = false;
    // A reason to load again came while a reload ran (its result may predate the end of the build)
    let again = false;
    // The ended build the file was loaded again for: its end event, the state the task list shows and a check that still
    // says it builds are one reason, not three
    let reloadedFor = null;

    async function reloadOnce() {
        if (!availability.value) return;
        if (reloading) {
            again = true;
            return;
        }
        reloading = true;
        try {
            do {
                again = false;
                await reload();
            } while (again && availability.value);
        } finally {
            reloading = false;
            again = false;
        }
    }

    /** The build ended: the file is loaded again once for it (nothing while the file opens, there is no notice). */
    function reloadForEnd() {
        if (!availability.value) return;
        const ended = completion.buildState.value;
        if (ended && ended === reloadedFor) return;
        reloadedFor = ended;
        reloadOnce();
    }

    const completion = useBuildCompletion(currentDataset, () => [path() ?? ''], reloadForEnd);
    // A build that ended before the page had its task list is seen as a state, not as an event
    watch(() => completion.buildState.value?.currentState, state => {
        if (state && isTerminalState(state)) reloadForEnd();
    });

    /** @param {{ status?: string } | null} result  an availability result of a file that cannot open yet, or null once it can */
    function setAvailability(result) {
        availability.value = result;
        if (!result) {
            startError.value = '';
            return;
        }
        // The build ended while the file was being checked (its end found no notice to reload): the result says it is under
        // way, the build state says it ended, so the file is checked once more
        const state = completion.buildState.value;
        if (isUnderWay(result.status) && state && isTerminalState(state.currentState)) reloadForEnd();
    }

    /** @type {import('vue').ComputedRef<ViewerBuildNotice | null>} */
    const notice = computed(() => {
        const result = availability.value;
        if (!result) return null;
        const builder = mayBuild();
        const status = noticeStatus(result, completion.buildState.value);
        const percent = status === 'building' ? completion.percent.value : null;
        const never = status === 'notBuilt';
        const words = {
            building: [BUILD_WORDS.building, 'The file is being built. It opens here when the build ends.'],
            queued: [BUILD_WORDS.queued, 'The build of this file waits for its turn and starts by itself. The file opens here when the build ends.'],
            notBuilt: ['Not built yet', builder ? 'This file has no build to show yet. Build it to open it here.' : 'This file has no build to show yet. Somebody who can write to the dataset can build it.'],
            // Built before this viewer could show it (a model with only its Nexus output): only a rebuild makes what it needs
            rebuild: ['Rebuild needed', builder ? 'The build of this file has no output this viewer can show. Rebuild it to open it here.' : 'The build of this file has no output this viewer can show. Somebody who can write to the dataset can rebuild it.'],
            failed: ['The build failed', `${failedText(/** @type {any} */ (result).reason)} ${builder ? 'Rebuild it to try again.' : 'Somebody who can write to the dataset can rebuild it.'}`],
            // The build tried to make the output and the tool failed on the file: a rebuild fails the same way
            'not-generated': notGeneratedWords(/** @type {any} */ (result)),
            blocked: [/** @type {any} */ (result).title || 'The build is on hold', String(/** @type {any} */ (result).message || '').replace(/^The file '[^']*' cannot be opened yet\.\s*/, '')],
            unknown: ['The build is in an unexpected state', 'Rebuild the file to try again.']
        };
        const [title, text] = words[status] ?? words.unknown;
        return {
            status,
            title: status === 'building' && percent != null ? `${title} ${formatNumber(percent, 0)} %` : title,
            text,
            percent,
            // A build that waits for files starts by itself when they arrive: one started now builds nothing
            canBuild: builder && !isUnderWay(status) && status !== 'not-generated' &&
                /** @type {any} */ (result).awaitingFiles !== true,
            actionLabel: never ? 'Build' : 'Rebuild',
            error: startError.value,
            link: status === 'not-generated' ? alternative() : null
        };
    });

    /**
     * Starts the build: a forced one unless the file was never built (libddb skips the build of a file whose build is
     * complete, so a file built without the output the viewer needs is rebuilt only when forced). The notice shows it as
     * running from now.
     */
    async function build() {
        const ds = currentDataset();
        const file = path();
        if (!ds || !file || !mayBuild()) return;
        startError.value = '';
        try {
            await BuildManager.startBuild(ds, file, availability.value?.status !== 'notBuilt');
        } catch (e) {
            startError.value = /** @type {Error} */ (e)?.message || 'The build could not be started.';
        }
    }

    return { notice, availability, setAvailability, build, completion };
}
