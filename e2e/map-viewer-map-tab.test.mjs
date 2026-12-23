/**
 * The map viewer and the dataset Map tab, end to end: drives the real Hub in
 * Chromium against a running Registry. Not part of `npm test` (needs a server); same environment as smoke.test.mjs:
 *
 *   HUB_URL=http://localhost:5100 node --test e2e/map-viewer-map-tab.test.mjs
 *
 * It creates (then deletes) a throw-away dataset in HUB_USER's organisation: photos only in images/, and a raster.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const URL_ = process.env.HUB_URL || 'http://localhost:5100';
const USER = process.env.HUB_USER || 'admin';
const PASS = process.env.HUB_PASS || 'password123';
const DATA = process.env.HUB_TEST_DATA || '/mnt/data/repos/test_data';
const DS = `map-viewer-${Date.now().toString(36)}`;
const PHOTOS = ['DJI_0018.JPG', 'DJI_0019.JPG'].map(n => path.join(DATA, 'images', n));
const RASTER = path.join(DATA, 'ortho', 'brighton-beach-cog.tif');
const b64 = s => Buffer.from(s, 'utf8').toString('base64');
const b64u = s => b64(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const DEM = path.join(DATA, 'dem', 'test_dem.tiff');
const upload = (name, file) => api('POST', `/orgs/${USER}/ds/${DS}/obj`, form({ path: name, file: new Blob([fs.readFileSync(file)]) }));

// Playwright ships no browser build for some distributions: fall back to one already downloaded
function chromeExecutable() {
    if (process.env.HUB_CHROME) return process.env.HUB_CHROME;
    try { if (fs.existsSync(chromium.executablePath())) return undefined; } catch { /* not resolvable */ }
    const windows = process.platform === 'win32';
    const cache = windows
        ? path.join(process.env.LOCALAPPDATA || '', 'ms-playwright')
        : path.join(process.env.HOME || '', '.cache', 'ms-playwright');
    const build = d => Number(d.slice('chromium-'.length));
    const candidates = fs.existsSync(cache)
        ? fs.readdirSync(cache).filter(d => /^chromium-\d+$/.test(d)).sort((a, b) => build(b) - build(a))
        : [];
    for (const d of candidates) {
        const exe = windows ? path.join(cache, d, 'chrome-win64', 'chrome.exe') : path.join(cache, d, 'chrome-linux64', 'chrome');
        if (fs.existsSync(exe)) return exe;
    }
    return undefined;
}

let browser, token;
const contexts = [];

async function api(method, endpoint, body) {
    const res = await fetch(`${URL_}${endpoint}`, { method, body, headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new Error(`${method} ${endpoint} -> ${res.status} ${await res.text()}`);
    return res.headers.get('content-type')?.includes('json') ? res.json() : res.text();
}
const form = obj => { const f = new FormData(); for (const [k, v] of Object.entries(obj)) f.append(k, v); return f; };
const appReady = page => page.waitForFunction(() => document.getElementById('main-loading')?.style.display === 'none', null, { timeout: 30000 });

/** Signs in on the page's own login form. */
async function signIn(page) {
    await page.goto(`${URL_}/login`);
    await appReady(page);
    await page.fill('input[type=text], input[placeholder*="sername"]', USER);
    await page.fill('input[type=password]', PASS);
    await Promise.all([page.waitForURL(/\/r(\/|$)/, { timeout: 30000 }), page.click('button:has-text("Login")')]);
}

/**
 * A signed-in page in a new context, with what the page logs: its uncaught errors, and its console errors (a request
 * that fails, such as a 404, is a console error in Chromium).
 */
async function newPage(viewport = { width: 1400, height: 900 }) {
    const context = await browser.newContext({ viewport, acceptDownloads: true });
    contexts.push(context);
    const page = await context.newPage();
    const errors = [];
    const consoleErrors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push(`${m.text()} (${m.location()?.url ?? ''})`); });
    await signIn(page);
    return { page, context, errors, consoleErrors };
}


before(async () => {
    token = (await api('POST', '/users/authenticate', form({ username: USER, password: PASS }))).token;
    await api('POST', `/orgs/${USER}/ds`, form({ slug: DS, name: DS }));
    for (const p of PHOTOS) {
        await api('POST', `/orgs/${USER}/ds/${DS}/obj`, form({ path: `images/${path.basename(p)}`, file: new Blob([fs.readFileSync(p)]) }));
    }
    await api('POST', `/orgs/${USER}/ds/${DS}/obj`, form({ path: path.basename(RASTER), file: new Blob([fs.readFileSync(RASTER)]) }));
    browser = await chromium.launch({ headless: !process.env.HUB_HEADED, executablePath: chromeExecutable() });
});

after(async () => {
    for (const c of contexts) await c.close().catch(() => {});
    await browser?.close();
    try { await api('DELETE', `/orgs/${USER}/ds/${DS}`); } catch { /* best effort */ }
});

test('the Map tab at a root with no photos names the subfolder that has them, and Show opens it', async () => {
    const { page, errors } = await newPage();
    await page.goto(`${URL_}/r/${USER}/${DS}`);
    await appReady(page);
    await page.getByRole('tab', { name: 'Map' }).click();
    const chip = page.locator('[data-testid="geo-subfolder-chip"]');
    // The raster is at the root, so the root has something for the map: no chip
    assert.equal(await chip.count(), 0);

    // Without the raster the root has only the folder, whose photos the chip names
    await api('DELETE', `/orgs/${USER}/ds/${DS}/obj`, form({ path: path.basename(RASTER) }));
    await page.reload();
    await appReady(page);
    await page.getByRole('tab', { name: 'Map' }).click();
    await chip.waitFor({ timeout: 20000 });
    assert.match(await chip.innerText(), /Photos are in images(?!\/)/);

    await page.locator('[data-testid="geo-subfolder-show"]').click();
    await chip.waitFor({ state: 'detached', timeout: 20000 });
    assert.deepEqual(errors, []);
});

test('the first Save of a file map offers the stem of the file, selected', async () => {
    await api('POST', `/orgs/${USER}/ds/${DS}/obj`, form({ path: path.basename(RASTER), file: new Blob([fs.readFileSync(RASTER)]) }));
    const { page, errors } = await newPage();
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${b64(path.basename(RASTER))}/map`);
    await appReady(page);
    await page.waitForSelector('.map-container', { timeout: 30000 });
    await page.getByRole('button', { name: 'Save view', exact: true }).click();

    const input = page.locator('[role="dialog"] input[type=text]').first();
    await input.waitFor({ timeout: 10000 });
    const stem = path.basename(RASTER, path.extname(RASTER));
    assert.equal(await input.inputValue(), stem);
    assert.equal(await input.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), stem);
    assert.deepEqual(errors, []);
});

test('the Stockpile button is a heap, not the stack of layers', async () => {
    const { page, errors } = await newPage();
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${b64(path.basename(RASTER))}/map`);
    await appReady(page);
    await page.waitForSelector('.map-container', { timeout: 30000 });
    const stockpile = page.locator('[data-testid="stockpile-toolbar-btn"]');
    if (await stockpile.count()) assert.ok(await stockpile.locator('i.ddb-icon-stockpile').count());
    assert.equal(await page.locator('[data-testid="stockpile-toolbar-btn"] i.fa-layer-group').count(), 0);
    assert.deepEqual(errors, []);
});

test('a stockpile comparison with another elevation model is kept by Save and shown after a reload with no volume request', async () => {
    // The same model twice: two surveys of one site (the change is zero, what is checked is that it is kept)
    await upload('dem_a.tif', DEM);
    await upload('dem_b.tif', DEM);
    const { page, errors } = await newPage();
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${b64('dem_a.tif')}/map?add=${b64u('dem_b.tif')}`);
    await appReady(page);
    await page.waitForSelector('.ol-viewport canvas', { timeout: 30000 });
    await page.waitForTimeout(3000);
    await page.click('[data-testid="stockpile-toolbar-btn"]');
    await page.click('[data-testid="stockpile-draw-btn"]');
    for (const [x, y] of [[500, 450], [560, 450], [560, 510]]) { await page.mouse.click(x, y); await page.waitForTimeout(250); }
    await page.mouse.dblclick(500, 510);
    await page.waitForSelector('[data-testid="stockpile-result"]', { timeout: 60000 });
    // The double click that ends the outline may open the properties of the new pile: it is saved as it is
    const properties = page.locator('.p-dialog:has(#mp-name)');
    try { await properties.waitFor({ timeout: 2000 }); await properties.locator('button:has-text("Save")').click(); await properties.waitFor({ state: 'detached' }); } catch { /* not opened */ }

    await page.selectOption('[data-testid="stockpile-compare-select"]', { label: 'dem_b.tif' });
    await page.waitForSelector('[data-testid="stockpile-comparison-rows"]', { timeout: 90000 });
    assert.match(await page.locator('[data-testid="stockpile-comparison"]').innerText(), /dem_b\.tif/);

    // Close the panel so the rail shows the buttons of the measurements, then Save
    await page.locator('[data-testid="stockpile-panel"] button[aria-label*="lose"]').first().click();
    await page.click('button[title^="Save Measurements"]');
    await page.waitForSelector('.p-toast-message', { timeout: 15000 });

    const volumeRequests = [];
    page.on('request', r => { if (/\/stockpile\//.test(r.url())) volumeRequests.push(r.url()); });
    await page.reload();
    await appReady(page);
    await page.waitForSelector('.ol-viewport canvas', { timeout: 30000 });
    await page.waitForTimeout(3000);
    // The panel comes back open on a pile that was saved; when it does not, the pile is selected from the map
    if (!await page.locator('[data-testid="stockpile-panel"]').count()) await page.click('[data-testid="stockpile-toolbar-btn"]');
    if (!await page.locator('[data-testid="stockpile-result"]').count()) {
        await page.mouse.click(530, 480);
        await page.waitForSelector('[data-testid="stockpile-result"]', { timeout: 15000 });
    }
    await page.waitForSelector('[data-testid="stockpile-comparison-rows"]', { timeout: 15000 });
    assert.match(await page.locator('[data-testid="stockpile-comparison"]').innerText(), /dem_b\.tif/);
    assert.deepEqual(volumeRequests, []);
    assert.deepEqual(errors, []);
});

test('the timeline shows one raster at a time and moving its slider is not a change of the saved view', async () => {
    await upload('2026-01-10_a.tif', RASTER);
    await upload('2026-02-10_b.tif', RASTER);
    const { page, context, errors } = await newPage();
    const tilePaths = new Set();
    context.on('request', r => { if (/\/tiles/.test(r.url())) tilePaths.add(decodeURIComponent((r.url().match(/path=([^&]+)/) || [])[1] || '')); });
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${b64('2026-01-10_a.tif')}/map?add=${b64u('2026-02-10_b.tif')}`);
    await appReady(page);
    await page.waitForSelector('.ol-viewport canvas', { timeout: 30000 });
    const dirty = page.locator('.map-view-state:has-text("Unsaved changes")');
    const saveView = async () => {
        await page.getByRole('button', { name: 'Save view', exact: true }).click();
        const dialog = page.locator('[role="dialog"]');
        if (await dialog.count() || await dialog.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
            await dialog.locator('input[type=text]').first().fill('timeline view');
            await dialog.getByRole('button', { name: /^Save/ }).last().click();
            await dialog.waitFor({ state: 'detached', timeout: 15000 });
        }
        await page.waitForTimeout(1500);
    };
    await saveView();
    assert.equal(await dirty.count(), 0);
    // Turning the timeline on is a change; the first stop is the first date
    await page.click('[data-testid="timeline-toolbar-btn"]');
    await page.waitForSelector('[data-testid="timeline-bar"]');
    assert.equal(await dirty.count(), 1);
    await saveView();
    assert.equal(await dirty.count(), 0);
    assert.match(await page.locator('[data-testid="timeline-title"]').innerText(), /2026-01-10/);

    // Moving the slider changes the stop, not the view
    await page.locator('[data-testid="timeline-slider"]').focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => /2026-02-10/.test(document.querySelector('[data-testid="timeline-title"]')?.innerText || ''));
    await page.waitForTimeout(1000);
    assert.equal(await dirty.count(), 0);

    // The saved view opens again on that stop and draws that raster only
    tilePaths.clear();
    await page.reload();
    await appReady(page);
    await page.waitForSelector('[data-testid="timeline-bar"]', { timeout: 30000 });
    await page.waitForTimeout(5000);
    assert.match(await page.locator('[data-testid="timeline-title"]').innerText(), /2026-02-10/);
    assert.deepEqual([...tilePaths], ['2026-02-10_b.tif']);
    assert.deepEqual(errors, []);
});

test('Save map image downloads a PNG of twice the size of the map and leaves the map where it is', async () => {
    const { page, errors } = await newPage();
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${b64(path.basename(RASTER))}/map`);
    await appReady(page);
    await page.waitForSelector('.ol-viewport canvas', { timeout: 30000 });
    await page.waitForTimeout(4000);
    const size = await page.evaluate(() => { const r = document.querySelector('.ol-viewport').getBoundingClientRect(); return { width: r.width, height: r.height }; });
    const navigations = [];
    page.on('framenavigated', f => { if (f === page.mainFrame()) navigations.push(f.url()); });
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 40000 }), page.locator('[data-testid="save-map-image-toolbar-btn"]').click()]);
    assert.match(download.suggestedFilename(), /_\d{4}-\d{2}-\d{2}\.png$/);
    const png = fs.readFileSync(await download.path());
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    // The IHDR chunk: width and height, big-endian
    assert.ok(Math.abs(png.readUInt32BE(16) - 2 * size.width) <= 1, `width ${png.readUInt32BE(16)}`);
    assert.ok(Math.abs(png.readUInt32BE(20) - 2 * size.height) <= 1, `height ${png.readUInt32BE(20)}`);
    assert.deepEqual(navigations, []);
    assert.deepEqual(errors, []);
});
