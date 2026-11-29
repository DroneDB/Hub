import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import TruncatedName from './TruncatedName.vue';

const render = text => mount(TruncatedName, { props: { text } });

describe('TruncatedName', () => {
    it('shows the whole name, as a start that css can cut and an end that always shows', () => {
        const w = render('DJI_20231014153042_0123_V_georeferenced_final.tif');
        expect(w.text()).toBe('DJI_20231014153042_0123_V_georeferenced_final.tif');
        expect(w.find('.truncated-name-start').text()).toBe('DJI_20231014153042_0123_V_georeferenced');
        expect(w.find('.truncated-name-end').text()).toBe('_final.tif');
    });

    it('has the whole name as its tooltip', () => {
        expect(render('aukerman.jpg').attributes('title')).toBe('aukerman.jpg');
    });

    it('keeps a space where the name is split: the two parts read as one name', () => {
        const w = render('flight one photo.jpg');
        expect(w.element.textContent).toBe('flight one photo.jpg');
        expect(w.find('.truncated-name-end').element.textContent).toBe(' photo.jpg');
    });
});
