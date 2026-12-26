/**
 * The report page in the app, with the real router and the routes of the app: "Save as new" (after another session
 * changed the report) goes to the new report, and the page then shows that report, reads it and edits it, not the
 * one it was opened on. The page reads its report once, so the new address must give a new page.
 *
 * The way back: the folder the report was opened from (`from`) leaves the address and stays in the history entry, and
 * the back arrow, the page states and the return after a delete go to it, else to the root.
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import { computed, defineComponent, h, ref, shallowRef } from 'vue';
import PrimeVue from 'primevue/config';
import { createPinia, setActivePinia } from 'pinia';
import ToastService from 'primevue/toastservice';
import { buildReportModel } from '@/libs/reports/reportModel';
import { definitionOf, inputOf } from '@/libs/reports/reportModel.fixtures';
import { permissionsOfLevel } from '@/libs/datasetPermissions';

const m = vi.hoisted(() => ({ opened: [], actions: [], missing: false }));
vi.mock('./useReport', () => ({ useReport: params => { m.opened.push(params); return reportOf(params.uid); } }));
vi.mock('./useReportActions', () => ({ useReportActions: () => { const a = { edit: vi.fn(), remove: vi.fn() }; m.actions.push(a); return a; } }));
vi.mock('@/libs/reports/photoFiles', () => ({ photoEntries: vi.fn(async () => null) }));

const { default: App } = await import('@/App.vue');
const { default: ReportPage } = await import('./ReportPage.vue');
const { default: ReportBar } = await import('./ReportBar.vue');
const { createAppRouter } = await import('@/router');
const { default: ResourceState } = await import('@/components/ResourceState.vue');

const NAMES = { r_old: 'North pit', r_new: 'North pit (saved as new)' };

function reportOf(uid) {
    const model = buildReportModel(inputOf([], { definition: definitionOf(['a.geojson'], { uid, name: NAMES[uid] }) }));
    return {
        dataset: { thumbUrl: () => '/thumb' },
        loading: ref(false), loadError: shallowRef(null), missing: ref(m.missing), unreadable: ref(''), permissions: ref(permissionsOfLevel(1)),
        model: shallowRef(model), entry: shallowRef({ uid, name: NAMES[uid], data: {} }), reload: vi.fn(),
        errorMessage: computed(() => '')
    };
}

// The page and the dialog read the session of the dataset (a share link leaves some of it out)
beforeEach(() => setActivePinia(createPinia()));

const ViewerShellStub = defineComponent({
    setup(_, { slots }) { return () => h('div', { class: 'shell' }, [h('div', { class: 'bar' }, slots.bar?.()), h('div', { class: 'body' }, slots.default?.())]); }
});
const page = { template: '<div />' };

let wrapper;
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
    m.opened.length = 0;
    m.actions.length = 0;
    m.missing = false;
    window.history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
});

/**
 * @param {{ path?: string, shell?: boolean }} [options]  the address to open (the memory router is given it, and so is the
 *   address bar), and whether the shell is the real one (its back arrow is drawn)
 */
async function openReport({ path = '/r/acme/site/reports/r_old', shell = false } = {}) {
    vi.stubGlobal('HubOptions', { appName: 'DroneDB' });
    Element.prototype.scrollIntoView = vi.fn();
    // The report route as the app declares it (its path, name and meta), with this page
    const record = createAppRouter(true).getRoutes().find(r => r.name === 'Report');
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: record.path, name: record.name, meta: record.meta, components: { header: page, content: ReportPage } },
            { path: '/r/:org/:ds', name: 'ViewDataset', components: { header: page, content: page } },
            { path: '/r/:org/:ds/files/:folder(.*)*', name: 'DatasetFolder', components: { header: page, content: page } }
        ]
    });
    // The address bar is where the page takes `from` out (the memory router has none of its own)
    window.history.replaceState(window.history.state, '', path);
    await router.push(path);
    wrapper = mount(App, {
        attachTo: document.body,
        global: { plugins: [router, PrimeVue, ToastService], stubs: { ...(shell ? {} : { ViewerShell: ViewerShellStub }), ResourceState: true, DialogHost: true } }
    });
    await flushPromises();
    return router;
}

describe('the report page after "Save as new"', () => {
    it('shows, reads and edits the new report', async () => {
        const router = await openReport();
        expect(wrapper.find('h1').text()).toBe('North pit');
        m.actions[0].edit.mockResolvedValue({ uid: 'r_new' });

        wrapper.findComponent(ReportBar).vm.$emit('edit');
        await flushPromises();

        expect(router.currentRoute.value.params.uid).toBe('r_new');
        expect(m.opened.map(p => p.uid)).toEqual(['r_old', 'r_new']);
        expect(wrapper.find('h1').text()).toBe('North pit (saved as new)');

        // Edit now edits the new report
        m.actions.at(-1).edit.mockResolvedValue(null);
        wrapper.findComponent(ReportBar).vm.$emit('edit');
        await flushPromises();
        expect(m.actions.at(-1).edit).toHaveBeenCalledWith(expect.objectContaining({ uid: 'r_new' }));
    });

    it('stays the same page when only the item of the address changes', async () => {
        const router = await openReport();
        await router.push({ path: '/r/acme/site/reports/r_old', hash: '#item-p1' });
        await flushPromises();
        expect(m.opened).toHaveLength(1);
    });
});

describe('the way back of the report page', () => {
    const backHref = () => wrapper.find('a.viewer-back').attributes('href');
    const stateOf = () => window.history.state?.returnFolder;

    it('goes back to the folder the report was opened from, which leaves the address and stays in the history entry', async () => {
        await openReport({ path: '/r/acme/site/reports/r_old?from=images%2F2024&x=1', shell: true });
        expect(backHref()).toBe('/r/acme/site/files/images/2024');
        expect(window.location.pathname + window.location.search).toBe('/r/acme/site/reports/r_old?x=1');
        expect(stateOf()).toBe('images/2024');
    });

    it('keeps the folder after a reload: the address no longer has it, the history entry does', async () => {
        await openReport({ path: '/r/acme/site/reports/r_old?from=images', shell: true });
        const kept = window.history.state;
        wrapper.unmount();
        window.history.replaceState(kept, '', '/r/acme/site/reports/r_old');
        await openReport({ path: '/r/acme/site/reports/r_old', shell: true });
        expect(backHref()).toBe('/r/acme/site/files/images');
        expect(stateOf()).toBe('images');
    });

    it('goes back to the root for a report opened without a folder, as from a copied link', async () => {
        await openReport({ shell: true });
        expect(backHref()).toBe('/r/acme/site');
        expect(stateOf()).toBeUndefined();
    });

    it('goes back to the root for a folder that goes up the tree, and drops the key from the address', async () => {
        await openReport({ path: '/r/acme/site/reports/r_old?from=..%2Fx', shell: true });
        expect(backHref()).toBe('/r/acme/site');
        expect(window.location.search).toBe('');
        expect(stateOf()).toBeUndefined();
    });

    it('goes to that folder when the report is deleted', async () => {
        const router = await openReport({ path: '/r/acme/site/reports/r_old?from=images' });
        m.actions[0].remove.mockResolvedValue(true);
        wrapper.findComponent(ReportBar).vm.$emit('delete');
        await flushPromises();
        expect(router.currentRoute.value.fullPath).toBe('/r/acme/site/files/images');
    });

    it('goes to the root when a report with no folder is deleted', async () => {
        const router = await openReport();
        m.actions[0].remove.mockResolvedValue(true);
        wrapper.findComponent(ReportBar).vm.$emit('delete');
        await flushPromises();
        expect(router.currentRoute.value.fullPath).toBe('/r/acme/site');
    });

    it('stays on the report when the delete is not confirmed', async () => {
        const router = await openReport({ path: '/r/acme/site/reports/r_old?from=images' });
        m.actions[0].remove.mockResolvedValue(false);
        wrapper.findComponent(ReportBar).vm.$emit('delete');
        await flushPromises();
        expect(router.currentRoute.value.name).toBe('Report');
    });

    it('gives the page states of a report that is not there the same way back', async () => {
        m.missing = true;
        await openReport({ path: '/r/acme/site/reports/r_old?from=images' });
        expect(wrapper.findComponent(ResourceState).props('backTo')).toEqual({ path: '/r/acme/site/files/images' });
    });

    it('"Save as new" opens the new report with the folder of the first one', async () => {
        const router = await openReport({ path: '/r/acme/site/reports/r_old?from=images' });
        m.actions[0].edit.mockResolvedValue({ uid: 'r_new' });
        wrapper.findComponent(ReportBar).vm.$emit('edit');
        await flushPromises();
        expect(router.currentRoute.value.params.uid).toBe('r_new');
        // The new page took it from its address as the first one did
        expect(window.location.search).toBe('');
        expect(stateOf()).toBe('images');
    });

    it('"Save as new" of a report with no folder does not make one', async () => {
        const router = await openReport();
        m.actions[0].edit.mockResolvedValue({ uid: 'r_new' });
        wrapper.findComponent(ReportBar).vm.$emit('edit');
        await flushPromises();
        expect(router.currentRoute.value.fullPath).toBe('/r/acme/site/reports/r_new');
    });
});
