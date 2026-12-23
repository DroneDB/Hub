/**
 * The NodeODX options editor and its option rows: selecting a processing profile replaces the options of
 * the profile, and only what the user changed by hand stays. The old rows emitted every value they were given, so
 * the options of the profiles selected before were stored as customizations and 'Default' could run as 'Fast
 * Orthophoto'.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { defineComponent, h, ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import OdxOptionsEditor from './OdxOptionsEditor.vue';
import OdxOptionRow from './OdxOptionRow.vue';
import PhotogrammetryDialog from './dialogs/PhotogrammetryDialog.vue';

const AVAILABLE = [
    { name: 'auto-boundary', type: 'bool', value: false, help: '' },
    { name: 'dsm', type: 'bool', value: false, help: '' },
    { name: 'fast-orthophoto', type: 'bool', value: false, help: '' },
    { name: 'dem-resolution', type: 'float', value: '5', domain: 'cm/pixel', help: '' },
    { name: 'pc-quality', type: 'enum', value: 'medium', domain: ['low', 'medium', 'high'], help: '' }
];
const DEFAULT = [{ name: 'auto-boundary', value: true }, { name: 'dsm', value: true }];
const FAST = [{ name: 'auto-boundary', value: true }, { name: 'fast-orthophoto', value: true }];

let wrapper;
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
});

// The editor as the photogrammetry window uses it: v-model is the customizations, the profile options are a prop
function mountEditor(available = AVAILABLE) {
    const preset = ref(DEFAULT);
    const custom = ref([]);
    const Host = defineComponent({
        setup: () => () => h(OdxOptionsEditor, {
            availableOptions: available,
            presetOptions: preset.value,
            modelValue: custom.value,
            'onUpdate:modelValue': v => { custom.value = v; }
        })
    });
    wrapper = mount(Host, { attachTo: document.body, global: { plugins: [PrimeVue] } });
    return { preset, custom };
}

const rowOf = name => wrapper.findAllComponents(OdxOptionRow).find(r => r.props('option').name === name);

describe('OdxOptionsEditor - the processing profile', () => {
    it('Default, then Fast Orthophoto, then Default again leaves no customization', async () => {
        const { preset, custom } = mountEditor();
        await flushPromises();

        preset.value = FAST;
        await flushPromises();
        expect(custom.value).toEqual([]);

        preset.value = DEFAULT;
        await flushPromises();
        expect(custom.value).toEqual([]);
        // ... and the rows show the Default profile
        expect(rowOf('dsm').props('option').value).toBe(true);
        expect(rowOf('fast-orthophoto').props('option').value).toBe(false);
    });

    it('keeps what the user changed by hand when the profile changes', async () => {
        const { preset, custom } = mountEditor();
        await flushPromises();
        rowOf('dem-resolution').vm.$emit('update:value', '2');
        await flushPromises();
        expect(custom.value).toEqual([{ name: 'dem-resolution', value: '2' }]);

        preset.value = FAST;
        await flushPromises();
        preset.value = DEFAULT;
        await flushPromises();

        expect(custom.value).toEqual([{ name: 'dem-resolution', value: '2' }]);
    });

    it('stores a customization only when it differs from the profile value', async () => {
        const { custom } = mountEditor();
        await flushPromises();

        // dsm is true in the Default profile: unchecking it is a customization, checking it again is not
        rowOf('dsm').vm.$emit('update:value', false);
        await flushPromises();
        expect(custom.value).toEqual([{ name: 'dsm', value: false }]);

        rowOf('dsm').vm.$emit('update:value', true);
        await flushPromises();
        expect(custom.value).toEqual([]);

        // the value of the node's default, for an option the profile does not set
        rowOf('pc-quality').vm.$emit('update:value', 'medium');
        await flushPromises();
        expect(custom.value).toEqual([]);
        rowOf('pc-quality').vm.$emit('update:value', 'high');
        await flushPromises();
        expect(custom.value).toEqual([{ name: 'pc-quality', value: 'high' }]);
    });

    it('drops a hand change that the new profile sets to the same value', async () => {
        const { preset, custom } = mountEditor();
        await flushPromises();
        rowOf('fast-orthophoto').vm.$emit('update:value', true);
        await flushPromises();
        expect(custom.value).toEqual([{ name: 'fast-orthophoto', value: true }]);

        preset.value = FAST;
        await flushPromises();

        expect(custom.value).toEqual([]);
    });
});

describe('OdxOptionsEditor - the options of the node', () => {
    const groupTexts = () => wrapper.findAll('.odm-option-group').map(g => g.text());

    it('shows the thermal options in their own subgroup, and hides pc-ept', async () => {
        mountEditor([
            { name: 'thermal-emissivity', type: 'float', value: '0.95', domain: 'float', help: '' },
            { name: 'video-limit', type: 'int', value: '500', domain: 'positive integer', help: '' },
            { name: 'pc-ept', type: 'bool', value: 'false', domain: '', help: '' },
            { name: 'brand-new-option', type: 'bool', value: 'false', domain: '', help: '' }
        ]);
        await flushPromises();

        const [input, other, ...rest] = groupTexts();
        expect(rest).toEqual([]);
        expect(input).toContain('Thermal');
        expect(input).toContain('thermal-emissivity');
        // An option the editor does not know still shows
        expect(other).toContain('brand-new-option');
        expect(rowOf('pc-ept')).toBeUndefined();
    });
});

describe('OdxOptionRow', () => {
    function mountRow(option) {
        return mount(OdxOptionRow, { props: { option }, global: { plugins: [PrimeVue], directives: { tooltip: {} } } });
    }

    it('emits nothing when the profile changes its value', async () => {
        const row = mountRow({ name: 'dsm', type: 'bool', value: false, defaultValue: false });
        await row.setProps({ option: { name: 'dsm', type: 'bool', value: true, defaultValue: false } });
        await flushPromises();

        expect(row.emitted('update:value')).toBeUndefined();
        expect(row.findComponent({ name: 'Checkbox' }).props('modelValue')).toBe(true);
    });

    it('emits the value the user enters, and a reset (no value) on Reset', async () => {
        const row = mountRow({ name: 'dem-resolution', type: 'float', value: '5', defaultValue: '5', baseValue: '5' });
        row.findComponent({ name: 'InputText' }).vm.$emit('update:modelValue', '2');
        await flushPromises();
        expect(row.emitted('update:value')).toEqual([['2']]);

        await row.find('.odm-reset-btn').trigger('click');
        expect(row.emitted('update:value')).toEqual([['2']]);
        expect(row.emitted('reset')).toHaveLength(1);
        expect(row.findComponent({ name: 'InputText' }).props('modelValue')).toBe('5');
    });

    // NodeODX sends boundary and cameras as a string whose domain is "json"
    it('loads a JSON file into a JSON option, and refuses a file that is not JSON', async () => {
        const row = mountRow({ name: 'boundary', type: 'string', domain: 'json', value: '', defaultValue: '', baseValue: '' });
        const choose = async (name, text) => {
            const input = row.find('input[type="file"]');
            Object.defineProperty(input.element, 'files', { configurable: true, value: [{ name, text: async () => text }] });
            await input.trigger('change');
            await flushPromises();
        };

        await choose('area.geojson', '{\n  "type": "Polygon"\n}');
        expect(row.emitted('update:value')).toEqual([['{"type":"Polygon"}']]);
        expect(row.findComponent({ name: 'Textarea' }).props('modelValue')).toBe('{"type":"Polygon"}');

        await choose('notes.txt', 'not json');
        expect(row.emitted('update:value')).toHaveLength(1);
        expect(row.text()).toContain('notes.txt is not a valid JSON file');
    });

    it('offers Reset only for a value other than the one of the profile, and shows the help as it is', () => {
        // The profile sets dsm; the node's default is false: the profile's value is not a change
        const row = mountRow({ name: 'dsm', type: 'bool', value: true, defaultValue: false, baseValue: true, help: 'Build a DSM. Default: false' });

        expect(row.find('.odm-reset-btn').exists()).toBe(false);
        expect(row.find('.visually-hidden').text()).toBe('Build a DSM. Default: false');
    });
});

describe('OdxOptionsEditor - Reset', () => {
    it('Reset of a changed option leaves the customizations, and the submit sends nothing of it', async () => {
        const { custom } = mountEditor();
        await flushPromises();
        rowOf('dem-resolution').vm.$emit('update:value', '2');
        await flushPromises();
        expect(custom.value).toEqual([{ name: 'dem-resolution', value: '2' }]);

        await rowOf('dem-resolution').find('.odm-reset-btn').trigger('click');
        await flushPromises();

        expect(custom.value).toEqual([]);
        expect(wrapper.find('.odm-toolbar-right').text()).toBe('0 changed');
        const params = PhotogrammetryDialog.methods._buildSubmitParams.call({
            form: { preset: 'default', createNewDataset: false, destPath: 'results', folder: '', nodeId: '', name: '' },
            customOptions: custom.value, optionsError: '', destPathError: '', source: { paths: [''], exclude: [] },
            selectedPreset: PhotogrammetryDialog.computed.selectedPreset.call({ form: { preset: 'default' } })
        });
        expect(JSON.stringify(params.options ?? [])).not.toContain('dem-resolution');
    });

    it('Reset of an option the profile sets goes back to the value of the profile', async () => {
        const { custom } = mountEditor();
        await flushPromises();
        rowOf('dsm').vm.$emit('update:value', false);
        await flushPromises();
        expect(custom.value).toEqual([{ name: 'dsm', value: false }]);

        await rowOf('dsm').find('.odm-reset-btn').trigger('click');
        await flushPromises();

        expect(custom.value).toEqual([]);
        expect(rowOf('dsm').props('option').value).toBe(true);
    });
});

describe('the submit of the profile', () => {
    // The pieces of the component that build the params
    function vmFor(preset, customOptions) {
        const vm = {
            form: { preset, createNewDataset: false, destPath: 'results', folder: '', nodeId: '', name: '' },
            customOptions,
            source: { paths: [''], exclude: [] },
            optionsError: '',
            destPathError: ''
        };
        vm.selectedPreset = PhotogrammetryDialog.computed.selectedPreset.call(vm);
        return vm;
    }

    it('sends the options of the Default profile after Default, Fast, Default', async () => {
        const { preset, custom } = mountEditor();
        await flushPromises();
        preset.value = FAST;
        await flushPromises();
        preset.value = DEFAULT;
        await flushPromises();

        const params = PhotogrammetryDialog.methods._buildSubmitParams.call(vmFor('default', custom.value));

        expect(params.options).toEqual([{ name: 'auto-boundary', value: true }, { name: 'dsm', value: true }]);
    });
});
