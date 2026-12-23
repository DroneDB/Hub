/**
 * The explorer's actions, end to end:
 * drives the real Hub in Chromium against a running Registry. Not part of `npm test` (needs a
 * server); same environment and conventions as smoke.test.mjs:
 *
 *   HUB_URL=http://localhost:5100 node --test e2e/explorer-actions.test.mjs
 *
 * It creates (then deletes) a throw-away dataset in HUB_USER's organisation, with files from
 * HUB_TEST_DATA.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import {
    DATA, HEADLESS, URL_, USER, appReady, b64, chromeExecutable, createRegistryApi, showFiles, signedInState
} from './support/hub.mjs';

const DS = `actions-${Date.now().toString(36)}`;
const FILES = {
    raster: path.join(DATA, 'ortho', 'brighton-beach-cog.tif'),
    photo: path.join(DATA, 'images', 'DJI_0018.JPG'),
    markdown: path.join(DATA, 'README.md')
};
const RASTER = path.basename(FILES.raster);

const registry = createRegistryApi();
let browser;
const contexts = [];

async function newPage(viewport = { width: 1400, height: 900 }, { touch = false } = {}) {
    const context = await browser.newContext({ viewport, isMobile: touch, hasTouch: touch, storageState: await signedInState(browser) });
    contexts.push(context);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    return { page, errors };
}

/** Opens the dataset on its Files tab (a phone starts on the Browser tab). */
async function openFiles(page) {
    await page.goto(`${URL_}/r/${USER}/${DS}`);
    await appReady(page);
    await showFiles(page);
}

/** Whether a tap at the centre of the element of `selector` lands on it (nothing covers it). */
const reachable = (page, selector) => page.evaluate(s => {
    const el = document.querySelector(s);
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && el.contains(hit);
}, selector);

const LIST = '.hub-toolbar button[aria-label="List"]';
const GRID = '.hub-toolbar button[aria-label="Grid"]';
const MORE = '.hub-toolbar button[aria-label="More"]';
const REFRESH = 'button[aria-label="Refresh"]';

before(async () => {
    await registry.signIn();
    await registry.resetPreferences();
    await registry.createDataset(DS, Object.values(FILES));
    browser = await chromium.launch({ headless: HEADLESS, executablePath: chromeExecutable() });
});

after(async () => {
    for (const c of contexts) await c.close().catch(() => {});
    await browser?.close();
    try { await registry.call('DELETE', `/orgs/${USER}/ds/${DS}`); } catch { /* best effort */ }
});

for (const [width, height] of [[390, 844], [820, 1180]]) {
    test(`at ${width}x${height}: with a row selected, the view toggle and More are on top and work`, async () => {
        const { page, errors } = await newPage({ width, height }, { touch: true });
        await openFiles(page);
        await page.click(LIST);
        await page.waitForSelector('#table-view', { timeout: 15000 });
        await page.click(`#table-view tr:has-text("${RASTER}")`);
        await page.waitForSelector('#table-view tr.row-selected', { timeout: 10000 });
        // On a tablet the details of the file open in a drawer over the toolbar: closed, the row stays selected
        if (width >= 576) {
            await page.click('#dataset-detail-side button[aria-label="Close"]');
            await page.waitForSelector('#dataset-detail-side', { state: 'hidden', timeout: 10000 });
            assert.equal(await page.locator('#table-view tr.row-selected').count(), 1);
        }

        // The toolbar is one row: nothing of it is hidden under the table header or drawn over the rows
        for (const selector of [LIST, GRID, MORE]) assert.ok(await reachable(page, selector), `${selector} is not covered`);

        // The toggle toggles the view
        await page.click(GRID);
        await page.waitForSelector('#explorer', { timeout: 15000 });
        assert.equal(await page.getAttribute(GRID, 'aria-pressed'), 'true');

        // More has the actions of the selected file, and Refresh is beside the path of the folder
        await page.click(MORE);
        await page.locator('.p-menu [role="menuitem"]:has-text("Rename")').waitFor({ state: 'visible', timeout: 10000 });
        await page.keyboard.press('Escape');
        await page.locator('.p-menu').waitFor({ state: 'hidden', timeout: 10000 });
        assert.ok(await reachable(page, REFRESH), 'Refresh is not covered');
        await Promise.all([
            page.waitForRequest(r => r.url().includes(`/orgs/${USER}/ds/${DS}`), { timeout: 15000 }),
            page.click(REFRESH)
        ]);
        assert.deepEqual(errors, []);
    });
}

test('a right click on the empty grid clears the selection and shows the folder menu', async () => {
    const { page, errors } = await newPage();
    await openFiles(page);
    if (await page.locator(GRID).getAttribute('aria-pressed') !== 'true') await page.click(GRID);
    await page.waitForSelector(`#explorer .thumbnail:has-text("${RASTER}")`, { timeout: 15000 });
    await page.click(`#explorer .thumbnail:has-text("${RASTER}")`);
    await page.waitForSelector('#explorer .thumbnail.selected', { timeout: 10000 });

    // Three files leave the end of their row empty (the README of the dataset is under the grid)
    const box = await page.locator('#explorer').boundingBox();
    const last = await page.locator('#explorer .thumbnail').last().boundingBox();
    await page.mouse.click(box.x + box.width - 40, last.y + last.height / 2, { button: 'right' });
    const menu = page.locator('.p-contextmenu');
    await menu.waitFor({ state: 'visible', timeout: 10000 });
    const labels = await menu.locator('.p-contextmenu-item-label').allTextContents();
    assert.ok(labels.includes('New folder'), `the folder menu: ${labels.join(', ')}`);
    assert.ok(labels.includes('Refresh'));
    assert.ok(!labels.includes('Rename') && !labels.includes('Delete'), `no file actions: ${labels.join(', ')}`);
    assert.equal(await page.locator('#explorer .thumbnail.selected').count(), 0);
    await page.keyboard.press('Escape');
    assert.deepEqual(errors, []);
});

test('the map viewer refuses a file that is not a map, with a way back', async () => {
    const { page } = await newPage();
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${b64('README.md')}/map`);
    await appReady(page);
    await page.waitForSelector('text=README.md cannot be opened as a map', { timeout: 20000 });
    await page.waitForSelector('text=Back to the dataset', { timeout: 5000 });
});

test('the keyboard reaches a disabled toolbar action and its reason', async () => {
    const { page } = await newPage();
    await openFiles(page);
    // Nothing selected: Rename does not apply
    await page.focus('.hub-toolbar button[aria-label="Upload"]');
    let found = null;
    for (let i = 0; i < 12 && !found; i++) {
        await page.keyboard.press('Tab');
        found = await page.evaluate(() => {
            const el = document.activeElement;
            if (el?.getAttribute('aria-label') !== 'Rename') return null;
            const reason = document.getElementById(el.getAttribute('aria-describedby') || '');
            return { disabled: el.getAttribute('aria-disabled'), reason: reason?.textContent, tooltip: document.querySelector('.ddb-tooltip--reason')?.textContent };
        });
    }
    assert.deepEqual(found, { disabled: 'true', reason: 'Select one file to rename', tooltip: 'Rename: Select one file to rename' });
});

// Written, not run in the unit's own check: needs a running Registry and a browser
test('renaming a file to the name of a sibling shows an inline error, and the dialog stays open', async () => {
    const { page, errors } = await newPage();
    await openFiles(page);
    await page.waitForSelector(`#explorer .thumbnail:has-text("README.md"), #explorer tr:has-text("README.md")`, { timeout: 15000 });
    await page.click(`#explorer .thumbnail:has-text("README.md"), #explorer tr:has-text("README.md")`);
    await page.click('.hub-toolbar button[aria-label="Rename"]');
    const field = page.locator('#rename-name');
    await field.waitFor({ state: 'visible', timeout: 10000 });
    await field.fill(RASTER);
    await page.keyboard.press('Enter');
    const message = page.locator('#rename-name-error');
    await message.waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await message.textContent(), `A file or folder named '${RASTER}' already exists in this folder`);
    assert.equal(await field.getAttribute('aria-invalid'), 'true');
    assert.equal(await field.inputValue(), RASTER);
    assert.deepEqual(errors, []);
});

test('the New folder field is neutral, refuses a / and a name that exists, and keeps the typed text', async () => {
    const { page } = await newPage();
    await openFiles(page);
    await page.click('.hub-toolbar button[aria-label="New folder"]');
    const field = page.locator('#new-folder-name');
    await field.waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('#new-folder-name-error').count(), 0, 'no error before typing');
    await field.fill('x/y');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#new-folder-name-error').textContent(), 'Folder names cannot contain /');
    await field.fill('README.md');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#new-folder-name-error').textContent(), "A file or folder named 'README.md' already exists in this folder");
    assert.equal(await field.inputValue(), 'README.md');
});
