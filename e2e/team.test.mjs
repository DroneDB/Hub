/**
 * Teams, end to end: the People page, an invitation and its link, the public invitation page, the Members window and
 * the activity. It drives the real Hub in Chromium against a running Registry with local users, invitations on and no
 * e-mail (AppSettings: EnableOrganizationMemberManagement, EnableInvitations; Smtp off, so the answer holds the link).
 * Same environment as smoke.test.mjs; HUB_USER is a server administrator. Without invitations or with e-mail on, the
 * tests are skipped.
 *
 *   HUB_URL=http://localhost:5100 node --test e2e/team.test.mjs
 *
 * It creates an organisation and some users, and deletes them at the end.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import {
    HEADLESS, URL_, appReady, chromeExecutable, createRegistryApi, form, signIn, signedInState, submitSignIn
} from './support/hub.mjs';

const RUN = Date.now().toString(36);
const ORG = `team-${RUN}`;
const address = name => `${name}${RUN}@example.test`;
const PASSWORD = `Pw-${RUN}-1`;

const registry = createRegistryApi();
const features = await fetch(`${URL_}/sys/features`).then(r => r.json());
const skip = !features.invitations ? 'invitations are off on this Registry'
    : features.emailEnabled ? 'this Registry sends e-mail: the links are not in its answers' : false;

let browser, owner;
const contexts = [];
const users = [];
const pageErrors = [];

async function newPage(options = {}) {
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, ...options });
    contexts.push(context);
    const page = await context.newPage();
    page.on('pageerror', e => pageErrors.push(e.message));
    return page;
}

/**
 * Does `action` and waits for the answer of `endpoint`, again after the time the Registry asks to wait: opening and
 * accepting invitations share the limit of the sign-ins of one address.
 */
async function throttled(page, endpoint, action) {
    for (;;) {
        const [answer] = await Promise.all([page.waitForResponse(r => r.url().endsWith(endpoint), { timeout: 30000 }), action()]);
        if (answer.status() !== 429) return;
        await page.waitForTimeout((Number(answer.headers()['retry-after']) || 1) * 1000 + 500);
    }
}

const open = async (page, path) => {
    const load = async () => {
        await page.goto(`${URL_}${path}`);
        await appReady(page);
    };
    await (path.startsWith('/invite/') ? throttled(page, '/invitations/open', load) : load());
};

/** A button of the invitation page that sends the acceptance. */
const join = (page, button) => throttled(page, '/invitations/accept', () => button.click());

/** Invites `email` through the API and gives the path of the link. */
async function inviteByApi(email, permissions = 0) {
    const { results } = await registry.call('POST', '/team/invitations', { emails: [email], organizations: [{ slug: ORG, permissions }] });
    return new URL(results[0].acceptUrl, URL_).pathname;
}

const people = async () => (await registry.call('GET', '/team/people')).people;
const personOf = async email => (await people()).find(p => p.email === email);

before(async () => {
    if (skip) return;
    await registry.signIn();
    await registry.resetPreferences();
    await registry.call('POST', '/orgs', form({ slug: ORG, name: ORG }));
    browser = await chromium.launch({ headless: HEADLESS, executablePath: chromeExecutable() });
    owner = await newPage({ storageState: await signedInState(browser) });
});

after(async () => {
    for (const c of contexts) await c.close().catch(() => {});
    await browser?.close();
    if (skip) return;
    for (const name of users) await registry.call('DELETE', `/users/${name}`).catch(e => console.log(e.message));
    await registry.call('DELETE', `/orgs/${ORG}`).catch(e => console.log(e.message));
});

let firstLink, joinedName;

test('the owner invites an address from People and gets its link once', { skip }, async () => {
    await open(owner, '/people');
    await owner.locator('button[data-invite]:visible, [data-invite] button:visible').or(owner.getByRole('button', { name: 'Invite' })).first().click();
    await owner.fill('#invite-emails', address('new'));
    await owner.keyboard.press('Enter');
    // Only the organisation of this suite
    for (const box of await owner.locator('input[id^="invite-org-"]').all()) {
        const id = await box.getAttribute('id');
        if ((id === `invite-org-${ORG}`) !== await box.isChecked()) await owner.locator(`label[for="${id}"]`).click();
    }
    await owner.locator('label[for="invite-level-0"]').click();
    await owner.locator('.p-dialog [data-confirm]').click();
    const link = owner.getByRole('textbox', { name: `Invitation link for ${address('new')}` });
    await link.waitFor();
    firstLink = new URL(await link.inputValue(), URL_).pathname;
    assert.match(firstLink, /^\/invite\/.+/);
    assert.equal(await owner.getByRole('button', { name: `Copy link for ${address('new')}` }).count(), 1);
    await owner.locator('.p-dialog [data-cancel]').click();
    await owner.locator('[data-invitation]', { hasText: address('new') }).waitFor();
});

test('a new person sets a password on the link and sees the organisation', { skip }, async () => {
    const page = await newPage();
    await open(page, firstLink);
    await page.getByRole('button', { name: 'Join' }).waitFor();
    assert.match(await page.locator('.invite-page').innerText(), new RegExp(`${ORG}[\\s\\S]*${address('new')}`));
    await page.getByLabel('Choose a password', { exact: true }).fill(PASSWORD);
    await join(page, page.getByRole('button', { name: 'Join' }));
    // A local account: the page says which user name it got
    await page.locator('[data-continue]').waitFor();
    joinedName = (await page.locator('[data-state="joined"] strong').innerText()).trim();
    users.push(joinedName);
    await page.locator('[data-continue]').click();
    await page.waitForURL(new RegExp(`/r(/${ORG})?$`));
    await page.getByText(ORG).first().waitFor();
    assert.equal((await personOf(address('new'))).userName, joinedName);
    const again = await newPage();
    await open(again, '/login');
    await submitSignIn(again, joinedName, PASSWORD);
    await again.waitForURL(/\/r(\/|$)/);
});

test('a used link and an unknown one say that the invitation is no longer open', { skip }, async () => {
    for (const path of [firstLink, '/invite/unknown-link']) {
        const page = await newPage();
        await open(page, path);
        await page.getByText('This invitation is no longer open').waitFor();
        await page.getByRole('button', { name: 'Sign in' }).click();
        await page.waitForURL(/\/login/);
    }
});

test('an existing account joins by signing in, and confirms that its address differs', { skip }, async () => {
    const name = `member${RUN}`;
    await registry.call('POST', '/users', { userName: name, password: PASSWORD, email: address('other') });
    users.push(name);
    const page = await newPage();
    await open(page, await inviteByApi(address('invited'), 1));
    await page.locator('[data-have-account]').click();
    await page.fill('#invite-username', name);
    await page.fill('#invite-password', PASSWORD);
    await join(page, page.getByRole('button', { name: 'Sign in and join' }));
    const question = page.locator('[data-question="otherAddress"]');
    await question.waitFor();
    assert.match(await question.innerText(), new RegExp(`${address('invited')}[\\s\\S]*${address('other')}`));
    assert.equal((await people()).some(p => p.userName === name), false, 'nothing before the confirmation');
    await join(page, page.locator('[data-confirm]'));
    await page.waitForURL(new RegExp(`/r/${ORG}$`));
    assert.equal((await people()).some(p => p.userName === name), true);
});

test('a signed-in account joins with one button', { skip }, async () => {
    const name = `signed${RUN}`;
    await registry.call('POST', '/users', { userName: name, password: PASSWORD, email: address('signed') });
    users.push(name);
    const page = await newPage();
    await signIn(page, name, PASSWORD);
    await open(page, await inviteByApi(address('signed')));
    await join(page, page.locator('[data-join]'));
    await page.waitForURL(new RegExp(`/r/${ORG}$`));
});

test('the Members window has Invite and the open invitations; the owner removes a person; Activity lists both', { skip }, async () => {
    await inviteByApi(address('pending'));
    await open(owner, '/people');
    const row = owner.locator(`tr[data-person="${joinedName}"]`);
    await row.waitFor();
    await owner.locator('[data-invitation]', { hasText: address('pending') }).waitFor();
    await row.locator('[data-manage]').click();
    await owner.locator('[data-remove-all]').click();
    await owner.locator('.p-dialog').last().getByRole('button', { name: /remove/i }).last().click();
    await row.waitFor({ state: 'detached' });
    await owner.goto(`${URL_}/people/activity`);
    await appReady(owner);
    await owner.getByText('Accepted the invitation').first().waitFor();
    await owner.getByText(/Removed/).first().waitFor();

    await open(owner, '/r');
    await owner.locator('tr', { hasText: ORG }).getByRole('button', { name: /members/i }).click();
    const window_ = owner.locator('.p-dialog');
    await window_.locator('[data-invitation]', { hasText: address('pending') }).waitFor();
    assert.ok(await window_.locator('[data-invite]').count() > 0, 'Invite');
    assert.deepEqual(pageErrors, []);
});

test('a removed person has no access', { skip }, async () => {
    // The account stays on a server with local users, and signs in
    const removed = createRegistryApi();
    await removed.signIn(joinedName, PASSWORD);
    await assert.rejects(removed.call('GET', `/orgs/${ORG}/ds`), / -> 40[134] /);
});
