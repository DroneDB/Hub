/**
 * Page states, end to end: a primary resource that cannot be shown gives the one
 * ResourceState page state (not found, no access, sign in) instead of a redirect, a modal or a
 * broken page. Drives the real Hub in Chromium against a running Registry. Not part of `npm test`
 * (needs a server); same environment and conventions as smoke.test.mjs:
 *
 *   HUB_URL=http://localhost:5100 node --test e2e/page-states.test.mjs
 *
 * It creates a throw-away private dataset in the organisation of HUB_USER and a throw-away user
 * who is not a member of it, and deletes both at the end.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import {
    HEADLESS, PASS, URL_, USER, appReady, b64, chromeExecutable, createRegistryApi, form, signIn
} from './support/hub.mjs';

const DS = `states-${Date.now().toString(36)}`;
// User names are lowercase letters and digits
const OTHER = `states${Date.now().toString(36)}`;
const OTHER_PASS = 'a-long-passw0rd';

const registry = createRegistryApi();
let browser;
const contexts = [];

/** A new browser context: anonymous, or signed in as `user`. */
async function newPage(user = null, password = null) {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    contexts.push(context);
    const page = await context.newPage();
    if (user) await signIn(page, user, password);
    return page;
}

/** Opens `url` and waits for the page state; returns its h1. */
async function stateAt(page, url) {
    await page.goto(`${URL_}${url}`);
    await appReady(page);
    const state = page.locator('.resource-state');
    await state.waitFor({ timeout: 15000 });
    return state.locator('h1').innerText();
}

before(async () => {
    await registry.signIn();
    await registry.resetPreferences();
    // Private (visibility 0): an anonymous visitor gets 401, a signed-in non-member 403
    await registry.call('POST', `/orgs/${USER}/ds`, form({ slug: DS, name: DS, visibility: 0 }));
    await registry.call('POST', '/users', { userName: OTHER, password: OTHER_PASS, email: '', roles: [] });
    browser = await chromium.launch({ headless: HEADLESS, executablePath: chromeExecutable() });
});

after(async () => {
    for (const c of contexts) await c.close().catch(() => { });
    await browser?.close();
    try { await registry.call('DELETE', `/orgs/${USER}/ds/${DS}`); } catch { /* best effort */ }
    try { await registry.call('DELETE', `/users/${OTHER}`); } catch { /* best effort */ }
});

test('a missing dataset shows the not found state, with no modal', async () => {
    const page = await newPage(USER, PASS);
    assert.equal(await stateAt(page, `/r/${USER}/does-not-exist-${DS}`), 'Dataset not found');
    assert.equal(await page.locator('.p-dialog').count(), 0);
    assert.equal(await page.title(), 'Dataset not found - DroneDB');
});

test('a private dataset as anonymous shows the sign-in state and stays on its address', async () => {
    const page = await newPage();
    const url = `/r/${USER}/${DS}`;
    assert.equal(await stateAt(page, url), 'Sign in to open this dataset');
    assert.equal(new URL(page.url()).pathname, url);
    const signInLink = page.locator('.resource-state a', { hasText: 'Sign in' });
    assert.equal(new URL(await signInLink.getAttribute('href'), URL_).searchParams.get('redirect'), url);
    // No Organizations for a visitor without a session (the Registry lists them to users only)
    assert.equal(await page.locator('.resource-state a', { hasText: 'Go to Organizations' }).count(), 0);
});

test('a viewer of a missing file shows the not found state and the way back to the dataset', async () => {
    const page = await newPage(USER, PASS);
    const h1 = await stateAt(page, `/r/${USER}/${DS}/view/${b64('missing.md')}/markdown`);
    assert.equal(h1, 'File not found');
    const back = page.locator('.resource-state a', { hasText: 'Back to the dataset' });
    assert.equal(await back.getAttribute('href'), `/r/${USER}/${DS}`);
    assert.equal(await page.locator('.viewer-bar a[aria-label="Back to the dataset"]').count(), 1);
});

test('a viewer link whose path cannot be read says the link is not valid', async () => {
    const page = await newPage(USER, PASS);
    assert.equal(await stateAt(page, `/r/${USER}/${DS}/view/%25%25%25garbage/markdown`), 'This link is not valid');
});

test('an unknown address shows the not found state, with one h1 in the main landmark', async () => {
    const page = await newPage(USER, PASS);
    assert.equal(await stateAt(page, '/nope'), 'Page not found');
    assert.equal(await page.locator('main#main h1').count(), 1);
    assert.equal(await page.locator('h1').count(), 1);
    assert.equal(await page.locator('a[href*="github.com"]').count(), 0);
    // The first Tab stop skips to the page
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), 'Skip to main content');
});

test('the organizations as anonymous show the sign-in state, with no Create', async () => {
    const page = await newPage();
    assert.equal(await stateAt(page, '/r'), 'Sign in to open this page');
    assert.equal(new URL(page.url()).pathname, '/r');
    assert.equal(await page.locator('text=Create Organization').count(), 0);
    assert.equal(await page.locator('.org-row').count(), 0);
});

test('an organization as a non-member shows the no access state, with no Create or Import', async () => {
    const page = await newPage(OTHER, OTHER_PASS);
    assert.equal(await stateAt(page, `/r/${USER}`), 'You do not have access to this organization');
    assert.equal(await page.locator('button:has-text("Create Dataset"), button[aria-label="Import dataset"]').count(), 0);
    assert.equal(await page.locator('.resource-state a', { hasText: 'Go to my datasets' }).getAttribute('href'), `/r/${OTHER}`);
});

test('a private dataset as a non-member shows the no access state, and the header offers nothing on it', async () => {
    const page = await newPage(OTHER, OTHER_PASS);
    assert.equal(await stateAt(page, `/r/${USER}/${DS}`), 'You do not have access to this dataset');
    assert.equal(await page.locator('#header [aria-label="Settings"], #header [aria-label="Download"]').count(), 0);
});
