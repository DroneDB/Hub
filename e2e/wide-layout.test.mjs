/**
 * Maximum widths on wide screens, end to end: drives the real Hub in Chromium against a running Registry.
 * Not part of `npm test` (needs a server); same environment and conventions as smoke.test.mjs:
 *
 *   HUB_URL=http://localhost:5100 node --test e2e/wide-layout.test.mjs
 *
 * At 1920x1080 and 3840x2160 (device scale factor 1) no page scrolls horizontally, the organization and dataset
 * lists and the admin tables take the whole width and the admin configuration page keeps the width of
 * --ddb-page-max-width (100rem, 1600 px). HUB_USER must be an administrator. It creates (then deletes) a throw-away
 * dataset with a raster in that user's organisation.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { DATA, HEADLESS, URL_, USER, appReady, chromeExecutable, createRegistryApi, signedInState } from './support/hub.mjs';

const VIEWPORTS = [{ width: 1920, height: 1080 }, { width: 3840, height: 2160 }];
// The widest the configuration page's column may be
const ROW_MAX_PX = 1700;

const DS = `wide-${Date.now().toString(36)}`;

const registry = createRegistryApi();
let browser;
const contexts = [];

async function newPage(viewport, { signedIn = true } = {}) {
    const context = await browser.newContext({ viewport, storageState: signedIn ? await signedInState(browser) : undefined });
    contexts.push(context);
    const page = await context.newPage();
    if (!signedIn) {
        await page.goto(`${URL_}/login`);
        await appReady(page);
    }
    return page;
}

/**
 * What the width checks read: horizontal scroll, the widest text lines and the size of a selector's box. A list draws its
 * table again when its rows arrive, so the box is read when there is one.
 */
const measure = async (page, selector) => (await page.waitForFunction(sel => {
    const el = sel ? document.querySelector(sel) : null;
    if (sel && !el) return null;
    const box = el?.getBoundingClientRect();
    // A box that scrolls itself spans the screen (its scroll bar is at the edge); its content is what the side padding leaves
    const style = el && getComputedStyle(el);
    const content = box && style ? box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) : null;
    return {
        content,
        hScroll: document.documentElement.scrollWidth > innerWidth + 1,
        box: box && { left: box.left, right: box.right, width: box.width, top: box.top },
        windowHeight: innerHeight
    };
}, selector, { timeout: 30000 })).jsonValue();

before(async () => {
    await registry.signIn();
    // A raster is built by a task: with no task at all the page of the tasks has no table
    await registry.createDataset(DS, [path.join(DATA, 'ortho', 'brighton-beach-cog.tif')]);
    browser = await chromium.launch({ headless: HEADLESS, executablePath: chromeExecutable() });
});
after(async () => {
    for (const c of contexts) await c.close();
    await browser?.close();
    await registry.call('DELETE', `/orgs/${USER}/ds/${DS}`).catch(() => { /* best effort */ });
});

for (const viewport of VIEWPORTS) {
    const at = `${viewport.width}x${viewport.height}`;

    test(`${at}: the organization and dataset lists take the whole width and do not scroll horizontally`, async () => {
        const page = await newPage(viewport);
        for (const [route, selector] of [['/r', '#organizations'], [`/r/${USER}`, '#datasets']]) {
            await page.goto(`${URL_}${route}`);
            await appReady(page);
            await page.waitForSelector(selector, { timeout: 30000 });
            const m = await measure(page, selector);
            assert.equal(m.hScroll, false, `${route} scrolls horizontally`);
            // the page's own side padding (0.75rem each side) and a scroll bar are all that is left of the screen
            assert.ok(m.content >= viewport.width - 2 * 12 - 20, `${route}: ${selector} is ${m.content} px wide of ${viewport.width}`);
        }
    });

    test(`${at}: the admin tables take the whole width and do not scroll horizontally`, async () => {
        const page = await newPage(viewport);
        for (const [route, selector] of [['/admin/users', '#users table'], ['/admin/tasks', '.admin-tasks-page table']]) {
            await page.goto(`${URL_}${route}`);
            await appReady(page);
            await page.waitForSelector(selector, { timeout: 30000 });
            const m = await measure(page, selector);
            assert.equal(m.hScroll, false, `${route} scrolls horizontally`);
            // the page's own side padding (0.75rem each side) and a scroll bar are all that is left of the screen
            assert.ok(m.box.width >= viewport.width - 2 * 12 - 20, `${route}: ${selector} is ${m.box.width} px wide of ${viewport.width}`);
        }
    });

    test(`${at}: the configuration page does not scroll horizontally and keeps one column`, async () => {
        const page = await newPage(viewport);
        await page.goto(`${URL_}/admin/config`);
        await appReady(page);
        await page.waitForSelector('.config-scroll-container', { timeout: 30000 });
        const m = await measure(page, '.config-scroll-container');
        assert.equal(m.hScroll, false, '/admin/config scrolls horizontally');
        assert.ok(m.content <= ROW_MAX_PX, `/admin/config: the column is ${m.content} px wide`);
    });

    test(`${at}: the login card is in the upper part of the screen`, async () => {
        const page = await newPage(viewport, { signedIn: false });
        const m = await measure(page, '#login .p-card');
        assert.ok(m.box.top >= m.windowHeight * 0.15 && m.box.top <= m.windowHeight * 0.4, `the card starts at ${m.box.top} of ${m.windowHeight}`);
    });

    test(`${at}: the upload drop zone has a border and is not at the header`, async () => {
        const page = await newPage(viewport);
        await page.goto(`${URL_}/upload`);
        await appReady(page);
        await page.waitForSelector('.droparea', { timeout: 30000 });
        const zone = await page.evaluate(() => {
            const e = document.querySelector('.droparea');
            return { border: getComputedStyle(e).borderTopStyle, top: e.getBoundingClientRect().top, height: e.getBoundingClientRect().height, windowHeight: innerHeight };
        });
        assert.equal(zone.border, 'dashed');
        assert.ok(zone.top >= 16 + 40, `the zone starts at ${zone.top}`);
        assert.ok(zone.height >= zone.windowHeight * 0.5 - 1, `the zone is ${zone.height} px high`);
    });

    test(`${at}: the Preferences window shows all its tabs and is a form dialog`, async () => {
        const page = await newPage(viewport);
        await page.goto(`${URL_}/account`);
        await appReady(page);
        await page.click('button[aria-label*="menu" i], [aria-label="User menu"]');
        await page.click('text=Preferences');
        await page.waitForSelector('#preferencesDialog');
        const r = await page.evaluate(() => {
            const dialog = document.getElementById('preferencesDialog').getBoundingClientRect();
            const list = document.querySelector('#preferencesDialog .p-tablist-viewport').getBoundingClientRect();
            const tabs = [...document.querySelectorAll('#preferencesDialog .p-tab')].map(t => t.getBoundingClientRect());
            return { width: dialog.width, inView: tabs.every(t => t.left >= list.left - 1 && t.right <= list.right + 1), tabs: tabs.length, next: !!document.querySelector('#preferencesDialog .p-tablist-next-button') };
        });
        assert.ok(r.width <= 760, `the window is ${r.width} px wide`);
        assert.equal(r.inView, true);
        assert.equal(r.next, false);
    });
}
