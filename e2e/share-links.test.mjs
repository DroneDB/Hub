/**
 * Share links, end to end: an editor makes links of a Private dataset, a visitor without an account (or with one that is
 * not a member) opens them, with a password, after the end date, after the deletion, and with the download buttons
 * hidden. Drives the real Hub in Chromium against a running Registry. Not part of `npm test` (needs a server); same
 * environment and conventions as smoke.test.mjs:
 *
 *   HUB_URL=http://localhost:5100 node --test --test-concurrency=1 e2e/share-links.test.mjs
 *
 * The Registry must have member management on. It creates (then deletes) its own datasets and users. The last test uses up the wrong
 * passwords the Registry takes from one address in a minute.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import {
    DATA, HEADLESS, URL_, USER, appReady, b64, chromeExecutable, createRegistryApi, form, signIn, signedInState
} from './support/hub.mjs';

const SUFFIX = Date.now().toString(36);
const DS = `links-${SUFFIX}`;
const RENAME_DS = `links-rename-${SUFFIX}`;
const RENAMED_DS = `${RENAME_DS}-new`;
const VIS_DS = `links-vis-${SUFFIX}`;
const MEMBER = `lm${SUFFIX}`;
const OUTSIDER = `lo${SUFFIX}`;
const OWNER = `lw${SUFFIX}`;
const USER_PASS = 'e2ePassword1';
const PASSWORD = 'correct horse battery';

const ORTHO = 'odm_orthophoto.tif';
const ORTHO2 = 'brighton-beach-cog.tif';
const PHOTO = 'DJI_0018.JPG';
const PDF = 'manual.pdf';
const ZIP = 'first.zip';
const VIDEO = 'sample.mp4';
const CLOUD = 'brighton-beach.laz';
const DEM = 'test_dem.tiff';
const MODEL = 'model.glb';
const DXF = 'small_drawing.dxf';
const TEXT = 'notes.txt';
const SPLAT = 'cube.splat';
const SIDECAR = 'odm_orthophoto_measurements.geojson';
const VIEW_UID = 'v_e2elink1';
const REPORT_UID = 'r_e2elink1';

const UNKNOWN_TEXT = 'This link does not work. Ask the person who sent it for a new one.';
const ENDED_TEXT = 'This link has ended. Ask the person who sent it for a new one.';

const registry = createRegistryApi();
let browser, editorState;
const contexts = [];
/** Page errors, console errors and Vue warnings of every page, with the test that met them. */
const problems = [];

// ---- Fixtures --------------------------------------------------------------------------------------------------------

/** A one page PDF. */
function pdfBytes() {
    const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>'];
    let body = '%PDF-1.4\n';
    const offsets = objects.map((o, i) => { const at = body.length; body += `${i + 1} 0 obj\n${o}\nendobj\n`; return at; });
    const xref = body.length;
    body += `xref\n0 4\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    return `${body}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

/** A small Gaussian splat (the test data has none): a grid of points in the 32 bytes per splat layout. */
function splatBytes() {
    const bytes = Buffer.alloc(8 * 8 * 8 * 32);
    for (let i = 0; i < 512; i++) {
        const at = i * 32;
        [i % 8, Math.floor(i / 8) % 8, Math.floor(i / 64)].forEach((v, axis) => bytes.writeFloatLE(v / 4, at + axis * 4));
        for (let axis = 0; axis < 3; axis++) bytes.writeFloatLE(0.05, at + 12 + axis * 4);
        bytes.set([200, 120, 40, 255, 255, 128, 128, 128], at + 24);
    }
    return bytes;
}

const to3857 = (lon, lat) => [lon * 20037508.34 / 180, Math.log(Math.tan((90 + lat) * Math.PI / 360)) / (Math.PI / 180) * 20037508.34 / 180];
const api = (method, ds, rest = '', body) => registry.call(method, `/orgs/${USER}/ds/${ds}${rest}`, body);
const createLink = (ds, link = {}) => api('POST', ds, '/links', { hideDownloads: false, ...link });
const deleteLink = (ds, link) => api('DELETE', ds, `/links/${link.id}`);
const listLinks = ds => api('GET', ds, '/links');
const changeLink = (ds, link, change) => api('PUT', ds, `/links/${link.id}`,
    { name: link.name ?? null, expiresAt: link.expiresAt ?? null, hideDownloads: link.hideDownloads, version: link.version, ...change });
const inSeconds = s => new Date(Date.now() + s * 1000).toISOString();

async function addContent() {
    const file = (...p) => fs.readFileSync(path.join(DATA, ...p));
    const content = [
        [ORTHO, file('brighton', ORTHO)], [ORTHO2, file('ortho', ORTHO2)], [PHOTO, file('images', PHOTO)], [PDF, pdfBytes()],
        [ZIP, file('delta', ZIP)], [VIDEO, file(VIDEO)], [CLOUD, file('point-clouds', CLOUD)], [DEM, file('dem', DEM)],
        [MODEL, file('3d', MODEL)], [DXF, file('vector', 'autocad', DXF)], [TEXT, 'some notes\n'], ['sub/inside.md', '# inside\n'],
        [SPLAT, splatBytes()]
    ];
    for (const [name, bytes] of content) await registry.upload(DS, name, bytes);

    const ortho = (await api('GET', DS, '/list?path=')).find(e => e.path === ORTHO);
    const ring = ortho.polygon_geom.geometry.coordinates[0].slice(0, 4);
    const lon = ring.reduce((a, p) => a + p[0], 0) / 4;
    const lat = ring.reduce((a, p) => a + p[1], 0) / 4;
    const d = 0.0002;
    await registry.upload(DS, SIDECAR, JSON.stringify({
        type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:4326' } },
        metadata: { version: '3.0', application: 'DroneDB Registry', lastRef: 1 },
        features: [{
            type: 'Feature', id: 'pad',
            geometry: { type: 'Polygon', coordinates: [[[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d], [lon - d, lat - d]]] },
            properties: { id: 'pad', ref: '1', measurementType: 'area', name: 'Saved pad', createdAt: '2026-11-01T10:00:00.000Z' }
        }]
    }));
    const meta = (key, data) => api('POST', DS, '/meta/add', form({ key, data: JSON.stringify(data), path: '' }));
    const stamp = '2026-11-01T10:00:00Z';
    await meta('views', {
        uid: VIEW_UID, name: 'Beach view', v: 1, base: { path: ORTHO, hash: '' }, layers: [], split: { enabled: false, positions: [] },
        view: { center: to3857(lon, lat), zoom: 18, rotation: 0 }, display: { basemap: null }, analysis: { target: null },
        createdBy: USER, createdAt: stamp, updatedBy: USER, updatedAt: stamp
    });
    await meta('reports', {
        uid: REPORT_UID, version: 1, name: 'Beach report', templateId: 'standard', title: 'Beach report', subtitle: '', preparedBy: 'E2E',
        preparedFor: '', notes: '', sources: [{ file: SIDECAR, label: 'A' }],
        filter: { groups: [], categories: [], severities: [], statuses: [], kinds: [], owners: [] }, cover: { viewId: VIEW_UID },
        sections: ['cover', 'summary', 'overview', 'tables', 'items', 'notes'].map(kind => ({ kind, enabled: true })), units: null,
        createdBy: USER, createdAt: stamp, modifiedAt: stamp
    });
}

const createUser = name => registry.call('POST', '/users', { userName: name, password: USER_PASS, email: null, roles: [] });

before(async () => {
    await registry.signIn();
    await registry.resetPreferences();
    for (const slug of [DS, RENAME_DS, VIS_DS]) await registry.call('POST', `/orgs/${USER}/ds`, form({ slug, name: slug }));
    await addContent();
    for (const slug of [RENAME_DS, VIS_DS]) {
        await registry.upload(slug, 'sub/inside.md', '# inside\n');
        await registry.upload(slug, ORTHO, fs.readFileSync(path.join(DATA, 'brighton', ORTHO)));
    }
    for (const name of [MEMBER, OUTSIDER, OWNER]) await createUser(name);
    await registry.call('POST', `/orgs/${USER}/members`, { userName: MEMBER, permissions: 0 });
    browser = await chromium.launch({ headless: HEADLESS, executablePath: chromeExecutable() });
    editorState = await signedInState(browser);
});

after(async () => {
    for (const c of contexts) await c.close().catch(() => {});
    await browser?.close();
    for (const slug of [DS, RENAME_DS, RENAMED_DS, VIS_DS]) {
        try { await api('DELETE', slug); } catch { /* best effort */ }
    }
    for (const name of [MEMBER, OUTSIDER, OWNER]) {
        try { await registry.call('DELETE', `/users/${name}`); } catch { /* best effort */ }
    }
    if (process.env.HUB_PROBLEMS) fs.writeFileSync(process.env.HUB_PROBLEMS, problems.join('\n'));
});

// ---- Helpers ---------------------------------------------------------------------------------------------------------

/** A page in a new browser context: a visitor without an account unless `state` is given. */
async function newPage(t, { state, viewport = { width: 1400, height: 900 }, ...options } = {}) {
    const context = await browser.newContext({ viewport, storageState: state, acceptDownloads: true, ...options });
    contexts.push(context);
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: URL_ }).catch(() => {});
    const page = await context.newPage();
    watch(t, page);
    context.on('page', p => watch(t, p));
    return page;
}

function watch(t, page) {
    page.on('pageerror', e => problems.push(`[${t.name}] pageerror: ${e.message}`));
    page.on('console', async m => {
        let text = m.text();
        if (text === 'Event') {
            text = await m.args()[0]?.evaluate(e => `Event ${e.type} ${e.target?.tagName} ${e.target?.src ?? ''} on ${location.pathname}`).catch(() => text);
        }
        if (text.startsWith('[Vue warn]') || (m.type() === 'error' && !/Failed to load resource/.test(text))) {
            problems.push(`[${t.name}] ${text.split('\n')[0].slice(0, 300)}`);
        }
    });
}

const editor = (t, options) => newPage(t, { state: editorState, ...options });
const addressOf = page => page.evaluate(() => location.pathname + location.search + location.hash);
const datasetPath = (ds, rest = '') => `/r/${USER}/${ds}${rest}`;
const viewerPath = (ds, file, view) => datasetPath(ds, `/view/${encodeURIComponent(b64(file))}/${view}`);
const go = async (page, address) => { await page.goto(`${URL_}${address}`); await appReady(page); };
const pause = (page, ms = 800) => page.waitForTimeout(ms);

/** Opens `/s/{token}{rest}` and waits for the page of the dataset it leads to. */
async function openLink(page, link, rest = '') {
    await go(page, `/s/${link.token}${rest}`);
    await page.waitForURL(/\/r\//, { timeout: 30000 });
}

const thumb = (page, name) => page.locator('#explorer .thumbnail').filter({ has: page.locator(`:text-is("${name}")`) }).first();
const listed = page => thumb(page, ORTHO).waitFor({ timeout: 30000 });
const header = page => page.locator('#header');
const sharedTag = page => header(page).locator('.shared-link');
const heading = (page, text) => page.getByRole('heading', { name: text, exact: true });
const passwordField = page => page.locator('#share-password');
const menuItem = (page, label) => page.locator('.p-contextmenu [role=menuitem]').filter({ hasText: label }).first();
const form_ = page => page.locator('#shareLinkForm');
const shareWindow = page => page.locator('#share-embed');
const linksWindow = page => page.locator('#shareLinks');
const clipboard = page => page.evaluate(() => navigator.clipboard.readText());
const mapReady = async page => { await page.locator('.ol-viewport').first().waitFor({ timeout: 40000 }); await pause(page, 2500); };

async function openShare(page, name) {
    await thumb(page, name).click({ button: 'right' });
    await menuItem(page, 'Share/Embed').click();
    await shareWindow(page).locator('[data-testid="share-link-create"]').waitFor({ timeout: 20000 });
}

/** Copies the only link of the Share window that is open and returns it, then closes the window. */
async function copyFromShare(page) {
    await shareWindow(page).locator('[data-testid="share-active-link"] button').first().click();
    await pause(page, 300);
    const address = await clipboard(page);
    await shareWindow(page).getByRole('button', { name: 'Close', exact: true }).last().click();
    await shareWindow(page).waitFor({ state: 'detached' });
    return address;
}

/**
 * The controls on screen that save a file of the dataset: links with `download`, the raster and clipped-points export,
 * and whatever is named as a download. The PDF of a report and the export of measurements stay with the option.
 */
const downloadControls = page => page.evaluate(() => {
    const shown = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
    const name = e => [e.innerText, e.getAttribute('aria-label'), e.getAttribute('title')].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    return [...document.querySelectorAll('a[download], a[aria-label="Open in new tab"], button, [role=menuitem], [data-testid="raster-export"], [data-testid="clip-export"]')]
        .filter(shown)
        .filter(e => e.matches('a[download], a[aria-label="Open in new tab"], [data-testid="raster-export"], [data-testid="clip-export"]')
            || /download|export splat|\.spz\b|\.rad\b|export the raster|export clipped/i.test(name(e)))
        .filter(e => !/PDF/.test(name(e)))
        .map(e => name(e) || e.outerHTML.slice(0, 80));
});

/** Right-clicks `target` and returns the labels of every item of the menu, submenus included. */
async function menuOf(page, target) {
    await target.click({ button: 'right' });
    const menu = page.locator('.p-contextmenu').first();
    await menu.waitFor({ timeout: 10000 });
    const labels = async () => (await page.locator('.p-contextmenu [role=menuitem] > .p-contextmenu-item-content').allInnerTexts())
        .map(s => s.trim().split('\n')[0]);
    const all = new Set(await labels());
    const parents = page.locator('.p-contextmenu [role=menuitem][aria-haspopup]');
    for (let i = 0; i < await parents.count(); i++) {
        await parents.nth(i).locator('> .p-contextmenu-item-content').hover().catch(() => {});
        await pause(page, 300);
        (await labels()).forEach(l => all.add(l));
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    return [...all];
}

// ---- The editor makes a link -----------------------------------------------------------------------------------------

let first; // the link the editor makes in the first test

test('an editor makes a link of an orthophoto from Share/Embed, and the form starts with nothing set', async t => {
    const page = await editor(t);
    await go(page, datasetPath(DS));
    await listed(page);
    await openShare(page, ORTHO);
    assert.equal(await shareWindow(page).getByTestId('share-viewer-only').count(), 0, 'no Viewer only for a share link');
    const order = await shareWindow(page).innerText();
    assert.ok(order.indexOf('Active share links') < order.indexOf('Create a share link'));
    assert.ok(order.indexOf('Create a share link') < order.indexOf('Make the dataset Unlisted'));

    await shareWindow(page).getByTestId('share-link-create').click();
    const linkForm = form_(page);
    await linkForm.waitFor();
    assert.equal(await linkForm.getByTestId('share-link-scope').innerText(), 'This link opens the whole dataset, not only this file.');
    for (const label of ['Name (optional)', 'Password (optional)', 'End date (optional)']) {
        assert.equal(await linkForm.getByLabel(label, { exact: true }).inputValue(), '', label);
    }
    assert.equal(await linkForm.getByLabel('Hide download buttons').isChecked(), false);
    const timeZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    assert.ok((await linkForm.innerText()).includes(timeZone), 'the time zone is named');

    await linkForm.getByRole('button', { name: 'Create link' }).click();
    const result = linkForm.getByTestId('share-link-result');
    await result.waitFor();
    assert.ok((await result.innerText()).includes('To see what your client sees, open the link in a private window.'));
    const address = await result.locator('input[aria-label="Address of the link"]').inputValue();
    [first] = await listLinks(DS);
    assert.equal(address, `${URL_}/s/${first.token}${viewerPath(DS, ORTHO, 'map').slice(datasetPath(DS).length)}`);
    await linkForm.getByRole('button', { name: 'Done' }).click();
    await shareWindow(page).getByTestId('share-active-link').waitFor();
    assert.match(await shareWindow(page).getByTestId('share-active-link').innerText(), /Link created on /);
});

test('a person without an account opens the link: the map of the orthophoto, at its /r/ address, shared with them', async t => {
    assert.ok(first, 'the first test made the link');
    const page = await newPage(t);
    const tiles = [];
    page.on('response', r => { if (r.url().includes('/tiles/')) tiles.push(r.status()); });
    await go(page, `/s/${first.token}${viewerPath(DS, ORTHO, 'map').slice(datasetPath(DS).length)}#kept`);
    await page.waitForURL(/\/r\//);
    await mapReady(page);
    assert.equal(await addressOf(page), `${viewerPath(DS, ORTHO, 'map')}#kept`);
    // The first map a browser ever opens asks for no tile of the file until the map moves (with or without a link)
    for (let i = 0; i < 4 && !tiles.includes(200); i++) {
        await page.getByRole('button', { name: 'Zoom out' }).click();
        await pause(page, 2500);
    }
    assert.equal(await sharedTag(page).innerText(), 'Shared with you');
    assert.equal(await header(page).locator('.visibility-control').count(), 0, 'no visibility tag');
    assert.ok((await page.locator('body').innerText()).includes(ORTHO));
    assert.ok(tiles.some(s => s === 200), `the raster is drawn: ${tiles.join(',')}`);
});

test('each copied address opens its own item with one token; a photo and a PDF open their folder with the file selected', async t => {
    const page = await editor(t);
    await go(page, datasetPath(DS));
    await listed(page);
    const copied = {};
    for (const name of [ORTHO, ORTHO2, PHOTO, PDF]) {
        await openShare(page, name);
        assert.equal(await shareWindow(page).getByTestId('share-viewer-only').count(), 0);
        copied[name] = (await copyFromShare(page)).slice(URL_.length);
    }
    for (const address of Object.values(copied)) assert.ok(address.startsWith(`/s/${first.token}`), address);

    const visitor = await newPage(t);
    for (const name of [ORTHO, ORTHO2]) {
        await go(visitor, copied[name]);
        await visitor.waitForURL(/\/r\//);
        await mapReady(visitor);
        assert.equal(await addressOf(visitor), viewerPath(DS, name, 'map'));
    }
    for (const name of [PHOTO, PDF]) {
        await go(visitor, copied[name]);
        await visitor.waitForURL(/\/r\//);
        await thumb(visitor, name).waitFor({ timeout: 30000 });
        await visitor.locator('#explorer .thumbnail.selected').waitFor({ timeout: 10000 });
        assert.match(await visitor.locator('#explorer .thumbnail.selected').innerText(), new RegExp(name));
        assert.ok(!(await addressOf(visitor)).includes('select'), await addressOf(visitor));
    }
    // A file that is not there: only the folder shows
    await go(visitor, `/s/${first.token}/files/sub?select=gone.jpg`);
    await visitor.waitForURL(/\/r\//);
    await thumb(visitor, 'inside.md').waitFor();
    assert.equal(await visitor.locator('#explorer .thumbnail.selected').count(), 0);
    assert.equal(await addressOf(visitor), datasetPath(DS, '/files/sub'));
});

test('Share links opens from the header and from Settings, lists each link, and copies the address of the root', async t => {
    const second = await createLink(DS, { password: PASSWORD, hideDownloads: true, expiresAt: inSeconds(86400) });
    const page = await editor(t);
    await go(page, datasetPath(DS));
    await listed(page);

    await header(page).locator('.visibility-button').click();
    await page.getByRole('menuitem', { name: /Share links/ }).click();
    const rows = linksWindow(page).getByTestId('share-link');
    await rows.first().waitFor();
    assert.equal(await rows.count(), (await listLinks(DS)).length);
    const newest = await rows.first().innerText();
    for (const fact of ['Link created on ', 'Active', 'With a password', 'Download buttons hidden', 'Ends ', `by ${USER}`, 'Created ']) {
        assert.ok(newest.includes(fact), `${fact} in: ${newest}`);
    }
    await linksWindow(page).getByRole('button', { name: 'Close' }).last().click();

    await page.getByText('Settings', { exact: true }).first().click();
    await page.getByRole('button', { name: 'Manage share links' }).click();
    await rows.first().waitFor();
    await rows.first().getByRole('button', { name: /^Copy/ }).click();
    await pause(page, 300);
    assert.equal(await clipboard(page), `${URL_}/s/${second.token}`);
    await deleteLink(DS, second);
});

test('the form keeps what was typed and says what is wrong; it works with the keyboard; a password is shown once', async t => {
    const page = await editor(t);
    await go(page, datasetPath(DS));
    await listed(page);
    await header(page).locator('.visibility-button').click();
    await page.getByRole('menuitem', { name: /Share links/ }).click();
    await linksWindow(page).getByTestId('share-link-create').click();
    const linkForm = form_(page);
    await linkForm.waitFor();
    assert.equal(await linkForm.getByTestId('share-link-scope').innerText(), 'This link opens the whole dataset.');

    const name = linkForm.getByLabel('Name (optional)');
    await name.fill('x'.repeat(101));
    assert.equal((await name.inputValue()).length, 100, 'the field takes 100 characters');
    await name.fill('Client A');
    const password = linkForm.getByLabel('Password (optional)', { exact: true });
    await password.fill('short12');
    const end = linkForm.getByLabel('End date (optional)');
    await end.fill('2001-01-01');
    await password.press('Enter');
    await linkForm.locator('[aria-invalid="true"]').first().waitFor();
    assert.equal(await linkForm.count(), 1, 'the form stays');
    assert.equal(await name.inputValue(), 'Client A');
    assert.equal(await password.inputValue(), 'short12');
    const invalid = await linkForm.locator('[aria-invalid="true"]').evaluateAll(els => els.map(e => ({
        id: e.id, text: (e.getAttribute('aria-describedby') || '').split(' ').map(i => document.getElementById(i)?.innerText || '').join(' | ')
    })));
    assert.ok(invalid.length >= 1 && invalid.every(f => f.text.trim()), `each invalid field is described: ${JSON.stringify(invalid)}`);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-invalid')), 'true', 'the focus is on the first wrong field');

    await password.fill('');
    await linkForm.getByTestId('share-link-generate').click();
    const generated = await password.inputValue();
    assert.equal(generated.length, 16);
    await end.fill('2099-12-31');
    await name.press('Enter');
    const result = linkForm.getByTestId('share-link-result');
    await result.waitFor();
    assert.equal(await result.locator('input[aria-label="Password of the link"]').inputValue(), generated);
    assert.ok((await result.innerText()).includes('The Hub cannot show this password again.'));
    await linkForm.getByRole('button', { name: 'Done' }).click();

    const row = linksWindow(page).getByTestId('share-link').filter({ hasText: 'Client A' });
    await row.getByRole('button', { name: /^Change/ }).click();
    assert.equal(await linkForm.getByLabel('New password (optional)').inputValue(), '', 'the password is not shown again');
    await page.keyboard.press('Escape');
    await linkForm.waitFor({ state: 'detached' });
    assert.equal(await linksWindow(page).count(), 1, 'Escape closes the form only');

    await row.getByRole('button', { name: /^Delete/ }).click();
    const question = page.locator('.p-dialog').filter({ hasText: 'People who use it lose access at once.' });
    await question.waitFor();
    await question.getByRole('button', { name: 'Delete' }).click();
    await row.waitFor({ state: 'detached' });
});

// ---- The password ----------------------------------------------------------------------------------------------------

test('the password form names nothing, keeps the focus after a wrong password, and opens with the right one', async t => {
    const link = await createLink(DS, { password: PASSWORD });
    const page = await newPage(t, { viewport: { width: 320, height: 640 } });
    await go(page, `/s/${link.token}`);
    await heading(page, 'Enter the password for this link').waitFor();
    const body = await page.locator('body').innerText();
    assert.ok(!body.includes(DS) && !body.includes(USER), body);
    assert.ok(!(await page.title()).includes(DS));
    await page.waitForFunction(() => document.activeElement?.id === 'share-password');
    assert.equal(await page.locator('label[for="share-password"]').innerText(), 'Password');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no sideways scroll at 320 px');

    await page.keyboard.type('not this one');
    await page.keyboard.press('Enter');
    await page.getByText('The password is not correct.').first().waitFor();
    assert.equal(await passwordField(page).getAttribute('aria-invalid'), 'true');
    const described = (await passwordField(page).getAttribute('aria-describedby')).split(' ')[0];
    assert.equal(await page.locator(`#${described}`).innerText(), 'The password is not correct.');
    assert.equal(await page.locator('[role=alert]').filter({ hasText: 'The password is not correct.' }).count() > 0, true);
    await page.waitForFunction(() => document.activeElement?.id === 'share-password');

    // Show password and Open are reached with Tab
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Show password');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement?.innerText.trim()), 'Open');
    await passwordField(page).fill(PASSWORD);
    await passwordField(page).press('Enter');
    await page.waitForURL(/\/r\//);
    await sharedTag(page).waitFor();
});

test('with a session the dataset opens without the form: a reload, a browser opened again; after a rename the old addresses ask', async t => {
    const link = await createLink(RENAME_DS, { password: PASSWORD });
    const page = await newPage(t);
    const opened = [];
    page.on('request', r => { if (r.url().endsWith('/share/links/open')) opened.push(r.url()); });
    await go(page, `/s/${link.token}`);
    await passwordField(page).fill(PASSWORD);
    await passwordField(page).press('Enter');
    await page.waitForURL(/\/r\//);
    await listed(page);
    await page.reload();
    await listed(page);
    opened.length = 0;
    await go(page, `/s/${link.token}`);
    await page.waitForURL(/\/r\//);
    await listed(page);
    assert.equal(opened.length, 0, 'the session is enough');

    const later = await newPage(t, { state: await page.context().storageState() });
    await go(later, `/s/${link.token}/files/sub`);
    await later.waitForURL(/\/r\//);
    await thumb(later, 'inside.md').waitFor();
    assert.equal(await passwordField(later).count(), 0);

    await api('POST', RENAME_DS, '/rename', form({ slug: RENAMED_DS }));
    const state = await page.context().storageState();
    for (const [address, expected] of [
        [`/s/${link.token}`, datasetPath(RENAMED_DS)],
        [datasetPath(RENAME_DS, '/files/sub'), datasetPath(RENAMED_DS, '/files/sub')],
        [viewerPath(RENAME_DS, ORTHO, 'map'), viewerPath(RENAMED_DS, ORTHO, 'map')]
    ]) {
        const p = await newPage(t, { state });
        await go(p, address);
        await passwordField(p).waitFor({ timeout: 30000 });
        assert.ok((await addressOf(p)).startsWith(`/s/${link.token}`), await addressOf(p));
        await passwordField(p).fill(PASSWORD);
        await passwordField(p).press('Enter');
        await p.waitForURL(`${URL_}${expected}`, { timeout: 30000 });
    }
});

// ---- Before and instead of the dataset -------------------------------------------------------------------------------

test('until the Registry answers only the loading indicator shows, then the state, and nothing names the dataset', async t => {
    const password = await createLink(DS, { password: PASSWORD });
    const deleted = await createLink(DS);
    await deleteLink(DS, deleted);
    const ended = await createLink(DS, { expiresAt: inSeconds(2) });
    await new Promise(r => setTimeout(r, 2500));

    for (const [link, expected] of [[password, 'Enter the password for this link'], [deleted, UNKNOWN_TEXT], [ended, ENDED_TEXT]]) {
        const page = await newPage(t);
        let release;
        const held = new Promise(resolve => { release = resolve; });
        await page.route('**/share/links/open', async route => { await held; await route.continue(); });
        await go(page, `/s/${link.token}${viewerPath(DS, ORTHO, 'map').slice(datasetPath(DS).length)}`);
        await pause(page, 1500);
        assert.equal((await page.locator('.share-page').innerText()).trim(), 'Loading', 'only the indicator and its text for screen readers');
        assert.equal(await page.locator('.share-page [role=status]').count(), 1);
        assert.equal(await page.locator('#header').count(), 0);
        assert.equal(await page.title(), 'Shared link - DroneDB');
        release();
        await heading(page, expected).waitFor();
        const text = await page.locator('body').innerText();
        assert.ok(!text.includes(DS) && !text.includes(ORTHO), text);
        assert.equal(await page.title(), 'Shared link - DroneDB');
        assert.equal(await page.getByRole('button', { name: /sign in|login/i }).count(), 0, 'no sign-in button');
    }
});

test('a connection error on the link page offers Try again', async t => {
    const link = await createLink(DS);
    const page = await newPage(t);
    let fail = true;
    await page.route('**/share/links/open', route => (fail ? route.abort() : route.continue()));
    await go(page, `/s/${link.token}`);
    const retry = page.getByRole('button', { name: 'Try again' });
    await retry.waitFor();
    fail = false;
    await retry.click();
    await page.waitForURL(/\/r\//);
});

test('a rest that is no page of a dataset opens the root of the dataset', async t => {
    const link = await createLink(DS);
    const page = await newPage(t);
    for (const rest of ['/..%2F..%2Fadmin/users', '/no/such/page', '/..%2Fother']) {
        await go(page, `/s/${link.token}${rest}`);
        await page.waitForURL(/\/r\//);
        await listed(page);
        assert.equal(await addressOf(page), datasetPath(DS), rest);
    }
});

// ---- A link that stops working while a page is open ------------------------------------------------------------------

test('an ended link takes a new name and stays ended; a later end date makes the same address work', async t => {
    let link = await createLink(DS, { expiresAt: inSeconds(2) });
    await new Promise(r => setTimeout(r, 2500));
    link = await changeLink(DS, link, { name: 'Ended one' });
    assert.equal(link.state, 'ended');
    const page = await newPage(t);
    await go(page, `/s/${link.token}`);
    await heading(page, ENDED_TEXT).waitFor();
    link = await changeLink(DS, link, { expiresAt: inSeconds(86400) });
    await page.reload();
    await page.waitForURL(/\/r\//);
    await listed(page);
    await deleteLink(DS, link);
});

test('when the end date passes while the page is open, the page shows that the link has ended', async t => {
    const link = await createLink(DS, { expiresAt: inSeconds(15) });
    const page = await newPage(t);
    await openLink(page, link);
    await listed(page);
    assert.match(await sharedTag(page).innerText(), /Shared with you\s+until /);
    await heading(page, ENDED_TEXT).waitFor({ timeout: 40000 });
    assert.ok((await addressOf(page)).startsWith(`/s/${link.token}`));
});

test('an end date moved later keeps the open page and its session, with no password form', async t => {
    const link = await createLink(DS, { password: PASSWORD, expiresAt: inSeconds(25) });
    const page = await newPage(t);
    await go(page, `/s/${link.token}`);
    await passwordField(page).fill(PASSWORD);
    await passwordField(page).press('Enter');
    await page.waitForURL(/\/r\//);
    await listed(page);
    const before = await sharedTag(page).innerText();
    await changeLink(DS, link, { expiresAt: inSeconds(30 * 86400) });
    await pause(page, 30000);
    await listed(page);
    assert.equal(await passwordField(page).count(), 0);
    assert.notEqual(await sharedTag(page).innerText(), before, 'the header has the new end date');
    await page.reload();
    await listed(page);
});

test('after a deletion an open map stays, and opening a folder shows that the link does not work', async t => {
    const link = await createLink(DS);
    const page = await newPage(t);
    await openLink(page, link);
    await listed(page);
    const [map] = await Promise.all([page.context().waitForEvent('page', { timeout: 15000 }), thumb(page, ORTHO).dblclick()]);
    await map.waitForURL(/\/map/);
    await mapReady(map);
    await deleteLink(DS, link);
    await pause(map, 2000);
    assert.equal(await map.locator('.ol-viewport').count() > 0, true);
    assert.match(await addressOf(map), /\/map/);
    await map.locator('a.viewer-back').first().click();
    const folder = thumb(map, 'sub');
    await Promise.race([heading(map, UNKNOWN_TEXT).waitFor(), folder.waitFor().then(() => folder.dblclick())]);
    await heading(map, UNKNOWN_TEXT).waitFor({ timeout: 20000 });
});

test('a new password ends the session, a new name does not; an open point cloud stays on its page', async t => {
    let link = await createLink(DS, { password: PASSWORD });
    const page = await newPage(t);
    await go(page, `/s/${link.token}`);
    await passwordField(page).fill(PASSWORD);
    await passwordField(page).press('Enter');
    await page.waitForURL(/\/r\//);
    await go(page, viewerPath(DS, CLOUD, 'pointcloud'));
    await page.locator('canvas').first().waitFor({ timeout: 40000 });
    await pause(page, 3000);

    link = await changeLink(DS, link, { name: 'Renamed link' });
    await page.reload();
    await page.locator('canvas').first().waitFor({ timeout: 40000 });
    assert.equal(await passwordField(page).count(), 0, 'the session lasts through a new name');
    await pause(page, 3000);

    await changeLink(DS, link, { password: 'another password' });
    await pause(page, 2000);
    assert.match(await addressOf(page), /\/pointcloud/, 'the open view stays');
    await go(page, datasetPath(DS, '/files/sub'));
    await passwordField(page).waitFor({ timeout: 30000 });
});

test('when the owner of the organization is disabled, a signed-in visitor gets that the link does not work', async t => {
    const slug = `owned-${SUFFIX}`;
    await registry.call('POST', `/orgs/${OWNER}/ds`, form({ slug, name: slug }));
    await registry.call('POST', `/orgs/${OWNER}/ds/${slug}/obj`, form({ path: 'sub/inside.md', file: new Blob(['# x\n']) }));
    const link = await registry.call('POST', `/orgs/${OWNER}/ds/${slug}/links`, { hideDownloads: false });
    const page = await newPage(t);
    await signIn(page, OUTSIDER, USER_PASS);
    await openLink(page, link);
    await thumb(page, 'sub').waitFor({ timeout: 30000 });
    await registry.call('POST', `/users/${OWNER}/disable`);
    try {
        await thumb(page, 'sub').dblclick();
        await pause(page, 1500);
        if (!await heading(page, UNKNOWN_TEXT).count()) await page.reload();
        await heading(page, UNKNOWN_TEXT).waitFor({ timeout: 20000 });
    } finally {
        await registry.call('POST', `/users/${OWNER}/enable`).catch(() => {});
        await registry.call('DELETE', `/orgs/${OWNER}/ds/${slug}`).catch(() => {});
    }
});

test('a signed-in account that is not a member: after the session ends the link opens again, after deletion it says so', async t => {
    const link = await createLink(DS, { password: PASSWORD });
    const page = await newPage(t);
    await signIn(page, OUTSIDER, USER_PASS);
    await go(page, `/s/${link.token}`);
    await passwordField(page).fill(PASSWORD);
    await passwordField(page).press('Enter');
    await page.waitForURL(/\/r\//);
    await listed(page);
    // The end of the 24 hours: the browser drops the cookie of the link, the account stays signed in
    await page.context().clearCookies({ name: 'ddb-link' });
    await page.reload();
    await passwordField(page).waitFor({ timeout: 30000 });
    assert.ok((await addressOf(page)).startsWith(`/s/${link.token}`));
    await passwordField(page).fill(PASSWORD);
    await passwordField(page).press('Enter');
    await page.waitForURL(`${URL_}${datasetPath(DS)}`);
    await listed(page);
    await deleteLink(DS, link);
    await page.reload();
    await heading(page, UNKNOWN_TEXT).waitFor({ timeout: 30000 });
    assert.doesNotMatch(await page.locator('body').innerText(), /no access|permission|sign in/i);
});

// ---- The hidden download buttons -------------------------------------------------------------------------------------

/** Every page and menu of the dataset where the Hub has a button that saves a file. Returns what each one shows. */
async function downloadSurvey(page) {
    const found = {};
    const requests = new Set();
    let lastRequest = Date.now();
    page.on('request', r => {
        lastRequest = Date.now();
        const u = new URL(r.url());
        if (u.pathname.startsWith(`/orgs/${USER}/ds/${DS}/`)) requests.add(u.pathname.replace(/\/\d+\/\d+\/\d+(\.\w+)?$/, '/{tile}'));
    });
    const note = async (where, more = []) => { found[where] = [...await downloadControls(page), ...more]; };
    const menuDownloads = labels => labels.filter(l => /download|export splat|\.spz|\.rad/i.test(l));

    await go(page, datasetPath(DS));
    await listed(page);
    await pause(page);
    await note('dataset page');
    const names = [ORTHO, ORTHO2, PHOTO, PDF, ZIP, VIDEO, CLOUD, DEM, MODEL, DXF, TEXT, SIDECAR, 'sub', SPLAT];
    for (const name of names) {
        await thumb(page, name).scrollIntoViewIfNeeded();
        found[`menu of ${name}`] = menuDownloads(await menuOf(page, thumb(page, name)));
    }
    // After the list: a right click in the tree selects the file, and the list then shows that file only
    for (const name of names) {
        found[`tree menu of ${name}`] = menuDownloads(await menuOf(page, page.locator('.sidebar .tree-view [role="treeitem"] .text').filter({ hasText: name }).first()));
    }
    await go(page, datasetPath(DS));
    await listed(page);
    await thumb(page, ORTHO).click();
    await pause(page);
    await note('header and panel with a file selected');

    await thumb(page, VIDEO).dblclick();
    await page.locator('.video-lightbox-overlay').waitFor();
    await pause(page);
    await note('video window');
    await page.locator('.video-lightbox-overlay button[aria-label="Close"]').click();

    await thumb(page, TEXT).dblclick();
    await page.locator('.p-dialog').first().waitFor();
    await pause(page, 1500);
    await note('text window');
    await page.keyboard.press('Escape');
    await pause(page);

    await thumb(page, PHOTO).dblclick();
    await pause(page, 2500);
    await note('photo window');
    await page.keyboard.press('Escape');
    await pause(page);

    await thumb(page, PDF).dblclick();
    await pause(page, 1500);
    await note('PDF window');
    await page.keyboard.press('Escape');

    // The map tab of the dataset page, with the popup of a photo
    await go(page, datasetPath(DS));
    await page.getByRole('tab', { name: 'Map' }).click();
    await mapReady(page);
    await note('map tab');
    for (const [where, address] of [
        ['map of the orthophoto', viewerPath(DS, ORTHO, 'map')],
        ['map of the DEM', viewerPath(DS, DEM, 'map')],
        ['saved view', datasetPath(DS, `/views/${VIEW_UID}`)],
        ['point cloud', viewerPath(DS, CLOUD, 'pointcloud')],
        ['model', viewerPath(DS, MODEL, 'model')],
        ['drawing', viewerPath(DS, DXF, 'drawing')],
        ['markdown', viewerPath(DS, 'sub/inside.md', 'markdown')],
        ['splat', viewerPath(DS, SPLAT, 'splat')],
        ['report', datasetPath(DS, `/reports/${REPORT_UID}`)]
    ]) {
        await go(page, address);
        await pause(page, 5000);
        await note(where);
        if (where === 'map of the DEM' || where === 'map of the orthophoto') {
            for (const button of ['[data-testid="raster-analysis-toolbar-btn"]', 'button[aria-label="Plant Health"], button[title="Plant Health"]']) {
                const tool = page.locator(button).first();
                if (await tool.count() && await tool.isVisible()) {
                    await tool.click();
                    // Until the panel has asked for what it draws: the two surveys compare their requests
                    do await pause(page, 1000); while (Date.now() - lastRequest < 3000);
                    await note(`${where}, ${button}`);
                    await tool.click().catch(() => {});
                }
            }
        }
        if (where === 'splat') {
            const about = page.getByRole('button', { name: 'About this splat' });
            await about.waitFor({ timeout: 40000 });
            await about.click();
            await pause(page);
            await note('splat information');
        }
        if (where === 'point cloud') {
            const clip = page.getByTestId('clip-volume');
            await clip.waitFor({ timeout: 40000 });
            await clip.click();
            const box = await page.locator('canvas').first().boundingBox();
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await pause(page, 1500);
            await note('point cloud with a clip volume');
        }
    }
    return { found, requests: [...requests].sort() };
}

test('with the option no menu and no viewer offers a download; without it they do, with the same requests', async t => {
    const hidden = await createLink(DS, { hideDownloads: true });
    const shown = await createLink(DS, { hideDownloads: false });
    const survey = async link => {
        // Tall: the list makes only the thumbnails that are in view
        const page = await newPage(t, { viewport: { width: 1400, height: 2200 } });
        await openLink(page, link);
        return downloadSurvey(page);
    };
    const without = await survey(shown);
    const withOption = await survey(hidden);
    const offered = Object.entries(without.found).filter(([, v]) => v.length);
    t.diagnostic(`offered without the option: ${JSON.stringify(Object.fromEntries(offered))}`);
    assert.ok(offered.length > 10, 'the survey sees the download controls when they are there');
    const labels = offered.flatMap(([, found]) => found).join(' | ');
    for (const label of ['Download COG', 'Download COPC', 'Download GPKG', 'Download original', 'Export splat training data']) {
        assert.ok(labels.includes(label), `${label} is offered without the option: ${labels}`);
    }
    assert.deepEqual(Object.fromEntries(Object.entries(withOption.found).filter(([, v]) => v.length)), {});
    const only = (a, b) => a.filter(x => !b.includes(x));
    assert.deepEqual({ onlyWithout: only(without.requests, withOption.requests), onlyWith: only(withOption.requests, without.requests) },
        { onlyWithout: [], onlyWith: [] }, 'the viewers send the same requests');
});

test('with the option a signed-in visitor gets no copy to another dataset; without it they do', async t => {
    for (const hideDownloads of [false, true]) {
        const link = await createLink(DS, { hideDownloads });
        const page = await newPage(t);
        await signIn(page, OUTSIDER, USER_PASS);
        await openLink(page, link);
        await listed(page);
        const labels = await menuOf(page, thumb(page, ORTHO));
        assert.equal(labels.some(l => l.includes('Copy to another dataset')), !hideDownloads, labels.join(' | '));
    }
});

test('a member who opens a link with hidden downloads keeps every button, the visibility tag and the editing', async t => {
    const link = await createLink(DS, { hideDownloads: true });
    const page = await editor(t);
    await openLink(page, link);
    await listed(page);
    assert.equal(await sharedTag(page).count(), 0);
    assert.equal(await header(page).locator('.visibility-control').count(), 1);
    assert.ok((await downloadControls(page)).length > 0);
    const labels = await menuOf(page, thumb(page, ORTHO));
    for (const label of ['Share/Embed', 'Rename', 'Delete']) assert.ok(labels.some(l => l.includes(label)), `${label}: ${labels}`);
});

test('Open and a double click on a ZIP say it has no preview and download nothing; without the option it downloads', async t => {
    for (const hideDownloads of [true, false]) {
        const link = await createLink(DS, { hideDownloads });
        const page = await newPage(t);
        await openLink(page, link);
        await listed(page);
        // A download can start in the tab itself or in one that opens for it
        const downloads = [];
        const collect = p => p.on('download', d => downloads.push(d.suggestedFilename()));
        collect(page);
        page.context().on('page', collect);
        for (const open of [
            () => thumb(page, ZIP).dblclick(),
            async () => { await thumb(page, ZIP).click({ button: 'right' }); await menuItem(page, /^Open$/).click(); }
        ]) {
            downloads.length = 0;
            await open();
            await pause(page, 2000);
            if (hideDownloads) {
                await page.getByText('This file has no preview.').first().waitFor({ timeout: 5000 });
                assert.deepEqual(downloads, []);
                assert.equal(page.context().pages().length, 1);
            } else {
                const all = page.context().pages();
                assert.deepEqual(downloads, [ZIP], 'the file downloads');
                for (const extra of all.slice(1)) await extra.close();
            }
        }
    }
});

test('with the option the saved measurements show, and the visitor measures, exports and saves the PDF of a report', async t => {
    const link = await createLink(DS, { hideDownloads: true });
    const page = await newPage(t);
    await openLink(page, link, viewerPath(DS, ORTHO, 'map').slice(datasetPath(DS).length));
    await mapReady(page);
    await page.getByText('Saved pad').first().waitFor({ timeout: 20000 });

    await page.getByRole('button', { name: 'Measure Length' }).click();
    const box = await page.locator('.ol-viewport').first().boundingBox();
    const [x, y] = [box.x + box.width * 0.25, box.y + box.height * 0.3];
    await page.mouse.click(x, y);
    await pause(page, 500);
    await page.mouse.move(x + 100, y);
    await page.mouse.dblclick(x + 100, y);
    await pause(page, 1500);
    assert.match(await page.locator('.ol-overlaycontainer-stopevent').innerText(), /\d\s?m\b/, 'a length is shown');

    await page.getByRole('button', { name: 'Export Measurements' }).click();
    const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 20000 }),
        page.getByRole('menuitem', { name: /GeoJSON/i }).or(page.getByRole('button', { name: /GeoJSON/i })).first().click()
    ]);
    assert.match(download.suggestedFilename(), /json/i);

    // A photo at its full size
    await go(page, datasetPath(DS));
    await listed(page);
    const full = [];
    page.on('response', r => { if (r.url().includes(PHOTO) && /download/.test(r.url())) full.push(r.status()); });
    await thumb(page, PHOTO).dblclick();
    await pause(page, 3000);
    await page.mouse.move(700, 450);
    for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -400); await pause(page, 250); }
    await pause(page, 1500);
    assert.ok(full.includes(200), `the photo is read in full: ${full}`);
    await page.keyboard.press('Escape');

    await go(page, datasetPath(DS, `/reports/${REPORT_UID}`));
    const pdf = page.getByTestId('report-download-pdf');
    await pdf.waitFor({ timeout: 40000 });
    await page.waitForFunction(() => !document.querySelector('[data-testid="report-download-pdf"]')?.disabled);
    const [report] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), pdf.click()]);
    assert.match(report.suggestedFilename(), /\.pdf$/i);
});

test('with the option the visitor makes a profile, a volume and contour lines on the DEM, and exports the profile', async t => {
    const link = await createLink(DS, { hideDownloads: true });
    const page = await newPage(t);
    await openLink(page, link, viewerPath(DS, DEM, 'map').slice(datasetPath(DS).length));
    await mapReady(page);
    const box = await page.locator('.ol-viewport').first().boundingBox();
    const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
    const clickAt = async (...points) => { for (const p of points) { await page.mouse.click(...p); await pause(page, 500); } };

    await page.getByTestId('raster-analysis-toolbar-btn').click();
    await page.getByRole('button', { name: /Profile/ }).first().click();
    await clickAt(at(0.4, 0.5));
    await page.mouse.dblclick(...at(0.5, 0.55));
    const profile = page.getByTestId('raster-profile');
    await profile.getByRole('button', { name: 'Export CSV' }).waitFor({ timeout: 30000 });
    const [csv] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), profile.getByRole('button', { name: 'Export CSV' }).click()]);
    assert.match(csv.suggestedFilename(), /\.csv$/i);

    await page.getByTestId('raster-analysis-toolbar-btn').click();
    // The volume before the contour lines, which cover the map and would take the clicks
    await page.getByTestId('stockpile-toolbar-btn').click();
    await page.getByTestId('stockpile-draw-btn').click();
    await clickAt(at(0.55, 0.4), at(0.65, 0.4), at(0.65, 0.5));
    await page.mouse.dblclick(...at(0.55, 0.5));
    const result = page.getByTestId('stockpile-result');
    await result.waitFor({ timeout: 30000 });
    t.diagnostic(`volume: ${(await result.innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
    await page.getByTestId('stockpile-toolbar-btn').click();
    await page.getByTestId('raster-analysis-toolbar-btn').click();
    await page.getByTestId('raster-contours-btn').click();
    // The contour lines are a task: the dialog stays until the lines are on the map, or says why there are none
    const dialog = page.locator('.p-dialog').filter({ has: page.locator('.contour-dialog-body') });
    await dialog.getByRole('button', { name: 'Generate', exact: true }).click();
    // This DEM spans a large range: the Hub asks before it makes so many levels
    await page.locator('.p-dialog').filter({ hasText: 'Generate many contour lines?' }).getByRole('button', { name: 'Generate', exact: true }).click();
    const failure = page.getByTestId('contour-error');
    await Promise.race([dialog.waitFor({ state: 'detached', timeout: 60000 }), failure.waitFor({ timeout: 60000 })]);
    assert.equal(await failure.count(), 0, await failure.innerText({ timeout: 100 }).catch(() => ''));
    assert.equal(await page.getByTestId('raster-export').count(), 0, 'no export of the raster');
});

// A photo far from every other file, alone: the map centres on it
test('with the option the popup of a file on the map has no Download and no Open in new tab', async t => {
    const slug = `links-popup-${SUFFIX}`;
    await registry.call('POST', `/orgs/${USER}/ds`, form({ slug, name: slug }));
    try {
        await registry.upload(slug, PHOTO, fs.readFileSync(path.join(DATA, 'images', PHOTO)));
        for (const hideDownloads of [false, true]) {
            const link = await createLink(slug, { hideDownloads });
            const page = await newPage(t);
            await openLink(page, link);
            await page.getByRole('tab', { name: 'Map' }).click();
            await mapReady(page);
            const box = await page.locator('.ol-viewport:visible').first().boundingBox();
            const popup = page.locator('.image-popup').filter({ hasText: PHOTO });
            // The marker is in the middle of the map, or just above it (an icon stands on its point)
            for (const dy of [0, -10, -20, 10]) {
                await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + dy);
                await pause(page, 1000);
                if (await popup.isVisible()) break;
            }
            await popup.waitFor({ timeout: 5000 });
            assert.equal(await popup.getByRole('link', { name: 'Download' }).count(), hideDownloads ? 0 : 1, `hidden: ${hideDownloads}`);
            assert.equal(await popup.getByRole('link', { name: 'Open in new tab' }).count(), hideDownloads ? 0 : 1, `hidden: ${hideDownloads}`);
        }
    } finally {
        await api('DELETE', slug).catch(() => {});
    }
});

// ---- What a visitor and a member may not do --------------------------------------------------------------------------

test('a visitor sees no Share and no Copy Link on a file, a view, a report or the map', async t => {
    const link = await createLink(DS);
    const page = await newPage(t);
    await openLink(page, link);
    await listed(page);
    assert.equal(await header(page).getByRole('button', { name: /share/i }).count(), 0);
    const file = await menuOf(page, thumb(page, ORTHO));
    assert.ok(!file.some(l => /share|copy link/i.test(l)), file.join(' | '));
    await page.click('.saved-views button.group');
    for (const [name, text] of [['Beach view', 'Beach view'], ['Beach report', 'Beach report']]) {
        const item = page.locator('.sidebar').getByText(text, { exact: true }).first();
        await item.waitFor();
        const labels = await menuOf(page, item);
        assert.ok(labels.includes('Open') && !labels.some(l => /share|copy link/i.test(l)), `${name}: ${labels}`);
    }
    await go(page, datasetPath(DS, `/reports/${REPORT_UID}`));
    await page.getByTestId('report-download-pdf').waitFor({ timeout: 40000 });
    assert.equal(await page.getByTestId('report-share').count(), 0);
    await go(page, viewerPath(DS, ORTHO, 'map'));
    await mapReady(page);
    assert.equal(await page.getByTestId('copy-link-toolbar-btn').count(), 0);
    await page.locator('button[aria-label="Plant Health"], button[title="Plant Health"]').first().click();
    await pause(page, 2000);
    assert.equal(await page.locator('button[title="Copy a shareable link with the current settings"]').count(), 0);
});

test('a member with read access sees the Share window without the actions of a link', async t => {
    const page = await newPage(t);
    await signIn(page, MEMBER, USER_PASS);
    await go(page, datasetPath(DS));
    await listed(page);
    await thumb(page, ORTHO).click({ button: 'right' });
    await menuItem(page, 'Share/Embed').click();
    await shareWindow(page).getByTestId('share-members-only').waitFor({ timeout: 20000 });
    assert.equal(await shareWindow(page).getByTestId('share-members-only').innerText(), 'This dataset is Private: only its members can open its address.');
    for (const id of ['share-link-create', 'share-active-link', 'share-links-manage']) assert.equal(await shareWindow(page).getByTestId(id).count(), 0, id);
    assert.equal(await shareWindow(page).getByRole('button', { name: /unlisted/i }).count(), 0);
});

// ---- Views and reports -----------------------------------------------------------------------------------------------

test('Share on a saved view, a report and the map of the view gives addresses a visitor opens', async t => {
    for (const link of await listLinks(DS)) await deleteLink(DS, link);
    await createLink(DS);
    const page = await editor(t);
    await go(page, datasetPath(DS));
    await listed(page);
    await page.click('.saved-views button.group');

    const shareItem = async (name, kind) => {
        const item = page.locator('.sidebar').getByText(name, { exact: true }).first();
        const labels = await menuOf(page, item);
        assert.ok(labels.includes('Share') && labels.includes('Copy Link'), labels.join(' | '));
        await item.click({ button: 'right' });
        await menuItem(page, /^Share$/).click();
        await shareWindow(page).getByTestId('share-link-create').waitFor({ timeout: 20000 });
        await shareWindow(page).getByTestId('share-link-create').click();
        assert.equal(await form_(page).getByTestId('share-link-scope').innerText(), `This link opens the whole dataset, not only this ${kind}.`);
        await form_(page).getByRole('button', { name: 'Cancel' }).click();
        await form_(page).waitFor({ state: 'detached' });
        return copyFromShare(page);
    };
    const viewAddress = await shareItem('Beach view', 'view');
    const reportAddress = await shareItem('Beach report', 'report');
    const [link] = await listLinks(DS);
    assert.equal(viewAddress, `${URL_}/s/${link.token}/views/${VIEW_UID}`);
    assert.equal(reportAddress, `${URL_}/s/${link.token}/reports/${REPORT_UID}`);

    // From the report page
    await go(page, datasetPath(DS, `/reports/${REPORT_UID}`));
    await page.getByTestId('report-share').click();
    await shareWindow(page).getByTestId('share-link-create').waitFor({ timeout: 20000 });
    assert.equal(await copyFromShare(page), reportAddress);

    // From the map of the saved view
    await go(page, datasetPath(DS, `/views/${VIEW_UID}`));
    await mapReady(page);
    await page.getByTestId('copy-link-toolbar-btn').click();
    await page.getByTestId('map-link-share').click();
    await shareWindow(page).getByTestId('share-link-create').waitFor({ timeout: 20000 });
    assert.equal(await copyFromShare(page), viewAddress);

    const visitor = await newPage(t);
    await go(visitor, viewAddress.slice(URL_.length));
    await visitor.waitForURL(/\/r\//);
    await mapReady(visitor);
    assert.equal(await addressOf(visitor).then(a => a.split('#')[0]), datasetPath(DS, `/views/${VIEW_UID}`));
    assert.ok((await visitor.locator('body').innerText()).includes('Beach view'));
    await go(visitor, reportAddress.slice(URL_.length));
    await visitor.waitForURL(/\/r\//);
    await visitor.locator('.report-document').waitFor({ timeout: 40000 });
    assert.ok((await visitor.locator('.report-document').innerText()).includes('Saved pad'));

    // A view that is not there: the page says so, with the way back to the dataset
    await go(visitor, `/s/${link.token}/views/v_nothing1`);
    await visitor.waitForURL(/\/r\//);
    await visitor.getByText(/not found|does not exist|no longer/i).first().waitFor({ timeout: 30000 });
});

// ---- Visibility ------------------------------------------------------------------------------------------------------

test('a dataset with two active links asks before it becomes Unlisted, saying what stops having an effect', async t => {
    const locked = await createLink(VIS_DS, { password: PASSWORD, name: 'Locked' });
    await createLink(VIS_DS);
    const page = await editor(t);
    await go(page, datasetPath(VIS_DS));
    await listed(page);
    await header(page).locator('.visibility-button').click();
    await page.getByRole('menuitem', { name: /Unlisted/ }).click();
    const question = page.locator('.p-dialog').filter({ hasText: 'active share link' });
    await question.waitFor();
    const text = await question.innerText();
    assert.match(text, /This dataset has 2 active share links/);
    assert.match(text, /anyone with the address of the dataset can then open it without their password and end date/i);
    assert.match(text, /Download buttons that a link hides show again/);
    await question.getByRole('button', { name: /unlisted|change|confirm|yes/i }).last().click();
    await question.waitFor({ state: 'detached' });
    await pause(page, 1500);

    const visitor = await newPage(t);
    await go(visitor, `/s/${locked.token}`);
    await passwordField(visitor).waitFor();
    const direct = await newPage(t);
    await go(direct, datasetPath(VIS_DS));
    await listed(direct);
    assert.equal(await sharedTag(direct).count(), 0);
    assert.ok((await downloadControls(direct)).length > 0);
});

test('for an Unlisted dataset the Share links window lists the links and cannot create one', async t => {
    const page = await editor(t);
    await go(page, datasetPath(VIS_DS));
    await listed(page);
    await header(page).locator('.visibility-button').click();
    await page.getByRole('menuitem', { name: /Share links/ }).click();
    await linksWindow(page).getByTestId('share-link').first().waitFor();
    assert.equal(await linksWindow(page).getByTestId('share-link').count(), 2);
    assert.equal(await linksWindow(page).getByTestId('share-link-create').isDisabled(), true);
    assert.equal((await linksWindow(page).getByTestId('share-links-not-private').innerText()).replace(/\s+/g, ' ').trim(),
        'Make the dataset Private first. Addresses of the dataset that you already sent will stop working for people who are not members. Share links continue to work.');
});

// ---- The form: two editors, the limit, the time zone -----------------------------------------------------------------

test('the second editor who saves is told the link changed and can reload; the 51st link is refused in the form', async t => {
    for (const link of await listLinks(DS)) await deleteLink(DS, link);
    await createLink(DS, { name: 'Shared by two' });
    const open = async () => {
        const page = await editor(t);
        await go(page, datasetPath(DS));
        await listed(page);
        await header(page).locator('.visibility-button').click();
        await page.getByRole('menuitem', { name: /Share links/ }).click();
        return page;
    };
    const one = await open();
    const two = await open();
    for (const page of [one, two]) {
        await linksWindow(page).getByRole('button', { name: 'Change the link Shared by two' }).click();
        await form_(page).waitFor();
    }
    await form_(one).getByLabel('Name (optional)').fill('From the first');
    await form_(one).getByRole('button', { name: 'Save' }).click();
    await form_(one).waitFor({ state: 'detached' });
    await form_(two).getByLabel('Name (optional)').fill('From the second');
    await form_(two).getByRole('button', { name: 'Save' }).click();
    const error = form_(two).getByTestId('share-link-error');
    await error.waitFor();
    assert.match(await error.innerText(), /changed/i);
    assert.equal(await form_(two).getByLabel('Name (optional)').inputValue(), 'From the second');
    await form_(two).getByTestId('share-link-reload').click();
    await two.waitForFunction(() => document.querySelector('#shareLinkForm input[type=text]')?.value === 'From the first');
    await form_(two).getByRole('button', { name: 'Cancel' }).click();

    await linksWindow(two).getByTestId('share-link-create').click();
    for (let i = (await listLinks(DS)).length; i < 50; i++) await createLink(DS);
    await form_(two).getByLabel('Name (optional)').fill('One too many');
    await form_(two).getByRole('button', { name: 'Create link' }).click();
    await form_(two).getByTestId('share-link-error').waitFor();
    t.diagnostic(`51st link: ${await form_(two).getByTestId('share-link-error').innerText()}`);
    assert.match(await form_(two).getByTestId('share-link-error').innerText(), /50/);
    assert.equal(await form_(two).getByLabel('Name (optional)').inputValue(), 'One too many');
    for (const link of await listLinks(DS)) await deleteLink(DS, link);
});

test('an editor in another time zone who changes only the name leaves the end date as it was', async t => {
    // 23:30 UTC is the next day east of UTC
    const link = await createLink(DS, { name: 'Zoned', expiresAt: '2099-01-31T23:30:00.000Z' });
    for (const timezoneId of ['Pacific/Kiritimati', 'America/Los_Angeles']) {
        const page = await editor(t, { timezoneId });
        await go(page, datasetPath(DS));
        await listed(page);
        await header(page).locator('.visibility-button').click();
        await page.getByRole('menuitem', { name: /Share links/ }).click();
        await linksWindow(page).getByTestId('share-link').filter({ hasText: /Zoned/ }).getByRole('button', { name: /^Change/ }).click();
        await form_(page).waitFor();
        assert.ok((await form_(page).innerText()).includes(timezoneId));
        await form_(page).getByLabel('Name (optional)').fill(`Zoned ${timezoneId}`);
        await form_(page).getByRole('button', { name: 'Save' }).click();
        await form_(page).waitFor({ state: 'detached' });
        const stored = (await listLinks(DS)).find(l => l.id === link.id);
        assert.equal(Date.parse(stored.expiresAt), Date.parse('2099-01-31T23:30:00.000Z'), timezoneId);
    }
    // A day that is chosen ends at its last instant in the browser's time zone
    const page = await editor(t, { timezoneId: 'America/Los_Angeles' });
    await go(page, datasetPath(DS));
    await listed(page);
    await header(page).locator('.visibility-button').click();
    await page.getByRole('menuitem', { name: /Share links/ }).click();
    await linksWindow(page).getByTestId('share-link').filter({ hasText: /Zoned/ }).getByRole('button', { name: /^Change/ }).click();
    await form_(page).getByLabel('End date (optional)').fill('2099-03-01');
    await form_(page).getByRole('button', { name: 'Save' }).click();
    await form_(page).waitFor({ state: 'detached' });
    assert.equal((await listLinks(DS)).find(l => l.id === link.id).expiresAt, '2099-03-02T07:59:59.999Z');
    await deleteLink(DS, link);
});

// ---- Too many attempts: last, it uses up what the address has for this minute ----------------------------------------

test('after too many wrong passwords the form says how long to wait; a link with no password still opens', async t => {
    const locked = await createLink(DS, { password: PASSWORD });
    const open = await createLink(DS);
    const ended = await createLink(DS, { expiresAt: inSeconds(2) });
    const page = await newPage(t);
    await go(page, `/s/${locked.token}`);
    await passwordField(page).waitFor();
    const button = page.getByRole('button', { name: 'Open', exact: true });
    let attempts = 0;
    let status = 0;
    while (attempts < 12 && status !== 429) {
        await passwordField(page).fill(`wrong ${attempts}`);
        const [answer] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/share/links/open')), passwordField(page).press('Enter')]);
        status = answer.status();
        attempts++;
        await pause(page, 200);
    }
    t.diagnostic(`429 at attempt ${attempts}`);
    assert.equal(status, 429);
    assert.ok(attempts <= 11);
    await page.getByText(/Too many attempts, try again in /).first().waitFor();
    assert.equal(await button.isDisabled(), true);
    if (process.env.HUB_SHOTS) await page.screenshot({ path: path.join(process.env.HUB_SHOTS, 'password-throttled.png') });

    const other = await newPage(t);
    await openLink(other, open);
    await listed(other);
    const stopped = await newPage(t);
    await go(stopped, `/s/${ended.token}`);
    await heading(stopped, ENDED_TEXT).waitFor();
    await go(stopped, `/s/${'A'.repeat(32)}`);
    await heading(stopped, UNKNOWN_TEXT).waitFor();

    await page.waitForFunction(() => ![...document.querySelectorAll('button')].find(b => b.innerText.trim() === 'Open')?.disabled, null, { timeout: 70000 });
    await passwordField(page).fill(PASSWORD);
    await passwordField(page).press('Enter');
    await page.waitForURL(/\/r\//);
});
