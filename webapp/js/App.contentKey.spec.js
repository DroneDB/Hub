/**
 * The content of the app is kept or made again by its key: one instance for all the folders of a dataset, another for
 * another dataset and for the pages that are one thing of the dataset. The routes are those of the app, their
 * components replaced by stubs that keep the sharing the app's table has (the same lazy component, the same stub).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { defineComponent, h, onMounted, onUnmounted } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import PrimeVue from 'primevue/config';
import ToastService from 'primevue/toastservice';
import App from '@/App.vue';
import { createAppRouter } from '@/router';
import { setToastService } from '@/libs/notify';

let wrapper;
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    setToastService(null);
    document.body.innerHTML = '';
});

async function mountApp() {
    const log = { mounted: 0, unmounted: 0 };
    const stubs = new Map();
    // One stub per component of the app's table: two records with the same component get the same stub
    const stubOf = component => {
        if (!stubs.has(component)) {
            stubs.set(component, defineComponent({
                setup() {
                    onMounted(() => { log.mounted += 1; });
                    onUnmounted(() => { log.unmounted += 1; });
                },
                render: () => h('div', { class: 'page' })
            }));
        }
        return stubs.get(component);
    };
    // A redirect has no page
    const routes = createAppRouter().getRoutes().filter(route => !route.redirect).map(({ path, name, meta, components }) => ({
        path, name, meta,
        components: { header: { render: () => null }, content: stubOf(/** @type {any} */ (components).content) }
    }));
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push('/r/acme/site');
    wrapper = mount(App, { global: { plugins: [router, PrimeVue, ToastService] }, attachTo: document.body });
    await flushPromises();
    return { router, log };
}

describe('the content key of the app', () => {
    it('keeps the dataset page from the root to a folder, between folders, and back', async () => {
        const { router, log } = await mountApp();
        expect(log).toEqual({ mounted: 1, unmounted: 0 });

        for (const path of ['/r/acme/site/files/a', '/r/acme/site/files/a/b', '/r/acme/site/files/c%23d?tab=tasks', '/r/acme/site']) {
            await router.push(path);
            await flushPromises();
        }
        expect(log).toEqual({ mounted: 1, unmounted: 0 });
    });

    it('keeps a page whose paths are its tabs from one tab to another, and back', async () => {
        const { router, log } = await mountApp();
        await router.push('/admin/jobs');
        await flushPromises();
        const before = { ...log };
        for (const path of ['/admin/jobs/tasks?state=Failed', '/admin/jobs/queues', '/admin/jobs']) {
            await router.push(path);
            await flushPromises();
        }
        expect(log).toEqual(before);
        // Any other route is a page for each path: that of one organization is not that of another
        for (const path of ['/r/acme', '/r/other']) {
            await router.push(path);
            await flushPromises();
        }
        expect(log).toEqual({ mounted: before.mounted + 2, unmounted: before.unmounted + 2 });
    });

    it('makes the page again for another dataset', async () => {
        const { router, log } = await mountApp();
        await router.push('/r/acme/site/files/a');
        await router.push('/r/acme/other/files/a');
        await flushPromises();
        expect(log).toEqual({ mounted: 2, unmounted: 1 });
    });

    it('makes the page again between the dataset page and a page of the dataset', async () => {
        const { router, log } = await mountApp();
        await router.push('/r/acme/site/files/a');
        await router.push('/r/acme/site/reports/r_1');
        await flushPromises();
        expect(log).toEqual({ mounted: 2, unmounted: 1 });
        await router.push('/r/acme/site/files/a');
        await flushPromises();
        expect(log).toEqual({ mounted: 3, unmounted: 2 });
    });
});
