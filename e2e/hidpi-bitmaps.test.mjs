/**
 * Bitmaps at the displayed size, end to end: drives the real Hub in
 * Chromium against a running Registry. Not part of `npm test` (needs a server); same
 * environment and conventions as smoke.test.mjs:
 *
 *   HUB_URL=http://localhost:5100 node --test e2e/hidpi-bitmaps.test.mjs
 *
 * It creates (then deletes) a throw-away dataset of photos in HUB_USER's organisation; HUB_VIDEO (dataset/path of a video, optional) is the clip of the lightbox test.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import { DATA, HEADLESS, URL_, USER, chromeExecutable, createRegistryApi, signedInState } from './support/hub.mjs';

const DS = `hidpi-${Date.now().toString(36)}`;
const DATASET = `${USER}/${DS}`;
const PHOTOS = ['DJI_0018.JPG', 'DJI_0019.JPG', 'DJI_0020.JPG', 'DJI_0021.JPG'].map(name => path.join(DATA, 'images', name));
const VIDEO = process.env.HUB_VIDEO || '';

const registry = createRegistryApi();
let browser;
const contexts = [];

async function newPage(viewport, deviceScaleFactor = 1) {
    const context = await browser.newContext({ viewport, deviceScaleFactor, storageState: await signedInState(browser) });
    contexts.push(context);
    // The size that the Hub asks the server for, in the order of the requests
    const page = await context.newPage();
    page.thumbRequests = [];
    page.on('request', r => {
        const size = /\/thumb\?.*[?&]size=(\d+)/.exec(r.url());
        if (size) page.thumbRequests.push(Number(size[1]));
    });
    return page;
}

before(async () => {
    await registry.signIn();
    await registry.resetPreferences();
    await registry.createDataset(DS, PHOTOS);
    browser = await chromium.launch({ headless: HEADLESS, executablePath: chromeExecutable() });
});
after(async () => {
    for (const c of contexts) await c.close();
    await browser?.close();
    await registry.call('DELETE', `/orgs/${USER}/ds/${DS}`).catch(() => { /* best effort */ });
});

test('3840x2160: the grid starts at M and L makes the tiles 256 px or more, without overlapping rows', async () => {
    const page = await newPage({ width: 3840, height: 2160 });
    await page.goto(`${URL_}/r/${DATASET}`);
    await page.waitForSelector('#explorer .thumbnail .container', { timeout: 30000 });
    const side = () => page.evaluate(() => Math.round(document.querySelector('#explorer .thumbnail .container').getBoundingClientRect().width));
    assert.equal(await side(), 192);
    await page.click('[data-tool="tile-size-l"]');
    await page.waitForFunction(() => document.querySelector('#explorer .thumbnail .container').getBoundingClientRect().width >= 256);
    assert.ok(await side() >= 256);
    const overlap = await page.evaluate(() => {
        const tiles = [...document.querySelectorAll('#explorer .thumbnail')].map(t => t.getBoundingClientRect());
        return tiles.some((a, i) => tiles.some((b, j) => j > i && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
    });
    assert.equal(overlap, false);
});

test('1920x1080 at device scale factor 2: the expanded table and the grid ask for twice the pixels', async () => {
    const page = await newPage({ width: 1920, height: 1080 }, 2);
    await page.goto(`${URL_}/r/${DATASET}`);
    await page.waitForSelector('#explorer .thumbnail .container', { timeout: 30000 });
    // The grid tile is 128 CSS px: 256 px at ratio 2
    assert.ok(page.thumbRequests.length > 0 && page.thumbRequests.every(s => s >= 256), `the grid asked for ${page.thumbRequests}`);
    await page.click('[data-tool="view-list"]');
    await page.waitForSelector('.thumb-preview img', { timeout: 30000 });
    await page.waitForFunction(() => [...document.querySelectorAll('.thumb-preview img')].some(i => i.complete && i.naturalHeight > 0));
    const natural = await page.evaluate(() => Math.min(...[...document.querySelectorAll('.thumb-preview img')].filter(i => i.naturalHeight > 0).map(i => i.naturalHeight)));
    assert.ok(natural >= 96, `an image of the table is ${natural} px high`);
});

test('3840x2160: the video of the lightbox fills the free area', { skip: !VIDEO }, async () => {
    const page = await newPage({ width: 3840, height: 2160 });
    const [org, ds, ...rest] = VIDEO.split('/');
    await page.goto(`${URL_}/r/${org}/${ds}`);
    await page.getByText(rest[rest.length - 1], { exact: true }).dblclick();
    await page.waitForSelector('.video-lightbox-player', { timeout: 30000 });
    const fit = await page.evaluate(() => {
        const v = document.querySelector('.video-lightbox-player').getBoundingClientRect();
        const c = document.querySelector('.video-lightbox-content').getBoundingClientRect();
        return { dw: c.width - v.width, dh: c.height - v.height };
    });
    // The player is 40 px or less from the content area (a padding of 16 px on each side) in width or in height
    assert.ok(Math.min(fit.dw, fit.dh) <= 40, JSON.stringify(fit));
});
