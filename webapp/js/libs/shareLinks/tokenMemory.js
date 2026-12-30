// @ts-check
/**
 * The share links this browser opened: one token for each dataset, so that the page of a dataset can go back to its link
 * when the link session ends. The token is a secret of the visitor: it stays on the device, never in the account.
 */
import { PREF, getPref, setPref } from '@/libs/preferences';

/** How many datasets are remembered: the latest ones. */
export const MAX_REMEMBERED_LINKS = 50;

/** @typedef {{ org: string, ds: string }} DatasetRef */

/**
 * The key of a dataset, whatever the letter case of its address.
 * @param {DatasetRef} dataset
 */
export const linkKey = dataset => `${dataset.org}/${dataset.ds}`.toLowerCase();

/** @returns {Array<[string, string]>}  [key, token], the oldest first */
function read() {
    const stored = getPref(PREF.SHARE_LINK_TOKENS, []);
    return Array.isArray(stored)
        ? stored.filter(row => Array.isArray(row) && typeof row[0] === 'string' && typeof row[1] === 'string')
        : [];
}

/**
 * The token is the latest one of the dataset. A renamed dataset keeps the entry of its old name, so that the old address
 * still finds the link.
 * @param {DatasetRef} dataset @param {string} token
 */
export function rememberToken(dataset, token) {
    const key = linkKey(dataset);
    const others = read().filter(([known]) => known !== key);
    setPref(PREF.SHARE_LINK_TOKENS, [...others, [key, token]].slice(-MAX_REMEMBERED_LINKS));
}

/** @param {DatasetRef} dataset @returns {string|null} */
export function tokenFor(dataset) {
    const key = linkKey(dataset);
    return read().find(([known]) => known === key)?.[1] ?? null;
}

/** @param {DatasetRef} dataset */
export function forgetToken(dataset) {
    const key = linkKey(dataset);
    const all = read();
    const others = all.filter(([known]) => known !== key);
    if (others.length !== all.length) setPref(PREF.SHARE_LINK_TOKENS, others);
}

/**
 * The dataset a token was last remembered for (after a rename there are two: the new one is the later).
 * @param {string} token
 * @returns {DatasetRef|null}
 */
export function datasetOfToken(token) {
    const found = read().reverse().find(([, known]) => known === token);
    if (!found) return null;
    const [org, ds] = found[0].split('/');
    return org && ds ? { org, ds } : null;
}
