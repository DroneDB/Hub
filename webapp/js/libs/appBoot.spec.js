/**
 * A page load of the Hub refreshes the session once, and its timer once an hour after that. When the server reports
 * another Hub version the page reloads to pick up the new build: the page that is left must not spend a refresh, and
 * when the reload cannot bring that version (a proxy keeps the old document, a version no build carries) the next
 * pages of the tab must not reload again, each one loading the app and refreshing the session twice.
 *
 * Each page load runs on fresh modules (the client, its refresh timer, the update checker of the bundle that the page
 * runs), with the browser storage kept, as a reload does.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const ORIGIN = window.location.origin;
const BUNDLE = globalThis.__HUB_VERSION__;
const HOUR_MS = 3600 * 1000;

/** The Registry: its Hub version, and the refreshes it answered. */
let server;
let reloads;

const json = body => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
    server = { hubVersion: BUNDLE, refreshes: 0 };
    reloads = 0;
    vi.spyOn(console, 'info').mockImplementation(() => { });
    vi.spyOn(console, 'warn').mockImplementation(() => { });
    vi.spyOn(window.location, 'reload').mockImplementation(() => { reloads++; });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init = {}) => {
        const path = new URL(String(url)).pathname;
        if (path === '/sys/features') return json({ hubVersion: server.hubVersion });
        if (path === '/users/authenticate/refresh' && init.method === 'POST') {
            server.refreshes++;
            return json({ token: `x.e30.${server.refreshes}`, expires: Math.floor(Date.now() / 1000) + 7 * 24 * 3600 });
        }
        return new Response(null, { status: 404 });
    });
    // Signed in: the stored session of the site
    localStorage.setItem(`${ORIGIN}_username`, 'ann');
    localStorage.setItem(`${ORIGIN}_jwt_token`, 'x.e30.0');
    localStorage.setItem(`${ORIGIN}_jwt_token_expires`, String(Math.floor(Date.now() / 1000) + 3600));
});

afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.resetModules();
    globalThis.__HUB_VERSION__ = BUNDLE;
});

/** One document: fresh modules of the bundle `bundle`, booted. The timers of the page that is left go with it. */
async function loadDocument(bundle) {
    vi.clearAllTimers();
    vi.resetModules();
    globalThis.__HUB_VERSION__ = bundle;
    const { default: Registry } = await import('./ddb/registry');
    const { bootSession } = await import('./appBoot');
    return bootSession(Registry.forUrl(ORIGIN), { embed: false, isProduction: true });
}

/**
 * The user opens a page of the tab: the document loads, and when it reloads for an update the browser loads it again,
 * with the bundle the server sends then (`bundleAfterReload`, the same one when the reload cannot bring the new one).
 * @returns {Promise<{ refreshes: number, reloads: number, updateNotice: object|null }>} what the page load cost
 */
async function openPage(bundle = BUNDLE, bundleAfterReload = bundle) {
    const before = { refreshes: server.refreshes, reloads };
    let result = await loadDocument(bundle);
    if (result.reloading) result = await loadDocument(bundleAfterReload);
    expect(result.reloading).toBe(false);
    return { refreshes: server.refreshes - before.refreshes, reloads: reloads - before.reloads, updateNotice: result.updateNotice };
}

// An administrator disabled the account: the refresh of the page load answers that the session has ended
describe('bootSession: a session the server ended', () => {
    it('clears the stored session and says that the server ended it', async () => {
        globalThis.fetch.mockImplementation(async url => {
            const path = new URL(String(url)).pathname;
            if (path === '/sys/features') return json({ hubVersion: server.hubVersion });
            if (path === '/users/authenticate/refresh') {
                return new Response(JSON.stringify({ title: 'Forbidden', status: 403, detail: 'The session has ended', sessionEnded: true }),
                    { status: 403, headers: { 'Content-Type': 'application/problem+json' } });
            }
            return new Response(null, { status: 200 });
        });
        vi.spyOn(console, 'log').mockImplementation(() => { });
        const result = await loadDocument(BUNDLE);
        expect(result).toMatchObject({ hadSession: true, sessionEnded: true });
        expect(localStorage.getItem(`${ORIGIN}_jwt_token`)).toBeNull();
        expect(localStorage.getItem(`${ORIGIN}_username`)).toBeNull();
    });
});

// The cookie of the disabled account is HttpOnly: until the server expires it, even the anonymous features answer that the
// session has ended (and so would every request of the sign-in page)
describe('bootSession: the cookie of a session the server ended', () => {
    const ENDED = () => new Response(JSON.stringify({ title: 'Forbidden', status: 403, detail: 'The session has ended', sessionEnded: true }),
        { status: 403, headers: { 'Content-Type': 'application/problem+json' } });

    function cookieServer() {
        const calls = [];
        let cookie = true;
        globalThis.fetch.mockImplementation(async (url, init = {}) => {
            const path = new URL(String(url)).pathname;
            calls.push(`${init.method || 'GET'} ${path}`);
            if (path === '/users/logout' && init.method === 'POST') {
                cookie = false;
                return new Response(null, { status: 200 });
            }
            if (cookie) return ENDED();
            if (path === '/sys/features') return json({ hubVersion: server.hubVersion });
            return new Response(null, { status: 401 });
        });
        vi.spyOn(console, 'log').mockImplementation(() => { });
        return calls;
    }

    it('has the server expire it once, reads the features again, and says that the server ended the session', async () => {
        const calls = cookieServer();
        const result = await loadDocument(BUNDLE);
        expect(calls).toEqual(['GET /sys/features', 'POST /users/logout', 'GET /sys/features']);
        expect(result).toMatchObject({ hadSession: true, sessionEnded: true, features: { hubVersion: server.hubVersion } });
        expect(localStorage.getItem(`${ORIGIN}_jwt_token`)).toBeNull();
    });

    it('does so for a visitor whose stored session is gone and whose cookie stayed', async () => {
        localStorage.clear();
        const calls = cookieServer();
        const result = await loadDocument(BUNDLE);
        expect(calls.filter(c => c === 'POST /users/logout')).toHaveLength(1);
        expect(result).toMatchObject({ hadSession: false, features: { hubVersion: server.hubVersion } });
    });
});

describe('bootSession: one session refresh per page load and per hour', () => {
    it('refreshes the session once at the page load and once at every hourly tick', async () => {
        expect(await openPage()).toEqual({ refreshes: 1, reloads: 0, updateNotice: null });

        await vi.advanceTimersByTimeAsync(HOUR_MS);
        expect(server.refreshes).toBe(2);
        await vi.advanceTimersByTimeAsync(HOUR_MS);
        expect(server.refreshes).toBe(3);
    });

    it('reloads a tab once when the server keeps reporting a version the reload cannot bring, each page refreshing once', async () => {
        server.hubVersion = '99.0.0';

        // The first page reloads for the update; the update does not arrive, and nothing claims that it did
        expect(await openPage()).toEqual({ refreshes: 1, reloads: 1, updateNotice: null });
        // The next pages of the tab do not reload again
        expect(await openPage()).toEqual({ refreshes: 1, reloads: 0, updateNotice: null });
        expect(await openPage()).toEqual({ refreshes: 1, reloads: 0, updateNotice: null });

        // The timer of the page that is open, alone
        await vi.advanceTimersByTimeAsync(HOUR_MS);
        expect(server.refreshes).toBe(4);
    });

    it('refreshes once on the page load that reloads for an update, and tells about the update once', async () => {
        server.hubVersion = '99.0.0';

        const first = await openPage(BUNDLE, '99.0.0');
        expect(first).toMatchObject({ refreshes: 1, reloads: 1, updateNotice: { from: BUNDLE, to: '99.0.0' } });
        expect(await openPage('99.0.0')).toEqual({ refreshes: 1, reloads: 0, updateNotice: null });

        // A later update reloads the tab again
        server.hubVersion = '100.0.0';
        expect(await openPage('99.0.0', '100.0.0')).toMatchObject({ refreshes: 1, reloads: 1, updateNotice: { from: '99.0.0', to: '100.0.0' } });

        await vi.advanceTimersByTimeAsync(HOUR_MS);
        expect(server.refreshes).toBe(4);
    });
});
