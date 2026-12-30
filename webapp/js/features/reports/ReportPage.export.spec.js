/**
 * The exports in the bar of the live page: Download PDF for anyone who can read the report, Publish PDF with Edit and
 * Delete for those who can write.
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { computed, defineComponent, h, ref, shallowRef } from 'vue';
import PrimeVue from 'primevue/config';
import { createPinia, setActivePinia } from 'pinia';
import { pdfModel } from '@/libs/reports/pdf/pdfDocument.fixtures';
import { can, permissionsOfLevel } from '@/libs/datasetPermissions';

const m = vi.hoisted(() => ({ report: null }));
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { org: 'acme', ds: 'site', uid: 'r_k3x9q2m7' }, hash: '' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./useReport', () => ({ useReport: () => m.report }));
vi.mock('./useReportActions', () => ({ useReportActions: () => ({ edit: vi.fn(), remove: vi.fn() }) }));
vi.mock('@/libs/reports/photoFiles', () => ({ photoEntries: async () => new Map() }));

const { default: ReportPage } = await import('./ReportPage.vue');

// The page and the dialog read the session of the dataset (a share link leaves some of it out)
beforeEach(() => setActivePinia(createPinia()));

const ViewerShellStub = defineComponent({
    props: { loadError: { type: null, default: null }, loading: Boolean, name: { type: String, default: null } },
    setup: (_props, { slots }) => () => h('div', [h('div', { class: 'bar' }, slots.bar?.()), h('div', slots.default?.())])
});

let wrapper;
async function render({ canWrite, level = canWrite ? 1 : 0 }) {
    window.HubOptions = { appName: 'DroneDB' };
    m.report = {
        dataset: { thumbUrl: () => '/thumb' }, loading: ref(false), loadError: shallowRef(null), missing: ref(false), unreadable: ref(''),
        permissions: ref(permissionsOfLevel(level)), model: shallowRef(pdfModel()), entry: shallowRef({ uid: 'r_k3x9q2m7', name: 'North pit', data: {} }),
        reload: vi.fn(), errorMessage: computed(() => '')
    };
    wrapper = mount(ReportPage, { global: { plugins: [PrimeVue], stubs: { ViewerShell: ViewerShellStub, DialogHost: true, ResourceState: true } } });
    await flushPromises();
}
afterEach(() => wrapper?.unmount());

describe('the exports of the report page', () => {
    it('are Download PDF alone for a reader, with no Publish PDF, Edit or Delete', async () => {
        await render({ canWrite: false });
        expect(wrapper.find('[data-testid="report-download-pdf"]').exists()).toBe(true);
        for (const id of ['report-publish-pdf', 'report-edit', 'report-delete']) expect(wrapper.find(`[data-testid="${id}"]`).exists(), id).toBe(false);
    });

    it('are Download PDF and Publish PDF, with Edit and Delete, for a user who can write', async () => {
        await render({ canWrite: true });
        for (const id of ['report-download-pdf', 'report-publish-pdf', 'report-edit', 'report-delete']) expect(wrapper.find(`[data-testid="${id}"]`).exists(), id).toBe(true);
    });

    it.each([
        [0, 'Read Only'],
        [1, 'Read/Write'],
        [2, 'Read/Write/Delete'],
        [3, 'Admin']
    ])('at level %i (%s) show Publish PDF, Edit and Delete exactly when can() allows entry.upload and entry.edit', async level => {
        await render({ level });
        const shown = id => wrapper.find(`[data-testid="${id}"]`).exists();
        expect(shown('report-download-pdf')).toBe(true);
        expect([shown('report-publish-pdf'), shown('report-edit'), shown('report-delete')]).toEqual([level >= 1, level >= 1, level >= 1]);
        expect(shown('report-publish-pdf')).toBe(can('entry.upload', permissionsOfLevel(level)));
        expect(shown('report-edit')).toBe(can('entry.edit', permissionsOfLevel(level)));
    });

    it('sit in the toolbar of the bar, before Share, Edit and Delete', async () => {
        await render({ canWrite: true });
        const ids = wrapper.findAll('.report-bar-actions button').map(b => b.attributes('data-testid'));
        expect(ids).toEqual(['report-download-pdf', 'report-publish-pdf', 'report-share', 'report-edit', 'report-delete']);
    });
});
