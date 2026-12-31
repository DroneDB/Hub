/**
 * The brand of a customer and the custom subdomains, end to end: the Branding page, the shared pages of a visitor, the
 * contrast of the accent colour, the site and its rules, and the administration of the sites. Same environment as
 * smoke.test.mjs; HUB_USER is a server administrator. The Registry has local users (every plan has every feature) and
 * AppSettings:Sites on; sites need AppSettings:Sites:BaseDomain under a name that resolves to this machine, such as
 *
 *   AppSettings__Sites__Enabled=true AppSettings__Sites__BaseDomain=l.localhost
 *   AppSettings__ExternalUrlOverride=http://hub.l.localhost:5121
 *   HUB_URL=http://hub.l.localhost:5121 node --test --test-concurrency=1 e2e/branding.test.mjs
 *
 * Without brands the tests of the brand are skipped, and the ones that say a server without brands stays as it was run.
 * It creates two users with their datasets, and deletes them at the end. HUB_SHOTS is a folder for screenshots.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import {
    DATA, HEADLESS, URL_, appReady, b64, chromeExecutable, createRegistryApi, form, submitSignIn
} from './support/hub.mjs';
import { measureContrast, png, rawRequest, weakFocusRings } from './support/brand.mjs';

const RUN = Date.now().toString(36);
const A = `bra${RUN}`;
const B = `brb${RUN}`;
const MEMBER = `brm${RUN}`;
const PASSWORD = `Pw-${RUN}-1`;
const NAME_A = `Acme Survey ${RUN}`;
const NAME_B = `Borealis ${RUN}`;
const SITE_NAME = `acme-${RUN}`;
const NEW_NAME = `acme2-${RUN}`;
const OTHER_NAME = `boreal-${RUN}`;
const YELLOW = '#facc15';
const PINK = '#be185d';
const LOGO = png(317, 59);
const SHARED = 'shared';
const HIDDEN = 'hidden';
const VIEW_UID = 'v_e2ebrnd1';
const REPORT_UID = 'r_e2ebrnd1';

const features = await fetch(`${URL_}/sys/features`).then(r => r.json());
const skip = features.branding ? false : 'brands are off on this Registry';
const noSites = skip || (features.siteDomain ? false : 'this Registry has no domain for custom subdomains');
const offOnly = features.branding ? 'brands are on on this Registry' : false;

const siteOrigin = name => `${new URL(URL_).protocol}//${name}.${features.siteDomain}:${new URL(URL_).port}`;

const admin = createRegistryApi();
const owner = createRegistryApi();
const other = createRegistryApi();
let browser, share, locked, brandIdA;
const contexts = [];
const pageErrors = [];
const users = [];

async function newPage({ origin = URL_, user, ...options } = {}) {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true, ...options });
    contexts.push(context);
    const page = await context.newPage();
    page.on('pageerror', e => pageErrors.push(`${page.url()}: ${e.message}`));
    if (user) {
        await page.goto(`${origin}/login`);
        await appReady(page);
        await submitSignIn(page, user, PASSWORD);
        await page.waitForURL(/\/r(\/|$)/);
    }
    return page;
}

async function open(page, address) {
    await page.goto(address.startsWith('http') ? address : `${URL_}${address}`);
    await appReady(page);
}

const shot = async (page, name) => {
    if (!process.env.HUB_SHOTS) return;
    fs.mkdirSync(process.env.HUB_SHOTS, { recursive: true });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(process.env.HUB_SHOTS, `${name}.png`) });
};

/** What the page shows of a brand. */
const shown = page => page.evaluate(() => ({
    logo: document.querySelector('#header .logo img')?.getAttribute('src') ?? null,
    header: document.querySelector('#header')?.innerText ?? '',
    title: document.title,
    icons: [...document.querySelectorAll('link[rel~="icon"]')].map(l => l.getAttribute('href') ?? ''),
    poweredBy: !!document.querySelector('#header .powered-by'),
    coloured: !!document.getElementById('hub-brand-colours'),
    text: document.body.innerText
}));

async function assertBranded(page, name, what) {
    await page.locator('#header .logo.brand-logo').waitFor({ timeout: 30000 });
    await page.waitForFunction(n => document.title.includes(n), name, { timeout: 15000 }).catch(() => {});
    const state = await shown(page);
    assert.match(state.logo ?? '', /\/brands\/[^/]+\/logo/, `${what}: the logo of the customer`);
    assert.ok(state.header.includes(name), `${what}: the name in the header (${state.header})`);
    assert.ok(state.title.includes(name), `${what}: the name in the title (${state.title})`);
    assert.ok(state.coloured, `${what}: the accent colour`);
    assert.ok(state.icons.some(i => i.includes('/brands/')), `${what}: the icon of the customer (${state.icons})`);
}

async function assertUnbranded(page, names, what) {
    // A viewer can poll: what matters is that the page had the time to read the dataset
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    const state = await shown(page);
    assert.doesNotMatch(state.logo ?? '', /\/brands\//, `${what}: no logo of a customer`);
    for (const name of names) {
        assert.ok(!state.title.includes(name), `${what}: ${name} is not in the title (${state.title})`);
        assert.ok(!state.header.includes(name), `${what}: ${name} is not in the header`);
    }
    assert.ok(!state.coloured, `${what}: no colour of a customer`);
    assert.ok(!state.icons.some(i => i.includes('/brands/')), `${what}: no icon of a customer`);
}

const fileForm = bytes => form({ file: new Blob([bytes]) });

/** Sends a file of the brand and gives the status and the text of the answer. */
async function sendFile(api, kind, bytes) {
    try {
        await api.call('PUT', `/brand/${kind}`, fileForm(bytes));
        return { status: 200, text: '' };
    } catch (e) {
        return { status: Number(/-> (\d+)/.exec(e.message)?.[1]), text: e.message };
    }
}

const refused = async promise => {
    try {
        await promise;
        return { status: 200, text: '' };
    } catch (e) {
        return { status: Number(/-> (\d+)/.exec(e.message)?.[1]), text: e.message.slice(e.message.indexOf('{')) };
    }
};

async function setColour(api, accentColor) {
    const brand = await api.call('GET', '/brand');
    await api.call('PUT', '/brand', { name: brand.name, accentColor, version: brand.version });
}

async function makeBrand(api, name, accentColor) {
    const brand = await api.call('GET', '/brand');
    await api.call('PUT', '/brand', { name, accentColor, version: brand.version });
    await api.call('PUT', '/brand/logo', fileForm(LOGO));
    await api.call('PUT', '/brand/logo-mail', fileForm(LOGO));
    await api.call('PUT', '/brand/icon', fileForm(png(64, 64)));
    return /\/brands\/([^/]+)\//.exec((await api.call('GET', '/brand')).logoUrl)[1];
}

async function fillDatasets() {
    const ortho = fs.readFileSync(path.join(DATA, 'brighton', 'odm_orthophoto.tif'));
    const base = (org, ds) => `/orgs/${org}/ds/${ds}`;
    for (const [api, org, ds, visibility] of [[owner, A, SHARED, 'Unlisted'], [owner, A, HIDDEN, 'Private'], [other, B, SHARED, 'Unlisted']]) {
        await api.call('POST', `/orgs/${org}/ds`, form({ slug: ds, name: ds, visibility }));
        await api.call('POST', `${base(org, ds)}/obj`, form({ path: 'ortho.tif', file: new Blob([ortho]) }));
        await api.call('POST', `${base(org, ds)}/obj`, form({ path: 'notes.md', file: new Blob(['# Notes\n\n[a link](https://example.test)\n']) }));
    }
    const d = 0.0002;
    const entry = (await owner.call('GET', `${base(A, SHARED)}/list?path=`)).find(e => e.path === 'ortho.tif');
    const ring = entry.polygon_geom.geometry.coordinates[0].slice(0, 4);
    const [lon, lat] = [0, 1].map(i => ring.reduce((sum, p) => sum + p[i], 0) / 4);
    await owner.call('POST', `${base(A, SHARED)}/obj`, form({ path: 'ortho_measurements.geojson', file: new Blob([JSON.stringify({
        type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:4326' } },
        metadata: { version: '3.0', application: 'DroneDB Registry', lastRef: 1 },
        features: [{
            type: 'Feature', id: 'pad',
            geometry: { type: 'Polygon', coordinates: [[[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat - d]]] },
            properties: { id: 'pad', ref: '1', measurementType: 'area', name: 'Pad', createdAt: '2026-11-01T10:00:00.000Z' }
        }]
    })]) }));
    const stamp = '2026-11-01T10:00:00Z';
    const meta = (key, data) => owner.call('POST', `${base(A, SHARED)}/meta/add`, form({ key, data: JSON.stringify(data), path: '' }));
    await meta('views', {
        uid: VIEW_UID, name: 'Site view', v: 1, base: { path: 'ortho.tif', hash: '' }, layers: [], split: { enabled: false, positions: [] },
        view: { center: [lon * 20037508.34 / 180, Math.log(Math.tan((90 + lat) * Math.PI / 360)) / (Math.PI / 180) * 20037508.34 / 180], zoom: 18, rotation: 0 },
        display: { basemap: null }, analysis: { target: null }, createdBy: A, createdAt: stamp, updatedBy: A, updatedAt: stamp
    });
    await meta('reports', {
        uid: REPORT_UID, version: 1, name: 'Site report', templateId: 'standard', title: 'Site report', subtitle: '', preparedBy: 'E2E',
        preparedFor: '', notes: '', sources: [{ file: 'ortho_measurements.geojson', label: 'A' }],
        filter: { groups: [], categories: [], severities: [], statuses: [], kinds: [], owners: [] }, cover: { viewId: VIEW_UID },
        sections: ['cover', 'summary', 'items'].map(kind => ({ kind, enabled: true })), units: null,
        createdBy: A, createdAt: stamp, modifiedAt: stamp
    });
}

const ds = (org, name, rest = '') => `/r/${org}/${name}${rest}`;
const sharedPages = () => [
    ['an unlisted dataset', ds(A, SHARED)],
    ['a viewer', ds(A, SHARED, `/view/${b64('notes.md')}/markdown`)],
    ['the map viewer', ds(A, SHARED, `/view/${b64('ortho.tif')}/map`)],
    ['a saved view', ds(A, SHARED, `/views/${VIEW_UID}`)],
    ['a report', ds(A, SHARED, `/reports/${REPORT_UID}`)]
];

before(async () => {
    browser = await chromium.launch({ headless: HEADLESS, executablePath: chromeExecutable() });
    await admin.signIn();
    if (skip) return;
    for (const name of [A, B, MEMBER]) {
        await admin.call('POST', '/users', { userName: name, password: PASSWORD, email: `${name}@example.test`, roles: [] });
        users.push(name);
    }
    await owner.signIn(A, PASSWORD);
    await other.signIn(B, PASSWORD);
    for (const [api, name] of [[owner, A], [other, B]]) {
        if (!(await api.call('GET', '/orgs')).some(o => o.slug === name)) await api.call('POST', '/orgs', form({ slug: name, name }));
    }
    await owner.call('POST', `/orgs/${A}/members`, { userName: MEMBER, permissions: 1 });
    await fillDatasets();
});

after(async () => {
    for (const c of contexts) await c.close().catch(() => {});
    await browser?.close();
    for (const name of users) await admin.call('DELETE', `/users/${name}`).catch(e => console.log(e.message.slice(0, 300)));
});

// ---- A server without brands ----------------------------------------------------------------------------------------

test('without brands there is no page, no API, no menu entry and nothing new in the header', { skip: offOnly }, async () => {
    for (const address of ['/brand', '/sys/sites']) {
        const res = await rawRequest(`${URL_}${address}`);
        assert.ok([401, 404].includes(res.status), `${address} -> ${res.status}`);
    }
    await admin.call('POST', '/users', { userName: A, password: PASSWORD, roles: [] });
    users.push(A);
    const page = await newPage({ user: A });
    await page.click('button[aria-controls="user_menu"]');
    await page.locator('#user_menu').waitFor();
    assert.doesNotMatch(await page.locator('#user_menu').innerText(), /Branding|Sites/);
    await open(page, '/branding');
    await page.getByText(/not found/i).first().waitFor();
    await owner.signIn(A, PASSWORD);
    await owner.call('POST', `/orgs/${A}/ds`, form({ slug: SHARED, name: SHARED, visibility: 'Unlisted' }));
    const visitor = await newPage();
    await open(visitor, ds(A, SHARED));
    await visitor.getByRole('button', { name: 'Sign In' }).waitFor();
    const state = await shown(visitor);
    assert.ok(!state.poweredBy && !state.coloured && !state.header.includes('Powered'), 'the header is the one of the installation');
    assert.equal(await visitor.locator('#header.brand-pending').count(), 0);
});

// ---- The Branding page ----------------------------------------------------------------------------------------------

test('the owner makes a brand on the Branding page, with a preview before it is saved', { skip }, async () => {
    const page = await newPage({ user: A });
    await page.click('button[aria-controls="user_menu"]');
    await page.click('#user_menu >> text=Branding');
    await page.waitForURL(/\/branding/);
    await page.fill('#brand-name', NAME_A);
    await page.setInputFiles('input[aria-label="Logo file"]', { name: 'logo.png', mimeType: 'image/png', buffer: LOGO });
    await page.setInputFiles('input[aria-label="Icon file"]', { name: 'icon.png', mimeType: 'image/png', buffer: png(64, 64) });
    await page.fill('input[aria-label="Accent colour as a hex value"]', PINK);
    await page.locator('.brand-page').waitFor();
    assert.ok((await page.locator('.brand-preview').innerText()).includes(NAME_A), 'the preview has the name before the save');
    assert.equal((await owner.call('GET', '/brand')).name, null, 'nothing is stored before Save');
    await page.locator('.brand-preview').getByText('Dark', { exact: true }).click();
    assert.equal(await page.locator('.brand-page').getAttribute('data-theme'), 'dark');
    await page.locator('[data-save]').click();
    await page.getByText('Brand saved').waitFor();
    const brand = await owner.call('GET', '/brand');
    assert.equal(brand.name, NAME_A);
    assert.equal(brand.accentColor, PINK);
    assert.ok(brand.logoUrl && brand.iconUrl);
    assert.ok(brand.logoMailUrl, 'the page sends a PNG of the logo for e-mails');
    assert.deepEqual([brand.plan.branding, brand.plan.poweredBy], [true, false]);
    brandIdA = /\/brands\/([^/]+)\//.exec(brand.logoUrl)[1];
    await shot(page, 'local-branding-saved');
    await assertUnbranded(page, [NAME_A.replace('Acme', 'NOPE')], 'the page');
});

test('a member has no Branding page', { skip }, async () => {
    const page = await newPage({ user: MEMBER });
    // The member owns a personal organization: remove it so that the user only is a member
    const member = createRegistryApi();
    await member.signIn(MEMBER, PASSWORD);
    await member.call('DELETE', `/orgs/${MEMBER}`);
    await open(page, '/r');
    await page.click('button[aria-controls="user_menu"]');
    await page.locator('#user_menu').waitFor();
    assert.doesNotMatch(await page.locator('#user_menu').innerText(), /Branding/);
    await open(page, '/branding');
    await page.getByText(/not found/i).first().waitFor();
    assert.equal((await refused(member.call('GET', '/brand'))).status, 403);
});

test('a brand file is cleaned or refused as the logo of an organization is', { skip }, async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="10" onload="alert(1)"><script>alert(2)</script><rect width="40" height="10"/></svg>';
    assert.equal((await sendFile(owner, 'logo-dark', Buffer.from(svg))).status, 200);
    const stored = await rawRequest(`${URL_}${(await owner.call('GET', '/brand')).logoDarkUrl}`);
    assert.equal(stored.status, 200);
    assert.doesNotMatch(stored.text, /<script|onload/i);
    assert.match(String(stored.headers['content-security-policy']), /sandbox|default-src 'none'/);
    assert.equal((await sendFile(owner, 'logo', Buffer.from('<!doctype html><html><script>alert(1)</script></html>'))).status, 400);
    const big = await sendFile(owner, 'logo', Buffer.concat([LOGO, Buffer.alloc(256 * 1024)]));
    assert.ok([400, 413].includes(big.status), `a file over 256 KB -> ${big.status}`);
    assert.equal((await sendFile(owner, 'logo-mail', Buffer.from(svg))).status, 400);
    await owner.call('DELETE', '/brand/logo-dark');
    await owner.call('PUT', '/brand/logo-mail', fileForm(LOGO));

    const page = await newPage({ user: A });
    await open(page, '/branding');
    await page.locator('#brand-name').waitFor();
    const before = (await owner.call('GET', '/brand')).logoUrl;
    await page.setInputFiles('input[aria-label="Logo file"]', { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('<html>no</html>') });
    await page.locator('.brand-file .p-error, .brand-file [role="alert"], .brand-file .field-error').first().waitFor({ timeout: 15000 });
    assert.equal((await owner.call('GET', '/brand')).logoUrl, before);
    await shot(page, 'local-branding-refused-file');
});

// ---- Shared pages ---------------------------------------------------------------------------------------------------

test('a visitor sees the brand of the customer on each shared page', { skip }, async () => {
    const visitor = await newPage();
    for (const [what, address] of sharedPages()) {
        await open(visitor, address);
        await assertBranded(visitor, NAME_A, what);
        // The page itself is there, not a refusal under the right header
        if (what === 'a report') await visitor.locator('h1', { hasText: 'Site report' }).first().waitFor();
        if (what === 'a saved view') await visitor.getByText('Site view').first().waitFor();
        assert.doesNotMatch(await visitor.locator('body').innerText(), /not found|cannot be read/i, what);
        assert.equal((await shown(visitor)).poweredBy, false, `${what}: no "Powered by" when the plan has every feature`);
        await shot(visitor, `local-visitor-${what.replaceAll(' ', '-')}`);
    }
});

test('a share link shows the brand, and its password form does not', { skip }, async () => {
    share = await owner.call('POST', `/orgs/${A}/ds/${HIDDEN}/links`, { hideDownloads: false });
    locked = await owner.call('POST', `/orgs/${A}/ds/${HIDDEN}/links`, { hideDownloads: false, password: 'correct horse battery' });
    const visitor = await newPage();
    await open(visitor, `/s/${share.token}`);
    await assertBranded(visitor, NAME_A, 'a share link');
    const asked = [];
    const stranger = await newPage();
    stranger.on('request', r => asked.push(r.url()));
    await open(stranger, `/s/${locked.token}`);
    await stranger.locator('input[type="password"]').waitFor();
    await assertUnbranded(stranger, [NAME_A], 'the password form');
    assert.deepEqual(asked.filter(u => u.includes('/brands/')), []);
    await shot(stranger, 'local-password-form');
});

test('a refused request tells nothing of a brand', { skip }, async () => {
    for (const address of [`/orgs/${A}/ds/${HIDDEN}`, `/orgs/${A}/ds/nothing-here`]) {
        const res = await rawRequest(`${URL_}${address}`);
        assert.ok(res.status >= 400, `${address} -> ${res.status}`);
        assert.doesNotMatch(res.text, /brand|Acme/i);
    }
    const visitor = await newPage();
    await open(visitor, ds(A, HIDDEN));
    await assertUnbranded(visitor, [NAME_A], 'a private dataset');
});

test('going from one customer to another, and to a page without a brand, keeps nothing and does not reload', { skip }, async () => {
    await makeBrand(other, NAME_B, '#1d4ed8');
    const visitor = await newPage();
    await open(visitor, ds(A, SHARED));
    await assertBranded(visitor, NAME_A, 'customer A');
    const go = address => visitor.evaluate(to => {
        history.pushState({}, '', to);
        dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    }, address);
    await visitor.evaluate(() => { window.stayed = true; });
    await go(ds(B, SHARED));
    await assertBranded(visitor, NAME_B, 'customer B');
    const state = await shown(visitor);
    assert.ok(!state.header.includes(NAME_A) && !state.title.includes(NAME_A) && !state.icons.some(i => i.includes(brandIdA)));
    await go(ds(A, HIDDEN));
    await assertUnbranded(visitor, [NAME_A, NAME_B], 'a private dataset after a branded one');
    assert.ok(await visitor.evaluate(() => window.stayed), 'no reload');
});

test('a signed-in user on the main address sees the installation, and a report has the logo of the customer', { skip }, async () => {
    const page = await newPage({ user: A });
    for (const [what, address] of sharedPages()) {
        await open(page, address);
        await assertUnbranded(page, [NAME_A], `signed in, ${what}`);
    }
    await open(page, ds(A, SHARED, `/reports/${REPORT_UID}`));
    await page.locator('.report-document img[src*="brands"], .report-document img[src^="blob:"]').first().waitFor({ timeout: 30000 })
        ;
    const sources = await page.locator('.report-document img').evaluateAll(images => images.map(i => `${i.naturalWidth}x${i.naturalHeight} ${i.src}`));
    assert.ok(sources.some(s => s.startsWith('317x59 ')), `the report shows the logo of the brand (${sources})`);
    await shot(page, 'local-signed-in-report');
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), page.click('[data-testid="report-download-pdf"]')]);
    const pdf = fs.readFileSync(await download.path()).toString('latin1');
    assert.match(pdf, /\/Width 317\b[\s\S]{0,80}\/Height 59\b/, 'the PDF holds the logo of the brand');
});

test('a visitor gets the legal links on the sign-in page and in the header menu, with a brand', { skip }, async () => {
    const visitor = await newPage();
    await open(visitor, '/login');
    const links = ['Privacy', 'Terms', 'Report abuse'];
    const hasLinks = !!(await visitor.evaluate(() => window.HubOptions?.privacyUrl));
    if (!hasLinks) return;
    for (const label of links) await visitor.getByRole('link', { name: label }).waitFor();
    await open(visitor, ds(A, SHARED));
    await assertBranded(visitor, NAME_A, 'the shared page');
    await visitor.locator('#header .theme-button').click();
    for (const label of links) await visitor.getByRole('link', { name: label }).waitFor();
    await shot(visitor, 'local-visitor-menu');
});

test('an embedded page has no header and no brand', { skip }, async () => {
    const visitor = await newPage();
    await open(visitor, ds(A, SHARED, `/view/${b64('notes.md')}/markdown?embed=1`));
    await visitor.getByText('a link').waitFor();
    assert.equal(await visitor.locator('#header').count(), 0);
    assert.equal((await shown(visitor)).coloured, false);
});

test('while the first read of the dataset runs or fails, the header of a visitor names nobody wrong', { skip }, async () => {
    const visitor = await newPage();
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const root = new RegExp(`/orgs/${A}/ds/${SHARED}(\\?.*)?$`);
    await visitor.route(root, async route => { await held; await route.continue(); });
    await visitor.goto(`${URL_}${ds(A, SHARED)}`);
    await visitor.locator('#header').waitFor({ state: 'attached' });
    await visitor.waitForTimeout(1500);
    assert.equal(await visitor.locator('#header.brand-pending').count(), 1, 'the header waits');
    await shot(visitor, 'local-header-pending');
    release();
    await assertBranded(visitor, NAME_A, 'after the read');

    const busy = await newPage();
    await busy.route(root, route => route.fulfill({ status: 503, headers: { 'Retry-After': '30' }, contentType: 'application/json', body: '{"title":"busy","status":503}' }));
    await busy.goto(`${URL_}${ds(A, SHARED)}`);
    await busy.getByRole('button', { name: 'Sign In' }).waitFor({ timeout: 30000 });
    await busy.waitForTimeout(1000);
    const state = await shown(busy);
    assert.equal(state.logo, null, 'no logo while the brand is not known');
    assert.ok(!/DroneDB|Hub/.test(state.header), `no name of the installation (${state.header})`);
    assert.equal(await busy.locator('#header .theme-button').count(), 1, 'the menu is there');
    await shot(busy, 'local-header-busy');
});

// ---- Accent colours -------------------------------------------------------------------------------------------------

for (const accent of [YELLOW, '#ffffff', '#000000']) {
    for (const scheme of ['light', 'dark']) {
        test(`${accent} in the ${scheme} theme: texts, buttons and the focus ring of the shared page and of Branding are readable`, { skip }, async () => {
            await setColour(owner, accent);
            const problems = {};
            const look = async (page, what) => {
                await page.waitForLoadState('networkidle');
                await page.waitForTimeout(700);
                const { text, controls } = await measureContrast(page);
                const rings = await weakFocusRings(page);
                await shot(page, `local-colour-${accent.slice(1)}-${scheme}-${what}`);
                if (text.length || controls.length || rings.length) problems[what] = { text, controls, rings };
            };
            const visitor = await newPage({ colorScheme: scheme });
            await open(visitor, ds(A, SHARED));
            await assertBranded(visitor, NAME_A, accent);
            await visitor.getByRole('tab', { name: 'Files' }).click();
            await visitor.getByText('notes.md').first().click();
            if (accent === YELLOW) {
                // The colours of a button move to the new ones for a moment
                await visitor.waitForTimeout(800);
                const button = await visitor.locator('#header button[aria-label="Sign In"]').evaluate(b => {
                    const s = getComputedStyle(b);
                    return { fill: s.backgroundColor, color: s.color, edge: s.borderTopColor };
                });
                assert.equal(button.fill, 'rgb(250, 204, 21)', 'a yellow brand has yellow buttons');
                assert.equal(button.color, 'rgb(0, 0, 0)', 'with black text');
                if (scheme === 'light') assert.notEqual(button.edge, button.fill, 'and a visible edge');
            }
            await look(visitor, 'shared');
            const owning = await newPage({ colorScheme: scheme, user: A });
            await open(owning, '/branding');
            await owning.locator('#brand-name').waitFor();
            await look(owning, 'branding');
            if (!noSites) {
                await owner.call('PUT', '/brand/subdomain', { name: SITE_NAME });
                const onSite = await newPage({ colorScheme: scheme });
                await open(onSite, `${siteOrigin(SITE_NAME)}/login`);
                await onSite.getByText(`Sign in to ${NAME_A}`).waitFor();
                await look(onSite, 'sign-in');
            }
            assert.deepEqual(problems, {});
        });
    }
}

test('the accent colour leaves the colours of warnings and deletion alone', { skip }, async () => {
    await setColour(owner, YELLOW);
    const tokens = page => page.evaluate(() => Object.fromEntries(['--ddb-danger', '--ddb-warning', '--ddb-success', '--p-button-danger-background',
        '--p-button-text-danger-color', '--p-button-warn-background', '--p-message-warn-color', '--p-message-error-color']
        .map(name => [name, getComputedStyle(document.documentElement).getPropertyValue(name)])));
    for (const scheme of ['light', 'dark']) {
        const plain = await newPage({ colorScheme: scheme });
        await open(plain, '/login');
        const branded = await newPage({ colorScheme: scheme });
        await open(branded, ds(A, SHARED));
        await assertBranded(branded, NAME_A, 'branded');
        await branded.waitForLoadState('networkidle');
        const [a, b] = [await tokens(plain), await tokens(branded)];
        for (const [name, value] of Object.entries(b)) if (a[name] && value) assert.equal(value, a[name], `${name} (${scheme})`);
    }
    await setColour(owner, PINK);
});

// ---- The custom subdomain -------------------------------------------------------------------------------------------

test('names that cannot be had are refused, and the answer does not say why', { skip: noSites }, async () => {
    await owner.call('DELETE', '/brand/subdomain');
    for (const name of ['ab', '-acme', 'acme-', 'xn--acme', 'a_b', 'a'.repeat(64), 'a.b']) {
        assert.equal((await refused(owner.call('PUT', '/brand/subdomain', { name }))).status, 400, name);
    }
    await other.call('PUT', '/brand/subdomain', { name: OTHER_NAME });
    const answers = [];
    for (const name of ['hub', 'www', 'admin', 'dronedb', OTHER_NAME]) {
        const answer = await refused(owner.call('PUT', '/brand/subdomain', { name }));
        assert.equal(answer.status, 409, name);
        answers.push(answer.text.replace(/"(traceId|instance)":"[^"]*",?/g, ''));
    }
    assert.equal(new Set(answers).size, 1, `one answer for reserved and used names: ${answers}`);
    // A name that somebody else gave up
    await other.call('DELETE', '/brand/subdomain');
    assert.equal((await refused(owner.call('PUT', '/brand/subdomain', { name: OTHER_NAME }))).status, 409, 'released by another customer');
});

test('the owner sets the name on the Branding page, and the logo stays while there is one', { skip: noSites }, async () => {
    const page = await newPage({ user: A });
    await open(page, '/branding');
    await page.fill('#brand-subdomain-name', 'hub');
    await page.getByRole('button', { name: 'Save name' }).click();
    await page.getByText('This name is not available').waitFor();
    await page.fill('#brand-subdomain-name', SITE_NAME);
    await page.getByRole('button', { name: 'Save name' }).click();
    await page.locator('[data-state="active"]').waitFor();
    await shot(page, 'local-subdomain-set');
    assert.equal((await refused(owner.call('DELETE', '/brand/logo'))).status, 409);
    await page.getByRole('button', { name: 'Remove logo' }).click();
    await page.getByText('Remove your custom subdomain first. A site needs a logo.').waitFor();
    assert.equal(await page.locator('.brand-file img').count(), 2, 'the page keeps the logo and the icon');
    assert.ok((await owner.call('GET', '/brand')).logoUrl, 'the logo is still there');
    await shot(page, 'local-logo-removal-refused');
});

test('a name is refused while the brand has no logo', { skip: noSites }, async () => {
    const member = createRegistryApi();
    await member.signIn(MEMBER, PASSWORD);
    await member.call('POST', '/orgs', form({ slug: MEMBER, name: MEMBER }));
    assert.equal((await refused(member.call('PUT', '/brand/subdomain', { name: `nologo-${RUN}` }))).status, 409);
    await member.call('PUT', '/brand', { name: 'No logo', accentColor: PINK, version: 0 });
    const answer = await refused(member.call('PUT', '/brand/subdomain', { name: `nologo-${RUN}` }));
    assert.equal(answer.status, 409);
    assert.match(answer.text, /brandIncomplete/);
    const page = await newPage({ user: MEMBER });
    await open(page, '/branding');
    await page.getByText('Save a name and a logo first').waitFor();
    assert.ok(await page.locator('#brand-subdomain-name').isDisabled());
});

test('the site shows the brand before and after sign-in, in the page itself and in the link preview', { skip: noSites }, async () => {
    const site = siteOrigin(SITE_NAME);
    for (const address of ['/', '/login', ds(A, SHARED)]) {
        const res = await rawRequest(`${site}${address}`);
        assert.equal(res.status, 200, address);
        assert.match(res.text, new RegExp(`<title>${NAME_A}</title>`), `${address}: title`);
        assert.match(res.text, new RegExp(`property="og:title" content="${NAME_A}"`), `${address}: link preview`);
        assert.match(res.text, new RegExp(`property="og:image" content="${site}/brands/`), `${address}: image of the preview`);
        const icons = [...res.text.matchAll(/<link[^>]*rel="?(?:shortcut icon|icon|apple-touch-icon)[^>]*>/gi)].map(m => m[0]);
        assert.ok(icons.length && icons.every(i => i.includes('/brands/')), `${address}: only the icon of the customer (${icons})`);
    }
    const main = await rawRequest(`${URL_}/login`);
    assert.doesNotMatch(main.text, new RegExp(NAME_A), 'the main address is the installation');
    const info = JSON.parse((await rawRequest(`${site}/sys/features`)).text);
    assert.equal(info.site.name, NAME_A);
    assert.equal(info.mainAddress, new URL(URL_).origin);

    const visitor = await newPage();
    await open(visitor, `${site}/login`);
    await visitor.getByText(`Sign in to ${NAME_A}`).waitFor();
    assert.equal(await visitor.title().then(t => t.includes(NAME_A)), true);
    for (const label of ['Privacy', 'Terms', 'Report abuse']) await visitor.getByRole('link', { name: label }).waitFor();
    await shot(visitor, 'local-site-sign-in');
});

test('the site lists only the organizations of its customer and says "not found" for others', { skip: noSites }, async () => {
    const site = siteOrigin(SITE_NAME);
    const page = await newPage({ origin: site, user: A });
    await assertBranded(page, NAME_A, 'the owner on the site');
    await page.getByText(A).first().waitFor();
    await page.waitForLoadState('networkidle');
    assert.ok(!(await shown(page)).text.includes(B), 'no organization of another customer');
    await shot(page, 'local-site-list');
    await open(page, `${site}${ds(B, SHARED)}`);
    await page.getByText(/not found/i).first().waitFor({ timeout: 10000 });
    await shot(page, 'local-site-not-found');
    const visitor = await newPage();
    await open(visitor, `${site}${ds(B, SHARED)}`);
    await visitor.getByText(/not found/i).first().waitFor();
    await assertBranded(visitor, NAME_A, 'the refusal on the site');
});

test('the page of an organization of another customer says "not found" on a site', { skip: noSites }, async () => {
    const page = await newPage({ origin: siteOrigin(SITE_NAME), user: A });
    await open(page, `${siteOrigin(SITE_NAME)}/r/${B}`);
    await page.getByText(/not found/i).first().waitFor({ timeout: 10000 }).catch(async () => {
        await shot(page, 'defect-site-other-organization');
        assert.fail(`the page shows: ${(await page.locator('body').innerText()).replace(/\s+/g, ' ')}`);
    });
});

test('somebody with no organization on the site is told so, with a link to the main address', { skip: noSites }, async () => {
    const site = siteOrigin(SITE_NAME);
    const page = await newPage({ origin: site, user: B });
    await page.getByText('You have no organization here').waitFor();
    const link = page.locator('.site-action');
    assert.ok((await link.getAttribute('href')).startsWith(new URL(URL_).origin));
    assert.ok(!(await shown(page)).text.includes('Create Organization'));
    await shot(page, 'local-site-no-organization');
});

test('the Share window and the OGC addresses give the address of the site, also on the main address', { skip: noSites }, async () => {
    const site = siteOrigin(SITE_NAME);
    for (const origin of [URL_, site]) {
        const page = await newPage({ origin, user: A });
        await open(page, `${origin}${ds(A, SHARED)}`);
        await page.getByRole('tab', { name: 'Files' }).click();
        await page.getByText('ortho.tif').first().click();
        await page.locator('#header').getByRole('button', { name: /share/i }).first().click();
        const dialog = page.locator('.p-dialog').first();
        await dialog.waitFor();
        await page.waitForTimeout(800);
        const addresses = () => dialog.evaluate(d => [...d.querySelectorAll('input, textarea')].map(e => e.value).filter(v => v.includes('http')));
        let found = await addresses();
        assert.ok(found.length && found.every(v => v.includes(site) && !v.includes(new URL(URL_).host)), `${origin}: ${found}`);
        await shot(page, `local-share-window-${origin === URL_ ? 'main' : 'site'}`);
        await dialog.getByRole('combobox').first().click();
        await page.getByRole('option', { name: /WMS/ }).click();
        await page.waitForTimeout(500);
        found = await addresses();
        assert.ok(found.length && found.every(v => v.includes(site)), `${origin} WMS: ${found}`);
    }
});

test('WMS capabilities and STAC give the address they are read from, and the main one for a forged host', { skip: noSites }, async () => {
    const site = siteOrigin(SITE_NAME);
    const siteHost = new URL(site).host;
    const mainHost = new URL(URL_).host;
    const token = `${(await (await fetch(`${URL_}/users/authenticate`, { method: 'POST', body: form({ username: A, password: PASSWORD }) })).json()).token}`;
    const headers = { Authorization: `Bearer ${token}` };
    const addresses = [
        `/orgs/${A}/ds/${SHARED}/wms?SERVICE=WMS&REQUEST=GetCapabilities`,
        `/orgs/${A}/ds/${SHARED}/wfs?SERVICE=WFS&REQUEST=GetCapabilities`,
        `/orgs/${A}/ds/${SHARED}/stac`
    ];
    for (const address of addresses) {
        for (const [host, expected, not] of [[siteHost, siteHost, mainHost], [mainHost, mainHost, siteHost],
            ['evil.example', mainHost, 'evil.example'], [`hub.${features.siteDomain}.evil.example`, mainHost, 'evil.example']]) {
            const res = await rawRequest(`${URL_}${address}`, { host, headers });
            assert.equal(res.status, 200, `${host} ${address}: ${res.text.slice(0, 200)}`);
            assert.ok(res.text.includes(`//${expected}`), `${host} ${address}: has ${expected}`);
            assert.ok(!res.text.includes(`//${not}`), `${host} ${address}: has no ${not}`);
        }
    }
});

test('an unknown name answers 404 for the page, an asset and the API', { skip: noSites }, async () => {
    const page = await rawRequest(`${URL_}/index.html`);
    const asset = /(?:src|href)="(\/[^"]+\.js)"/.exec(page.text)?.[1] ?? '/favicon.ico';
    assert.equal((await rawRequest(`${URL_}${asset}`)).status, 200);
    const unknown = new URL(siteOrigin(`unknown-${RUN}`)).host;
    for (const address of ['/', '/login', asset, '/sys/features', `/orgs/${A}/ds/${SHARED}`, `/brands/${brandIdA}/logo`]) {
        assert.equal((await rawRequest(`${URL_}${address}`, { host: unknown })).status, 404, address);
    }
});

test('a change of the name asks first, and the old name is gone at once', { skip: noSites }, async () => {
    const page = await newPage({ user: A });
    await open(page, '/branding');
    await page.fill('#brand-subdomain-name', NEW_NAME);
    await page.getByRole('button', { name: 'Change' }).click();
    const dialog = page.locator('.p-dialog');
    await dialog.waitFor();
    const question = await dialog.innerText();
    for (const word of [/stop at once/i, /invitations/i, /other programs|QGIS/i]) assert.match(question, word);
    await shot(page, 'local-change-question');
    await page.keyboard.press('Escape');
    assert.equal((await owner.call('GET', '/brand')).subdomain.name, SITE_NAME, 'Escape keeps the name');
    await page.getByRole('button', { name: 'Change' }).click();
    await page.locator('.p-dialog [data-confirm]').click();
    await page.getByText(`${NEW_NAME}.${features.siteDomain}`).first().waitFor();
    for (const address of ['/', '/sys/features']) {
        assert.equal((await rawRequest(`${siteOrigin(SITE_NAME)}${address}`)).status, 404, address);
        assert.equal((await rawRequest(`${siteOrigin(NEW_NAME)}${address}`)).status, 200, address);
    }
});

test('the owner who changes the name on the own site is taken to the new address', { skip: noSites }, async () => {
    const page = await newPage({ origin: siteOrigin(NEW_NAME), user: A });
    await open(page, `${siteOrigin(NEW_NAME)}/branding`);
    await page.fill('#brand-subdomain-name', SITE_NAME.replace('acme', 'acme3'));
    await page.getByRole('button', { name: 'Change' }).click();
    assert.match(await page.locator('.p-dialog').innerText(), /sign in again/i);
    await page.locator('.p-dialog [data-confirm]').click();
    const next = siteOrigin(SITE_NAME.replace('acme', 'acme3'));
    await page.waitForURL(u => u.href.startsWith(next), { timeout: 30000 });
    await appReady(page);
    await page.getByRole('button', { name: 'Login' }).waitFor();
    await shot(page, 'local-moved-site');
});

test('an administrator lists the sites, stops one after a question and starts it again', { skip: noSites }, async () => {
    const name = SITE_NAME.replace('acme', 'acme3');
    const page = await newPage();
    await open(page, '/login');
    await submitSignIn(page, process.env.HUB_USER || 'admin', process.env.HUB_PASS || 'password123');
    await page.waitForURL(/\/r(\/|$)/);
    await page.click('button[aria-controls="user_menu"]');
    await page.click('#user_menu >> text=Sites');
    await page.waitForURL(/\/admin\/sites/);
    const row = page.locator(`tr[data-site="${name}"]`);
    await row.waitFor();
    assert.match(await row.innerText(), new RegExp(`${NAME_A}[\\s\\S]*Open`));
    await shot(page, 'local-sites');
    await row.getByRole('button', { name: /Stop/ }).click();
    await page.locator('.p-dialog').waitFor();
    assert.equal((await rawRequest(`${siteOrigin(name)}/`)).status, 200, 'not stopped before the answer');
    await page.locator('.p-dialog [data-confirm]').click();
    await row.getByRole('button', { name: /Start/ }).waitFor();
    for (const address of ['/', '/sys/features', ds(A, SHARED)]) assert.equal((await rawRequest(`${siteOrigin(name)}${address}`)).status, 404, address);
    await shot(page, 'local-sites-stopped');
    await row.getByRole('button', { name: /Start/ }).click();
    await row.getByRole('button', { name: /Stop/ }).waitFor();
    assert.equal((await rawRequest(`${siteOrigin(name)}/`)).status, 200);
    assert.equal((await refused(owner.call('GET', '/sys/sites'))).status, 403, 'only an administrator');
    const stranger = await newPage({ user: A });
    await open(stranger, '/admin/sites');
    await stranger.waitForTimeout(1500);
    assert.equal(await stranger.locator('tr[data-site]').count(), 0);
});

test('addresses of the main host that were shared before still answer there', { skip: noSites }, async () => {
    for (const address of [`/orgs/${A}/ds/${SHARED}`, ds(A, SHARED), `/s/${share.token}`, ds(A, SHARED, `/view/${b64('notes.md')}/markdown?embed=1`)]) {
        const res = await rawRequest(`${URL_}${address}`);
        assert.equal(res.status, 200, `${address} -> ${res.status} ${res.headers.location ?? ''}`);
    }
});

test('the pages have thrown no error', () => assert.deepEqual(pageErrors, []));
