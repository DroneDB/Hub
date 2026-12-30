/**
 * The navigation of the header: Organizations as a link, left out on the
 * page it leads to, the user named beside the avatar (and the role of an administrator), the user menu
 * in labelled groups, the breadcrumb of an organization and of a dataset, and the labels of Download and
 * Settings from md. A real router, so the links are real ones.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createRouter, createMemoryHistory } from 'vue-router';
import PrimeVue from 'primevue/config';
import fs from 'node:fs';
import path from 'node:path';

const h = vi.hoisted(() => ({ reg: null, auth: null }));
vi.mock('@/libs/api/sharedRegistry', () => {
    h.reg = {
        isLoggedIn: () => true,
        getUsername: () => 'maria',
        features: { get: () => true, value: () => null },
        Organization: () => ({ readableInfo: () => Promise.resolve({ name: 'T Orgs Bulk', isPublic: true }) }),
        // The breadcrumb follows the changes of the organization it shows
        addEventListener: () => {},
        removeEventListener: () => {},
        storageInfo: () => Promise.resolve(null),
        notificationStatus: () => Promise.resolve({ canReceiveEmail: true, reason: null }),
        sys: { updateInfo: () => Promise.resolve({ isUpdateAvailable: false }) }
    };
    return { default: h.reg };
});
vi.mock('@/stores/auth', async () => {
    const { reactive } = await import('vue');
    h.auth = reactive({
        username: 'maria', isLoggedIn: true, isAdmin: false, featuresVersion: 0,
        flags: { updateCheckEnabled: false }, feature(name) { return this.flags[name]; }, logout() {}
    });
    return { useAuthStore: () => h.auth };
});
vi.mock('@/stores/preferences', async () => {
    const { reactive } = await import('vue');
    return { usePreferencesStore: () => reactive({ status: 'idle', resetSection() {}, resetAll() {} }) };
});

const { default: HubHeader } = await import('./HubHeader.vue');
const { useDatasetSessionStore } = await import('@/stores/datasetSession');
const { formatDateTime } = await import('@/libs/format');
const { resetUpdateCheck } = await import('@/composables/useUpdateCheck');

const Blank = { template: '<div />' };
let wrapper;
let router;

async function renderAt(path) {
    router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/r', name: 'Organizations', component: Blank },
            { path: '/r/:org', name: 'Datasets', component: Blank },
            { path: '/r/:org/:ds', name: 'ViewDataset', component: Blank },
            { path: '/r/:org/:ds/view/:encodedPath/map', name: 'MapViewer', component: Blank },
            { path: '/upload', name: 'Upload', component: Blank },
            { path: '/login', name: 'Login', component: Blank }
        ]
    });
    router.push(path);
    await router.isReady();
    wrapper = mount(HubHeader, {
        global: {
            plugins: [PrimeVue, createPinia(), router],
            stubs: { UploadIndicator: true, UpdateNotesDialog: true, Menu: true, ShareEmbed: true }
        }
    });
    await flushPromises();
    return wrapper;
}
const navLink = id => wrapper.find(`.primary-nav [data-nav="${id}"]`);
const crumbs = () => wrapper.findAll('.hub-breadcrumb li').map(li => li.text());

beforeEach(() => {
    globalThis.HubOptions = {};
    setActivePinia(createPinia());
    resetUpdateCheck();
    h.auth.isLoggedIn = true;
    h.auth.isAdmin = false;
    h.auth.username = 'maria';
});
afterEach(() => wrapper?.unmount());

describe('the main navigation', () => {
    it('has Organizations as the link of a Main navigation, for a signed-in user; Upload is in the user menu', async () => {
        await renderAt('/upload');
        const nav = wrapper.find('nav[aria-label="Main"]');
        expect(nav.exists()).toBe(true);
        expect(nav.findAll('a').map(a => a.text())).toEqual(['Organizations']);
        expect(navLink('organizations').attributes('href')).toBe('/r');
        expect(navLink('upload').exists()).toBe(false);
    });

    it('has no link to the page it is on, and has it again on another page', async () => {
        await renderAt('/r');
        expect(wrapper.find('.primary-nav').exists()).toBe(false);
        await router.push({ name: 'Organizations', query: { view: 'map' } });
        await flushPromises();
        expect(wrapper.find('.primary-nav').exists()).toBe(false);
        await router.push('/upload');
        await flushPromises();
        expect(navLink('organizations').attributes('aria-current')).toBeUndefined();
    });

    it('opens the upload page from Upload of the user menu', async () => {
        await renderAt('/r');
        const account = wrapper.vm.userMenuItems.find(i => i.label === 'Account').items;
        account.find(i => i.label === 'Upload').command();
        await flushPromises();
        expect(router.currentRoute.value.name).toBe('Upload');
    });

    it('has no Upload in the user menu where datasets cannot be created', async () => {
        globalThis.HubOptions = { disableDatasetCreation: true };
        await renderAt('/r/t-orgs-bulk');
        const all = wrapper.vm.userMenuItems.flatMap(i => i.items ?? [i]).map(i => i.label);
        expect(all).not.toContain('Upload');
        expect(navLink('organizations').exists()).toBe(true);
    });

    it('has none for a visitor, who has no Sign In on Login either', async () => {
        h.auth.isLoggedIn = false;
        await renderAt('/r');
        expect(wrapper.find('.primary-nav').exists()).toBe(false);
    });

    it('names the user beside the avatar, with the role of an administrator', async () => {
        await renderAt('/r');
        const button = wrapper.find('.user-menu-button');
        expect(button.find('.user-name').text()).toBe('maria');
        expect(button.find('.user-role').exists()).toBe(false);
        expect(button.attributes('aria-label')).toBe('Account menu for maria');
        wrapper.unmount();
        h.auth.isAdmin = true;
        await renderAt('/r');
        expect(wrapper.find('.user-menu-button .user-role').text()).toBe('Admin');
    });

    it('groups the user menu: Account for everyone, Administration for an administrator', async () => {
        h.auth.isAdmin = true;
        await renderAt('/r');
        const groups = wrapper.vm.userMenuItems.filter(i => i.items).map(i => [i.label, i.items.filter(e => !e.separator).map(e => e.label)]);
        expect(groups).toEqual([
            ['Administration', ['Manage Users', 'Jobs', 'Configuration', 'Hangfire', 'API Docs', 'System health']],
            ['Account', ['My Datasets', 'Upload', 'My Account', 'Theme', 'Preferences', 'Logout']]
        ]);
        // The destination of the primary navigation is not repeated in the menu
        const all = wrapper.vm.userMenuItems.flatMap(i => i.items ?? [i]).map(i => i.label);
        expect(all).not.toContain('My Organizations');
    });
});

describe('the breadcrumb of the header', () => {
    it('is not on the list of organizations', async () => {
        await renderAt('/r');
        expect(wrapper.find('.hub-breadcrumb').exists()).toBe(false);
    });

    it('shows the organization on the page of an organization, after the Organizations link of the main navigation', async () => {
        await renderAt('/r/t-orgs-bulk');
        expect(navLink('organizations').exists()).toBe(true);
        expect(crumbs()).toEqual(['T Orgs Bulk']);
    });

    it('starts with an Organizations crumb for a visitor, who has no main navigation', async () => {
        h.auth.isLoggedIn = false;
        await renderAt('/r/t-orgs-bulk');
        expect(navLink('organizations').exists()).toBe(false);
        expect(crumbs()).toEqual(['Organizations', 'T Orgs Bulk']);
    });

    it('shows organization / dataset on the page of a dataset, and replaces the sitemap button', async () => {
        await renderAt('/r/t-orgs-bulk/bulk-dataset-26');
        useDatasetSessionStore().setRootEntry({ path: 'x', properties: { meta: { name: { data: 'Bulk dataset 26' } } } });
        await flushPromises();
        expect(crumbs()).toEqual(['T Orgs Bulk', 'Bulk dataset 26']);
        expect(wrapper.find('button[title="Back to organization"]').exists()).toBe(false);
        expect(wrapper.find('.fa-sitemap').exists() && wrapper.find('button .fa-sitemap').exists()).toBe(false);
    });

    it('shows the visibility of the dataset after its name, outside the trail', async () => {
        await renderAt('/r/t-orgs-bulk/bulk-dataset-26');
        useDatasetSessionStore().setRootEntry({ path: 'x', properties: { meta: { name: { data: 'Bulk dataset 26' }, visibility: { data: 1 } } } });
        await flushPromises();
        const after = wrapper.find('.hub-breadcrumb > .crumbs-after');
        expect(after.find('.p-tag').text()).toBe('Unlisted');
        expect(crumbs()).toEqual(['T Orgs Bulk', 'Bulk dataset 26']);
    });

    it('says Shared with you in place of it to who came by a share link, with the end of the link when it has one', async () => {
        await renderAt('/r/t-orgs-bulk/bulk-dataset-26');
        const session = useDatasetSessionStore();
        session.setActiveTab('explorer');
        const through = sharedLink => session.setRootEntry({
            path: 'x', properties: { meta: { visibility: { data: 0 } }, permissions: { canRead: true }, sharedLink }
        });
        const after = () => wrapper.find('.hub-breadcrumb > .crumbs-after');
        const download = () => wrapper.find('button[aria-label="Download entire dataset"]');

        through({ hideDownloads: true, expiresAt: '2027-01-31T22:59:59.000Z' });
        await flushPromises();
        expect(after().find('.p-tag').text()).toBe('Shared with you');
        expect(after().find('.shared-link-end').text()).toBe(`until ${formatDateTime('2027-01-31T22:59:59.000Z')}`);
        expect(after().text()).not.toContain('Private');
        expect(download().exists()).toBe(false);

        // The page reads the root entry again: the header follows, with no end and the download back
        through({ hideDownloads: false, expiresAt: null });
        await flushPromises();
        expect(after().text()).toBe('Shared with you');
        expect(download().exists()).toBe(true);

        through(undefined);
        await flushPromises();
        expect(after().text()).toBe('Private');
    });

    it('has no visibility on the page of an organization', async () => {
        await renderAt('/r/t-orgs-bulk');
        expect(wrapper.find('.crumbs-after').exists()).toBe(false);
    });

    it('is on a viewer route too, with the slug of the dataset until the viewer reads its name', async () => {
        await renderAt('/r/t-orgs-bulk/bulk-dataset-26/view/YS50aWY=/map');
        expect(crumbs()).toEqual(['T Orgs Bulk', 'bulk-dataset-26']);
    });

    it('follows the route from one dataset to another', async () => {
        await renderAt('/r/t-orgs-bulk/one');
        await router.push('/r/other/two');
        await flushPromises();
        expect(crumbs()[1]).toBe('two');
    });
});

describe('the actions of a dataset page', () => {
    async function onDataset() {
        await renderAt('/r/t-orgs-bulk/bulk-dataset-26');
        const session = useDatasetSessionStore();
        session.setActiveTab('explorer');
        session.setCanWrite(true);
        // A user who may change the dataset: Settings is for them
        session.setRootEntry({ path: 'ddb://acme/site', properties: { permissions: { canRead: true, canWrite: true } } });
        await flushPromises();
    }

    it('give Download and Settings a visible label from md, which an icon-only phone layout hides', async () => {
        await onDataset();
        // With nothing selected Download is "Download entire dataset" to a screen reader; its label says Download
        for (const [name, shown] of [['Download entire dataset', 'Download'], ['Settings', 'Settings']]) {
            const label = wrapper.find(`button[aria-label="${name}"] .header-action-label`);
            expect(label.exists()).toBe(true);
            expect(label.text()).toBe(shown);
            // d-none d-md-inline: hidden below md, shown from it
            expect(label.classes()).toEqual(expect.arrayContaining(['d-none', 'd-md-inline']));
        }
    });
});

describe('the text of the header', () => {
    const style = fs.readFileSync(path.join(__dirname, 'HubHeader.vue'), 'utf8').split(/<style[^>]*>/)[1];
    const rule = selector => style.slice(style.indexOf(`${selector} {`)).split('}')[0];

    it('has one size: the links of the main navigation are as large as the breadcrumb and the small buttons', () => {
        expect(rule('.primary-nav-link')).toContain('font-size: var(--ddb-font-size-ui);');
    });
});
