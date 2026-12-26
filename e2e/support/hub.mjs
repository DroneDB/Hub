/**
 * What the end-to-end suites share to drive the real Hub in Chromium against a running Registry: the environment
 * (HUB_URL, HUB_USER, HUB_PASS, HUB_TEST_DATA, HUB_CHROME, HUB_HEADED; see smoke.test.mjs), the Chromium to start,
 * the Registry API with the session token, and the sign-in on the Hub's own login form.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

export const URL_ = process.env.HUB_URL || 'http://localhost:5100';
export const USER = process.env.HUB_USER || 'admin';
export const PASS = process.env.HUB_PASS || 'password123';
export const DATA = process.env.HUB_TEST_DATA || '/mnt/data/repos/test_data';
export const HEADLESS = !process.env.HUB_HEADED;

const PREFERENCE_SECTIONS = ['units', 'map', 'explorer', 'datasets', 'orgs', 'viewers'];

/** The base64 of a dataset path, as the viewer routes take it (/r/:org/:ds/view/:encodedPath/...). */
export const b64 = s => Buffer.from(s, 'utf8').toString('base64');

/** A multipart form of the given fields. */
export const form = obj => { const f = new FormData(); for (const [k, v] of Object.entries(obj)) f.append(k, v); return f; };

/** Playwright ships no browser build for some distributions: fall back to one already downloaded. */
export function chromeExecutable() {
    if (process.env.HUB_CHROME) return process.env.HUB_CHROME;
    try { if (fs.existsSync(chromium.executablePath())) return undefined; } catch { /* not resolvable */ }
    const windows = process.platform === 'win32';
    const cache = windows
        ? path.join(process.env.LOCALAPPDATA || '', 'ms-playwright')
        : path.join(process.env.HOME || '', '.cache', 'ms-playwright');
    const build = d => Number(d.slice('chromium-'.length));
    // Newest build first (chromium-1200 after chromium-999)
    const candidates = fs.existsSync(cache)
        ? fs.readdirSync(cache).filter(d => /^chromium-\d+$/.test(d)).sort((a, b) => build(b) - build(a))
        : [];
    for (const d of candidates) {
        const exe = windows ? path.join(cache, d, 'chrome-win64', 'chrome.exe') : path.join(cache, d, 'chrome-linux64', 'chrome');
        if (fs.existsSync(exe)) return exe;
    }
    return undefined;
}

/**
 * The Registry takes 10 sign-ins a minute from one address, whatever the account, and then answers 429 with the seconds
 * to wait: the suites together make more than that.
 */
const retryAfterMs = seconds => (Number(seconds) || 1) * 1000 + 500;

/**
 * The Registry API as HUB_USER: `await registry.signIn()` once, then `registry.call(method, endpoint, body)`. The body is
 * a form, or a plain object, which is sent as JSON.
 */
export function createRegistryApi() {
    /** @type {string | null} */
    let token = null;
    async function call(method, endpoint, body) {
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const json = body !== undefined && !(body instanceof FormData);
        if (json) headers['Content-Type'] = 'application/json';
        const res = await fetch(`${URL_}${endpoint}`, { method, headers, body: json ? JSON.stringify(body) : body });
        if (res.status === 429) {
            await new Promise(resolve => setTimeout(resolve, retryAfterMs(res.headers.get('retry-after'))));
            return call(method, endpoint, body);
        }
        if (!res.ok) throw new Error(`${method} ${endpoint} -> ${res.status} ${await res.text()}`);
        return res.headers.get('content-type')?.includes('json') ? res.json() : res.text();
    }
    return {
        call,
        async signIn(username = USER, password = PASS) { token = (await call('POST', '/users/authenticate', form({ username, password }))).token; },
        /**
         * Puts the preferences of HUB_USER back to the defaults. They are saved in the account, so without it a suite
         * finds what another one chose (the list view of the files, for example).
         */
        resetPreferences: () => call('PATCH', '/users/preferences', Object.fromEntries(PREFERENCE_SECTIONS.map(s => [s, null]))),
        /** Uploads `content` (bytes or text) as `filePath` of the dataset `ds` in the organisation of HUB_USER. */
        upload(ds, filePath, content) {
            return call('POST', `/orgs/${USER}/ds/${ds}/obj`, form({ path: filePath, file: new Blob([content]) }));
        },
        /** Makes the dataset `ds` in the organisation of HUB_USER, with `files` (paths on this machine) at its root. */
        async createDataset(ds, files) {
            await call('POST', `/orgs/${USER}/ds`, form({ slug: ds, name: ds }));
            for (const file of files) await this.upload(ds, path.basename(file), fs.readFileSync(file));
        }
    };
}

/** Resolves when the Hub has started (its loading screen is hidden). */
export const appReady = page =>
    page.waitForFunction(() => document.getElementById('main-loading')?.style.display === 'none', null, { timeout: 30000 });

/** Sends the login form that the page shows, and waits and sends it again when the Registry asks to wait. */
export async function submitSignIn(page, user = USER, password = PASS) {
    for (;;) {
        await page.fill('input[name="username"]', user);
        await page.fill('input[name="password"]', password);
        const [answer] = await Promise.all([
            page.waitForResponse(r => r.url().endsWith('/users/authenticate'), { timeout: 30000 }),
            page.click('button:has-text("Login")')
        ]);
        if (answer.status() !== 429) return;
        await page.waitForTimeout(retryAfterMs(answer.headers()['retry-after']));
    }
}

/** Signs in on the page's own login form. */
export async function signIn(page, user = USER, password = PASS) {
    await page.goto(`${URL_}/login`);
    await appReady(page);
    await submitSignIn(page, user, password);
    await page.waitForURL(/\/r(\/|$)/, { timeout: 30000 });
}

let session = null;

/**
 * The browser state of a signed-in HUB_USER (`storageState` of a new context). It signs in once for the suite: a test
 * that is not about signing in does not need a sign-in of its own.
 */
export function signedInState(browser) {
    session ??= (async () => {
        const context = await browser.newContext();
        await signIn(await context.newPage());
        const state = await context.storageState();
        await context.close();
        return state;
    })();
    return session;
}

/**
 * Shows the Files tab of the dataset page that is opening (a phone starts on the Browser tab). The page makes its tabs
 * once the dataset is loaded, so it waits for them first.
 */
export async function showFiles(page) {
    const tab = page.getByRole('tab', { name: 'Files' });
    const toolbar = page.locator('.hub-toolbar');
    await tab.or(toolbar).first().waitFor({ state: 'visible', timeout: 30000 });
    if (await tab.count()) await tab.click();
    await toolbar.waitFor({ state: 'visible', timeout: 20000 });
}
