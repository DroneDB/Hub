/**
 * Which brand a page shows, and that the colours, the title and the icon follow it with no reload: a visitor sees the
 * brand of the page, never the one of the page before; a signed-in user keeps the installation's, except on an
 * invitation and on a customer's site; an embedded view does not change.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { nextTick, reactive } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';

const h = vi.hoisted(() => ({ site: null, branding: true, auth: null, theme: vi.fn() }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: { features: { value: name => ({ site: h.site, branding: h.branding })[name] ?? null } } }));
vi.mock('./auth', () => ({ useAuthStore: () => h.auth }));
vi.mock('@/libs/branding/brandTheme', () => ({ applyBrandTheme: h.theme }));

const { useBrandStore } = await import('./brand');
const { startPageBrand } = await import('@/libs/branding/startPageBrand');
const { failPageBrand, inviteScope, pageAnswer, setPageBrand } = await import('@/libs/branding/pageBrand');
const { setTitle } = await import('@/libs/utils');

const ACME = { id: 'a', name: 'Acme', logoUrl: '/brands/a/logo?v=1', logoDarkUrl: null, iconUrl: '/brands/a/icon', accentColor: '#0f766e', poweredBy: true };
const BOLT = { id: 'b', name: 'Bolt', logoUrl: '/brands/b/logo', iconUrl: null, accentColor: '#facc15', poweredBy: false };

const page = { render: () => null };
let router, store, stop;
async function start({ embed = false } = {}) {
    setActivePinia(createPinia());
    router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/r/:org/:ds', name: 'Dataset', component: page },
            { path: '/r', name: 'Organizations', component: page },
            { path: '/invite/:token', name: 'Invite', component: page }
        ]
    });
    await router.push('/r');
    store = useBrandStore();
    stop = startPageBrand(store, router, { embed });
}
const go = async path => { await router.push(path); await nextTick(); };
const said = async (scope, brand, options) => { setPageBrand(scope, brand, options); await nextTick(); };
const icons = () => [...document.head.querySelectorAll('link[rel="icon"]')].map(link => link.getAttribute('href'));
const shown = () => [store.header.name, document.title, h.theme.mock.lastCall?.[0] ?? null];

beforeEach(() => {
    globalThis.HubOptions = { appName: 'Hub' };
    h.site = null;
    h.branding = true;
    h.auth = reactive({ isLoggedIn: false, featuresVersion: 0 });
    h.theme.mockClear();
    pageAnswer.value = null;
    document.title = 'Hub';
    document.head.querySelectorAll('link[rel="icon"]').forEach(link => link.remove());
});

afterEach(() => stop());

describe('the brand a visitor sees', () => {
    it('is the one of the page, nothing of another customer on the way, and the installation\'s again after it', async () => {
        await start();
        await go('/r/acme/pit');
        setTitle('Pit');
        // Not known yet: the header waits
        expect(store.pending).toBe(true);

        await said('acme/pit', ACME);
        expect(store.pending).toBe(false);
        expect(shown()).toEqual(['Acme', 'Pit - Acme', '#0f766e']);
        expect(store.header.logos).toEqual({ light: ACME.logoUrl, dark: ACME.logoUrl });
        expect(icons()).toEqual(['/brands/a/icon']);

        await go('/r/bolt/yard');
        expect(store.pending).toBe(true);
        // Neither the title nor the icon names anybody meanwhile
        expect([store.brand, ...shown()]).toEqual([null, 'Hub', 'Pit', null]);
        expect(icons()).toEqual(['data:,']);

        await said('bolt/yard', BOLT);
        expect(shown()).toEqual(['Bolt', 'Pit - Bolt', '#facc15']);

        await go('/r');
        expect([store.pending, store.brand]).toEqual([false, null]);
        expect(shown()).toEqual(['Hub', 'Pit - Hub', null]);
    });

    it('is the installation\'s for a dataset that has no brand, or that may not be read', async () => {
        await start();
        await go('/r/acme/pit');
        setTitle('Pit');
        await said('acme/pit', null);
        expect([store.pending, store.brand, document.title]).toEqual([false, null, 'Pit - Hub']);
    });

    it('is nobody\'s while the brand could not be read, until a read says it; a known one stays', async () => {
        await start();
        await go('/r/acme/pit');
        setTitle('Pit');
        failPageBrand('acme/pit');
        await nextTick();
        expect([store.pending, store.unnamed, store.brand]).toEqual([false, true, null]);
        expect([document.title, icons()]).toEqual(['Pit', ['data:,']]);

        await said('acme/pit', ACME);
        failPageBrand('acme/pit');
        await nextTick();
        expect([store.pending, store.unnamed, ...shown()]).toEqual([false, false, 'Acme', 'Pit - Acme', '#0f766e']);

        // The next dataset waits for its own answer
        await go('/r/bolt/yard');
        expect([store.pending, store.unnamed]).toEqual([true, false]);
    });

    it('is the installation\'s at once on a server without brands, also when the dataset cannot be read', async () => {
        h.branding = false;
        await start();
        await go('/r/acme/pit');
        setTitle('Pit');
        expect([store.pending, store.unnamed, document.title]).toEqual([false, false, 'Pit - Hub']);
        failPageBrand('acme/pit');
        await nextTick();
        expect([store.pending, store.unnamed, store.header.name, document.title]).toEqual([false, false, 'Hub', 'Pit - Hub']);
    });
});

describe('a signed-in user, a site and an embedded view', () => {
    it('keeps the installation\'s brand on a dataset, and shows the customer\'s on an invitation', async () => {
        h.auth.isLoggedIn = true;
        await start();
        await go('/r/acme/pit');
        await said('acme/pit', ACME);
        expect([store.pending, store.brand]).toEqual([false, null]);

        await go('/invite/tok');
        await said(inviteScope('tok'), ACME, { signedInToo: true });
        expect(store.brand).toStrictEqual(ACME);
    });

    it('has the brand of the site everywhere, signed in or not', async () => {
        h.auth.isLoggedIn = true;
        h.site = ACME;
        await start();
        expect(shown().slice(0, 1)).toEqual(['Acme']);
        await go('/r/acme/pit');
        expect([store.pending, store.brand]).toEqual([false, ACME]);
    });

    it('does not change an embedded view', async () => {
        h.site = ACME;
        await start({ embed: true });
        await go('/r/acme/pit');
        await said('acme/pit', ACME);
        expect([store.pending, store.brand, h.theme.mock.lastCall[0]]).toEqual([false, null, undefined]);
        expect(document.title).not.toContain('Acme');
    });
});
