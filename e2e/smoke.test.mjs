/**
 * Smoke suite: drives the real Hub in Chromium against a running Registry.
 * Not part of `npm test` (needs a server). Run before committing component changes:
 *
 *   HUB_URL=http://localhost:5100 npm run e2e
 *
 * Env: HUB_URL (default http://localhost:5100), HUB_USER/HUB_PASS (admin/password123),
 * HUB_TEST_DATA (/mnt/data/repos/test_data), HUB_HEADED=1 to watch, HUB_CHROME to use a given
 * Chromium binary (otherwise Playwright's own, else the newest one in ~/.cache/ms-playwright, or
 * %LOCALAPPDATA%\ms-playwright on Windows).
 * It creates a throw-away dataset in the user's organisation and deletes it at the end.
 * To test a local build: `npm run build`, copy build/* into <storage>/ClientApp, write a stamp into
 * <storage>/ClientApp/version.txt and restart the Registry. The Registry stamps the Hub it extracts
 * as `<version>+<build hash>` and extracts its embedded Hub again over a folder whose stamp has the
 * same version and another build (a plain `3.0.0` counts as another build) or no version.txt. So
 * write either a version higher than the one of the Registry's embedded Hub (say `99.0.0`), or the
 * exact stamp of that Hub (the Registry's ClientApp/build/version.txt); the package version alone
 * gets the hand-placed Hub replaced.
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
const DS = `smoke-${Date.now().toString(36)}`;
const FILES = {
    photo: path.join(DATA, 'images', 'DJI_0018.JPG'),
    raster: path.join(DATA, 'ortho', 'brighton-beach-cog.tif'),
    cloud: path.join(DATA, 'point-clouds', 'brighton-beach.laz'),
    dem: path.join(DATA, 'dem', 'test_dem.tiff'),
    markdown: path.join(DATA, 'README.md'),
    // Renamed, then deleted, by the dialog tests
    scratch: path.join(DATA, 'LICENSE.md'),
    archive: path.join(DATA, 'delta', 'first.zip')
};
const b64 = s => Buffer.from(s, 'utf8').toString('base64');

// Playwright ships no browser build for some distributions: fall back to one already downloaded
function chromeExecutable() {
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

let browser, page, token;
const pageErrors = [];
const vueWarnings = new Set();

async function api(method, endpoint, body) {
    const res = await fetch(`${URL_}${endpoint}`, { method, body, headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new Error(`${method} ${endpoint} -> ${res.status} ${await res.text()}`);
    return res.headers.get('content-type')?.includes('json') ? res.json() : res.text();
}

const form = obj => { const f = new FormData(); for (const [k, v] of Object.entries(obj)) f.append(k, v); return f; };
const appReady = () => page.waitForFunction(() => document.getElementById('main-loading')?.style.display === 'none', null, { timeout: 30000 });

before(async () => {
    token = (await api('POST', '/users/authenticate', form({ username: USER, password: PASS }))).token;
    await api('POST', `/orgs/${USER}/ds`, form({ slug: DS, name: DS }));
    for (const p of Object.values(FILES)) {
        await api('POST', `/orgs/${USER}/ds/${DS}/obj`, form({ path: path.basename(p), file: new Blob([fs.readFileSync(p)]) }));
    }
    await api('POST', `/orgs/${USER}/ds/${DS}/obj`, form({ path: 'sub' }));
    browser = await chromium.launch({ headless: !process.env.HUB_HEADED, executablePath: chromeExecutable() });
    page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.on('pageerror', e => pageErrors.push(e.message));
    // Development builds only: Vue reports misuse (unknown props, missing emits, …) as console warnings
    page.on('console', m => { if (m.text().startsWith('[Vue warn]')) vueWarnings.add(m.text().split('\n')[0]); });
});

after(async () => {
    await browser?.close();
    try { await api('DELETE', `/orgs/${USER}/ds/${DS}`); } catch { /* best effort */ }
});

test('anonymous admin page goes to Login and back after sign-in', async () => {
    await page.goto(`${URL_}/admin/users`);
    await appReady();
    await page.waitForSelector('input[type=password]', { timeout: 15000 });
    assert.equal(new URL(page.url()).searchParams.get('redirect'), '/admin/users');
    await page.fill('input[type=text], input[placeholder*="sername"]', USER);
    await page.fill('input[type=password]', PASS);
    await Promise.all([page.waitForURL(/\/admin\/users$/, { timeout: 30000 }), page.click('button:has-text("Login")')]);
    await page.evaluate(() => { localStorage.clear(); document.cookie = 'jwtToken=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/'; });
});

test('login lands on the organisations page', async () => {
    await page.goto(`${URL_}/login`);
    await appReady();
    await page.fill('input[type=text], input[placeholder*="sername"]', USER);
    await page.fill('input[type=password]', PASS);
    await Promise.all([page.waitForURL(/\/r(\/|$)/, { timeout: 30000 }), page.click('button:has-text("Login")')]);
});

test('dataset list shows the smoke dataset', async () => {
    await page.goto(`${URL_}/r/${USER}`);
    await page.waitForSelector(`text=${DS}`, { timeout: 15000 });
});

test('dataset list: delete asks first, Enter does not confirm, then removes the dataset', async () => {
    const victim = `${DS}-del`;
    await api('POST', `/orgs/${USER}/ds`, form({ slug: victim, name: victim }));
    await page.goto(`${URL_}/r/${USER}`);
    const row = page.locator('tr', { hasText: victim });
    await row.locator('button[aria-label="Delete dataset"]').click({ timeout: 15000 });
    await page.waitForSelector(`.p-dialog >> text=Delete dataset “${victim}”`, { timeout: 10000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.p-dialog', { state: 'detached', timeout: 10000 });
    // The focus starts on Cancel: Enter keeps the dataset
    await row.locator('button[aria-label="Delete dataset"]').click();
    await page.waitForSelector('.p-dialog [data-cancel]:focus', { timeout: 10000 });
    await page.keyboard.press('Enter');
    await page.waitForSelector('.p-dialog', { state: 'detached', timeout: 10000 });
    assert.equal(await row.count(), 1);
    await row.locator('button[aria-label="Delete dataset"]').click();
    await page.click('.p-dialog button[data-confirm]:has-text("Delete")');
    await page.waitForSelector(`tr:has-text("${victim}")`, { state: 'detached', timeout: 15000 });
});

test('organization list: Enter on the delete question keeps it; the typed slug and Delete remove it', async () => {
    const victim = `${DS}-org`;
    await api('POST', '/orgs', form({ slug: victim, name: victim }));
    await page.goto(`${URL_}/r`);
    const card = page.locator('.org-row', { hasText: victim });
    await card.locator('button[aria-label="Delete organization"]').click({ timeout: 15000 });
    await page.waitForSelector(`.p-dialog >> text=Delete organization “${victim}”`, { timeout: 10000 });
    // The slug input has the focus: Enter before typing it deletes nothing
    await page.waitForSelector('.p-dialog input:focus', { timeout: 10000 });
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.p-dialog button[data-confirm]').isDisabled(), true);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.p-dialog', { state: 'detached', timeout: 10000 });
    assert.equal(await card.count(), 1);
    await card.locator('button[aria-label="Delete organization"]').click();
    await page.fill('.p-dialog input', victim);
    await page.click('.p-dialog button[data-confirm]:has-text("Delete")');
    await page.waitForSelector(`.org-row:has-text("${victim}")`, { state: 'detached', timeout: 15000 });
});

test('dataset page lists the uploaded files', async () => {
    await page.goto(`${URL_}/r/${USER}/${DS}`);
    for (const p of Object.values(FILES)) await page.waitForSelector(`text=${path.basename(p)}`, { timeout: 20000 });
});

test('dragging a file onto a folder moves it', async () => {
    const name = path.basename(FILES.photo);
    await page.dragAndDrop(`#explorer >> text=${name}`, '#explorer >> text=sub');
    for (let i = 0; i < 40; i++) {
        const listed = await api('POST', `/orgs/${USER}/ds/${DS}/list`, form({ path: 'sub' })).catch(() => []);
        if (Array.isArray(listed) && listed.some(e => e.path === `sub/${name}`)) return;
        await page.waitForTimeout(250);
    }
    assert.fail(`${name} was not moved into sub/`);
});

test('the header downloads the selected file', async () => {
    const name = path.basename(FILES.raster);
    await page.click(`#explorer >> text=${name}`);
    // One file goes straight to the browser (a confirmation is asked only for a ZIP of several items or a large size)
    const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 30000 }),
        page.click('header button[title="Download"]') // with a selection the header action is "Download" ("Download entire dataset" with none)
    ]);
    assert.equal(download.suggestedFilename(), name);
    await download.cancel();
});

test('the header Settings button opens the dataset settings', async () => {
    await page.click('button[title="Settings"]');
    await page.waitForSelector('.p-dialog >> text=License', { timeout: 15000 });
    await page.keyboard.press('Escape');
});

test('dialogs: Escape closes, Enter confirms', async () => {
    await page.goto(`${URL_}/r/${USER}/${DS}`);
    await page.waitForSelector(`#explorer >> text=${path.basename(FILES.raster)}`, { timeout: 20000 });
    await page.click('[title="New folder"]');
    await page.waitForSelector('.p-dialog input', { timeout: 10000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.p-dialog', { state: 'detached', timeout: 10000 });
    await page.click('[title="New folder"]');
    await page.fill('.p-dialog input', 'smoke-folder');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.p-dialog', { state: 'detached', timeout: 10000 });
    await page.waitForSelector('#explorer >> text=smoke-folder', { timeout: 15000 });
});

test('dataset page: the file grid works from the keyboard', async () => {
    const tile = page.locator('#explorer [role="option"]', { hasText: 'smoke-folder' });
    // The list holds the focus and names its active tile: Home makes the first one (the folder) active and selected
    await page.locator('#explorer[data-file-list]').focus();
    await page.keyboard.press('Home');
    assert.equal(await tile.getAttribute('aria-selected'), 'true');
    await page.keyboard.press('Escape');
    assert.equal(await tile.getAttribute('aria-selected'), 'false');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#explorer-container [aria-current="location"]:has-text("smoke-folder")', { timeout: 10000 });
    await page.click('#explorer-container button[aria-label="Root folder"]');
    await page.waitForSelector('#explorer-container [aria-current="location"][aria-label="Root folder"]', { timeout: 10000 });
    await page.waitForSelector(`#explorer >> text=${path.basename(FILES.scratch)}`, { timeout: 10000 });
});

test('dataset page: rename and delete through the toolbar and the Delete key', async () => {
    await page.click(`#explorer >> text=${path.basename(FILES.scratch)}`);
    await page.click('[title="Rename"]');
    await page.waitForSelector('.p-dialog input', { timeout: 10000 });
    await page.fill('.p-dialog input', 'smoke-renamed');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#explorer >> text=smoke-renamed', { timeout: 15000 });
    await page.click('#explorer >> text=smoke-renamed');
    await page.keyboard.press('Delete');
    await page.waitForSelector('.p-dialog >> text=Delete file “smoke-renamed”', { timeout: 10000 });
    // The focus is on Cancel, so the delete is a click on Delete
    await page.click('.p-dialog button[data-confirm]:has-text("Delete")');
    await page.waitForSelector('#explorer >> text=smoke-renamed', { state: 'detached', timeout: 15000 });
});

test('dataset page: properties and share dialogs open and close', async () => {
    const name = path.basename(FILES.raster);
    await page.click(`#explorer >> text=${name}`, { button: 'right' });
    await page.click('.p-contextmenu >> text=Properties');
    await page.waitForSelector('.p-dialog', { timeout: 10000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.p-dialog', { state: 'detached', timeout: 10000 });
    await page.click('[title="Share/Embed"]');
    await page.waitForSelector('.p-dialog', { timeout: 10000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.p-dialog', { state: 'detached', timeout: 10000 });
});

test('dataset page: the extract dialog picks a destination folder', async () => {
    await page.click(`#explorer >> text=${path.basename(FILES.archive)}`, { button: 'right' });
    await page.hover('.p-contextmenu >> text=Tools');
    await page.click('.p-contextmenu >> text=Extract');
    await page.click('.p-dialog button[aria-label="Browse folders"]', { timeout: 10000 });
    await page.waitForSelector('.p-dialog >> text=Select Destination Folder', { timeout: 10000 });
    await page.click('.p-dialog:has-text("Select Destination Folder") button:has-text("Confirm")');
    await page.waitForSelector('.p-dialog >> text=Select Destination Folder', { state: 'detached', timeout: 10000 });
    // The extract dialog stays, and is the window Escape closes
    await page.waitForSelector('.p-dialog >> text=Extract Archive', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.p-dialog', { state: 'detached', timeout: 10000 });
});

test('map tab renders an OpenLayers map', async () => {
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${b64(path.basename(FILES.raster))}/map`);
    await page.waitForSelector('.ol-viewport canvas', { timeout: 30000 });
});

// Measure a line on the map currently open (the single-map route or the dataset Map tab)
async function measureLength() {
    await page.click('button[title^="Measure Length"]');
    const box = await page.locator('.ol-viewport').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.mouse.click(cx - 80, cy);
    await page.mouse.dblclick(cx + 80, cy);
    const text = await page.locator('.ol-label .ol-label-value').last().textContent({ timeout: 10000 });
    assert.match(text, /\d+(\.\d+)? (m|km)/);
    await page.keyboard.press('Escape');
}

test('single map: measure a length, list it and save it', async () => {
    await measureLength();
    await page.click('button[title^="Measurement List"]');
    await page.waitForSelector('.p-dialog >> text=Measurements', { timeout: 10000 });
    assert.equal(await page.locator('.p-dialog >> text=No measurements').count(), 0);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.p-dialog', { state: 'detached', timeout: 10000 });
    await page.click('button[title^="Save Measurements"]');
    await page.waitForSelector('.p-toast-message', { timeout: 15000 });
});

test('single map: plant health panel opens from the opacity control', async () => {
    // The opacity bar sits under the map attribution: dispatch the click on the button itself
    await page.locator('button[title="Plant Health"]').dispatchEvent('click');
    await page.waitForSelector('.plant-health-panel', { timeout: 15000 });
    await page.locator('button[title="Plant Health"]').dispatchEvent('click');
});

test('single map (DEM): raster analysis and stockpile panels open and close', async () => {
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${b64(path.basename(FILES.dem))}/map`);
    await page.waitForSelector('.ol-viewport canvas', { timeout: 30000 });
    await page.click('[data-testid="raster-analysis-toolbar-btn"]');
    await page.waitForSelector('.raster-panel', { timeout: 15000 });
    await page.click('[data-testid="stockpile-toolbar-btn"]');
    await page.waitForSelector('[data-testid="stockpile-panel"]', { timeout: 15000 });
    // One analysis panel at a time
    assert.equal(await page.locator('.raster-panel').count(), 0);
    // Contours: from the raster panel to its options dialog
    await page.click('[data-testid="raster-analysis-toolbar-btn"]');
    await page.waitForSelector('.raster-panel', { timeout: 15000 });
    await page.click('.raster-panel >> text=Contours');
    await page.waitForSelector('.p-dialog >> text=Contour', { timeout: 15000 });
    await page.keyboard.press('Escape');
    await page.click('[data-testid="stockpile-toolbar-btn"]');
    await page.waitForSelector('[data-testid="stockpile-panel"]', { timeout: 15000 });
    await page.click('[data-testid="stockpile-toolbar-btn"]');
    await page.waitForSelector('[data-testid="stockpile-panel"]', { state: 'detached', timeout: 15000 });
});

test('single map: settings dialog switches the basemap', async () => {
    await page.click('button[title^="Map Settings"]');
    await page.waitForSelector('text=Basemap', { timeout: 15000 });
    await page.keyboard.press('Escape');
});

test('dataset Map tab renders and measures', async () => {
    await page.goto(`${URL_}/r/${USER}/${DS}`);
    await page.waitForSelector(`#explorer >> text=${path.basename(FILES.raster)}`, { timeout: 20000 });
    await page.click('.tab-buttons-strip >> text=Map');
    await page.waitForSelector('.ol-viewport canvas', { timeout: 30000 });
    await measureLength();
});

test('dataset page: Plant Health from the context menu opens the Map tab with the panel', async () => {
    await page.click('text=Files');
    const name = path.basename(FILES.raster);
    await page.click(`#explorer >> text=${name}`, { button: 'right' });
    await page.click('.p-contextmenu >> text=Plant Health');
    await page.waitForSelector('.plant-health-panel', { timeout: 15000 });
    await page.click('.plant-health-panel button[title="Close"]');
    await page.waitForSelector('.plant-health-panel', { state: 'hidden', timeout: 10000 });
});

test('dataset Map tab: split compare and the display toggles', async () => {
    // Root holds the orthophoto, the DEM and the point cloud: three georasters
    const compare = 'button[aria-label="Compare georasters side by side"]';
    await page.waitForSelector(compare, { timeout: 15000 });
    await page.click(compare);
    await page.waitForSelector('.split-overlay', { timeout: 10000 });
    await page.click(compare);
    await page.waitForSelector('.split-overlay', { state: 'detached', timeout: 10000 });
    const flight = 'button[aria-label="Show drone flight path"]';
    const before = await page.locator(flight).getAttribute('aria-pressed');
    await page.click(flight);
    assert.notEqual(await page.locator(flight).getAttribute('aria-pressed'), before);
    await page.click(flight);
});

// The dataset page at its root: where the tests after the map viewer ones start
async function backToDataset() {
    await page.goto(`${URL_}/r/${USER}/${DS}`);
    await appReady();
}

test('map viewer: a file with another georaster added opens split, saved as a view listed under the tree', async () => {
    const [raster, dem] = [path.basename(FILES.raster), path.basename(FILES.dem)];
    try {
        // The map of the orthophoto with the DEM added (MapCore's Compare in Map, fileViewUrl's `add`)
        await page.goto(`${URL_}/r/${USER}/${DS}/view/${b64(raster)}/map?add=${Buffer.from(dem, 'utf8').toString('base64url')}`);
        await page.waitForSelector('.split-overlay', { timeout: 30000 });
        assert.deepEqual((await page.locator('.split-label-text').allInnerTexts()).sort(), [raster, dem].sort());
        // Both are layers of the view; the split toggle is on
        const split = page.locator('button[aria-label="Compare georasters side by side"]');
        assert.equal(await split.getAttribute('aria-pressed'), 'true');
        // The layer panel is the layers' list when the split is off (the split overlay names them while it is on)
        await split.click();
        const rows = page.locator('.raster-opacity-panel .raster-opacity-row');
        await rows.nth(1).waitFor({ timeout: 10000 });
        assert.equal(await rows.count(), 2);
        await split.click();
        await page.waitForSelector('.split-overlay', { timeout: 10000 });
        assert.equal(await split.getAttribute('aria-pressed'), 'true');
        // `add` is read once: the address names the file, not the view
        assert.equal(new URL(page.url()).searchParams.has('add'), false);
        await page.getByRole('button', { name: 'Save view', exact: true }).click();
        await page.fill('.p-dialog input', 'Smoke view');
        await Promise.all([page.waitForURL(/\/views\/[^/?#]+/, { timeout: 15000 }), page.click('.p-dialog button[data-confirm]')]);
        await page.goto(`${URL_}/r/${USER}/${DS}`);
        // The Views group starts closed
        await page.click('.saved-views button.group');
        await page.waitForSelector('.saved-views >> text=Smoke view', { timeout: 20000 });
    } finally {
        await backToDataset();
    }
});

test('dataset Map tab: with one georaster, Compare opens its map with the picker', async () => {
    const dem = path.basename(FILES.dem);
    await api('POST', `/orgs/${USER}/ds/${DS}/obj`, form({ path: `single/${dem}`, file: new Blob([fs.readFileSync(FILES.dem)]) }));
    let tab;
    try {
        await page.goto(`${URL_}/r/${USER}/${DS}`);
        await page.click('text=Files');
        await page.dblclick('#explorer >> text=single');
        await page.waitForSelector(`#explorer >> text=${dem}`, { timeout: 20000 });
        await page.click('text=Map');
        const compare = page.locator('button[aria-label="Compare to another georaster"]');
        await compare.waitFor({ timeout: 60000 });
        // The viewer takes `pick` off the address once read: the link is checked as it is opened
        await page.evaluate(() => {
            const open = window.open;
            window.__opened = [];
            window.open = (url, ...rest) => { window.__opened.push(String(url)); return open.call(window, url, ...rest); };
        });
        [tab] = await Promise.all([page.context().waitForEvent('page'), compare.click()]);
        assert.deepEqual(await page.evaluate(() => window.__opened), [`/r/${USER}/${DS}/view/${encodeURIComponent(b64(`single/${dem}`))}/map?pick=1`]);
        await tab.waitForLoadState();
        await tab.waitForSelector('.p-dialog >> text=Add layer', { timeout: 30000 });
        assert.match(new URL(tab.url()).pathname, /\/view\/[^/]+\/map$/);
        assert.equal(new URL(tab.url()).searchParams.has('pick'), false);
        // In the map viewer, with its one raster, Add layer of the layer panel asks for another
        await tab.keyboard.press('Escape');
        await tab.waitForSelector('.p-dialog', { state: 'detached', timeout: 10000 });
        await tab.click('button.add-btn');
        await tab.waitForSelector('.p-dialog >> text=Add layer', { timeout: 10000 });
    } finally {
        await tab?.close();
        await backToDataset();
    }
});

test('dataset Map tab: clicking a photo opens its popup', async () => {
    const name = path.basename(FILES.photo);
    // sub/ holds only the photo: the map fits it at the centre
    await page.click('text=Files');
    await page.dblclick('#explorer >> text=sub');
    await page.waitForSelector(`#explorer >> text=${name}`, { timeout: 20000 });
    await page.click('text=Map');
    await page.waitForTimeout(1500);
    const box = await page.locator('.ol-viewport').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForSelector(`.image-popup >> text=${name}`, { timeout: 10000 });
    // No georaster here: no compare button
    assert.equal(await page.locator('button[aria-label="Compare georasters side by side"]').count(), 0);
    // Dragging the header moves the popup by the same distance
    const header = page.locator('.image-popup-header');
    await page.waitForSelector('.image-popup-img', { state: 'visible', timeout: 10000 });
    await page.waitForTimeout(500); // the pan that brings the grown popup into view
    const before = await page.locator('.image-popup').boundingBox();
    const grip = await header.boundingBox();
    assert.ok(grip.y >= box.y, `the header (top ${grip.y}) is inside the map (top ${box.y}), not under the tabs`);
    await page.mouse.move(grip.x + 20, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x - 40, grip.y + grip.height / 2 + 30, { steps: 5 });
    await page.mouse.up();
    const after = await page.locator('.image-popup').boundingBox();
    assert.ok(Math.abs(after.x - before.x + 60) <= 1 && Math.abs(after.y - before.y - 30) <= 1,
        `popup moved from ${before.x},${before.y} to ${after.x},${after.y}`);
    await page.locator('.image-popup button[aria-label="Close"]').click();
    await page.waitForSelector('.image-popup', { state: 'hidden', timeout: 10000 });
});

test('dataset page: a photo opens in the lightbox', async () => {
    // Still in sub/ (previous test)
    await page.click('text=Files');
    await page.dblclick(`#explorer >> text=${path.basename(FILES.photo)}`);
    await page.waitForSelector('.photo-lightbox-overlay', { timeout: 15000 });
    assert.match(await page.locator('.photo-lightbox-name').textContent(), /DJI_0018/);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.photo-lightbox-overlay', { state: 'detached', timeout: 10000 });
});

test('point cloud viewer renders a canvas', async () => {
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${b64(path.basename(FILES.cloud))}/pointcloud`);
    await page.waitForSelector('canvas', { timeout: 60000 });
});

// Units are an account preference: each choice is saved before the page is left, or the
// reload reads the old one, and feet would stay for the measurements of the next run
async function chooseUnits(value) {
    const saved = page.waitForResponse(r => r.url().endsWith('/users/preferences') && r.request().method() === 'PATCH'
        && r.ok() && (r.request().postData() ?? '').includes(value), { timeout: 15000 });
    await page.selectOption('#potree-unit-select', value);
    await saved;
}

test('point cloud viewer keeps the chosen units', async () => {
    await page.waitForSelector('#potree-unit-select', { timeout: 60000 });
    await chooseUnits('imperial');
    await page.reload();
    await page.waitForSelector('#potree-unit-select', { timeout: 60000 });
    assert.equal(await page.inputValue('#potree-unit-select'), 'imperial');
    await chooseUnits('metric');
});

test('markdown viewer renders and offers editing to a writer', async () => {
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${b64(path.basename(FILES.markdown))}/markdown`);
    await page.waitForSelector('.markdown .md-content h1, .markdown .md-content p', { timeout: 20000 });
    await page.waitForSelector('button[aria-label="Edit"]', { timeout: 5000 });
});

test('a viewer refuses a file of another type', async () => {
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${b64(path.basename(FILES.raster))}/markdown`);
    await page.waitForSelector('text=cannot be opened as markdown', { timeout: 20000 });
});

test('admin pages render for an admin', async () => {
    await page.goto(`${URL_}/admin/users`);
    await page.waitForSelector(`text=${USER}`, { timeout: 15000 });
});

test('admin users: Disable asks, tags the user and refuses their sign-in; Enable gives it back', async () => {
    // User names are lowercase letters and digits
    const victim = `smoke${Date.now().toString(36)}`;
    const password = 'a-long-passw0rd';
    const signIn = () => fetch(`${URL_}/users/authenticate`, { method: 'POST', body: form({ username: victim, password }) });
    const res = await fetch(`${URL_}/users`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName: victim, password, email: '', roles: [] })
    });
    assert.ok(res.ok, `POST /users -> ${res.status}`);
    try {
        await page.goto(`${URL_}/admin/users`);
        await page.fill('input[aria-label="Search users"]', victim, { timeout: 15000 });
        const row = page.locator('tr', { hasText: victim });
        const tag = row.locator('.user-name', { hasText: 'Disabled' });
        await row.locator('button[aria-label="Disable User"]').click({ timeout: 15000 });
        await page.waitForSelector(`.p-dialog >> text=Disable user “${victim}”`, { timeout: 10000 });
        await page.click('.p-dialog button[data-confirm]:has-text("Disable")');
        await tag.waitFor({ timeout: 15000 });
        assert.equal((await signIn()).ok, false);

        await row.locator('button[aria-label="Enable User"]').click();
        await tag.waitFor({ state: 'detached', timeout: 15000 });
        assert.equal((await signIn()).ok, true);
    } finally {
        try { await api('DELETE', `/users/${victim}`); } catch { /* best effort */ }
    }
});

test('organizations: a new member sees the organization at once; a non-member sees a Public one, read-only', async () => {
    const other = `smoke${Date.now().toString(36)}m`;
    const password = 'a-long-passw0rd';
    const team = `${DS}-team`;
    const open = `${DS}-open`;
    const res = await fetch(`${URL_}/users`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ userName: other, password, email: '', roles: [] })
    });
    assert.ok(res.ok, `POST /users -> ${res.status}`);
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    try {
        await api('POST', '/orgs', form({ slug: team, name: team, isPublic: false }));
        await api('POST', '/orgs', form({ slug: open, name: open, isPublic: true }));
        const added = await fetch(`${URL_}/orgs/${team}/members`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ userName: other, permissions: 1 })
        });
        assert.ok(added.ok, `POST /orgs/${team}/members -> ${added.status}`);

        const userPage = await context.newPage();
        userPage.on('pageerror', e => pageErrors.push(e.message));
        await userPage.goto(`${URL_}/login`);
        await userPage.waitForFunction(() => document.getElementById('main-loading')?.style.display === 'none', null, { timeout: 30000 });
        await userPage.fill('input[type=text], input[placeholder*="sername"]', other);
        await userPage.fill('input[type=password]', password);
        await Promise.all([userPage.waitForURL(/\/r(\/|$)/, { timeout: 30000 }), userPage.click('button:has-text("Login")')]);
        await userPage.goto(`${URL_}/r`);

        // The default list (the switch off) holds the member organization on the first visit, and not the Public one
        const teamCard = userPage.locator('.org-row', { hasText: team });
        const openCard = userPage.locator('.org-row', { hasText: open });
        await teamCard.waitFor({ timeout: 15000 });
        assert.equal(await userPage.locator('#organizations-show-all').isChecked(), false);
        assert.equal(await openCard.count(), 0);
        // Show public adds the Public ones
        await userPage.locator('#organizations-show-all').check();
        await openCard.waitFor({ timeout: 15000 });
        assert.equal(await teamCard.count(), 1);
        // Read-only: no edit, delete or members action on the Public organization
        assert.equal(await openCard.locator('.org-row-actions button').count(), 0);

        // The Public organization opens for the non-member (GET /orgs/{org} answers, read-only)
        await openCard.locator('a.org-name').click();
        await userPage.waitForURL(new RegExp(`/r/${open}$`), { timeout: 15000 });
        await userPage.waitForSelector(`text=${open}`, { timeout: 15000 });
    } finally {
        await context.close();
        for (const slug of [team, open]) {
            try { await api('DELETE', `/orgs/${slug}`); } catch { /* best effort */ }
        }
        try { await api('DELETE', `/users/${other}`); } catch { /* best effort */ }
    }
});

test('a session the server rejects goes to Login', async () => {
    await page.goto(`${URL_}/r/${USER}`);
    await page.waitForSelector(`text=${DS}`, { timeout: 15000 });
    // The token is still "valid" locally (not expired) but the server no longer accepts it
    await page.evaluate(origin => localStorage.setItem(`${origin}_jwt_token`, 'revoked'), URL_);
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push('/r'));
    await page.waitForSelector('input[type=password]', { timeout: 15000 });
});

test('no uncaught page errors', () => {
    assert.deepEqual(pageErrors, []);
});

test('no Vue warnings (development build)', () => {
    assert.deepEqual([...vueWarnings], []);
});
