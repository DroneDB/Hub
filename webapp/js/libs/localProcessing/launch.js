// @ts-check
/**
 * How the Hub opens WebSfM. The new tab is isolated from this one (it cannot be written to), but it has the same origin:
 * the Hub leaves a launch record in localStorage and opens the tab with its id. The record holds no token.
 */
import { newId } from '@/libs/ids';
import { persistText, removePref, safeStorage, storedKeys } from '@/libs/preferences';
import { openInNewTabIfAllowed } from '@/libs/views/viewLinks';

export const LAUNCH_KEY_PREFIX = 'websfm.launch.';

/** WebSfM does not open an older record: it is removed. */
export const LAUNCH_MAX_AGE_MS = 10 * 60 * 1000;

/** @param {string} id */
export const launchUrl = id => `/websfm/index.html?launch=${encodeURIComponent(id)}`;

/** Why a launch did not start. */
export const LAUNCH_PROBLEMS = Object.freeze({
    session: 'Your session has ended. Sign in again.',
    storage: 'This browser does not let the site store data (a private window, blocked or full storage), so nothing can be given to the new tab.',
    popup: 'The browser blocked the new tab. Allow pop-ups for this site and try again.'
});

/** Removes the records that were not opened in time. @param {number} now */
function removeOldRecords(now) {
    for (const key of storedKeys(LAUNCH_KEY_PREFIX)) {
        let created;
        try {
            created = Date.parse(JSON.parse(safeStorage.getItem(key) ?? '').createdAt);
        } catch {
            created = NaN;
        }
        // A record that cannot be read is as dead as an old one
        if (!(now - created <= LAUNCH_MAX_AGE_MS)) removePref(key);
    }
}

/**
 * Stores the record and opens WebSfM on it. To be called from a click with no wait before it, or the browser blocks the
 * tab.
 * @param {object} launch
 * @param {any} launch.dataset
 * @param {string} launch.folder
 * @param {object[]} launch.photos
 * @param {string|null} launch.gcpFile
 * @param {string|null} launch.project  the path of a project file to open
 * @param {ReturnType<typeof import('./capacity').launchLimits>} launch.limits
 * @returns {keyof typeof LAUNCH_PROBLEMS | null}  null when the tab opened
 */
export function startLaunch({ dataset, folder, photos, gcpFile, project, limits }) {
    const userId = dataset.registry.getUserId();
    if (!userId) return 'session';
    const now = new Date();
    removeOldRecords(now.getTime());
    const id = newId();
    const key = LAUNCH_KEY_PREFIX + id;
    const record = {
        version: 1, createdAt: now.toISOString(), userId,
        org: dataset.org, ds: dataset.ds, folder, photos, gcpFile, project, limits,
        // The memory budget of the limits is that of the whole tab. Without this field WebSfM takes it for one step
        memBudgetScope: 'tab'
    };
    if (!persistText(key, JSON.stringify(record))) {
        removePref(key);
        return 'storage';
    }
    if (!openInNewTabIfAllowed(launchUrl(id))) {
        removePref(key);
        return 'popup';
    }
    return null;
}
