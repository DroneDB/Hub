// @ts-check
/**
 * The signed-in user: one reactive copy of what the Registry client knows,
 * shared by the header, the route guards and the pages. The store is the only
 * subscriber to the client's login/logout events, and to the storage events of the other tabs: a sign-out in
 * another tab ends the session here too.
 */
import { defineStore } from 'pinia';
import { ref } from 'vue';
import reg from '@/libs/api/sharedRegistry';
import { loadFeaturesAndBranding } from '@/libs/hubBranding';
import { loginLocation, SIGNED_OUT_TEXT } from '@/libs/authRoutes';
import { currentPath } from '@/libs/routeQuery';
import { notify } from '@/libs/notify';
import { clearXAuthSignedOut } from '@/libs/api/xauth';
import { OWNED_ORGANIZATIONS_CHANGED } from '@/libs/ddb/organizationsApi';

export const useAuthStore = defineStore('auth', () => {
    const username = ref(reg.getUsername() || '');
    const isLoggedIn = ref(reg.isLoggedIn());
    const isAdmin = ref(reg.isAdmin());
    // Bumped when the feature flags are (re)loaded, so `feature()` readers update
    const featuresVersion = ref(0);
    // What the account may do (libs/ddb/accountService.js); null: nobody, or a Registry that does not say
    const account = ref(reg.account?.value ?? null);

    async function refreshAccount() {
        account.value = (await reg.account?.load()) ?? null;
    }

    function sync() {
        username.value = reg.getUsername() || '';
        isLoggedIn.value = reg.isLoggedIn();
        isAdmin.value = isLoggedIn.value && reg.isAdmin();
    }

    /** The loads, one after the other: the answer of an earlier one (a sign-out's) cannot overwrite the flags of a later one (a sign-in's). */
    let featuresQueue = Promise.resolve();

    /** Loads the flags (and the branding) of the session as it is now. */
    function refreshFeatures() {
        const run = featuresQueue
            .then(() => loadFeaturesAndBranding(reg))
            .finally(() => { featuresVersion.value++; });
        featuresQueue = run.then(() => { }, () => { });
        return run;
    }

    // lifetime: app (the store lives as long as the page)
    reg.addEventListener('login', sync);
    // A sign-out empties the feature flags (they were the user's): anonymous browsing reads the anonymous ones
    reg.addEventListener('logout', () => {
        sync();
        account.value = null;
        void refreshFeatures().catch(() => { });
    });
    // lifetime: app (the store lives as long as the page)
    reg.addEventListener(OWNED_ORGANIZATIONS_CHANGED, () => { void refreshAccount(); });

    /** @type {import('vue-router').Router | null} */
    let router = null;

    /** The router that the "Sign in" action of the signed-out notice uses (main.js, once it is made). @param {import('vue-router').Router} appRouter */
    function bindRouter(appRouter) {
        router = appRouter;
    }

    function signIn() {
        if (router) router.push(loginLocation(currentPath())).catch(() => { });
        else window.location.assign('/login');
    }

    /**
     * Another tab signed in or out: the token (or the whole storage, key null) changed. This tab follows it, and a
     * session that ended there is told once, with the way back in (the `signed-out` notice). The feature flags are the
     * user's: they are loaded again whenever the user changes (signed out, signed in, another user signed in), not for
     * a token the same user renewed.
     * @param {StorageEvent} e
     */
    function onStorage(e) {
        if (e.key !== null && !e.key.startsWith(`${reg.url}_jwt_token`)) return;
        const wasLoggedIn = isLoggedIn.value;
        const userBefore = username.value;
        sync();
        if (wasLoggedIn && !isLoggedIn.value)
            notify.info(SIGNED_OUT_TEXT, { summary: 'Signed out', life: 'long', action: { label: 'Sign in', run: signIn } });
        if (wasLoggedIn !== isLoggedIn.value || userBefore !== username.value) {
            account.value = null;
            reg.account?.clear();
            void refreshAccount();
            void refreshFeatures().catch(() => { });
        }
    }
    // lifetime: app (the store lives as long as the page)
    if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);

    /**
     * Sign in and load the user's feature flags. Credentials typed by the user are an explicit sign-in: the website's
     * single sign-on may sign them in again after a later sign-out (libs/api/xauth.js).
     * @param {string|null} user
     * @param {string|null} password
     * @param {string|null} [xAuthToken]
     */
    async function login(user, password, xAuthToken = null) {
        await reg.login(user, password, xAuthToken);
        if (!xAuthToken) clearXAuthSignedOut();
        await signedIn();
    }

    /** What a new session brings: the user, the feature flags and what the account may do. */
    async function signedIn() {
        sync();
        account.value = null;
        await Promise.all([refreshFeatures(), refreshAccount()]);
    }

    /**
     * Accepts an invitation, which signs the person in (libs/ddb/authSession.js).
     * @param {Record<string, any>} request
     * @returns {Promise<{ username: string, organizations: string[] }>}
     */
    async function acceptInvitation(request) {
        const answer = await reg.acceptInvitation(request);
        clearXAuthSignedOut();
        await signedIn();
        return answer;
    }

    /** @returns {Promise<void>} the server's cookie is expired (or could not be) */
    function logout() {
        const cookieExpired = reg.logout();
        sync();
        return cookieExpired;
    }

    /**
     * The server ended the session: its HttpOnly cookie, which the Hub cannot clear, is expired by the server
     * (POST /users/logout), so that the requests after it (the sign-in page's) are not refused as the session's.
     * @returns {Promise<void>}
     */
    function endServerSession() {
        return reg.endServerSession();
    }

    /** @param {string} name */
    function feature(name) {
        void featuresVersion.value;
        return reg.features.get(name);
    }

    return { username, isLoggedIn, isAdmin, featuresVersion, account, refreshAccount, acceptInvitation, sync, login, logout, endServerSession, refreshFeatures, feature, bindRouter };
});
