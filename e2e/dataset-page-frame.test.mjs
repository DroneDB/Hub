/**
 * The frame of the dataset page, end to end: the handle between the tree and the file list, and the header row.
 *
 * - A fast drag of the handle (a first move of several px) resizes the panes and keeps the size; it starts no drag of
 *   the file of the tree that the moved pane brings under the point that was pressed, so nothing is moved into the
 *   folder of the list where the button is released.
 * - At every width from 700 to 1000 px (and on a crowded header, with a long user name) no item of the header lies
 *   over another: the visibility of the dataset stays in its breadcrumb, clear of the Download button.
 *
 * Drives the real Hub in Chromium against a running Registry. Not part of `npm test` (needs a
 * server); same environment and conventions as smoke.test.mjs:
 *
 *   HUB_URL=http://localhost:5100 node --test e2e/dataset-page-frame.test.mjs
 *
 * It creates (then deletes) a throw-away dataset in HUB_USER's organisation: text files at its root (the tree lists
 * them) and empty folders (the file list shows them).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { URL_, USER, HEADLESS, form, chromeExecutable, createRegistryApi, appReady, signIn } from './support/hub.mjs';

const DS = `frame-${Date.now().toString(36)}`;
const FILES = Array.from({ length: 8 }, (_, i) => `note-${i + 1}.txt`);
const FOLDERS = ['folder-a', 'folder-b', 'folder-c', 'folder-d'];

const registry = createRegistryApi();
let browser, context;

before(async () => {
    await registry.signIn();
    await registry.call('POST', `/orgs/${USER}/ds`, form({ slug: DS, name: DS }));
    for (const folder of FOLDERS) await registry.call('POST', `/orgs/${USER}/ds/${DS}/obj`, form({ path: folder }));
    for (const file of FILES) await registry.call('POST', `/orgs/${USER}/ds/${DS}/obj`, form({ path: file, file: new Blob([`${file}\n`]) }));
    browser = await chromium.launch({ headless: HEADLESS, executablePath: chromeExecutable() });
    context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await context.newPage();
    await signIn(page);
    await page.close();
});

after(async () => {
    await context?.close().catch(() => {});
    await browser?.close();
    try { await registry.call('DELETE', `/orgs/${USER}/ds/${DS}`); } catch { /* best effort */ }
});

/** The dataset page (or the address of one of its folders), with the tree and the list shown. */
async function openDataset(at = '') {
    const page = await context.newPage();
    await page.goto(`${URL_}/r/${USER}/${DS}${at}`);
    await appReady(page);
    await page.locator('.sidebar').getByText(FILES[2], { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 });
    return page;
}

const firstPaneWidth = page => page.evaluate(() => document.querySelector('.p-splitterpanel').getBoundingClientRect().width);

test('a fast drag of the panel handle resizes the panes, keeps the size and moves no file', async () => {
    const page = await openDataset();
    await page.locator('#explorer').getByText(FOLDERS[2], { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 });
    const moves = [];
    page.on('request', r => { if (r.method() === 'PUT' && /\/obj$/.test(new URL(r.url()).pathname)) moves.push(r.url()); });
    await page.evaluate(() => {
        window.__dragstarts = [];
        document.addEventListener('dragstart', e => window.__dragstarts.push(String(e.target?.textContent ?? '').trim().slice(0, 40)), true);
    });
    const at = await page.evaluate(([file, folder]) => {
        const centre = el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
        const leaf = (root, text) => [...document.querySelectorAll(`${root} *`)].find(e => e.children.length === 0 && e.textContent.trim() === text);
        return { handle: centre(document.querySelector('.p-splitter-gutter-handle')), file: centre(leaf('.sidebar', file)), folder: centre(leaf('#explorer', folder)) };
    }, [FILES[2], FOLDERS[2]]);
    const before = await firstPaneWidth(page);

    // Pressed level with a file of the tree, 12 px a move (the first one is past the drag threshold of the browser),
    // and released over a folder of the list
    const step = 12;
    await page.mouse.move(at.handle.x, at.file.y);
    await page.mouse.down();
    for (let i = 1; i <= 30; i++) {
        const y = i > 20 ? at.file.y + (at.folder.y - at.file.y) * (i - 20) / 10 : at.file.y;
        await page.mouse.move(at.handle.x + step * i, y);
    }
    await page.mouse.up();

    const after = await firstPaneWidth(page);
    assert.ok(Math.abs(after - (before + 30 * step)) <= 2, `the tree went from ${before} to ${after} px, not ${before + 30 * step}`);
    assert.deepEqual(await page.evaluate(() => window.__dragstarts), [], 'a native drag started');
    assert.deepEqual(moves, [], 'a file was moved');
    const root = await registry.call('POST', `/orgs/${USER}/ds/${DS}/list`, form({ path: '' }));
    assert.ok(root.some(e => e.path === FILES[2]), `${FILES[2]} is not at the root any more`);

    // The size is kept: the next visit opens the tree at the dragged width
    await page.reload();
    await appReady(page);
    await page.locator('.sidebar').getByText(FILES[2], { exact: true }).first().waitFor({ state: 'visible', timeout: 20000 });
    assert.ok(Math.abs(await firstPaneWidth(page) - after) <= 2, 'the dragged width is not kept');
    await page.close();
});

/** The pairs of header items that lie over one another, and whether the visibility left its breadcrumb. */
const headerOverlaps = page => page.evaluate(() => {
    const header = document.querySelector('#header');
    const items = [...header.querySelectorAll('.logo, .primary-nav-link, .hub-breadcrumb li, .crumbs-after, .right > *')]
        .filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    const label = e => (e.innerText || e.className).trim().slice(0, 20);
    const found = [];
    for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
            if (items[i].contains(items[j]) || items[j].contains(items[i])) continue;
            const a = items[i].getBoundingClientRect(), b = items[j].getBoundingClientRect();
            const x = Math.min(a.right, b.right) - Math.max(a.left, b.left), y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (x > 0.5 && y > 0.5) found.push(`${label(items[i])} | ${label(items[j])}: ${Math.round(x)} px`);
        }
    }
    const after = header.querySelector('.crumbs-after');
    if (!after) found.push('no visibility in the header');
    else if (after.getBoundingClientRect().right > after.closest('.hub-breadcrumb').getBoundingClientRect().right + 0.5) found.push('the visibility is out of its breadcrumb');
    return found;
});

for (const [name, at] of [['the dataset page', ''], ['a folder of the dataset', `/files/${FOLDERS[0]}`]]) {
    test(`${name}: no item of the header lies over another from 700 to 1000 px, with a short and a long user name`, async () => {
        const page = await openDataset(at);
        const found = [];
        for (const crowded of [false, true]) {
            if (crowded) await page.evaluate(() => { document.querySelector('#header .user-name').textContent = 'a-user-name-of-forty-characters-or-so-x'; });
            for (let width = 700; width <= 1000; width += 10) {
                await page.setViewportSize({ width, height: 900 });
                // A frame for the layout of the new width
                await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
                for (const overlap of await headerOverlaps(page)) found.push(`${width} px${crowded ? ' (long name)' : ''}: ${overlap}`);
            }
        }
        assert.deepEqual(found, []);
        await page.close();
    });
}
