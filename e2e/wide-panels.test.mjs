/**
 * Side panels, analysis panels and tool windows on wide screens, end to end: drives the real Hub in Chromium against a running Registry. Not part of `npm test`
 * (needs a server); same environment and conventions as wide-layout.test.mjs:
 *
 *   HUB_URL=http://localhost:5100 node --test e2e/wide-panels.test.mjs
 *
 * It creates (then deletes) a throw-away dataset in HUB_USER's organisation, with a photo and an elevation model of
 * HUB_TEST_DATA. The checks of Run Photogrammetry need a processing node (AppSettings:ProcessingPlatform:NodeOdx) and
 * are skipped without one.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';
import {
    DATA, HEADLESS, URL_, USER, appReady, chromeExecutable, createRegistryApi, signedInState
} from './support/hub.mjs';

const DS = `panels-${Date.now().toString(36)}`;
const DATASET = `${USER}/${DS}`;
const PHOTO = 'DJI_0020.JPG';
const RASTER = 'dsm.tif';
const VIEWPORTS = [{ width: 1920, height: 1080 }, { width: 3840, height: 2160 }];

const registry = createRegistryApi();
let browser;
const contexts = [];

async function newPage(viewport) {
    const context = await browser.newContext({ viewport, storageState: await signedInState(browser) });
    contexts.push(context);
    return context.newPage();
}

const widthOf = (page, selector) => page.evaluate(sel => document.querySelector(sel)?.getBoundingClientRect().width ?? null, selector);

before(async () => {
    await registry.signIn();
    await registry.resetPreferences();
    await registry.createDataset(DS, [path.join(DATA, 'images', PHOTO), path.join(DATA, 'brighton', RASTER)]);
    browser = await chromium.launch({ headless: HEADLESS, executablePath: chromeExecutable() });
});
after(async () => {
    for (const c of contexts) await c.close();
    await browser?.close();
    await registry.call('DELETE', `/orgs/${USER}/ds/${DS}`).catch(() => { /* best effort */ });
});

for (const viewport of VIEWPORTS) {
    const at = `${viewport.width}x${viewport.height}`;

    test(`${at}: the tree has the width of its token and the detail panel is wide`, async () => {
        const page = await newPage(viewport);
        await page.goto(`${URL_}/r/${DATASET}`);
        await appReady(page);
        await page.waitForSelector('.sidebar', { timeout: 30000 });
        await page.locator(`#explorer .thumbnail:has-text("${PHOTO}")`).click();
        await page.waitForSelector('.detail-side', { timeout: 30000 });
        const tree = await widthOf(page, '.sidebar');
        const detail = await widthOf(page, '.detail-side');
        if (viewport.width >= 3840) {
            assert.ok(tree <= 360, `the tree is ${tree} px wide`);
            assert.ok(detail >= 700, `the detail panel is ${detail} px wide`);
        } else {
            // at 1920 the tree is the computed value of --ddb-panel-tree-width: clamp(15rem, 18vw, 22.5rem) = 345.6 px
            assert.ok(Math.abs(tree - 345.6) <= 8, `the tree is ${tree} px wide`); // the splitter's 4 px gutter
        }
    });

    test(`${at}: Run Photogrammetry has one scroll area, the options list takes the height`, async (t) => {
        const page = await newPage(viewport);
        await page.goto(`${URL_}/r/${DATASET}`);
        await appReady(page);
        await page.click('[role="tab"]:has-text("Tasks")');
        const run = page.locator('button:has-text("Run Photogrammetry")');
        await run.waitFor({ timeout: 10000 }).catch(() => {}); // the task list and its tools load after the tab opens
        if (!(await run.count())) return t.skip('this Registry has no processing node');
        await run.click();
        await page.waitForSelector('#photogrammetry .odm-options-content', { timeout: 30000 });
        await page.click('#photogrammetry button:has-text("Expand All")');
        const r = await page.evaluate(() => {
            const dialog = document.getElementById('photogrammetry');
            const content = dialog.querySelector('.p-dialog-content');
            const list = dialog.querySelector('.odm-options-content');
            return { scroll: content.scrollHeight, client: content.clientHeight, list: list.getBoundingClientRect().height, dialog: dialog.getBoundingClientRect().height };
        });
        assert.equal(r.scroll, r.client, 'the content of the window scrolls');
        assert.ok(r.list >= r.dialog * 0.6, `the list is ${r.list} px of ${r.dialog}`);
    });

    test(`${at}: the task log is 80rem wide and high, fills the screen when maximized and scrolls sideways with Wrap lines off`, async (t) => {
        const page = await newPage(viewport);
        await page.goto(`${URL_}/r/${DATASET}`);
        await appReady(page);
        await page.click('[role="tab"]:has-text("Tasks")');
        const logButton = page.locator('button[aria-label*="log" i]').first();
        await logButton.waitFor({ timeout: 10000 }).catch(() => {}); // the task list loads after the tab opens
        if (!(await logButton.count())) return t.skip('no task with a log in the dataset');
        await logButton.click();
        await page.waitForSelector('#task-log .task-log');
        // The window grows into its size (a scale transition): measure when its width has stopped changing
        await page.evaluate(async () => {
            const log = document.querySelector('#task-log .task-log');
            let before = -1;
            for (let i = 0; i < 40 && log.getBoundingClientRect().width !== before; i++) {
                before = log.getBoundingClientRect().width;
                await new Promise(r => setTimeout(r, 150));
            }
        });
        // Fill the log, so that the box has the height it is allowed (a short log is a short box), then count what it holds
        await page.evaluate(() => {
            document.querySelector('#task-log .task-log').textContent = Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n');
        });
        const m = await page.evaluate(() => {
            const log = document.querySelector('#task-log .task-log');
            const style = getComputedStyle(log);
            const fontSize = parseFloat(style.fontSize);
            const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.2; // 'normal' is not a number
            const inner = log.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
            return { width: log.getBoundingClientRect().width, lines: inner / lineHeight };
        });
        // The window of a log is 80rem (1280 px) at both widths, not the whole screen; the log is that less the padding
        assert.equal(await widthOf(page, '#task-log'), 1280);
        assert.ok(m.width >= 1200 && m.width < 1280, `the log is ${m.width} px wide`);
        if (viewport.width >= 3840) assert.ok(m.lines >= 60, `the log holds ${m.lines} lines`);
        // The long log scrolls in its box: the window is as high as it may be (90% of the screen), its content does
        // not scroll, and the footer is under the log, not over its last lines
        const fit = await page.evaluate(() => {
            const dialog = document.querySelector('#task-log');
            const content = dialog.querySelector('.p-dialog-content');
            const log = dialog.querySelector('.task-log');
            return {
                dialog: dialog.getBoundingClientRect().height,
                contentScrolls: content.scrollHeight > content.clientHeight,
                logScrolls: log.scrollHeight > log.clientHeight,
                gap: dialog.querySelector('.window-footer').getBoundingClientRect().top - log.getBoundingClientRect().bottom
            };
        });
        assert.ok(Math.abs(fit.dialog - viewport.height * 0.9) <= 1, `the window is ${fit.dialog} px high`);
        assert.equal(fit.contentScrolls, false, 'the content of the window scrolls');
        assert.equal(fit.logScrolls, true);
        assert.ok(fit.gap >= 0, `the footer covers ${-fit.gap} px of the log`);

        // Maximized with a log of three lines: the window is the screen, the footer is at its bottom and the log
        // takes the height between the header and the footer
        await page.evaluate(() => { document.querySelector('#task-log .task-log').textContent = 'one\ntwo\nthree'; });
        await page.click('#task-log .p-dialog-maximize-button');
        const box = selector => page.evaluate(sel => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, width: r.width, height: r.height }; }, selector);
        await page.waitForFunction(w => document.querySelector('#task-log').getBoundingClientRect().width === w, viewport.width);
        const [dialog, header, log, footer] = [await box('#task-log'), await box('#task-log .p-dialog-header'), await box('#task-log .task-log'), await box('#task-log .window-footer')];
        assert.equal(dialog.height, viewport.height);
        // (the border of the window is between its footer and the edge of the screen)
        const atBottom = f => viewport.height - f.bottom >= 0 && viewport.height - f.bottom <= 2;
        assert.ok(atBottom(footer), `the footer ends at ${footer.bottom} px of ${viewport.height}`);
        // (the margin of the log, 1em, is above and below it)
        assert.ok(log.top - header.bottom >= 0 && log.top - header.bottom <= 20, `the log starts ${log.top - header.bottom} px under the header`);
        assert.ok(footer.top - log.bottom >= 0 && footer.top - log.bottom <= 20, `the log ends ${footer.top - log.bottom} px above the footer`);
        // A long log scrolls inside the log, and the footer stays where it is
        await page.evaluate(() => {
            document.querySelector('#task-log .task-log').textContent = Array.from({ length: 2000 }, (_, i) => `line ${i}`).join('\n');
        });
        const long = await page.evaluate(() => {
            const l = document.querySelector('#task-log .task-log');
            const c = document.querySelector('#task-log .p-dialog-content');
            return { logScrolls: l.scrollHeight > l.clientHeight, contentScrolls: c.scrollHeight > c.clientHeight, height: l.getBoundingClientRect().height };
        });
        assert.deepEqual(long, { logScrolls: true, contentScrolls: false, height: log.height });
        assert.ok(atBottom(await box('#task-log .window-footer')), 'the footer has moved');
        await page.click('#task-log .p-dialog-maximize-button');
        await page.waitForFunction(() => document.querySelector('#task-log').getBoundingClientRect().width === 1280);
        await page.evaluate(() => { document.querySelector('#task-log .task-log').textContent = 'x'.repeat(1000); });
        await page.click('#task-log label:has-text("Wrap lines")');
        const scrolls = await page.evaluate(() => { const l = document.querySelector('#task-log .task-log'); return l.scrollWidth > l.clientWidth; });
        assert.equal(scrolls, true, 'a line of 1000 characters does not scroll sideways');
    });

    test(`${at}: the analysis panel is 400 px wide or more at 4K, the chart text is 12 px, the Expand window is wide`, async () => {
        const page = await newPage(viewport);
        await page.goto(`${URL_}/r/${DATASET}/view/${Buffer.from(RASTER, 'utf8').toString('base64')}/map`);
        await appReady(page);
        await page.waitForSelector('.ol-viewport canvas', { timeout: 60000 });
        await page.click('[data-testid="raster-analysis-toolbar-btn"]'); // the panel opens from the toolbar, not on load
        await page.waitForSelector('.analysis-panel', { timeout: 60000 });
        const panel = await widthOf(page, '.analysis-panel');
        if (viewport.width >= 3840) assert.ok(panel >= 400, `the panel is ${panel} px wide`);
        else assert.ok(Math.abs(panel - 345.6) <= 2, `the panel is ${panel} px wide`); // 18vw
        // A profile across the middle of the raster, which the map shows whole: a click on the last point ends the line
        await page.getByRole('button', { name: 'Profile' }).click();
        const map = await page.locator('.ol-viewport').first().boundingBox();
        for (const across of [0.45, 0.55, 0.55]) {
            await page.waitForTimeout(400); // two clicks in a row at one place are a double click
            await page.mouse.click(map.x + map.width * across, map.y + map.height / 2);
        }
        const label = page.locator('.raster-profile-chart .label').first();
        await label.waitFor({ timeout: 30000 });
        assert.ok(await label.evaluate(e => parseFloat(getComputedStyle(e).fontSize)) >= 12);
        await page.click('button[aria-label="Expand the chart"]');
        await page.waitForSelector('#raster-profile-expanded .profile-svg');
        const wide = await widthOf(page, '#raster-profile-expanded .profile-svg');
        assert.ok(wide > 1000, `the larger chart is ${wide} px wide`);
    });
}

/**
 * What is drawn over what in the rows of the piles that Find all lists: the text of each value (a Range, not the cell,
 * which a value too long for it overflows), the tick and Add. Each pair of a row that overlaps, each value that wraps
 * onto two lines, and a list that scrolls sideways is a problem.
 */
function pileRowProblems() {
    const textBox = el => {
        if (el.tagName !== 'SPAN') return el.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect();
    };
    const problems = [];
    for (const [i, row] of [...document.querySelectorAll('.pile-row')].entries()) {
        const cells = [...row.querySelectorAll('.pile-check, .pile-main > span, .pile-add, .pile-added')];
        const boxes = cells.map(textBox);
        for (let a = 0; a < boxes.length; a++) {
            for (let b = a + 1; b < boxes.length; b++) {
                const x = Math.min(boxes[a].right, boxes[b].right) - Math.max(boxes[a].left, boxes[b].left);
                const y = Math.min(boxes[a].bottom, boxes[b].bottom) - Math.max(boxes[a].top, boxes[b].top);
                if (x > 0.5 && y > 0.5) problems.push(`row ${i + 1}: "${cells[a].innerText}" and "${cells[b].innerText}" overlap`);
            }
        }
        for (const span of row.querySelectorAll('.pile-main > span')) {
            if (textBox(span).height > parseFloat(getComputedStyle(span).fontSize) * 1.6) problems.push(`row ${i + 1}: "${span.innerText}" wraps`);
        }
    }
    const list = document.querySelector('.pile-rows');
    if (list && list.scrollWidth > list.clientWidth + 0.5) problems.push(`the list scrolls sideways (${list.scrollWidth} > ${list.clientWidth} px)`);
    return problems;
}

// The analysis panel is 16rem wide on a laptop and 28rem on a 4K screen: the rows of the piles have one line from 25rem up
// and two below it, and in both no value is drawn over another
test('the rows of Find all lay their values out without overlap at every width of the panel', async (t) => {
    const page = await newPage({ width: 1400, height: 900 });
    await page.goto(`${URL_}/r/${DATASET}/view/${Buffer.from(RASTER, 'utf8').toString('base64')}/map`);
    await appReady(page);
    await page.waitForSelector('.ol-viewport canvas', { timeout: 60000 });
    await page.getByRole('button', { name: 'Stockpile Volume' }).click();
    await page.click('[data-testid="stockpile-find-all-btn"]');
    await page.waitForSelector('[data-testid="stockpile-piles"], [data-testid="stockpile-piles-empty"], [data-testid="stockpile-piles-error"]', { timeout: 180000 });
    if (!(await page.locator('[data-testid="stockpile-pile"]').count())) return t.skip('Find all found no pile on the raster');
    for (const width of [1100, 1400, 1920, 2300, 3840]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForFunction(w => window.innerWidth === w, width);
        const problems = await page.evaluate(pileRowProblems);
        assert.deepEqual(problems, [], `at ${width} px (panel ${await widthOf(page, '.analysis-panel')} px)`);
    }
});
