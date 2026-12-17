// @ts-check
/**
 * Sending files to another dataset: one action, "Copy to another dataset...", for every user who can read the source.
 * The files stay in the source dataset, unless the user who may delete there ticks "Delete source": then the server
 * removes them from the source after the copy (the same right a delete asks for, `entry.deleteSource` of the
 * permission matrix). The words of both outcomes live here, so the dialog, the notice and the menu agree.
 *
 * @typedef {{
 *   keepSource: boolean, menuLabel: string, title: string, confirmLabel: string, confirmIcon: string,
 *   working: string, done: string, failed: string, summary: string, note: string
 * }} TransferMode
 *   `keepSource` is the server's parameter: true leaves the files in this dataset
 */
import ddb from 'ddb';
import { can, permissionsOf } from '@/libs/datasetPermissions';

const { pathutils } = ddb;

/** @type {Readonly<{ copy: TransferMode, copyAndDelete: TransferMode }>} */
export const TRANSFER_MODES = Object.freeze({
    copy: Object.freeze({
        keepSource: true,
        menuLabel: 'Copy to another dataset...',
        title: 'Copy to Another Dataset',
        confirmLabel: 'Copy to dataset',
        confirmIcon: 'fa-solid fa-copy',
        working: 'Copying',
        done: 'copied',
        failed: 'Copy failed',
        summary: 'Copy Complete',
        note: 'The files are copied: they stay in this dataset too.'
    }),
    copyAndDelete: Object.freeze({
        keepSource: false,
        menuLabel: 'Copy to another dataset...',
        title: 'Copy to Another Dataset',
        confirmLabel: 'Copy to dataset',
        confirmIcon: 'fa-solid fa-copy',
        working: 'Copying and deleting source:',
        done: 'copied, source deleted',
        failed: 'Copy and delete source failed',
        summary: 'Copy Complete, Source Deleted',
        note: 'The files are removed from this dataset after the copy.'
    })
});

/**
 * The mode of a transfer from the server's parameter.
 * @param {boolean} keepSource
 * @returns {TransferMode}
 */
export function transferModeOf(keepSource) {
    return keepSource ? TRANSFER_MODES.copy : TRANSFER_MODES.copyAndDelete;
}

/** The notice of a transfer that found its source entry gone (the file moved or was deleted after the list loaded). */
export const SOURCE_GONE_NOTICE = 'These files were moved or deleted after the list loaded: they are no longer in this folder. The list was refreshed.';

/** The refusal of a cut pasted into another dataset by a user who may not delete in the dataset it was cut from. */
export const CUT_NEEDS_DELETE_NOTICE = 'You cannot move these items to another dataset: moving removes them from the dataset they were cut from, and you do not have delete access there. Copy them instead.';

/**
 * What the signed-in user may do in a dataset, read from the server now (the source of a cut can be another dataset
 * than the one on show, and a right may have changed since the page loaded).
 * @param {{ info: () => Promise<any[]> }} dataset
 * @returns {Promise<import('@/libs/datasetPermissions').Permissions>}
 */
export async function sourcePermissionsOf(dataset) {
    const info = await dataset.info();
    return permissionsOf(Array.isArray(info) ? info[0] : null);
}

/**
 * Whether the user may remove the files they send from the source dataset: the rule the server applies to a transfer
 * that does not keep its source.
 * @param {import('@/libs/datasetPermissions').Permissions | null | undefined} permissions  those of the source dataset
 */
export const canDeleteSource = permissions => can('entry.deleteSource', permissions);

/**
 * Whether the entry is no longer in its folder of the source dataset. The server answers a transfer with 404 both for a
 * source entry that is gone and for a destination that is gone, with nothing in the answer that tells them apart, so a
 * 404 is explained as a source that moved only after the folder is read again and the entry is not in it. A folder that
 * cannot be read says nothing: false.
 * @param {{ list: (path?: string) => Promise<{ path: string }[]> }} dataset  the source dataset
 * @param {string} path  the path of the entry in it
 * @returns {Promise<boolean>}
 */
export async function sourceEntryIsGone(dataset, path) {
    try {
        const folder = pathutils.getParentFolder(path);
        const entries = (await dataset.list(folder || undefined)) || [];
        return !entries.some(e => e.path === path);
    } catch (e) {
        console.warn(`Could not read the folder of "${path}" to see whether it is gone:`, e);
        return false;
    }
}
