/**
 * The session routes: one home (homeLocation), one notice query handled in one
 * place (handleNotice), Login told why (`expired`) and admin pages that say why they
 * are refused (`denied`).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRouter, createWebHistory } from 'vue-router';
import {
    deniedLocation, guard, handleNotice, handleUnauthorized, homeLocation, isAppPath, loginLocation,
    markSessionExpired, markStaleSession, NOTICE_QUERY, Notice, parseNotice, withoutNotice
} from './authRoutes';
import { notify } from './notify';
import { currentPath } from './routeQuery';
import { datasetUrl } from '@/libs/dataset/datasetLinks';
import { createHttpClient } from '@/libs/ddb/http/httpClient';
import { bindLinkRouter } from '@/libs/shareLinks/linkSession';
import { rememberToken } from '@/libs/shareLinks/tokenMemory';

const Page = { render: () => null };

/** The app's routes that matter here, wired as router.js wires them. */
function appRouter(auth) {
    const router = createRouter({
        history: createWebHistory(),
        routes: [
            { path: '/r', name: 'Organizations', component: Page, meta: { title: 'Organizations' } },
            { path: '/r/:org', name: 'Datasets', component: Page, meta: { title: 'Datasets' } },
            { path: '/login', name: 'Login', component: Page, meta: { title: 'Login' } },
            { path: '/account', name: 'Account', component: Page, meta: { title: 'Account', requiresAuth: true } },
            { path: '/admin/users', name: 'Users', component: Page, meta: { title: 'Users', requiresAdmin: true } },
            { path: '/admin/jobs/:tab?', name: 'AdminJobs', component: Page, meta: { title: 'Jobs', requiresAdmin: true } }
        ]
    });
    router.beforeEach(to => guard(to, auth));
    router.afterEach((to, from, failure) => {
        if (!failure) handleNotice(to, router);
    });
    return router;
}

let warn;
let info;
beforeEach(() => {
    globalThis.HubOptions = {};
    window.history.replaceState({}, '', '/');
    warn = vi.spyOn(notify, 'warn').mockImplementation(() => { });
    info = vi.spyOn(notify, 'info').mockImplementation(() => { });
});
afterEach(() => vi.restoreAllMocks());

describe('homeLocation', () => {
    it('is Organizations, signed in or not', () => {
        expect(homeLocation()).toEqual({ name: 'Organizations' });
    });

    it('is the datasets of the one organization of a one-organization install', () => {
        globalThis.HubOptions = { singleOrganization: 'acme' };
        expect(homeLocation()).toEqual({ name: 'Datasets', params: { org: 'acme' } });
    });
});

describe('loginLocation with a notice', () => {
    it('adds the notice next to the page to come back to', () => {
        expect(loginLocation('/r/x', Notice.EXPIRED)).toEqual({ name: 'Login', query: { redirect: '/r/x', notice: 'expired' } });
        expect(loginLocation(undefined, Notice.EXPIRED)).toEqual({ name: 'Login', query: { notice: 'expired' } });
        expect(loginLocation('/login', Notice.EXPIRED)).toEqual({ name: 'Login', query: { notice: 'expired' } });
    });

    it('never carries a notice to the page it comes back to', () => {
        expect(loginLocation('/r?notice=denied%3AUsers&q=1#h')).toEqual({ name: 'Login', query: { redirect: '/r?q=1#h' } });
        expect(withoutNotice('/account?notice=expired')).toBe('/account');
        expect(withoutNotice('/r/x#a')).toBe('/r/x#a');
    });
});

describe('parseNotice', () => {
    it('reads the values of the notice query, and nothing else', () => {
        expect(parseNotice('expired')).toEqual({ kind: 'expired' });
        expect(parseNotice('signed-out')).toEqual({ kind: 'signed-out' });
        expect(parseNotice('denied:Users')).toEqual({ kind: 'denied', route: 'Users' });
        expect(parseNotice('other')).toBeNull();
        expect(parseNotice(['expired'])).toBeNull();
    });
});

describe('guard', () => {
    it('sends a non-admin home with the notice of the admin page', () => {
        const router = appRouter({ isLoggedIn: true, isAdmin: false });
        expect(guard(router.resolve('/admin/users'), { isLoggedIn: true, isAdmin: false }))
            .toEqual({ name: 'Organizations', query: { [NOTICE_QUERY]: 'denied:Users' } });
    });

    // boot() ended a session the server ended (markStaleSession): any page goes to Login, saying so, and Login stays
    it('sends any page that opens after the server ended the session to Login with the notice ended', () => {
        const router = appRouter({ isLoggedIn: false, isAdmin: false });
        expect(guard(router.resolve('/r/acme?notice=ended'), { isLoggedIn: false, isAdmin: false }))
            .toEqual({ name: 'Login', query: { redirect: '/r/acme', notice: 'ended' } });
        expect(guard(router.resolve('/login?notice=ended&redirect=%2Fr%2Facme'), { isLoggedIn: false, isAdmin: false })).toBe(true);
        // A page that signs the person in itself (an invitation) stays
        router.addRoute({ path: '/invite/:token', name: 'Invite', component: Page, meta: { signsIn: true } });
        expect(guard(router.resolve('/invite/abc?notice=ended'), { isLoggedIn: false, isAdmin: false })).toBe(true);
        // An expired token on a page that needs no session stays there (a toast says it)
        expect(guard(router.resolve('/r/acme?notice=expired'), { isLoggedIn: false, isAdmin: false })).toBe(true);
    });

    it('carries an expired session to Login', () => {
        const router = appRouter({ isLoggedIn: false, isAdmin: false });
        expect(guard(router.resolve('/account?notice=expired'), { isLoggedIn: false, isAdmin: false }))
            .toEqual({ name: 'Login', query: { redirect: '/account', notice: 'expired' } });
    });
});

describe('deniedLocation', () => {
    it('is the location of the guard, for the 403 of an admin page', () => {
        expect(deniedLocation('AdminJobs')).toEqual({ name: 'Organizations', query: { notice: 'denied:AdminJobs' } });
        globalThis.HubOptions = { singleOrganization: 'acme' };
        expect(deniedLocation('Users')).toEqual({ name: 'Datasets', params: { org: 'acme' }, query: { notice: 'denied:Users' } });
    });
});

describe('handleUnauthorized', () => {
    it('with a session: ends it and goes to Login with the notice expired', () => {
        window.history.replaceState({}, '', '/account');
        const router = { currentRoute: { value: { name: 'Account' } }, push: vi.fn(() => Promise.resolve()) };
        const auth = { isLoggedIn: true, logout: vi.fn() };
        handleUnauthorized(/** @type {any} */ (router), auth);
        expect(auth.logout).toHaveBeenCalledOnce();
        expect(router.push).toHaveBeenCalledWith({ name: 'Login', query: { redirect: '/account', notice: 'expired' } });
    });

    it('on a dataset opened with a share link: ends the session and goes to the link, not to Login', async () => {
        window.history.replaceState({}, '', '/r/acme/site/files/a?x=1');
        const router = { currentRoute: { value: { name: 'DatasetFolder', params: { org: 'acme', ds: 'site' } } }, push: vi.fn(), replace: vi.fn(async () => undefined), afterEach: () => () => {} };
        const auth = { isLoggedIn: true, logout: vi.fn() };
        bindLinkRouter(/** @type {any} */ (router));
        rememberToken({ org: 'acme', ds: 'site' }, 'tok');

        await handleUnauthorized(/** @type {any} */ (router), auth, Object.assign(new Error('Unauthorized'), { status: 401 }));

        expect(auth.logout).toHaveBeenCalledOnce();
        expect(router.replace).toHaveBeenCalledWith('/s/tok/files/a?x=1');
        expect(router.push).not.toHaveBeenCalled();
        bindLinkRouter(null);
        localStorage.clear();
    });
});

describe('a session-ended refusal from the HTTP client', () => {
    const PROBLEM = { title: 'Forbidden', status: 403, detail: 'The session has ended', noRetry: true, sessionEnded: true };

    /** The app's wiring (main.js): the client's unauthorized event runs handleUnauthorized, the session ends with the logout. */
    function wiredClient(router) {
        let token = 'tok';
        const auth = { isLoggedIn: true, logout: vi.fn(() => { auth.isLoggedIn = false; token = null; }) };
        const http = createHttpClient({ baseUrl: 'http://http.test', getToken: () => token, onUnauthorized: error => handleUnauthorized(router, auth, error) });
        return { auth, http };
    }

    it('ends the session for a request the user did not start too (skipUnauthorized), saying that it ended', async () => {
        window.history.replaceState({}, '', '/r/acme/site');
        const router = { currentRoute: { value: { name: 'ViewDataset' } }, push: vi.fn(() => Promise.resolve()) };
        const { auth, http } = wiredClient(router);
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
            new Response(JSON.stringify(PROBLEM), { status: 403, headers: { 'Content-Type': 'application/problem+json' } }));
        await http.send('/orgs', { skipUnauthorized: true }).catch(() => { });
        expect(auth.logout).toHaveBeenCalledOnce();
        expect(router.push).toHaveBeenCalledWith({ name: 'Login', query: { redirect: '/r/acme/site', notice: 'ended' } });
    });

    it('ends the session and goes to Login with the ended notice, once, for many requests that fail together', async () => {
        window.history.replaceState({}, '', '/r/acme/site');
        const router = { currentRoute: { value: { name: 'ViewDataset' } }, push: vi.fn(() => Promise.resolve()) };
        const { auth, http } = wiredClient(router);
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
            new Response(JSON.stringify(PROBLEM), { status: 403, headers: { 'Content-Type': 'application/problem+json' } }));

        const errors = await Promise.all(['/orgs/acme/ds/site', '/orgs/acme/ds/site/list', '/orgs/acme/ds/site/meta']
            .map(url => http.send(url).catch(e => e)));

        expect(auth.logout).toHaveBeenCalledOnce();
        expect(router.push).toHaveBeenCalledOnce();
        expect(router.push).toHaveBeenCalledWith({ name: 'Login', query: { redirect: '/r/acme/site', notice: 'ended' } });
        expect(errors.map(e => e.message)).toEqual(['The session has ended', 'The session has ended', 'The session has ended']);
    });

    it('has the server expire the cookie of the ended session, once, before Login opens; the sign-out is not a session end', async () => {
        window.history.replaceState({}, '', '/r/acme/site');
        const router = { currentRoute: { value: { name: 'ViewDataset' } }, push: vi.fn(() => Promise.resolve()) };
        // The Registry's wiring: the client has the cookie expired (POST /users/logout) on an answer that says the session ended
        const { default: Registry } = await import('@/libs/ddb/registry');
        const reg = new Registry(window.location.origin);
        localStorage.setItem(`${reg.url}_username`, 'ann');
        localStorage.setItem(`${reg.url}_jwt_token`, 'x.e30.1');
        localStorage.setItem(`${reg.url}_jwt_token_expires`, String(Math.floor(Date.now() / 1000) + 3600));
        const auth = { isLoggedIn: true, logout: vi.fn(() => { auth.isLoggedIn = false; return reg.logout(); }), endServerSession: () => reg.endServerSession() };
        reg.onUnauthorized(error => handleUnauthorized(router, auth, error));
        let expire;
        const calls = [];
        vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init = {}) => {
            const path = new URL(String(url)).pathname;
            calls.push(`${init.method || 'GET'} ${path}`);
            // The sign-out of the stale cookie answers as the server likes, an ended session included: it is not handled again
            if (path === '/users/logout') return new Promise(resolve => { expire = () => resolve(new Response(JSON.stringify(PROBLEM), { status: 403, headers: { 'Content-Type': 'application/problem+json' } })); });
            return new Response(JSON.stringify(PROBLEM), { status: 403, headers: { 'Content-Type': 'application/problem+json' } });
        });

        await Promise.all(['/orgs/acme/ds/site', '/orgs/acme/ds/site/list', '/sys/features'].map(url => reg.getRequest(url).catch(() => { })));
        await vi.waitFor(() => expect(expire).toBeTypeOf('function'));
        expect(calls.filter(c => c === 'POST /users/logout')).toHaveLength(1);
        expect(auth.logout).toHaveBeenCalledOnce();
        // Login opens once the server expired the cookie, so its own requests are not the ended session's
        expect(router.push).not.toHaveBeenCalled();
        expire();
        await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith({ name: 'Login', query: { redirect: '/r/acme/site', notice: 'ended' } }));
        expect(router.push).toHaveBeenCalledOnce();
        expect(calls.filter(c => c === 'POST /users/logout')).toHaveLength(1);
        localStorage.clear();
    });

    it('has the cookie expired on the sign-in page too, and for a visitor the Hub holds no session for', async () => {
        const auth = { isLoggedIn: false, logout: vi.fn(), endServerSession: vi.fn(() => Promise.resolve()) };
        const ended = Object.assign(new Error('The session has ended'), { status: 403, sessionEnded: true });
        await handleUnauthorized(/** @type {any} */ ({ currentRoute: { value: { name: 'Login' } }, push: vi.fn() }), auth, ended);
        await handleUnauthorized(/** @type {any} */ ({ currentRoute: { value: { name: 'Organizations' } }, push: vi.fn() }), auth, ended);
        expect(auth.endServerSession).toHaveBeenCalledTimes(2);
        expect(auth.logout).not.toHaveBeenCalled();
        // A plain 401 (an expired token, the refusal of a refresh) leaves the cookie to the sign-out
        await handleUnauthorized(/** @type {any} */ ({ currentRoute: { value: { name: 'Organizations' } }, push: vi.fn() }), auth, Object.assign(new Error('Unauthorized'), { status: 401 }));
        expect(auth.endServerSession).toHaveBeenCalledTimes(2);
    });

    it('leaves a plain refusal alone: no sign-out, no navigation', async () => {
        const router = { currentRoute: { value: { name: 'ViewDataset' } }, push: vi.fn(() => Promise.resolve()) };
        const { auth, http } = wiredClient(router);
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
            new Response(JSON.stringify({ title: 'Forbidden', status: 403 }), { status: 403, headers: { 'Content-Type': 'application/problem+json' } }));
        await http.send('/orgs/acme/ds/site').catch(() => { });
        expect(auth.logout).not.toHaveBeenCalled();
        expect(router.push).not.toHaveBeenCalled();
    });
});

describe('markStaleSession (boot)', () => {
    beforeEach(() => window.history.replaceState({}, '', '/account?tab=1#top'));

    it('marks the address when a stored session is gone, keeping the rest of it', () => {
        expect(markStaleSession({ hadSession: true, isLoggedIn: false, embed: false })).toBe(true);
        expect(currentPath()).toBe('/account?tab=1&notice=expired#top');
    });

    it.each([
        ['there was no session', { hadSession: false, isLoggedIn: false, embed: false }],
        ['the session is still good', { hadSession: true, isLoggedIn: true, embed: false }],
        ['the view is embedded', { hadSession: true, isLoggedIn: false, embed: true }]
    ])('leaves the address alone when %s', (_, boot) => {
        expect(markStaleSession(boot)).toBe(false);
        expect(currentPath()).toBe('/account?tab=1#top');
    });

    it('on a new entry (no history state) the router made next still keeps the position of each entry', () => {
        // A tab opened at the address: the entry has no state yet
        window.history.replaceState(null, '', '/account?tab=1#top');
        markStaleSession({ hadSession: true, isLoggedIn: false, embed: false });
        expect(currentPath()).toBe('/account?tab=1&notice=expired#top');
        expect(window.history.state).toBeNull();
        // The router (main.js makes it after) writes its own state on the marked address
        const history = createWebHistory();
        expect(window.history.state).toMatchObject({ current: '/account?tab=1&notice=expired#top', back: null });
        const start = window.history.state.position;
        expect(Number.isInteger(start)).toBe(true);
        // so a later step is counted (a back or forward through a leave guard needs it)
        history.push('/r');
        expect(window.history.state.position).toBe(start + 1);
        history.destroy();
    });
});

describe('handleNotice: the one place of the one-shot notices', () => {
    it('a non-admin who opens an admin page lands home with one warning, and the address has no notice', async () => {
        const router = appRouter({ isLoggedIn: true, isAdmin: false });
        await router.push('/admin/users');
        expect(router.currentRoute.value.name).toBe('Organizations');
        expect(warn).toHaveBeenCalledOnce();
        expect(warn).toHaveBeenCalledWith('You need administrator rights to open Users.', { summary: 'No access' });
        expect(currentPath()).toBe('/r');
        // A reload of the page (or another visit) says nothing again
        await router.replace(currentPath());
        expect(warn).toHaveBeenCalledOnce();
    });

    it('names an unknown page plainly', async () => {
        const router = appRouter({ isLoggedIn: true, isAdmin: false });
        await router.push(deniedLocation('Nope'));
        expect(warn).toHaveBeenCalledWith('You need administrator rights to open this page.', { summary: 'No access' });
    });

    it('an expired session on a private page: Login shows it on the page, not in a toast', async () => {
        window.history.replaceState({}, '', '/account');
        markSessionExpired();
        const router = appRouter({ isLoggedIn: false, isAdmin: false });
        await router.push(currentPath());
        expect(router.currentRoute.value.name).toBe('Login');
        // The route keeps it for the page; the address does not
        expect(router.currentRoute.value.query).toEqual({ redirect: '/account', notice: 'expired' });
        expect(currentPath()).toBe('/login?redirect=/account');
        expect(info).not.toHaveBeenCalled();
    });

    it('an expired session on a public page: a toast says so', async () => {
        const router = appRouter({ isLoggedIn: false, isAdmin: false });
        await router.push('/r/acme?notice=expired');
        expect(info).toHaveBeenCalledWith('Your session has expired. Please sign in again.', { summary: 'Session expired' });
        expect(currentPath()).toBe('/r/acme');
    });

    it('removes a value it does not know and shows nothing', async () => {
        const router = appRouter({ isLoggedIn: true, isAdmin: true });
        await router.push('/r?notice=bogus&q=1');
        expect(currentPath()).toBe('/r?q=1');
        expect(warn).not.toHaveBeenCalled();
        expect(info).not.toHaveBeenCalled();
    });
});

describe('the address of a folder through the sign-in', () => {
    // A folder name can hold the characters that end a path (`#`, `?`) or start an escape (`%`): the address carried
    // in the `redirect` query must come back as it went
    const FOLDERS = ['a#b/c?d', '100%', 'images/2024 flight', 'a+b', 'già/фото'];

    it.each(FOLDERS)('brings a visitor back to the same address of the folder "%s"', async folder => {
        const address = `${datasetUrl({ org: 'acme', ds: 'site' }, { folder })}?tab=tasks#path=a%2Fb`;
        window.history.replaceState({}, '', address);

        const location = loginLocation(currentPath());
        expect(location).toEqual({ name: 'Login', query: { redirect: address } });

        // Sent to Login, and then the page of Login read again from its address bar (a reload)
        const router = appRouter({ isLoggedIn: false, isAdmin: false });
        await router.push(location);
        expect(router.currentRoute.value.query.redirect).toBe(address);
        const reloaded = appRouter({ isLoggedIn: false, isAdmin: false }).resolve(currentPath());
        expect(reloaded.query.redirect).toBe(address);

        // What Login does after the sign-in
        const redirect = reloaded.query.redirect;
        expect(isAppPath(redirect)).toBe(true);
        expect(withoutNotice(String(redirect))).toBe(address);
    });

    it.each(FOLDERS)('keeps the folder "%s" when an expired session sends the user to Login', folder => {
        const address = datasetUrl({ org: 'acme', ds: 'site' }, { folder });
        window.history.replaceState({}, '', address);
        const router = { currentRoute: { value: { name: 'DatasetFolder' } }, push: vi.fn(() => Promise.resolve()) };

        handleUnauthorized(/** @type {any} */ (router), { isLoggedIn: true, logout: vi.fn() });

        const { query } = router.push.mock.calls[0][0];
        expect(query).toEqual({ redirect: address, notice: 'expired' });
        expect(withoutNotice(query.redirect)).toBe(address);
    });

    it('keeps the folder in the address of a session that is gone when the page loads', () => {
        const address = datasetUrl({ org: 'acme', ds: 'site' }, { folder: 'a#b/c?d' });
        window.history.replaceState({}, '', address);
        expect(markStaleSession({ hadSession: true, isLoggedIn: false, embed: false })).toBe(true);
        expect(currentPath()).toBe(`${address}?notice=expired`);
    });
});
