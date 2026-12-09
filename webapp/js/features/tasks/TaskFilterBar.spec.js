/**
 * The filters of a task list: a filter that filters nothing shows its "All" label and no x; a set one shows its x, which
 * clears it, and then the x goes (it stayed after a clear, on a filter that showed All).
 */
import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import TaskFilterBar from './TaskFilterBar.vue';

const FILTERS = [{ key: 'state', ariaLabel: 'Filter by state', options: [{ label: 'All states', value: '' }, { label: 'Failed', value: 'Failed' }] }];

function mountBar(modelValue) {
    const w = mount(TaskFilterBar, {
        props: { filters: FILTERS, modelValue, 'onUpdate:modelValue': value => w.setProps({ modelValue: value }) },
        global: { plugins: [PrimeVue] },
        attachTo: document.body
    });
    return w;
}
const clearIcon = w => w.find('.p-select-clear-icon');

describe('TaskFilterBar', () => {
    it('shows no x on a filter that filters nothing, and its All label', () => {
        const w = mountBar({ state: '' });
        expect(clearIcon(w).exists()).toBe(false);
        expect(w.find('.p-select-label').text()).toBe('All states');
        w.unmount();
    });

    it('shows the x on a set filter; the x clears it to All, and goes', async () => {
        const w = mountBar({ state: 'Failed' });
        expect(clearIcon(w).exists()).toBe(true);
        await clearIcon(w).trigger('click');
        expect(w.emitted('update:modelValue').at(-1)[0]).toEqual({ state: '' });
        expect(w.emitted('change')).toHaveLength(1);
        expect(clearIcon(w).exists()).toBe(false);
        expect(w.find('.p-select-label').text()).toBe('All states');
        w.unmount();
    });
});
