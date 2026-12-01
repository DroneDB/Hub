// @ts-check
/**
 * What the explorer says when an action meets a nested dataset (a folder of the dataset that has a .ddb of its own,
 * `ddb.entry.isNestedDataset`). The Registry lists it like a folder, deletes it like an entry and moves files into it, but
 * it refuses to rename, move or copy it. An archive with its row fails: the row is taken for a file, and the folder on the
 * disk cannot be opened as one. Each surface (toolbar, menus, shortcuts, dialogs, drags) asks these functions, so the rule
 * and its wording are one.
 */
import ddb from 'ddb';

/** The reason a nested dataset is not renamed, moved or copied. */
export const NESTED_DATASET_MOVE_REASON = 'A nested dataset cannot be renamed, moved or copied: it is a folder with a dataset of its own inside.';

/** The reason a nested dataset is not downloaded. */
export const NESTED_DATASET_DOWNLOAD_REASON = 'A nested dataset cannot be downloaded as a folder yet. Download its files one at a time.';

/**
 * Whether one of the explorer items is a nested dataset.
 * @param {Array<{ entry?: any }>} items
 */
export const hasNestedDataset = items => !!items && items.some(item => ddb.entry.isNestedDataset(item?.entry));
