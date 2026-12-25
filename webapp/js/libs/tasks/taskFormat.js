// @ts-check
/**
 * Presentation of Processing Platform tasks. Pure functions: the tool catalog and state machine come from the server's
 * /sys/features and are passed in.
 */
import { formatTimeAgo, formatDateTime, formatDuration } from '@/libs/format';
import { describePendingBuild } from '@/libs/build/pendingBuild';
import { isActiveState, WAITING_STATE } from '@/libs/tasks/taskStates';

/** @typedef {{ id: string, title?: string, resultExtension?: string, producesArtifact?: boolean, hidden?: boolean, disabled?: boolean }} TaskTool */
/** @typedef {{ value: string, terminal: boolean }} TaskState */

/**
 * PrimeVue Tag severity of a task or build state. Work that runs or waits its turn is the brand
 * blue (the icon tells which), not a warning. @param {string} state
 */
export function tagSeverity(state) {
    switch (state) {
        case 'Succeeded': return 'success';
        case 'Failed': return 'danger';
        case 'Processing':
        case WAITING_STATE:
        case 'Enqueued':
        case 'Scheduled':
        case 'Awaiting':
        case 'Reused': return 'info';
        default: return 'secondary';
    }
}

/** Font Awesome icon of a state. @param {string} state */
export function stateIcon(state) {
    switch (state) {
        case 'Succeeded': return 'fa-solid fa-check';
        case 'Failed': return 'fa-solid fa-xmark';
        case 'Processing': return 'fa-solid fa-gear fa-spin';
        case 'Deleted': return 'fa-solid fa-ban';
        case WAITING_STATE: return 'fa-regular fa-clock';
        default: return 'fa-regular fa-clock';
    }
}

/**
 * Whether a task waits for files: a build that succeeded because libddb deferred it, its entry waiting now for the
 * files it names (an .obj without its .mtl). The server says so (waitingForFiles, with missingFiles) when it lists
 * the task; it builds by itself once one of those files is added.
 * @param {{ state?: string, waitingForFiles?: boolean } | null | undefined} task
 */
export const isWaitingForFiles = task => task?.state === 'Succeeded' && task.waitingForFiles === true;

/**
 * Whether a processing node holds the task in its queue: the server says so (waitingForNode) while the
 * node has not started it. The Hub reads the flag, never the phase message.
 * @param {{ state?: string, waitingForNode?: boolean } | null | undefined} task
 */
export const isWaitingForNode = task => task?.waitingForNode === true && isActiveState(task.state ?? '');

/** What a task in the Waiting state waits for, shown in words under its state (a tooltip is not seen on a touch screen). */
export const WAITING_DETAIL = 'waits for another task of the user to end';

/** The tooltip of the Waiting state. */
export const WAITING_EXPLANATION = `Waiting: it ${WAITING_DETAIL}`;

/**
 * Whether the task was accepted over the limit of tasks the user runs at once: the server starts it when another
 * task of the user ends, and the user can cancel it meanwhile.
 * @param {{ state?: string } | null | undefined} task
 */
export const isWaitingForSlot = task => task?.state === WAITING_STATE;

/**
 * The line shown under the state of a task that has not started: what it waits for. A task in the Waiting state says it
 * with the words of this Hub (WAITING_DETAIL; the server keeps no phase message for that state, its reason stays in the
 * job storage); any other one shows the phase message of the server ("Waiting behind <path>"), or nothing.
 * @param {{ state?: string, phaseMessage?: string | null } | null | undefined} task
 * @returns {string}
 */
export const queuedDetail = task => (isWaitingForSlot(task) ? WAITING_DETAIL : task?.phaseMessage || '');

/**
 * Whether a user cancelled the task: the stored state of a cancelled task stays Deleted, and the server names
 * who cancelled it (cancelledBy). Other Deleted tasks (ended by the server) were not cancelled.
 * @param {{ state?: string, cancelledBy?: string | null } | null | undefined} task
 */
export const isCancelled = task => task?.state === 'Deleted' && !!task.cancelledBy;

/**
 * The state of a task in words, for every list, tag and tooltip: "Cancelled" for a task
 * a user cancelled, "Queued on node" while a processing node keeps it queued, else the state.
 * @param {{ state: string, waitingForNode?: boolean, cancelledBy?: string | null }} task
 */
export function stateLabel(task) {
    if (isCancelled(task)) return 'Cancelled';
    if (isWaitingForNode(task)) return 'Queued on node';
    return task.state;
}

/** Label of a state filter value: Deleted selects the cancelled tasks too. @param {string} state */
export const stateFilterLabel = state => (state === 'Deleted' ? 'Cancelled or deleted' : state);

/**
 * Whether a task is one the state filter `state` selects, by the rule of the Registry's filter:
 * a task a processing node keeps queued is Enqueued, not Processing.
 * @param {{ state?: string, waitingForNode?: boolean }} task
 * @param {string} state
 */
export function matchesStateFilter(task, state) {
    const waiting = task.state === 'Processing' && task.waitingForNode === true;
    if (state === 'Enqueued') return task.state === 'Enqueued' || waiting;
    if (state === 'Processing') return task.state === 'Processing' && !waiting;
    return task.state === state;
}

/**
 * @typedef {object} TaskStateTag
 * @property {string} severity  PrimeVue Tag severity
 * @property {string} icon  Font Awesome icon
 * @property {string} label  the state in words
 * @property {string} title  tooltip
 * @property {string[]} files  the files a task that waits for files waits for; empty otherwise
 */

/**
 * The state tag of a task: its state's, except for a task that waits for files, which is a warning (yellow) with the
 * words of a deferred build (libs/build/pendingBuild), the same the file list shows for its entry; a task queued on
 * a processing node, which waits (clock); a task that waits for another of its user to end (Waiting, clock, the
 * brand blue); and a task a user cancelled, which says who (stateLabel).
 * @param {{ state: string, waitingForFiles?: boolean, missingFiles?: string[] | null, waitingForNode?: boolean, cancelledBy?: string | null }} task
 * @returns {TaskStateTag}
 */
export function stateTag(task) {
    if (isWaitingForFiles(task)) {
        const pending = describePendingBuild(task.missingFiles, true);
        return { severity: 'warn', icon: 'fa-solid fa-hourglass-half', label: pending.label, title: pending.text, files: pending.files };
    }
    if (isWaitingForNode(task))
        return { severity: 'info', icon: 'fa-regular fa-clock', label: stateLabel(task), title: 'Queued on node: it starts when the processing node is free', files: [] };
    if (isWaitingForSlot(task))
        return { severity: tagSeverity(task.state), icon: stateIcon(task.state), label: stateLabel(task), title: WAITING_EXPLANATION, files: [] };
    if (isCancelled(task))
        return { severity: 'secondary', icon: stateIcon(task.state), label: stateLabel(task), title: `Cancelled by ${task.cancelledBy}`, files: [] };
    return { severity: tagSeverity(task.state), icon: stateIcon(task.state), label: task.state, title: task.state, files: [] };
}

/**
 * The files a task works on, in words: the label the tool gives them (targetLabel), else the task's
 * path, else nothing (a task of the whole dataset).
 * @param {{ targetLabel?: string | null, path?: string | null }} task
 */
export const taskTarget = task => task?.targetLabel || task?.path || '';

/**
 * Whether a state is still running; unknown states (e.g. the client-side "Reused") are.
 * @param {string} state
 * @param {TaskState[]} states
 */
export function isActiveTaskState(state, states) {
    const s = states.find(x => x.value === state);
    return s ? !s.terminal : true;
}

/** @param {Date|string|null|undefined} value */
export const taskDateTime = value => formatDateTime(value, { seconds: true });

/** @param {string|null|undefined} value */
export const taskTimeAgo = value => (value ? formatTimeAgo(new Date(value).getTime()) : '');

/**
 * Elapsed time of a task in flight; "waiting" while a processing node keeps it queued or the task waits for another
 * of its user to end, as its processing starts then (startedAt).
 * @param {{ startedAt?: string, createdAt?: string, state?: string, waitingForNode?: boolean }} task @param {number} now
 */
export function runningTime(task, now) {
    if (isWaitingForNode(task) || isWaitingForSlot(task)) return 'waiting';
    const start = task.startedAt || task.createdAt;
    return start ? formatDuration(now - new Date(start).getTime()) : '';
}

/** Length of a concluded task. @param {{ startedAt?: string, createdAt?: string, finishedAt?: string }} task */
export function taskDuration(task) {
    const start = task.startedAt || task.createdAt;
    if (!task.finishedAt || !start) return '';
    const ms = new Date(task.finishedAt).getTime() - new Date(start).getTime();
    return ms < 0 ? '' : formatDuration(ms);
}

/**
 * How long a task waited in the queue before it started (startedAt - createdAt), shown next to its duration;
 * '' for a task that has not started, one that started at once (under a second) and a task a processing node still holds.
 * @param {{ startedAt?: string | null, createdAt?: string | null, state?: string, waitingForNode?: boolean }} task
 */
export function taskWaiting(task) {
    if (!task?.startedAt || !task.createdAt || isWaitingForNode(task)) return '';
    const ms = new Date(task.startedAt).getTime() - new Date(task.createdAt).getTime();
    return Number.isFinite(ms) && ms >= 1000 ? formatDuration(ms) : '';
}

/** Synthetic download name; the extension comes from the tool catalog. @param {any} task @param {TaskTool[]} tools */
export function resultFileName(task, tools) {
    const tool = tools.find(t => t.id === task.toolId);
    const ext = tool && tool.resultExtension ? tool.resultExtension : 'bin';
    return `${task.toolId || 'task'}_${task.taskId}.${ext}`;
}

/** Server-computed expiry (retention sweep) of a task's artifact, or null. @param {any} task */
export function artifactExpiresAt(task) {
    if (!task) return null;
    return task.artifact ? task.artifact.expiresAt : (task.artifactExpiresAt || null);
}

/**
 * Whether a succeeded task still has a downloadable result: the tool produces one and
 * its retention window has not elapsed at `now`.
 * @param {any} task @param {TaskTool[]} tools @param {number} now
 */
export function canDownloadResult(task, tools, now) {
    if (!task || task.state !== 'Succeeded') return false;
    const tool = tools.find(t => t.id === task.toolId);
    if (!tool || !tool.producesArtifact) return false;
    const expiresAt = artifactExpiresAt(task);
    return !(expiresAt && new Date(expiresAt).getTime() <= now);
}

/** Tooltip of the result download button. @param {any} task */
export function resultAvailabilityHint(task) {
    const expiresAt = artifactExpiresAt(task);
    return expiresAt ? `Download result (available until ${taskDateTime(expiresAt)})` : 'Download result';
}

/** Tool title from the catalog, else the tool id. @param {string} toolId @param {TaskTool[]} tools */
export function toolTitle(toolId, tools) {
    const tool = tools.find(t => t.id === toolId);
    return tool && tool.title ? tool.title : (toolId || 'Task');
}

/**
 * What a NodeODX node is doing, from its status: its queue count includes the tasks it runs, and it runs at
 * most maxParallelTasks of them at once, so the rest waits. A node that does not say its limit runs all of them.
 * @param {{ taskQueueCount?: number, maxParallelTasks?: number }} status
 * @returns {{ running: number, waiting: number }}
 */
export function nodeLoad(status) {
    const count = Math.max(0, status?.taskQueueCount ?? 0);
    const limit = status?.maxParallelTasks ?? 0;
    const running = limit > 0 ? Math.min(count, limit) : count;
    return { running, waiting: count - running };
}

/**
 * The status of a reachable node in words: "1 running, 0 waiting, max 1 parallel".
 * @param {{ taskQueueCount?: number, maxParallelTasks?: number }} status
 */
export function nodeLoadText(status) {
    const { running, waiting } = nodeLoad(status);
    return `${running} running, ${waiting} waiting, max ${status?.maxParallelTasks ?? 0} parallel`;
}
