// @ts-check
/**
 * The stores that watch their own state for the life of the page, made once at boot: before the app mounts, outside
 * any component. Vue gives a watcher the component that is being set up when it is made (for its scheduling and its
 * errors), also one made in the setup of a store, so a store made by the first component that used it kept that
 * component, the page it was in and its DOM (a closed dataset page or viewer) for as long as the store lived.
 * - the preferences: the account sync, which follows the login state (started once the boot token refresh has settled;
 *   an embedded view neither reads nor writes the account, so it has none);
 * - the clipboard, which it keeps in the session storage.
 */
import { usePreferencesStore } from './preferences';
import { useClipboardStore } from './clipboard';

/**
 * @param {import('pinia').Pinia} pinia
 * @param {{ embed: boolean }} ctx
 */
export function startAppStores(pinia, { embed }) {
    if (!embed) usePreferencesStore(pinia);
    useClipboardStore(pinia);
}
