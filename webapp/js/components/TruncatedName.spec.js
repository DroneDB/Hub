import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { mount } from '@vue/test-utils';
import TruncatedName from './TruncatedName.vue';
import { readSource, ruleOf } from '@/specs/cssSource';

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

// The tests have no layout engine: the rule that keeps the end of the name whole is read from the styles
describe('the width of a TruncatedName', () => {
    const source = readSource(__dirname, 'TruncatedName.vue');

    it('is never less than its end: the start is a column that shrinks to nothing, the end one that does not', () => {
        const box = ruleOf(source, '.truncated-name');
        expect(box).toContain('display: grid;');
        expect(box).toContain('grid-template-columns: minmax(0, max-content) max-content;');
        expect(box).toContain('min-width: min-content;');
        expect(ruleOf(source, '.truncated-name-start')).toContain('overflow: hidden;');
    });

    // A parent that let it shrink below its end made the end overflow onto the cells after the name ("0180_2.tifGreen")
    it('is not let below its end by a component that shows one: none sets a min-width on it', () => {
        const root = path.resolve(__dirname, '..');
        const users = fs.readdirSync(root, { recursive: true })
            .filter(file => file.endsWith('.vue'))
            .map(file => ({ file, text: fs.readFileSync(path.join(root, file), 'utf8') }))
            .filter(({ text }) => text.includes('<TruncatedName'));
        expect(users.map(u => u.file)).toContain(path.join('features', 'dataset', 'dialogs', 'MergeMultispectralDialog.vue'));
        const offending = users.flatMap(({ file, text }) => [...text.matchAll(/<TruncatedName[^>]*\sclass="([^"]+)"/g)]
            .flatMap(m => m[1].split(/\s+/))
            .filter(cls => /min-width/.test(ruleOf(text, `.${cls}`)))
            .map(cls => `${file}: .${cls}`));
        expect(offending).toEqual([]);
    });
});
