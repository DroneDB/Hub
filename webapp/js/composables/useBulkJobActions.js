// @ts-check
/**
 * useBulkJobActions - one action (cancel, retry, delete, requeue) on several jobs of the Jobs console: it asks first,
 * sends the ids in batches, one after the other, and says what came of each.
 *
 *   const bulk = useBulkJobActions({ confirm: useConfirm(dialogs), finished: result => reload(result.done) });
 *   await bulk.run('retry', [{ id, label }]);   // bulk.state has the progress, then the result
 *
 * The page that owns it being left stops the batches not yet sent: nobody is there to read what they would answer.
 */
import { getCurrentScope, onScopeDispose, reactive } from 'vue';
import reg from '@/libs/api/sharedRegistry';
import { deleteConfirmation, IRREVERSIBLE, LISTED_NAMES } from '@/libs/deleteConfirmation';
import { countOf } from '@/libs/format';
import { escapeHtml } from '@/libs/sanitize';

/** The most ids the Registry takes in one request */
const BULK_BATCH_SIZE = 20;

/** @typedef {import('@/libs/jobs/types').JobActionName} JobActionName */
/** @typedef {{ id: string, label?: string }} BulkItem  a job, and how a person knows it */
/**
 * @typedef {object} BulkResult
 * @property {JobActionName} action
 * @property {string} noun
 * @property {number} total
 * @property {string[]} done  the ids of the jobs the action was done on
 * @property {{ id: string, label?: string, reason: string }[]} refused
 */
/**
 * @typedef {object} BulkOptions
 * @property {string} [noun]  what one item is: "task" or "system job"
 * @property {string} [about]  one line on what the items have in common, for items with no label
 * @property {string[]} [warnings]  what the action destroys or keeps beyond the obvious
 */

/** The words of each action. A `danger` one cannot be taken back: its question starts on the way out */
export const BULK_ACTIONS = Object.freeze({
    cancel: { verb: 'Cancel', does: 'cancels', past: 'cancelled', danger: true, no: "Don't Cancel" },
    retry: { verb: 'Retry', does: 'retries', past: 'retried', danger: false, no: 'Cancel' },
    delete: { verb: 'Delete', does: 'deletes', past: 'deleted', danger: true, no: 'Cancel' },
    requeue: { verb: 'Requeue', does: 'requeues', past: 'requeued', danger: false, no: 'Cancel' }
});

const RETRY_LIMITS = 'The Registry refuses user tasks above the limits of their organization, their user or the server; the result lists them.';

/**
 * The question asked before the action, as useConfirm options.
 * @param {JobActionName} action
 * @param {BulkItem[]} items
 * @param {BulkOptions} [options]
 */
function bulkConfirmation(action, items, { noun = 'task', about = '', warnings = [] } = {}) {
    if (action === 'delete') {
        return deleteConfirmation({
            kind: noun,
            items: items.map(item => item.label ?? item.id),
            summary: about,
            lost: noun === 'task' ? ['the results they produced that are still available for download'] : []
        });
    }
    const { verb, does, danger, no } = BULK_ACTIONS[action];
    const what = countOf(items.length, noun);
    const names = items.filter(item => item.label).slice(0, LISTED_NAMES)
        .map(item => `<li>${escapeHtml(item.label)}</li>`);
    if (names.length && items.length > names.length) names.push(`<li>and ${items.length - names.length} more</li>`);
    let message = `<p>This ${does} ${what}${names.length ? ':' : '.'}</p>`;
    if (names.length) message += `<ul>${names.join('')}</ul>`;
    if (about) message += `<p>${escapeHtml(about)}</p>`;
    if (action === 'retry' && noun === 'task') message += `<p>${RETRY_LIMITS}</p>`;
    return {
        title: `${verb} ${what}`,
        message,
        confirmText: `${verb} ${what}`,
        cancelText: no,
        danger,
        ...(warnings.length ? { warningTitle: IRREVERSIBLE, warningMessage: warnings.join(' ') } : {})
    };
}

/**
 * The selection after its list was read again: the selected rows as they are now; one that left the page stays selected,
 * as it was.
 * @template {Record<string, any>} T
 * @param {T[]} selected
 * @param {T[]} rows
 * @param {string} key  the id of a row
 * @returns {T[]}
 */
export function refreshedSelection(selected, rows, key) {
    const fresh = new Map(rows.map(row => [row[key], row]));
    return selected.map(row => fresh.get(row[key]) ?? row);
}

/**
 * @param {object} options
 * @param {(question: any) => Promise<boolean>} options.confirm  useConfirm
 * @param {(result: BulkResult) => unknown} [options.finished]  every batch was answered: the lists are read again
 */
export function useBulkJobActions({ confirm, finished }) {
    const state = reactive({
        running: false,
        action: /** @type {JobActionName} */ ('retry'),
        sent: 0,
        total: 0,
        result: /** @type {BulkResult|null} */ (null)
    });
    // From the question to the last answer: a second click starts nothing
    let busy = false;
    let left = false;
    if (getCurrentScope()) onScopeDispose(() => { left = true; });

    /**
     * @param {JobActionName} action
     * @param {BulkItem[]} items
     * @param {BulkOptions} [options]
     * @returns {Promise<BulkResult|null>}  null: not confirmed, or the page was left before the end
     */
    async function run(action, items, options = {}) {
        if (busy || !items.length) return null;
        busy = true;
        try {
            if (!await confirm(bulkConfirmation(action, items, options)) || left) return null;
            Object.assign(state, { running: true, action, sent: 0, total: items.length, result: null });
            /** @type {BulkResult} */
            const result = { action, noun: options.noun ?? 'task', total: items.length, done: [], refused: [] };
            const labels = new Map(items.map(item => [item.id, item.label]));
            const refuse = (id, reason) => result.refused.push({ id, label: labels.get(id), reason });
            for (let at = 0; at < items.length && !left; at += BULK_BATCH_SIZE) {
                const ids = items.slice(at, at + BULK_BATCH_SIZE).map(item => item.id);
                try {
                    const { results } = await reg.admin.jobsActions(action, ids);
                    for (const answer of results) {
                        if (answer.result === 'done') result.done.push(answer.id);
                        else refuse(answer.id, answer.reason || 'Refused');
                    }
                } catch (error) {
                    // What the server did with this batch is not known; the next ones are still sent
                    for (const id of ids) refuse(id, `The request failed: ${error.message}`);
                }
                state.sent += ids.length;
            }
            if (left) return null;
            state.running = false;
            state.result = result;
            await finished?.(result);
            return result;
        } finally {
            busy = false;
            state.running = false;
        }
    }

    function dismiss() {
        state.result = null;
    }

    return { state, run, dismiss };
}
