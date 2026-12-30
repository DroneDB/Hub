/**
 * Folder addresses of the dataset page, end to end: the address names the folder on show, a reload and a link
 * to a folder show it, Back and Forward move between the folders that were opened, a viewer, a report and a saved
 * view go back to the folder they were opened from. Drives the real Hub in Chromium against a running Registry. Not
 * part of `npm test` (needs a server); same environment and conventions as smoke.test.mjs:
 *
 *   HUB_URL=http://localhost:5100 node --test e2e/folder-addresses.test.mjs
 *
 * It creates (then deletes) two throw-away datasets in HUB_USER's organisation (one private), with small text files
 * in nested folders whose names need encoding in an address.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { URL_, USER, PASS, HEADLESS, b64, form, chromeExecutable, createRegistryApi, appReady, signIn } from './support/hub.mjs';

const SUFFIX = Date.now().toString(36);
const DS = `folders-${SUFFIX}`;
const PRIVATE_DS = `folders-private-${SUFFIX}`;
const RENAME_DS = `folders-rename-${SUFFIX}`;

// The folders: nested ones, and names that an address must encode or that are words of the routes
const FILES = [
    'root.md',
    'survey/readme.md',
    'survey/2024/notes.md',
    'survey/2024/images/shot-1.md',
    'survey/2024/images/shot-2.md',
    'survey/2024/zones.geojson',
    'a#b/c?d/inner.md',
    'a+b/plus.md',
    '100%/percent.md',
    'già/accent.md',
    'files/inside.md',
    'reports/inside.md'
];
const REPORT_UID = 'r_e2efold1';
const VIEW_UID = 'v_e2efold1';

const registry = createRegistryApi();
let browser, signedIn;
const contexts = [];

const setVisibility = (ds, visibility) => registry.call('PUT', `/orgs/${USER}/ds/${ds}`, form({ visibility }));
const addMeta = (ds, key, data) => registry.call('POST', `/orgs/${USER}/ds/${ds}/meta/add`, form({ key, data: JSON.stringify(data), path: '' }));

const zones = () => JSON.stringify({
    type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:4326' } },
    metadata: { version: '3.0', application: 'DroneDB Registry', lastRef: 1 },
    features: [{ type: 'Feature', id: 'one', geometry: { type: 'Point', coordinates: [-91.99, 46.84] }, properties: { id: 'one', ref: '1', measurementType: 'point', name: 'Marker', createdAt: '2026-11-01T10:00:00.000Z' } }]
});
const savedView = () => ({
    uid: VIEW_UID, name: 'Zones view', v: 1, base: { path: 'survey/2024/zones.geojson', hash: '' }, layers: [], split: { enabled: false, positions: [] },
    view: { center: [-10240000, 5900000], zoom: 12, rotation: 0 }, display: { basemap: null }, analysis: { target: null },
    createdBy: USER, createdAt: '2026-11-01T10:00:00Z', updatedBy: USER, updatedAt: '2026-11-01T10:00:00Z'
});
const report = () => ({
    uid: REPORT_UID, version: 1, name: 'Folder report', templateId: 'standard', title: 'Folder report', subtitle: '', preparedBy: 'E2E', preparedFor: '', notes: '',
    sources: [{ file: 'survey/2024/zones.geojson', label: 'A' }],
    filter: { groups: [], categories: [], severities: [], statuses: [], kinds: [], owners: [] }, cover: { viewId: VIEW_UID },
    sections: ['cover', 'summary', 'overview', 'tables', 'items', 'notes'].map(kind => ({ kind, enabled: true })), units: null,
    createdBy: USER, createdAt: '2026-11-01T10:00:00Z', modifiedAt: '2026-11-01T10:00:00Z'
});

async function createDataset(slug, { withMeta = false } = {}) {
    await registry.call('POST', `/orgs/${USER}/ds`, form({ slug, name: slug }));
    for (const file of FILES) await registry.upload(slug, file, file.endsWith('.geojson') ? zones() : `# ${file}\n`);
    if (withMeta) {
        await addMeta(slug, 'views', savedView());
        await addMeta(slug, 'reports', report());
    }
}

before(async () => {
    await registry.signIn();
    await registry.resetPreferences();
    await createDataset(DS, { withMeta: true });
    await createDataset(PRIVATE_DS);
    await createDataset(RENAME_DS);
    browser = await chromium.launch({ headless: HEADLESS, executablePath: chromeExecutable() });
    // One sign-in for the suite: each test starts from the saved session (or from none)
    const context = await browser.newContext();
    await signIn(await context.newPage());
    signedIn = await context.storageState();
    await context.close();
});

after(async () => {
    for (const c of contexts) await c.close().catch(() => {});
    await browser?.close();
    for (const slug of [DS, PRIVATE_DS, RENAME_DS, `${RENAME_DS}-new`]) {
        try { await registry.call('DELETE', `/orgs/${USER}/ds/${slug}`); } catch { /* best effort */ }
    }
});

// ---- Helpers --------------------------------------------------------------------------------------------------------

/** The address of a folder, as the Hub builds it: each segment encoded on its own. */
const folderPath = (ds, ...segments) => `/r/${USER}/${ds}${segments.length ? `/files/${segments.map(encodeURIComponent).join('/')}` : ''}`;
const rootPath = ds => folderPath(ds);

/**
 * A page in a new browser context, signed in unless `anonymous`. It records, from before the Hub starts, every call of
 * history.pushState / replaceState (`window.__history`) and every moment the list shows an item that only the root has
 * (`window.__rootFlash`): a folder address must never show the root while it loads.
 */
async function newPage({ anonymous = false, viewport = { width: 1400, height: 900 }, rootOnly = [] } = {}) {
    const context = await browser.newContext({ viewport, storageState: anonymous ? undefined : signedIn });
    contexts.push(context);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: URL_ }).catch(() => {});
    await context.addInitScript(rootNames => {
        window.__history = [];
        for (const method of ['pushState', 'replaceState']) {
            const original = history[method];
            history[method] = function (state, title, url) {
                window.__history.push({ method, url: url == null ? null : String(url) });
                return original.apply(this, arguments);
            };
        }
        window.__rootFlash = [];
        const watch = () => {
            const names = [...document.querySelectorAll('#explorer .thumbnail, #table-view tbody tr')].map(e => e.innerText.trim().split('\n')[0]);
            const seen = names.filter(n => rootNames.includes(n));
            if (seen.length) window.__rootFlash.push(seen);
        };
        document.addEventListener('DOMContentLoaded', () => new MutationObserver(watch).observe(document.documentElement, { childList: true, subtree: true }));
    }, rootOnly);
    const page = await context.newPage();
    page.errors = [];
    page.on('pageerror', e => page.errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
    return page;
}

const addressOf = page => page.evaluate(() => location.pathname + location.search + location.hash);
const historyLength = page => page.evaluate(() => history.length);
const crumbsOf = page => page.evaluate(() =>
    [...document.querySelectorAll('.explorer-location .path-breadcrumb .bc-link, .explorer-location .path-breadcrumb .bc-active')]
        .map(e => e.textContent.trim()).filter(Boolean));
const listedNames = page => page.evaluate(() =>
    [...document.querySelectorAll('#explorer .thumbnail')].map(e => e.innerText.trim().split('\n')[0]));
const selectedNames = page => page.evaluate(() =>
    [...document.querySelectorAll('#explorer .thumbnail.selected')].map(e => e.innerText.trim().split('\n')[0]));

/** Waits until the list shows the folder with these segments (breadcrumb) and has its items. */
async function waitForFolder(page, ...segments) {
    await page.waitForFunction(wanted => {
        const crumbs = [...document.querySelectorAll('.explorer-location .path-breadcrumb .bc-link, .explorer-location .path-breadcrumb .bc-active')]
            .map(e => e.textContent.trim()).filter(Boolean);
        return JSON.stringify(crumbs) === JSON.stringify(wanted) && document.querySelectorAll('#explorer .thumbnail').length > 0
            && !document.querySelector('#explorer .loading-spinner, #explorer .p-progressspinner');
    }, segments, { timeout: 20000 });
}

/** Opens the address and waits for the Hub to start (and, for a folder, for the folder to show). */
async function openAddress(page, address, ...segments) {
    await page.goto(`${URL_}${address}`);
    await appReady(page);
    await waitForFolder(page, ...segments);
}

/** The explorer in the grid view (the tests read the thumbnails). */
async function gridView(page) {
    const grid = page.locator('.hub-toolbar button[aria-label="Grid"]');
    await grid.waitFor({ state: 'visible', timeout: 15000 });
    if (await grid.getAttribute('aria-pressed') !== 'true') await grid.click();
}

const thumb = (page, name) => page.locator('#explorer .thumbnail').filter({ has: page.locator(`:text-is("${name}")`) }).first();
const treeItem = (page, name) => page.locator('.sidebar .tree-view [role="treeitem"]').filter({ has: page.locator(`.text:text-is("${name}")`) });

/** Opens a folder of the list with a double click and waits for it. */
async function openFolderByList(page, name, ...segments) {
    await thumb(page, name).dblclick();
    await waitForFolder(page, ...segments);
}

/** Moves in the history of the tab and waits for the address to settle at `address`. */
async function move(page, how, address) {
    await page.evaluate(h => history[h](), how);
    await page.waitForFunction(a => location.pathname + location.search + location.hash === a, address, { timeout: 15000 });
}

const noticeOf = page => page.locator('.p-toast-message', { hasText: 'Folder not found' });
async function waitSettled(page) { await page.waitForTimeout(800); }

// ---- Opening a folder address ---------------------------------------------------------------------------------------

test('a folder address opened in a new browser session shows that folder and its path, and the address stays', async () => {
    const page = await newPage({ rootOnly: ['survey', 'files', 'reports', 'root.md'] });
    // The address names a folder two levels down: while it loads, the list must not show the items of the root
    const address = folderPath(DS, 'survey', '2024', 'images');
    await openAddress(page, address, 'survey', '2024', 'images');
    await waitSettled(page);
    assert.equal(await addressOf(page), address);
    assert.deepEqual(await crumbsOf(page), ['survey', '2024', 'images']);
    assert.deepEqual((await listedNames(page)).sort(), ['shot-1.md', 'shot-2.md']);
    assert.equal(await treeItem(page, 'images').getAttribute('aria-selected'), 'true');
    assert.deepEqual(await page.evaluate(() => window.__rootFlash), [], 'the list never showed an item of the root');
    // The page never wrote another address while it loaded
    const written = await page.evaluate(() => window.__history.map(h => h.url).filter(Boolean));
    assert.ok(written.every(u => new URL(u, URL_).pathname === address), `addresses written: ${written.join(', ')}`);
    assert.deepEqual(page.errors, []);
});

test('the root address shows the root folder and stays', async () => {
    const page = await newPage({ rootOnly: ['survey', 'files', 'reports', 'root.md'] });
    await openAddress(page, rootPath(DS));
    assert.equal(await addressOf(page), rootPath(DS));
    assert.ok((await listedNames(page)).includes('survey'));
    // The recorder of the first test sees the root when it is on show: it is not blind
    assert.ok((await page.evaluate(() => window.__rootFlash)).length > 0);
});

test('folders with names that need encoding, or that are words of the routes, open from their address', async () => {
    const page = await newPage();
    const cases = [
        [['a#b', 'c?d'], 'inner.md'],
        [['a+b'], 'plus.md'],
        [['100%'], 'percent.md'],
        [['già'], 'accent.md'],
        [['files'], 'inside.md'],
        [['reports'], 'inside.md']
    ];
    for (const [segments, file] of cases) {
        const address = folderPath(DS, ...segments);
        await openAddress(page, address, ...segments);
        assert.equal(await addressOf(page), address, `address of ${segments.join('/')}`);
        assert.deepEqual(await listedNames(page), [file], `items of ${segments.join('/')}`);
    }
});

test('an address that is not the canonical one of its folder is replaced, and Back leaves the page', async () => {
    const page = await newPage();
    const images = folderPath(DS, 'survey', '2024', 'images');
    const cases = [
        [`${images}/`, images, ['survey', '2024', 'images']],
        [`/r/${USER}/${DS}/files//survey//2024/images`, images, ['survey', '2024', 'images']],
        [`/r/${USER}/${DS}/files/a%2Bb`, folderPath(DS, 'a+b'), ['a+b']],
        [`/r/${USER}/${DS}/files`, rootPath(DS), []]
    ];
    for (const [typed, canonical, crumbs] of cases) {
        await page.goto('about:blank');
        await page.goto(`${URL_}${typed}`);
        await appReady(page);
        await waitForFolder(page, ...crumbs);
        await page.waitForFunction(a => location.pathname === a, canonical, { timeout: 10000 });
        assert.equal(await addressOf(page), canonical, `${typed} becomes canonical`);
        await page.goBack();
        await page.waitForURL('about:blank', { timeout: 10000 });
    }
});

test('a folder address keeps its query: the Tasks tab opens on the folder', async () => {
    const page = await newPage();
    const address = `${folderPath(DS, 'survey', '2024')}?tab=tasks`;
    await page.goto(`${URL_}${address}`);
    await appReady(page);
    await page.waitForFunction(() => /tasks/i.test(document.querySelector('[role=tab][aria-selected=true]')?.textContent || ''), null, { timeout: 15000 });
    await waitSettled(page);
    assert.equal(await addressOf(page), address);
    // The folder is the one on show once the Files tab opens
    await page.getByRole('tab', { name: 'Files' }).click();
    await waitForFolder(page, 'survey', '2024');
    assert.equal(new URL(page.url()).pathname, folderPath(DS, 'survey', '2024'));
});

// ---- History --------------------------------------------------------------------------------------------------------

test('each opened folder is one history entry, a file or Refresh adds none, and Back and Forward show each folder', async () => {
    const page = await newPage();
    await openAddress(page, rootPath(DS));
    await gridView(page);
    const start = await historyLength(page);

    await openFolderByList(page, 'survey', 'survey');
    await openFolderByList(page, '2024', 'survey', '2024');
    await openFolderByList(page, 'images', 'survey', '2024', 'images');
    assert.equal(await historyLength(page), start + 3, 'three folders, three entries');
    assert.equal(await addressOf(page), folderPath(DS, 'survey', '2024', 'images'));

    // A file selected in the tree and Refresh add nothing
    await treeItem(page, 'shot-1.md').click();
    await page.waitForTimeout(500);
    const refresh = page.locator('.explorer-location [data-tool="refresh"], .explorer-location button[aria-label="Refresh"]').first();
    await refresh.click();
    await waitForFolder(page, 'survey', '2024', 'images');
    await waitSettled(page);
    assert.equal(await historyLength(page), start + 3, 'a file and Refresh added no entry');
    assert.equal(await addressOf(page), folderPath(DS, 'survey', '2024', 'images'), 'Refresh kept the address');

    // Back twice, Forward once
    await move(page, 'back', folderPath(DS, 'survey', '2024'));
    await waitForFolder(page, 'survey', '2024');
    await move(page, 'back', folderPath(DS, 'survey'));
    await waitForFolder(page, 'survey');
    await move(page, 'forward', folderPath(DS, 'survey', '2024'));
    await waitForFolder(page, 'survey', '2024');
    assert.equal(await historyLength(page), start + 3, 'Back and Forward added no entry');
    assert.deepEqual(page.errors, []);
});

test('a search keeps the address, clearing it returns to the folder, and Back during a search clears it', async () => {
    const page = await newPage();
    await openAddress(page, rootPath(DS));
    await gridView(page);
    await openFolderByList(page, 'survey', 'survey');
    await openFolderByList(page, '2024', 'survey', '2024');
    const address = folderPath(DS, 'survey', '2024');
    const length = await historyLength(page);

    const search = page.locator('#search-box input');
    await search.fill('shot');
    await search.press('Enter');
    await page.locator('.search-summary').waitFor({ timeout: 15000 });
    assert.equal(await addressOf(page), address, 'the search did not change the address');
    assert.equal(await historyLength(page), length, 'the search added no entry');

    // Clearing the search shows the folder of the address again
    await search.fill('');
    await page.locator('.search-summary').waitFor({ state: 'detached', timeout: 15000 });
    await waitForFolder(page, 'survey', '2024');
    assert.equal(await addressOf(page), address);
    assert.equal(await historyLength(page), length);

    // Back during a search: the search is cleared and the folder before shows, with no notice
    await search.fill('shot');
    await search.press('Enter');
    await page.locator('.search-summary').waitFor({ timeout: 15000 });
    await move(page, 'back', folderPath(DS, 'survey'));
    await page.locator('.search-summary').waitFor({ state: 'detached', timeout: 15000 });
    await waitForFolder(page, 'survey');
    assert.equal(await noticeOf(page).count(), 0);
    assert.equal(await search.inputValue(), '');
});

// ---- Folders and files that are not there ---------------------------------------------------------------------------

test('a folder that is not in the dataset shows the nearest folder with a notice, and Back does not return to it', async () => {
    const page = await newPage();
    await page.goto('about:blank');
    await page.goto(`${URL_}/r/${USER}/${DS}/files/survey/old/x`);
    await appReady(page);
    await waitForFolder(page, 'survey');
    await noticeOf(page).waitFor({ timeout: 10000 });
    assert.match(await page.locator('.p-toast-message').innerText(), /"survey\/old\/x" is not in this dataset\./);
    assert.equal(await addressOf(page), folderPath(DS, 'survey'));
    await page.goBack();
    await page.waitForURL('about:blank', { timeout: 10000 });
});

test('an address that ends in a file shows its folder with the file selected and in view, and no notice', async () => {
    const page = await newPage();
    await openAddress(page, `${folderPath(DS, 'survey', '2024', 'images')}/shot-2.md`, 'survey', '2024', 'images');
    await waitSettled(page);
    assert.equal(await addressOf(page), folderPath(DS, 'survey', '2024', 'images'));
    assert.deepEqual((await listedNames(page)).sort(), ['shot-1.md', 'shot-2.md'], 'the full content of the folder');
    assert.deepEqual(await selectedNames(page), ['shot-2.md']);
    assert.equal(await noticeOf(page).count(), 0);
    assert.ok(await thumb(page, 'shot-2.md').isVisible());

    // A path that goes on after the file is a folder that is not there
    await openAddress(page, `${folderPath(DS, 'survey', '2024', 'images')}/shot-2.md/x`, 'survey', '2024', 'images');
    await noticeOf(page).waitFor({ timeout: 10000 });
    assert.deepEqual(await selectedNames(page), []);
});

test('an address with a segment that goes up the tree shows the root with the notice, and no request carries it', async () => {
    const page = await newPage();
    const requests = [];
    page.on('request', r => requests.push(r.url() + (r.postData() || '')));
    await page.goto(`${URL_}/r/${USER}/${DS}/files/survey%2F..%2F..`);
    await appReady(page);
    await noticeOf(page).waitFor({ timeout: 15000 });
    await waitForFolder(page);
    assert.equal(await addressOf(page), rootPath(DS));
    assert.deepEqual(requests.filter(r => /\.\./.test(r) && /\/orgs\//.test(r)), []);
});

// ---- Viewers --------------------------------------------------------------------------------------------------------

test('the back arrow of a viewer goes to the folder of the file, with the file selected and no file in the address', async () => {
    const page = await newPage();
    const file = 'survey/2024/images/shot-1.md';
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${encodeURIComponent(b64(file))}/markdown`);
    await appReady(page);
    const back = page.locator('.viewer-bar a.viewer-back, a.viewer-back').first();
    await back.waitFor({ timeout: 20000 });
    assert.equal(await back.getAttribute('href'), folderPath(DS, 'survey', '2024', 'images'));
    await back.click();
    await waitForFolder(page, 'survey', '2024', 'images');
    await page.waitForFunction(() => document.querySelectorAll('#explorer .thumbnail.selected').length === 1, null, { timeout: 10000 });
    assert.deepEqual(await selectedNames(page), ['shot-1.md']);
    assert.equal(await addressOf(page), folderPath(DS, 'survey', '2024', 'images'));
    assert.equal(await page.evaluate(() => location.search + location.hash), '');
    assert.deepEqual(page.errors, []);
});

test('the back arrow of the viewer of a file at the root goes to the root address', async () => {
    const page = await newPage();
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${encodeURIComponent(b64('root.md'))}/markdown`);
    await appReady(page);
    const back = page.locator('a.viewer-back').first();
    await back.waitFor({ timeout: 20000 });
    assert.equal(await back.getAttribute('href'), rootPath(DS));
    await back.click();
    await waitForFolder(page);
    await page.waitForFunction(() => document.querySelectorAll('#explorer .thumbnail.selected').length === 1, null, { timeout: 10000 });
    assert.deepEqual(await selectedNames(page), ['root.md']);
    assert.equal(await addressOf(page), rootPath(DS));
});

test('a viewer opened from the list in a new tab goes back to the folder it was opened from', async () => {
    const page = await newPage();
    await openAddress(page, folderPath(DS, 'survey', '2024', 'images'), 'survey', '2024', 'images');
    await gridView(page);
    const [viewer] = await Promise.all([
        page.context().waitForEvent('page', { timeout: 15000 }),
        thumb(page, 'shot-2.md').dblclick()
    ]);
    await viewer.waitForLoadState();
    const back = viewer.locator('a.viewer-back').first();
    await back.waitFor({ timeout: 20000 });
    assert.equal(await back.getAttribute('href'), folderPath(DS, 'survey', '2024', 'images'));
});

test('the reveal is applied once: not again after Back, nor after a reload', async () => {
    const page = await newPage();
    await page.goto(`${URL_}/r/${USER}/${DS}/view/${encodeURIComponent(b64('survey/2024/images/shot-1.md'))}/markdown`);
    await appReady(page);
    await page.locator('a.viewer-back').first().click();
    await waitForFolder(page, 'survey', '2024', 'images');
    await page.waitForFunction(() => document.querySelectorAll('#explorer .thumbnail.selected').length === 1, null, { timeout: 10000 });
    assert.equal(await page.evaluate(() => history.state?.reveal ?? null), null, 'the reveal key is removed once applied');

    // Back to another folder and forward again: nothing is selected
    await page.locator('.explorer-location .bc-link').first().click();
    await waitForFolder(page);
    await move(page, 'back', folderPath(DS, 'survey', '2024', 'images'));
    await waitForFolder(page, 'survey', '2024', 'images');
    await waitSettled(page);
    assert.deepEqual(await selectedNames(page), [], 'no reveal after Back');

    // A reload shows the folder and no selection
    await page.reload();
    await appReady(page);
    await waitForFolder(page, 'survey', '2024', 'images');
    await waitSettled(page);
    assert.deepEqual(await selectedNames(page), [], 'no reveal after a reload');
});

// ---- Reports and saved views ----------------------------------------------------------------------------------------

for (const [what, list, openedPath] of [
    ['report', '.reports-list, [aria-label="Reports"]', `/r/${USER}/${DS}/reports/${REPORT_UID}`],
    ['saved view', '.saved-views', `/r/${USER}/${DS}/views/${VIEW_UID}`]
]) {
    test(`a ${what} opened from the list in a new tab goes back to the folder, with no 'from' in its address, also after a reload`, async () => {
        const page = await newPage();
        const folder = folderPath(DS, 'survey', '2024');
        await openAddress(page, folder, 'survey', '2024');
        // The Views group starts closed
        if (what === 'saved view') await page.click('.saved-views button.group');
        const item = page.locator(`${list}`).first().getByText(what === 'report' ? 'Folder report' : 'Zones view').first();
        await item.waitFor({ timeout: 15000 });
        const [tab] = await Promise.all([page.context().waitForEvent('page', { timeout: 15000 }), item.dblclick()]);
        await tab.waitForLoadState();
        const back = tab.locator('a.viewer-back').first();
        await back.waitFor({ timeout: 30000 });
        await tab.waitForFunction(() => !new URL(location.href).searchParams.has('from'), null, { timeout: 10000 });
        assert.equal(new URL(tab.url()).pathname, openedPath);
        assert.equal(await back.getAttribute('href'), folder, 'the back arrow goes to the folder');
        await tab.reload();
        await tab.locator('a.viewer-back').first().waitFor({ timeout: 30000 });
        assert.equal(new URL(tab.url()).searchParams.has('from'), false, 'no from after the reload');
        assert.equal(await tab.locator('a.viewer-back').first().getAttribute('href'), folder, 'the folder survives a reload');
    });

    test(`a ${what} opened from its address alone goes back to the root`, async () => {
        const page = await newPage();
        await page.goto(`${URL_}${openedPath}`);
        await appReady(page);
        const back = page.locator('a.viewer-back').first();
        await back.waitFor({ timeout: 30000 });
        assert.equal(await back.getAttribute('href'), rootPath(DS));
    });
}

test('a report address with a "from" that goes up the tree goes back to the root', async () => {
    const page = await newPage();
    await page.goto(`${URL_}/r/${USER}/${DS}/reports/${REPORT_UID}?from=${encodeURIComponent('../x')}`);
    await appReady(page);
    const back = page.locator('a.viewer-back').first();
    await back.waitFor({ timeout: 30000 });
    assert.equal(await back.getAttribute('href'), rootPath(DS));
});

test('the link copied for a report or a saved view has no "from"', async () => {
    const page = await newPage();
    await openAddress(page, folderPath(DS, 'survey', '2024'), 'survey', '2024');
    // The Views group starts closed
    await page.click('.saved-views button.group');
    for (const [list, name] of [['.saved-views', 'Zones view'], ['.reports-list, [aria-label="Reports"]', 'Folder report']]) {
        const item = page.locator(list).first().getByText(name).first();
        await item.waitFor({ timeout: 15000 });
        await item.click({ button: 'right' });
        await page.locator('.p-contextmenu [role=menuitem]', { hasText: 'Copy Link' }).first().click();
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        assert.match(copied, /\/(views|reports)\/(v|r)_e2efold1$/, `the copied link of ${name}: ${copied}`);
        assert.ok(!copied.includes('from='));
    }
});

// ---- Share ----------------------------------------------------------------------------------------------------------

test('the Share window of a folder offers the Link to the absolute folder address, selected', async t => {
    // A Private dataset offers its share links there instead of the address
    await setVisibility(DS, 'Unlisted');
    t.after(() => setVisibility(DS, 'Private'));
    const page = await newPage();
    await openAddress(page, folderPath(DS, 'survey'), 'survey');
    await gridView(page);
    await thumb(page, '2024').click({ button: 'right' });
    await page.locator('.p-contextmenu [role=menuitem]', { hasText: 'Share/Embed' }).first().click();
    const dialog = page.locator('#share-embed');
    await dialog.waitFor({ timeout: 15000 });
    await dialog.locator('input[aria-label="Share link"]').waitFor({ timeout: 15000 });
    assert.equal(await dialog.locator('input[aria-label="Share link"]').inputValue(), `${URL_}${folderPath(DS, 'survey', '2024')}`);
    assert.match(await dialog.locator('#share-mode').innerText(), /Link/);
    // The other methods of the Standard group are not offered; the OGC ones are
    await dialog.locator('#share-mode').click();
    const options = (await page.locator('.p-select-overlay [role=option], .p-select-overlay .p-select-option-group').allInnerTexts()).map(s => s.trim());
    for (const gone of ['Embed', 'TMS', 'QGIS']) assert.ok(!options.some(o => o.startsWith(gone)), `${gone} is not offered: ${options.join(' | ')}`);
    assert.ok(options.some(o => /^Link/.test(o)));
    assert.ok(options.some(o => /WMS|WMTS|WFS|WCS|OGC/.test(o)), `the OGC methods are listed: ${options.join(' | ')}`);
});

// ---- Layout ---------------------------------------------------------------------------------------------------------

test('on a phone, a folder address shows the folder in the Files tab', async () => {
    const page = await newPage({ viewport: { width: 390, height: 844 } });
    const address = folderPath(DS, 'survey', '2024', 'images');
    await page.goto(`${URL_}${address}`);
    await appReady(page);
    const filesTab = page.getByRole('tab', { name: 'Files' });
    await filesTab.waitFor({ timeout: 20000 });
    await filesTab.click();
    await waitForFolder(page, 'survey', '2024', 'images');
    assert.equal(await addressOf(page), address);
    assert.deepEqual((await listedNames(page)).sort(), ['shot-1.md', 'shot-2.md']);
});

test('a folder address with embed=1 shows Not Found', async () => {
    const page = await newPage({ anonymous: true });
    await page.goto(`${URL_}${folderPath(DS, 'survey')}?embed=1`);
    await appReady(page);
    await page.waitForFunction(() => /not found/i.test(document.body.innerText), null, { timeout: 15000 });
    assert.equal(await page.locator('#explorer').count(), 0);
});

// ---- Rename and sign-in ---------------------------------------------------------------------------------------------

test('renaming the dataset reloads it at the new slug, in the same folder', async () => {
    const page = await newPage();
    await openAddress(page, folderPath(RENAME_DS, 'survey', '2024'), 'survey', '2024');
    const newSlug = `${RENAME_DS}-new`;
    await page.getByText('Settings', { exact: true }).first().click();
    await page.locator('#settings-slug').fill(newSlug);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.locator('.p-dialog button', { hasText: /Change URL/ }).last().click();
    await page.waitForURL(`${URL_}${folderPath(newSlug, 'survey', '2024')}`, { timeout: 30000 });
    await appReady(page);
    await waitForFolder(page, 'survey', '2024');
});

test('a private dataset opened without a session returns to the same folder after the sign-in, also for # ? and %', async () => {
    for (const segments of [['survey', '2024'], ['a#b', 'c?d'], ['100%']]) {
        const page = await newPage({ anonymous: true });
        const address = folderPath(PRIVATE_DS, ...segments);
        await page.goto(`${URL_}${address}`);
        await appReady(page);
        // The page state asks to sign in, and the address did not change
        const signInLink = page.locator('.resource-state a', { hasText: /sign in|log in/i }).first();
        await signInLink.waitFor({ timeout: 15000 });
        assert.equal(await addressOf(page), address, 'the address stays while it asks to sign in');
        await signInLink.click();
        await page.waitForURL(/\/login/, { timeout: 15000 });
        await page.fill('input[type=text], input[placeholder*="sername"]', USER);
        await page.fill('input[type=password]', PASS);
        await page.click('button:has-text("Login")');
        await waitForFolder(page, ...segments);
        assert.equal(await addressOf(page), address, `the folder ${segments.join('/')} after the sign-in`);
    }
});
