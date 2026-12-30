// @ts-check
/**
 * The actions on saved views that ask the user first: the name prompt (shared with the map
 * viewer's Save), a new view of what a map shows (the dataset map's Save as view), rename and
 * delete. Errors are shown; `onChanged` runs after a change.
 *
 *   const actions = useViewActions({ dataset, dialogs, onChanged: () => reloadViews() });
 *   await actions.rename(view);
 *
 * Names reach the dialogs and toasts as text: the prompt shows the name in an input, and a
 * confirmation shows it in its title, never in the message (which a ConfirmDialog renders as
 * sanitised HTML).
 */
import { useRoute } from 'vue-router';
import reg from '@/libs/api/sharedRegistry';
import { updateView, deleteView, saveNewView, listViews, proposedViewName } from '@/libs/views/viewStore';
import { openInNewTab, savedViewUrl } from '@/libs/views/viewLinks';
import { returnFolderOf } from '@/libs/dataset/datasetLinks';
import { MAX_NAME_LENGTH } from '@/libs/views/viewState';
import { useConfirm } from '@/composables/useConfirm';
import { useNotify } from '@/composables/useNotify';
import TextPromptDialog from '@/components/TextPromptDialog.vue';
import ShareEmbed from '@/features/dataset/ShareEmbed.vue';
import { viewShareItem } from '@/libs/shareLinks/shareItems';

/**
 * Asks for a view name: the trimmed name, or null when cancelled.
 * @param {{ open: Function }} dialogs
 * @param {{ title: string, initialValue?: string, confirmLabel?: string }} options
 * @returns {Promise<string|null>}
 */
export function askViewName(dialogs, { title, initialValue = '', confirmLabel = 'Save' }) {
    return dialogs.open(TextPromptDialog, { title, label: 'Name', initialValue, confirmLabel, maxLength: MAX_NAME_LENGTH });
}

/**
 * @param {{ dataset: any, dialogs: { open: Function }, route?: any, onChanged?: () => void }} ctx  `route`: the route of the
 *   page the actions are used on (the current one by default): the page a view that opens goes back to
 */
export function useViewActions({ dataset, dialogs, route = useRoute(), onChanged = () => {} }) {
    const confirm = useConfirm(dialogs);
    const notify = useNotify();

    /** @param {string} summary @param {() => Promise<any>} action */
    async function attempt(summary, action) {
        try {
            await action();
            onChanged();
            return true;
        } catch (/** @type {any} */ e) {
            console.error(`${summary}:`, e);
            notify.error(e.message || String(e), { summary });
            return false;
        }
    }

    /**
     * Saves what a map shows as a new view, under the name the user gives (the name of its base file at first, made
     * unique among the views); the toast offers to open it.
     * @param {import('@/libs/views/viewState').ViewState} state
     * @returns {Promise<boolean>} whether a view was saved
     */
    async function saveAsNew(state) {
        let taken = [];
        try {
            taken = (await listViews(dataset, { fresh: true })).map(v => v.name);
        } catch (e) {
            console.warn('Cannot read the saved views:', e);
        }
        const name = await askViewName(dialogs, { title: 'Save as view', initialValue: proposedViewName(state.base.path, taken) });
        if (!name) return false;
        /** @type {any} */
        let created = null;
        const saved = await attempt('Cannot save the view', async () => {
            created = await saveNewView(dataset, state, { name, user: reg.getUsername() || '' });
        });
        if (saved && created) {
            // Opened from this page: the view goes back to the folder this page goes back to
            const open = () => openInNewTab(savedViewUrl(dataset, created.uid, { from: returnFolderOf(route) }));
            notify.success(`View "${created.name}" saved`, { action: { label: 'Open', run: open } });
        }
        return saved;
    }

    /** The Share window of a view. @param {{ uid: string, name: string }} view */
    const share = view => dialogs.open(ShareEmbed, { page: { dataset, item: viewShareItem(dataset, view) } });

    /** @param {{ uid: string, name: string }} view */
    async function rename(view) {
        const name = await askViewName(dialogs, { title: 'Rename view', initialValue: view.name, confirmLabel: 'Rename' });
        if (!name || name === view.name) return;
        await attempt('Cannot rename the view', () => updateView(dataset, view.uid, { name, user: reg.getUsername() || '' }));
    }

    /** @param {{ uid: string, name: string }} view */
    async function remove(view) {
        const ok = await confirm({
            title: `Delete "${view.name}"`,
            message: 'Delete this saved view? Its links will stop working. The files are not deleted.',
            confirmText: 'Delete',
            danger: true
        });
        if (!ok) return;
        await attempt('Cannot delete the view', () => deleteView(dataset, view.uid));
    }

    return { saveAsNew, share, rename, remove };
}
