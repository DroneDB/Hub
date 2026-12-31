/**
 * Dialog focus, end to end, and the report surfaces
 * (the live page, the editor, the PDF progress, the organization Report settings; tests 7 to 11):
 * drives the real Hub in Chromium against a running Registry. Not part of `npm test` (needs a
 * server); same environment and conventions as smoke.test.mjs:
 *
 *   HUB_URL=http://localhost:5100 node --test e2e/a11y.test.mjs
 *
 * It creates (then deletes) a throw-away dataset in HUB_USER's organisation for the dataset
 * list scenario.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import {
    DATA, HEADLESS, URL_, USER, appReady, chromeExecutable, createRegistryApi, form, signIn, submitSignIn
} from './support/hub.mjs';

const DS = `a11y-${Date.now().toString(36)}`;

const registry = createRegistryApi();
let browser;
const contexts = [];

async function newPage() {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    contexts.push(context);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e));
    return { page, errors, context };
}

/** Whether the focus is inside `selector` (a dialog). */
const focusInside = (page, selector) => page.evaluate(s => !!document.activeElement?.closest(s), selector);

/** The focus is in the dialog, and stays there over `tabs` presses of Tab. */
async function assertTrapped(page, selector, tabs = 12) {
    assert.ok(await focusInside(page, selector), `focus is inside ${selector} when it opens`);
    for (let i = 0; i < tabs; i++) {
        await page.keyboard.press('Tab');
        assert.ok(await focusInside(page, selector), `focus is inside ${selector} after Tab ${i + 1}`);
    }
}

before(async () => {
    await registry.signIn();
    await registry.resetPreferences();
    await registry.call('POST', `/orgs/${USER}/ds`, form({ slug: DS, name: DS }));
    browser = await chromium.launch({ headless: HEADLESS, executablePath: chromeExecutable() });
});

after(async () => {
    for (const c of contexts) await c.close().catch(() => {});
    await browser?.close();
    try { await registry.call('DELETE', `/orgs/${USER}/ds/${DS}`); } catch { /* best effort */ }
});

test('1. Preferences opened with the keyboard from the user menu takes the focus and keeps it', async () => {
    const { page } = await newPage();
    await signIn(page);
    await page.focus('button[aria-controls="user_menu"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#user_menu', { state: 'visible' });
    const appearance = () => page.evaluate(() => localStorage.getItem('ddb.appearance'));
    const before = await appearance();
    // An administrator has every entry of the menu: more than a dozen before Preferences
    for (let i = 0; i < 30; i++) {
        const focused = await page.evaluate(() => document.querySelector('#user_menu [data-p-focused="true"]')?.textContent || '');
        if (/Preferences/.test(focused)) break;
        // On the way, the Theme row: Right moves the theme on, Left back, and the menu stays open with the focus
        if (/Theme/.test(focused)) {
            await page.keyboard.press('ArrowRight');
            assert.notEqual(await appearance(), before, 'Right on the Theme row changes the theme');
            await page.keyboard.press('ArrowLeft');
            assert.equal(await appearance(), before ?? 'system', 'Left on the Theme row moves it back');
            assert.ok(await page.isVisible('#user_menu'), 'the menu stays open');
        }
        await page.keyboard.press('ArrowDown');
    }
    await page.keyboard.press('Enter');
    await page.waitForSelector('#preferencesDialog #pref-measurement-units', { timeout: 15000 });
    await page.waitForTimeout(400);
    await assertTrapped(page, '#preferencesDialog');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#preferencesDialog', { state: 'detached' });
    assert.ok(await page.evaluate(() => document.activeElement?.matches('button[aria-controls="user_menu"]')), 'focus is back on the user menu button');
});

test('2. Preferences opened with the mouse takes the focus and keeps it', async () => {
    const { page } = await newPage();
    await signIn(page);
    await page.click('button[aria-controls="user_menu"]');
    await page.click('#user_menu >> text=Preferences');
    await page.waitForSelector('#preferencesDialog #pref-measurement-units', { timeout: 15000 });
    await page.waitForTimeout(400);
    await assertTrapped(page, '#preferencesDialog');
});

test('3. Manage Roles opened with Enter takes the focus and keeps it', async () => {
    const { page } = await newPage();
    await signIn(page);
    await page.goto(`${URL_}/admin/users`);
    await appReady(page);
    await page.focus('button:has-text("Manage Roles")');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#roleManagementDialog', { timeout: 15000 });
    await page.waitForTimeout(400);
    await assertTrapped(page, '#roleManagementDialog');
});

test('4. Create Organization gives the focus back to its button when it closes', async () => {
    const { page } = await newPage();
    await signIn(page);
    await page.goto(`${URL_}/r`);
    await appReady(page);
    const button = 'button:visible:has-text("Create Organization")';
    await page.focus(button);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.p-dialog', { timeout: 15000 });
    await page.waitForTimeout(400);
    assert.ok(await focusInside(page, '.p-dialog'), 'focus is inside the dialog');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.p-dialog', { state: 'detached' });
    assert.ok(await page.evaluate(() => /Create Organization/.test(document.activeElement?.textContent || '')), 'focus is back on Create Organization');
});

test('5. a dataset opens with Tab and Enter, and Shift+F10 opens its menu', async () => {
    const { page, errors } = await newPage();
    await signIn(page);
    await page.goto(`${URL_}/r/${USER}`);
    await appReady(page);
    const link = `a.ds-name[href$="/${DS}"]`;
    await page.waitForSelector(link, { timeout: 15000 });
    await page.focus(link);
    await page.keyboard.press('Shift+F10');
    await page.waitForSelector('.p-contextmenu:visible', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.focus(link);
    await Promise.all([page.waitForURL(new RegExp(`/r/${USER}/${DS}$`), { timeout: 15000 }), page.keyboard.press('Enter')]);
    assert.deepEqual(errors, []);
});

test('6. Map Settings: Escape with the basemap list open closes only the list, a second Escape the dialog', async () => {
    const { page, errors } = await newPage();
    await signIn(page);
    await page.goto(`${URL_}/r/${USER}/${DS}`);
    await appReady(page);
    await page.click('.tab-buttons-strip >> text=Map');
    await page.click('button[aria-label="Map Settings"]', { timeout: 30000 });
    await page.waitForSelector('#map-settings', { timeout: 15000 });
    await page.click('#map-settings-dialog-basemap');
    await page.waitForSelector('#map-settings-dialog-basemap[aria-expanded="true"]', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('#map-settings-dialog-basemap[aria-expanded="false"]', { timeout: 5000 });
    assert.equal(await page.locator('#map-settings').count(), 1, 'the dialog stays open');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#map-settings', { state: 'detached', timeout: 10000 });
    assert.deepEqual(errors, []);
});

// ---- Annotation reports: the live page, the editor, the PDF progress and the Report settings dialogs -----------------

const REPORT_UID = 'r_a11yrept';
const REPORT_NAME = 'A11y report';
let reportReady = false;

/** A report on the throw-away dataset: one image (the cover view's base), a numbered measurement file, a saved view and the definition. */
async function ensureReport() {
    if (reportReady) return;
    const square = (lon, lat, d) => ({ type: 'Polygon', coordinates: [[[lon - d, lat - d], [lon + d, lat - d], [lon + d, lat + d], [lon - d, lat + d], [lon - d, lat - d]]] });
    const document = {
        type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:4326' } }, metadata: { version: '3.0', application: 'DroneDB Registry', lastRef: 2 },
        features: [
            { type: 'Feature', id: 'a11y-one', geometry: square(-91.99406, 46.84259, 0.00004), properties: { id: 'a11y-one', ref: '1', measurementType: 'area', name: 'Pile north', createdAt: '2026-11-01T10:00:00.000Z', category: 'defect', severity: 'high', status: 'open', description: 'A **cracked** pile' } },
            { type: 'Feature', id: 'a11y-two', geometry: { type: 'Point', coordinates: [-91.99346, 46.8427] }, properties: { id: 'a11y-two', ref: '2', measurementType: 'point', name: 'Marker', createdAt: '2026-11-01T10:10:00.000Z', status: 'resolved' } }
        ]
    };
    const view = { uid: 'v_a11ycove', name: 'Cover', v: 1, base: { path: 'DJI_0018.JPG', hash: '' }, layers: [], split: { enabled: false, positions: [] },
        view: { center: [-10240747.5, 5916436.4], zoom: 18, rotation: 0 }, display: { basemap: null }, analysis: { target: null }, createdBy: USER, createdAt: '2026-11-01T10:00:00Z', updatedBy: USER, updatedAt: '2026-11-01T10:00:00Z' };
    const definition = {
        uid: REPORT_UID, version: 1, name: REPORT_NAME, templateId: 'standard', title: 'Accessibility report', subtitle: '', preparedBy: '', preparedFor: '', notes: '',
        sources: [{ file: 'measurements.geojson', label: 'A' }], filter: { groups: [], categories: [], severities: [], statuses: [], kinds: [], owners: [] }, cover: { viewId: view.uid },
        sections: ['cover', 'summary', 'overview', 'tables', 'items', 'notes'].map(kind => ({ kind, enabled: true })), units: null,
        createdBy: USER, createdAt: '2026-11-01T10:00:00Z', modifiedAt: '2026-11-01T10:00:00Z'
    };
    const image = fs.readFileSync(path.join(DATA, 'images', 'DJI_0018.JPG'));
    await registry.call('POST', `/orgs/${USER}/ds/${DS}/obj`, form({ path: 'DJI_0018.JPG', file: new Blob([image]) }));
    await registry.call('POST', `/orgs/${USER}/ds/${DS}/obj`, form({ path: 'measurements.geojson', file: new Blob([JSON.stringify(document)]) }));
    for (const [key, data] of [['views', view], ['reports', definition]]) await registry.call('POST', `/orgs/${USER}/ds/${DS}/meta/add`, form({ key, data: JSON.stringify(data), path: '' }));
    reportReady = true;
}

let adminSession;
/** A signed-in page for the report tests: the sign-in is made once (the Registry limits the sign-ins of a minute). */
async function reportPage({ viewport } = {}) {
    if (!adminSession) {
        const first = await newPage();
        await signIn(first.page);
        adminSession = await first.context.storageState();
    }
    const context = await browser.newContext({ viewport: viewport ?? { width: 1400, height: 900 }, storageState: adminSession });
    contexts.push(context);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e));
    return { page, errors, context };
}

async function openReportPage(page) {
    await ensureReport();
    await page.goto(`${URL_}/r/${USER}/${DS}/reports/${REPORT_UID}`);
    await appReady(page);
    await page.waitForSelector(`h1:has-text("${REPORT_NAME}")`, { timeout: 30000 });
    await page.waitForSelector('.report-document table', { timeout: 30000 });
}

test('7. the live page of a report has one h1, named regions, tables with a caption and headers, images with alt text, and chips that say their value', async () => {
    const { page, errors } = await reportPage();
    await openReportPage(page);
    // The figures (the snapshots) come when they are in view: bring them all in
    for (const figure of await page.locator('.report-document figure').all()) await figure.scrollIntoViewIfNeeded();
    await page.waitForSelector('.report-document figure img', { timeout: 30000 });
    await page.waitForTimeout(1500);
    const facts = await page.evaluate(() => ({
        h1: document.querySelectorAll('h1').length,
        article: !!document.querySelector('article[aria-label]'),
        imagesWithoutAlt: [...document.querySelectorAll('.report-document img')].filter(i => !i.getAttribute('alt')?.trim()).length,
        tables: [...document.querySelectorAll('.report-document table')].map(t => ({ caption: !!t.querySelector('caption')?.textContent.trim(), headers: t.querySelectorAll('th[scope], thead th').length })),
        levels: [...document.querySelectorAll('.report-document h2, .report-document h3')].map(h => Number(h.tagName[1])),
        statuses: [...document.querySelectorAll('.report-document .p-tag, .report-document .p-chip, .report-document [class*=chip]')].map(c => c.textContent.trim())
    }));
    assert.equal(facts.h1, 1, 'one h1: the name of the report');
    assert.ok(facts.article, 'the document is a named article');
    assert.equal(facts.imagesWithoutAlt, 0, 'every image has alt text');
    assert.ok(facts.tables.length > 0 && facts.tables.every(t => t.caption && t.headers > 0), `every table has a caption and column headers (${JSON.stringify(facts.tables)})`);
    assert.ok(facts.levels.every((l, i) => i === 0 || l - facts.levels[i - 1] <= 1), `no heading level is skipped (${facts.levels})`);
    assert.ok(facts.statuses.every(s => s.length > 0), 'a chip is never a colour alone');
    assert.deepEqual(errors, []);
});

test('8. the live page has no horizontal scroll at 360 px, a table scrolls inside its own region', async () => {
    const { page } = await reportPage({ viewport: { width: 360, height: 800 } });
    await openReportPage(page);
    await page.waitForTimeout(1000);
    const overflow = await page.evaluate(() => ({ page: document.documentElement.scrollWidth - document.documentElement.clientWidth, body: document.body.scrollWidth - window.innerWidth }));
    assert.ok(overflow.page <= 0 && overflow.body <= 0, `the page does not scroll sideways (${JSON.stringify(overflow)})`);
});

test('9. Edit opens the report editor with the focus inside, Tab stays in it, Escape closes it and the focus goes back to Edit', async () => {
    const { page } = await reportPage();
    await openReportPage(page);
    await page.focus('[data-testid="report-edit"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.p-dialog #report-name', { timeout: 15000 });
    await page.waitForTimeout(400);
    await assertTrapped(page, '.p-dialog', 30);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.p-dialog', { state: 'detached' });
    assert.ok(await page.evaluate(() => document.activeElement?.matches('[data-testid="report-edit"]')), 'focus is back on Edit');
});

test('10. the PDF progress dialog takes the focus, Escape cancels it, and the focus goes back to Download PDF', async () => {
    const { page, context } = await reportPage();
    // Slow thumbnails and tiles: the dialog is on screen long enough to be looked at
    await context.route('**/thumb*', async route => { await new Promise(r => setTimeout(r, 4000)); await route.continue().catch(() => {}); });
    await openReportPage(page);
    await page.focus('[data-testid="report-download-pdf"]');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#reportPdfProgress', { timeout: 10000 });
    assert.ok(await focusInside(page, '#reportPdfProgress'), 'focus is in the progress dialog');
    assert.equal(await page.locator('#reportPdfProgress [role=status]').count(), 1, 'the progress is announced');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#reportPdfProgress', { state: 'detached', timeout: 5000 });
    // The button is enabled again once the cancelled PDF has ended: the focus comes back then
    await page.waitForFunction(() => document.activeElement?.matches('[data-testid="report-download-pdf"]'), null, { timeout: 8000 }).catch(() => {});
    const active = await page.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.className}`.slice(0, 80));
    assert.ok(await page.evaluate(() => document.activeElement?.matches('[data-testid="report-download-pdf"]')), `focus is back on Download PDF (it is on ${active})`);
});

test('11. Report settings opened with the keyboard takes the focus and keeps it, its two tabs are tabs, Escape closes it', async () => {
    const { page } = await reportPage();
    await page.goto(`${URL_}/r`);
    await appReady(page);
    const button = page.locator('button:has-text("Report settings"), [aria-label="Report settings"]').first();
    await button.waitFor();
    await button.focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.p-dialog #report-template-name', { timeout: 15000 });
    await page.waitForTimeout(400);
    await assertTrapped(page, '.p-dialog', 40);
    const tabs = await page.locator('.p-dialog [role=tab]').allInnerTexts();
    assert.deepEqual(tabs.map(t => t.trim()), ['Templates', 'Annotation schema']);
    for (const field of await page.locator('.p-dialog input[id^="report-template-"]:not([type=file])').all()) {
        const id = await field.getAttribute('id');
        assert.ok(await page.locator(`.p-dialog label[for="${id}"]`).count() > 0 || await field.getAttribute('aria-label'), `the field ${id} has a label`);
    }
    await page.keyboard.press('Escape');
    await page.waitForSelector('.p-dialog', { state: 'detached' });
});

// ---- Teams ----------------------------------------------------------------------------------------------------------

/** No sideways scroll, and each field and button of `scope` has a name. */
async function assertPhonePage(page, scope) {
    const facts = await page.evaluate(selector => {
        const shown = e => e.getClientRects().length > 0 && !e.closest('[aria-hidden="true"]');
        const named = e => e.textContent.trim() || e.getAttribute('aria-label') || e.getAttribute('aria-labelledby')
            || e.getAttribute('title') || e.closest('label') || (e.id && document.querySelector(`label[for="${e.id}"]`));
        return {
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            h1: document.querySelectorAll('h1').length,
            unnamed: [...document.querySelectorAll(`${selector} :is(button, a[href], input, [role=combobox])`)]
                .filter(e => shown(e) && !named(e)).map(e => e.outerHTML.slice(0, 160))
        };
    }, scope);
    assert.ok(facts.overflow <= 0, `no horizontal scroll (${facts.overflow}px)`);
    assert.equal(facts.h1, 1);
    assert.deepEqual(facts.unnamed, []);
}

const invitationsOff = async () => !(await (await fetch(`${URL_}/sys/features`)).json()).invitations;

test('14. People fits 320 px, and Invite opens with the keyboard, keeps the focus and gives it back', async t => {
    if (await invitationsOff()) return t.skip('invitations are off on this Registry');
    const { page, errors } = await reportPage({ viewport: { width: 320, height: 640 } });
    await page.goto(`${URL_}/people`);
    await appReady(page);
    await page.waitForSelector('[data-invite]', { timeout: 30000 });
    await page.waitForTimeout(800);
    await assertPhonePage(page, '.people-page');
    const invite = page.locator('button[data-invite]:visible, [data-invite] button:visible').first();
    await invite.focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.p-dialog #invite-emails', { timeout: 15000 });
    await page.waitForTimeout(400);
    await assertTrapped(page, '.p-dialog', 20);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the form fits');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.p-dialog', { state: 'detached' });
    assert.ok(await page.evaluate(() => !!document.activeElement?.closest('[data-invite]')), 'focus is back on Invite');
    assert.deepEqual(errors, []);
});

test('15. the invitation page fits 320 px, for a link that is open and for one that is not', async t => {
    if (await invitationsOff()) return t.skip('invitations are off on this Registry');
    const links = ['/invite/unknown-link'];
    const org = `a11yteam-${Date.now().toString(36)}`;
    await registry.call('POST', '/orgs', form({ slug: org, name: org }));
    try {
        const { results } = await registry.call('POST', '/team/invitations',
            { emails: [`${org}@example.test`], organizations: [{ slug: org, permissions: 0 }] });
        // Only a server without e-mail gives the link
        if (results[0].acceptUrl) links.push(new URL(results[0].acceptUrl, URL_).pathname);
        for (const link of links) {
            const { page, errors } = await newPage();
            await page.setViewportSize({ width: 320, height: 640 });
            await page.goto(`${URL_}${link}`);
            await appReady(page);
            await page.waitForSelector('.invite-page h1', { timeout: 30000 });
            await assertPhonePage(page, '.invite-page');
            assert.deepEqual(errors, []);
        }
    } finally {
        await registry.call('DELETE', `/orgs/${org}`);
    }
});

// ---- Jobs console ---------------------------------------------------------------------------------------------------

test('12. every tab of the Jobs console is a selected tab over a panel, and its controls have a name', async () => {
    const { page, errors } = await reportPage();
    for (const id of ['overview', 'queues', 'tasks', 'failures', 'recurring', 'servers', 'storage']) {
        await page.goto(`${URL_}/admin/jobs${id === 'overview' ? '' : `/${id}`}`);
        await appReady(page);
        await page.waitForSelector(`#jobs-tab-${id}[aria-selected="true"]`, { timeout: 30000 });
        await page.waitForSelector('#jobs-panel > *', { timeout: 30000 });
        await page.waitForTimeout(1500);
        const facts = await page.evaluate(() => {
            const shown = e => e.getClientRects().length > 0;
            const named = e => e.textContent.trim() || e.getAttribute('aria-label') || e.getAttribute('aria-labelledby')
                || e.getAttribute('title') || e.closest('label') || (e.id && document.querySelector(`label[for="${e.id}"]`))
                || e.getAttribute('placeholder');
            return {
                h1: document.querySelectorAll('h1').length,
                selected: document.querySelectorAll('.jobs-page [role=tab][aria-selected="true"]').length,
                unnamed: [...document.querySelectorAll('.jobs-page :is(button, a[href], input, [role=combobox])')]
                    .filter(e => shown(e) && !named(e)).map(e => e.outerHTML.slice(0, 160))
            };
        });
        assert.deepEqual(facts, { h1: 1, selected: 1, unnamed: [] }, `tab ${id}`);
    }
    assert.deepEqual(errors, []);
});

test('13. a job opens from its row with the keyboard: the drawer keeps the focus, Escape gives it back to the row', async t => {
    const { page, errors } = await reportPage();
    let found = false;
    // Whatever this Registry has: a task of its history, or a job of its own that ran
    for (const address of ['tasks', 'tasks?kind=system&state=Succeeded']) {
        await page.goto(`${URL_}/admin/jobs/${address}`);
        await appReady(page);
        found = await page.waitForSelector('#jobs-panel tbody .row-open', { timeout: 10000 }).then(() => true, () => false);
        if (found) break;
    }
    if (!found) return t.skip('this Registry has no job to open');
    const opener = page.locator('#jobs-panel tbody .row-open').first();
    await opener.focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.job-drawer .job-run', { timeout: 15000 });
    await page.waitForTimeout(400);
    await assertTrapped(page, '.job-drawer', 20);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.job-drawer', { state: 'detached', timeout: 10000 });
    assert.ok(await page.evaluate(() => document.activeElement?.matches('#jobs-panel tbody .row-open')), 'focus is back on the row');
    assert.deepEqual(errors, []);
});

// ---- Branding and sites ---------------------------------------------------------------------------------------------

/** The focusable controls of `scope` that Tab does not reach, and those without a name. */
async function keyboardFacts(page, scope) {
    const wanted = await page.evaluate(s => {
        const shown = e => e.getClientRects().length > 0 && !e.disabled && e.tabIndex >= 0;
        const controls = [...document.querySelectorAll(`${s} :is(button, a[href], input, [role=combobox])`)].filter(shown);
        controls.forEach((e, i) => { e.dataset.keyboard = String(i); });
        const named = e => e.textContent.trim() || e.getAttribute('aria-label') || e.getAttribute('aria-labelledby')
            || e.getAttribute('title') || (e.id && document.querySelector(`label[for="${e.id}"]`));
        return { count: controls.length, unnamed: controls.filter(e => !named(e)).map(e => e.outerHTML.slice(0, 160)) };
    }, scope);
    await page.evaluate(() => document.activeElement?.blur());
    const reached = new Set();
    for (let i = 0; i < wanted.count * 2 + 25; i++) {
        await page.keyboard.press('Tab');
        const key = await page.evaluate(() => document.activeElement?.dataset?.keyboard);
        if (key !== undefined) reached.add(key);
    }
    return { unnamed: wanted.unnamed, missed: wanted.count - reached.size };
}

const noSideScroll = page => page.evaluate(() => [document.scrollingElement, ...document.querySelectorAll('.page-scroll')]
    .every(e => e.scrollWidth <= e.clientWidth + 1));

/** A user with a brand and, when the server has a domain for them, a custom subdomain; removed at the end. */
async function withBrand(t, run) {
    const features = await fetch(`${URL_}/sys/features`).then(r => r.json());
    if (!features.branding) return t.skip('brands are off on this Registry');
    const name = `a11yb${Date.now().toString(36)}`;
    const password = `Pw-${name}`;
    await registry.call('POST', '/users', { userName: name, password, roles: [] });
    try {
        const owner = createRegistryApi();
        await owner.signIn(name, password);
        if (!(await owner.call('GET', '/orgs')).some(o => o.slug === name)) await owner.call('POST', '/orgs', form({ slug: name, name }));
        await owner.call('PUT', '/brand', { name: 'Keyboard Land', accentColor: '#be185d', version: 0 });
        const logo = fs.readFileSync(path.join(import.meta.dirname, '..', 'webapp', 'public', 'images', 'email-logo.png'));
        await owner.call('PUT', '/brand/logo', form({ file: new Blob([logo]) }));
        if (features.siteDomain) await owner.call('PUT', '/brand/subdomain', { name });
        const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
        contexts.push(context);
        const page = await context.newPage();
        await page.goto(`${URL_}/login`);
        await appReady(page);
        await submitSignIn(page, name, password);
        await page.waitForURL(/\/r(\/|$)/);
        await run({ page, name, features });
    } finally {
        await registry.call('DELETE', `/users/${name}`);
    }
}

test('14. every control of Branding has a name and is reached with Tab, a file is chosen with Enter, and 320 px do not scroll sideways', async t => {
    await withBrand(t, async ({ page }) => {
        await page.goto(`${URL_}/branding`);
        await appReady(page);
        await page.waitForSelector('#brand-name');
        assert.deepEqual(await keyboardFacts(page, '.branding-page'), { unnamed: [], missed: 0 });
        await page.getByRole('button', { name: /Replace logo|Upload logo/ }).first().focus();
        const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }), page.keyboard.press('Enter')]);
        assert.ok(chooser);
        await page.setViewportSize({ width: 320, height: 640 });
        await page.waitForTimeout(500);
        assert.ok(await noSideScroll(page), 'no sideways scroll at 320 px');
    });
});

test('15. a site is stopped with the keyboard: the question keeps the focus, Escape gives it back; 320 px do not scroll sideways', async t => {
    await withBrand(t, async ({ name, features }) => {
        if (!features.siteDomain) return;
        const { page } = await reportPage();
        await page.goto(`${URL_}/admin/sites`);
        await appReady(page);
        const stop = page.locator(`tr[data-site="${name}"] button`);
        await stop.waitFor();
        assert.deepEqual(await keyboardFacts(page, '.sites-page'), { unnamed: [], missed: 0 });
        await stop.focus();
        await page.keyboard.press('Enter');
        await page.waitForSelector('.p-dialog');
        await page.waitForTimeout(400);
        await assertTrapped(page, '.p-dialog', 6);
        await page.keyboard.press('Escape');
        await page.waitForSelector('.p-dialog', { state: 'detached' });
        assert.ok(await stop.evaluate(e => e === document.activeElement), 'focus is back on Stop');
        await page.setViewportSize({ width: 320, height: 640 });
        await page.waitForTimeout(500);
        assert.ok(await noSideScroll(page), 'no sideways scroll at 320 px');
    });
});
