/**
 * The R, G, B band selector of Plant Health: the bands it shows by default, and the room each select has for the band it shows.
 */
import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import BandSelector from './BandSelector.vue';
import { readSource, ruleOf } from '@/specs/cssSource';

const MERGED = ['Blue', 'Green', 'Red', 'NIR', 'Rededge'].map((name, i) => ({ index: i + 1, name }));
const GENERIC = ['Band 1', 'Band 2', 'Band 3', 'Band 4'].map((name, i) => ({ index: i + 1, name }));

const shown = wrapper => wrapper.findAll('select').map(select => select.element.value);
const textOf = wrapper => wrapper.findAll('select').map(select => select.element.selectedOptions[0].textContent.trim());

describe('BandSelector', () => {
    it('shows the bands called Red, Green and Blue when no mapping is chosen: a merged raster has them in the order of its files', () => {
        const wrapper = mount(BandSelector, { props: { bands: MERGED } });
        expect(shown(wrapper)).toEqual(['3', '2', '1']);
        expect(textOf(wrapper)).toEqual(['3 - Red', '2 - Green', '1 - Blue']);
    });

    it('shows the first three bands when none is called so', () => {
        expect(shown(mount(BandSelector, { props: { bands: GENERIC } }))).toEqual(['1', '2', '3']);
    });

    it('follows the bands that arrive after it, while no mapping is chosen, and never replaces a chosen one', async () => {
        const wrapper = mount(BandSelector, { props: { bands: [] } });
        await wrapper.setProps({ bands: MERGED });
        expect(shown(wrapper)).toEqual(['3', '2', '1']);
        await wrapper.setProps({ modelValue: '4,2,1' });
        expect(shown(wrapper)).toEqual(['4', '2', '1']);
        await wrapper.setProps({ bands: [...MERGED] });
        expect(shown(wrapper)).toEqual(['4', '2', '1']);
    });

    it('goes back to the named bands when the mapping is cleared (Reset)', async () => {
        const wrapper = mount(BandSelector, { props: { bands: MERGED, modelValue: '4,2,1' } });
        expect(shown(wrapper)).toEqual(['4', '2', '1']);
        await wrapper.setProps({ modelValue: '' });
        expect(shown(wrapper)).toEqual(['3', '2', '1']);
    });

    it('emits the mapping of the three selects when one changes', async () => {
        const wrapper = mount(BandSelector, { props: { bands: MERGED } });
        await wrapper.findAll('select')[1].findAll('option')[3].setSelected();
        expect(wrapper.emitted('update:modelValue').at(-1)).toEqual(['3,4,1']);
    });

    it('names every band in full in its options', () => {
        const wrapper = mount(BandSelector, { props: { bands: MERGED } });
        expect(wrapper.findAll('select')[0].findAll('option').map(o => o.text())).toEqual(['1 - Blue', '2 - Green', '3 - Red', '4 - NIR', '5 - Rededge']);
    });

    // A select as wide as a third of the panel cuts "5 - Rededge": a channel has a row, and its select the width of the rest
    it('gives each channel a row of its own, with a select that takes the width of the row', () => {
        const source = readSource(__dirname, 'BandSelector.vue');
        expect(ruleOf(source, '.band-selector')).toContain('flex-direction: column');
        expect(ruleOf(source, '.band-channel')).toContain('flex-direction: row');
        expect(ruleOf(source, '.band-channel .panel-select')).toMatch(/flex: 1;[\s\S]*min-width: 0/);
    });
});
