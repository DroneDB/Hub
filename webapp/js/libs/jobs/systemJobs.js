// @ts-check
/** How the states of a system job read: one wording for the list, its filter and the drawer. */
import { stateTag } from '@/libs/tasks/taskFormat';

/** The states the list is filtered by, as options of a Select */
export const SYSTEM_JOB_STATES = /** @type {{ value: import('./types').SystemJobState, label: string }[]} */ ([
    { value: 'Failed', label: 'Failed' },
    { value: 'Processing', label: 'Running' },
    { value: 'Enqueued', label: 'Queued' },
    { value: 'Scheduled', label: 'Scheduled' },
    { value: 'Succeeded', label: 'Succeeded' },
    { value: 'Deleted', label: 'Deleted' }
]);

/**
 * A state in words; one that has none here is shown as it is.
 * @param {string} state
 */
export const systemJobStateLabel = state => SYSTEM_JOB_STATES.find(option => option.value === state)?.label ?? state;

/**
 * The state tag of a system job: that of a task, with the words of the console.
 * @param {{ state: string }} job
 */
export function systemJobTag({ state }) {
    const label = systemJobStateLabel(state);
    return { ...stateTag({ state }), label, title: label };
}
