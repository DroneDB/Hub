/**
 * A page shown for two route records (the dataset page at its root and at a folder) stayed on the first record after
 * the address moved to the second, and so after it was closed: the records a navigation does not show let go of it.
 */
import { describe, it, expect } from 'vitest';
import { defineComponent, h } from 'vue';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory, RouterView } from 'vue-router';
import { releaseHiddenRouteInstances } from './routeInstances';

const Page = defineComponent({ name: 'DatasetPage', render: () => h('div', 'page') });
const Viewer = defineComponent({ name: 'FileViewer', render: () => h('div', 'viewer') });

async function tabWith(release) {
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [
            { path: '/ds/files', name: 'folder', component: Page },
            { path: '/ds', name: 'root', component: Page },
            { path: '/ds/view', name: 'viewer', component: Viewer }
        ]
    });
    if (release) releaseHiddenRouteInstances(router);
    const record = name => router.getRoutes().find(r => r.name === name);
    await router.push('/ds/files');
    const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: [router] } });
    await flushPromises();
    return { router, record, wrapper };
}

// The page opens at a folder, rewrites its address to the root (the same page: not mounted again), then the viewer opens
async function openThenView(release) {
    const tab = await tabWith(release);
    const page = tab.record('folder').instances.default;
    await tab.router.replace('/ds');
    await flushPromises();
    expect(tab.record('root').instances.default).toBe(page);
    await tab.router.push('/ds/view');
    await flushPromises();
    return { ...tab, page };
}

describe('releaseHiddenRouteInstances', () => {
    it('lets the closed page go from the record it was first shown for', async () => {
        const { record, page, wrapper } = await openThenView(true);
        expect(page.$.isUnmounted).toBe(true);
        expect(record('folder').instances.default).toBeNull();
        expect(record('root').instances.default).toBeNull();
        expect(record('viewer').instances.default).not.toBeNull();
        wrapper.unmount();
    });

    it('keeps the components of the page on show, also when a navigation fails', async () => {
        const { router, record, wrapper } = await openThenView(true);
        const viewer = record('viewer').instances.default;
        await router.push('/ds/view'); // a duplicate navigation: a failure, nothing changes
        await flushPromises();
        expect(record('viewer').instances.default).toBe(viewer);
        wrapper.unmount();
    });

    it('without it the first record keeps the closed page, the case it is for', async () => {
        const { record, page, wrapper } = await openThenView(false);
        expect(page.$.isUnmounted).toBe(true);
        expect(record('folder').instances.default).toBe(page);
        wrapper.unmount();
    });
});
