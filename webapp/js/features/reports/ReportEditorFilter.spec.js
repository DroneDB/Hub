/**
 * The filter of the report editor: the list of the viewers an item was made in names each owner a report knows, the
 * 3D viewer of models too, and ticking one puts it in the filter the report is saved with.
 */
import { describe, it, expect } from 'vitest';
import { defineComponent, h, reactive, ref } from 'vue';
import { mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { emptyFilter, MEASUREMENT_KINDS, OWNERS, SECTION_KINDS } from '@/libs/reports/reportDefinition';
import { provideReportEditor } from './useReportEditor';
import ReportEditorFilter from './ReportEditorFilter.vue';

function mountFilter() {
    const draft = reactive({ filter: emptyFilter(), sections: SECTION_KINDS.map(kind => ({ kind, enabled: true })) });
    const editor = {
        draft,
        groupOptions: ref([]),
        schema: ref({ categories: [], severities: [], statuses: [] }),
        filterChoices: { kinds: MEASUREMENT_KINDS, owners: OWNERS, sections: SECTION_KINDS },
        moveSection: () => {}
    };
    const Host = defineComponent({
        setup() {
            provideReportEditor(/** @type {any} */ (editor));
            return () => h(ReportEditorFilter);
        }
    });
    return { wrapper: mount(Host, { global: { plugins: [PrimeVue] } }), draft };
}

describe('ReportEditorFilter', () => {
    it('lists the 3D viewer of models beside the map and the point cloud viewer under Made in', () => {
        const { wrapper } = mountFilter();
        const labels = ['map', 'pointCloud', 'model'].map(id => wrapper.find(`label[for="report-filter-owners-${id}"]`));
        expect(labels.map(l => l.exists() && l.text())).toEqual(['2D map', '3D point cloud viewer', '3D model viewer']);
    });

    it('puts the 3D viewer of models in the filter when it is ticked', async () => {
        const { wrapper, draft } = mountFilter();
        await wrapper.find('#report-filter-owners-model').setValue(true);
        expect(draft.filter.owners).toEqual(['model']);
    });
});
