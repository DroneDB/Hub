/**
 * The first steps of a page load, before the app is made: the features and the Hub branding, the Hub update check,
 * then the session.
 *
 * The update check comes before the session refresh: when the server runs another Hub version the page reloads, and a
 * refresh made by the page that is being left would be lost, the reloaded page making its own. So a page load
 * refreshes the session once, also on the load that reloads for an update. The features endpoint is anonymous and its
 * answer is the same for every user, so it does not wait for the session.
 */
import { loadFeaturesAndBranding } from './hubBranding';
import { checkAndHandleUpdate, consumePendingUpdateNotice } from './hubUpdateChecker';
import { isSessionEnded } from './ddb/apiError';

/**
 * @typedef {object} BootSession
 * @property {boolean} reloading  the page reloads for a Hub update: stop the boot
 * @property {Record<string, any>|null} [features]  the /sys/features answer, null when it failed
 * @property {{from: string, to: string, at: string}|null} [updateNotice]  the update to tell the user about, once
 * @property {boolean} [hadSession]  a session was stored (its token may have expired since)
 * @property {boolean} [sessionEnded]  the server ended it (an answer said that the session has ended; its cookie was expired)
 */

/**
 * @param {import('./ddb/registry').default} reg
 * @param {{ embed: boolean, isProduction: boolean }} ctx
 * @returns {Promise<BootSession>}
 */
export async function bootSession(reg, { embed, isProduction }) {
    // Always load features (the endpoint is anonymous): this populates feature flags AND applies Hub branding
    // (window.HubOptions, page title, favicon links) so the Login page renders the configured logo / app name as well.
    let features = null;
    try {
        features = await loadFeaturesAndBranding(reg);
    } catch (e) {
        console.log(e.message);
    }
    // The cookie of a session the server ended makes even this anonymous request answer that the session ended: the
    // client has the server expire it (only the server can), and the features are read again without it
    const cookieExpired = reg.serverSessionEnded();
    const endedByServer = !!cookieExpired;
    if (cookieExpired) {
        await cookieExpired;
        try {
            features = await loadFeaturesAndBranding(reg);
        } catch (e) {
            console.log(e.message);
        }
    }

    // A server-side Hub upgrade/downgrade: if the version on the server differs from the bundle's __HUB_VERSION__,
    // persist a notice and force a hard reload (the server sends Cache-Control: no-cache on index.html, so the new
    // build is fetched). Skipped in embed mode and in development.
    const serverVersion = features ? features.hubVersion : null;
    if (checkAndHandleUpdate(serverVersion, { isEmbed: embed, isProduction })) return { reloading: true };

    // If an earlier page reloaded for an update that took effect, a one-shot notice says so
    const updateNotice = consumePendingUpdateNotice(serverVersion);

    const hadSession = reg.getAuthTokenExpiration() !== null;
    let sessionEnded = endedByServer;
    if (endedByServer) {
        reg.clearCredentials();
    } else if (reg.ensureLoggedIn()) {
        try {
            await reg.refreshToken();
            reg.setAutoRefreshToken();
        } catch (e) {
            console.log(e.message);
            // The refusal of the refresh is the cause of the sign-out it ended in
            sessionEnded = isSessionEnded(e) || isSessionEnded(e?.cause);
            if (e.status === 401 || sessionEnded) {
                reg.clearCredentials();
            }
        }
    } else {
        reg.clearCredentials();
    }

    // What the account may do, before the first page is drawn: a page does not offer what is then taken away
    await reg.account.load();

    return { reloading: false, features, updateNotice, hadSession, sessionEnded };
}
