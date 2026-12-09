import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import RasterSplitOverlay from './RasterSplitOverlay.vue';

const band = (name, placeholder = null) => ({ name, placeholder });

let wrapper;
const render = props => {
    wrapper = mount(RasterSplitOverlay, { props: { bands: [band('a.tif'), band('b.tif')], positions: [0.5], ...props } });
    return wrapper;
};
afterEach(() => wrapper?.unmount());

const buttons = label => wrapper.findAll(`button[aria-label="${label}"]`);

describe('RasterSplitOverlay band controls', () => {
    it('names the remove control of a band Remove layer, as the layer panel does', async () => {
        render({ removable: true });
        expect(buttons('Remove layer')).toHaveLength(2);
        expect(buttons('Remove layer')[0].attributes('title')).toBe('Remove layer');
        await buttons('Remove layer')[1].trigger('click');
        expect(wrapper.emitted('remove')).toEqual([[1]]);
    });

    it('has no remove control when the layers cannot be removed, or with one band', () => {
        render();
        expect(wrapper.findAll('button[aria-label^="Remove"]')).toHaveLength(0);
        wrapper.unmount();
        render({ removable: true, bands: [band('a.tif')], positions: [] });
        expect(wrapper.findAll('button[aria-label^="Remove"]')).toHaveLength(0);
    });

    it('picks another raster for a missing band', async () => {
        render({ removable: true, bands: [band('a.tif'), band('gone.tif', { kind: 'missing', text: 'Missing: gone.tif' })] });
        expect(buttons('Pick another raster')).toHaveLength(1);
        await buttons('Pick another raster')[0].trigger('click');
        expect(wrapper.emitted('repick')).toEqual([[1]]);
    });
});

// A divider is a focusable separator that the keyboard moves
describe('RasterSplitOverlay dividers', () => {
    const handles = () => wrapper.findAll('[role="separator"]');

    it('has a focusable vertical separator per divider, named for the two bands it parts, with its position in percent', () => {
        render({ bands: [band('a.tif'), band('b.tif'), band('c.tif')], positions: [0.3, 0.65] });
        expect(handles()).toHaveLength(2);
        const [first, second] = handles();
        expect(first.attributes('tabindex')).toBe('0');
        expect(first.attributes('aria-orientation')).toBe('vertical');
        expect(first.attributes('aria-label')).toBe('Divider between a.tif and b.tif');
        expect(second.attributes('aria-label')).toBe('Divider between b.tif and c.tif');
        expect(first.attributes('aria-valuenow')).toBe('30');
        expect(first.attributes('aria-valuemin')).toBe('0');
        expect(first.attributes('aria-valuemax')).toBe('100');
        expect(second.attributes('aria-valuenow')).toBe('65');
    });

    it('names a band that is missing by its placeholder', () => {
        render({ bands: [band('a.tif'), band('gone.tif', { kind: 'missing', text: 'Missing: gone.tif' })] });
        expect(handles()[0].attributes('aria-label')).toBe('Divider between a.tif and Missing: gone.tif');
    });

    it('ArrowRight moves the divider by 5 %, ArrowLeft back, Shift by 1 %', async () => {
        render({ positions: [0.5] });
        await handles()[0].trigger('keydown', { key: 'ArrowRight' });
        expect(wrapper.emitted('update:positions').at(-1)).toEqual([[0.55]]);
        await handles()[0].trigger('keydown', { key: 'ArrowLeft' });
        expect(wrapper.emitted('update:positions').at(-1)).toEqual([[0.45]]);
        await handles()[0].trigger('keydown', { key: 'ArrowRight', shiftKey: true });
        expect(wrapper.emitted('update:positions').at(-1)[0][0]).toBeCloseTo(0.51, 10);
    });

    it('Home and End go to the ends of its range, 5 % from the edge of the map', async () => {
        render({ positions: [0.5] });
        await handles()[0].trigger('keydown', { key: 'Home' });
        expect(wrapper.emitted('update:positions').at(-1)).toEqual([[0.05]]);
        await handles()[0].trigger('keydown', { key: 'End' });
        expect(wrapper.emitted('update:positions').at(-1)).toEqual([[0.95]]);
    });

    it('never comes closer than 5 % to its neighbour, and says nothing when it cannot move', async () => {
        render({ bands: [band('a.tif'), band('b.tif'), band('c.tif')], positions: [0.45, 0.5] });
        await handles()[0].trigger('keydown', { key: 'ArrowRight' });
        expect(wrapper.emitted('update:positions')).toBeUndefined();
        await handles()[1].trigger('keydown', { key: 'ArrowLeft' });
        expect(wrapper.emitted('update:positions')).toBeUndefined();
        await handles()[0].trigger('keydown', { key: 'End' });
        expect(wrapper.emitted('update:positions')).toBeUndefined();
    });

    it('leaves the other keys alone', async () => {
        render({ positions: [0.5] });
        const event = new KeyboardEvent('keydown', { key: 'a', cancelable: true });
        handles()[0].element.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
        expect(wrapper.emitted('update:positions')).toBeUndefined();
        const arrow = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true });
        handles()[0].element.dispatchEvent(arrow);
        expect(arrow.defaultPrevented).toBe(true);
    });
});

describe('RasterSplitOverlay labels', () => {
    const A = 'Hat_Creek_Fire_Thermal_08242018_16bit.tif';
    const B = 'Hat_Creek_Fire_Thermal_08252018_16bit.tif';
    const texts = () => wrapper.findAll('.split-label-text').map(label => label.text());

    it('shows the part of each name that differs, the date of each mosaic, with the whole name as its title', () => {
        render({ bands: [band(A), band(B)] });
        expect(texts()).toEqual(['08242018_16bit.tif', '08252018_16bit.tif']);
        expect(wrapper.findAll('.split-label-text').map(label => label.attributes('title'))).toEqual([A, B]);
    });

    it('cuts a label longer than 26 characters in the middle: 13, the ellipsis, 12', () => {
        const long = 'Hat_Creek_Fire_Thermal_08242018_16bit_orthomosaic_masked.tif';
        render({ bands: [band(A), band(long)] });
        // After the shared start up to '08242018_': '16bit.tif' and '16bit_orthomosaic_masked.tif' (28 characters)
        expect(texts()).toEqual(['16bit.tif', '16bit_orthomo\u2026c_masked.tif']);
    });

    it('names the dividers after the labels, and a missing band by its placeholder text', () => {
        render({ bands: [band(A), band(B, { kind: 'missing', text: 'Missing: b.tif' })] });
        expect(wrapper.find('[role="separator"]').attributes('aria-label')).toBe('Divider between 08242018_16bit.tif and Missing: b.tif');
    });

    it('gives each label its band as its box, the last one up to the toolbar rail (the --map-rail-reserve token)', () => {
        render({ bands: [band('a.tif'), band('b.tif')], positions: [0.4] });
        // The styles the component computes (jsdom drops the calc() with a var() of the written style)
        expect(wrapper.vm.bandLabelStyle(0)).toEqual({ left: '0%', width: '40%' });
        expect(wrapper.vm.bandLabelStyle(1)).toEqual({ left: '40%', width: 'calc(100% - var(--map-rail-reserve) - 40%)' });
        expect(wrapper.findAll('.split-band-label').map(l => l.classes('split-band-label--last'))).toEqual([false, true]);
    });

    // A narrow first band (a divider at 11 %): the label was centred on 5.5 % and ran out of the window on the left
    it('keeps the label of a narrow band in its band, and lets one wider than it out on the inner side only', () => {
        render({ bands: [band('a.tif', { kind: 'missing', text: 'Missing: a-long-name.tif' }), band('b.tif'), band('c.tif')], positions: [0.11, 0.6] });
        expect(wrapper.vm.bandLabelStyle(0)).toEqual({ left: '0%', width: '11%' });
        expect(wrapper.vm.bandLabelStyle(1)).toEqual({ left: '11%', width: '49%' });
        const css = readFileSync(path.resolve(__dirname, 'RasterSplitOverlay.vue'), 'utf8').match(/<style[^>]*>([\s\S]*?)<\/style>/)[1];
        const rule = selector => css.match(new RegExp(`(^|\\n)${selector.replace('.', '\\.')} \\{([^}]*)\\}`))[2];
        // Centred in the band, never past its start; the pill is never wider than the band (its text is cut)
        expect(rule('.split-band-label')).toMatch(/justify-content: safe center;/);
        expect(rule('.split-band-label')).not.toMatch(/transform/);
        expect(rule('.split-label-pill')).toMatch(/max-width: min\(18rem, 100%\);/);
        expect(rule('.split-band-label--last')).toMatch(/flex-direction: row-reverse;/);
    });
});

// A saved comparison whose left raster was deleted, the divider at 11 %: the label was cut to "Missing: od..." and its
// path was in a title that never showed (the text let the pointer through)
describe('RasterSplitOverlay label of a missing raster in a narrow band', () => {
    const LONG = 'odm/brighton-beach/odm_orthophoto/survey_2026_flight_03/odm_orthophoto_cut.tif';
    const missing = { kind: 'missing', text: `Missing: ${LONG}`, shortText: 'Missing: odm_orthophoto_cut.tif' };
    const css = readFileSync(path.resolve(__dirname, 'RasterSplitOverlay.vue'), 'utf8').match(/<style[^>]*>([\s\S]*?)<\/style>/)[1];
    const rule = selector => css.match(new RegExp(`(^|\\n)${selector.replace(/\./g, '\\.')} \\{([^}]*)\\}`))?.[2] ?? '';

    it('names the file, not its path, with the path as its title, and keeps its buttons', () => {
        render({ removable: true, bands: [band('odm_orthophoto_cut.tif', missing), band('b.tif'), band('c.tif')], positions: [0.11, 0.6] });
        const text = wrapper.find('.split-label-pill.placeholder .split-label-text');
        expect(text.text()).toBe('Missing: odm_orthophoto_cut.tif');
        expect(text.attributes('title')).toBe(`Missing: ${LONG}`);
        expect(wrapper.find('[role="separator"]').attributes('aria-label')).toBe('Divider between Missing: odm_orthophoto_cut.tif and b.tif');
        const first = wrapper.findAll('.split-band-label')[0];
        expect(first.findAll('button').map(b => b.attributes('aria-label'))).toEqual(['Pick another raster', 'Remove layer', 'Move right']);
    });

    it('wraps the text onto more lines instead of cutting it, and lets it show its title under the pointer', () => {
        const text = rule('.split-label-pill.placeholder .split-label-text');
        expect(text).toMatch(/overflow-wrap: anywhere;/);
        expect(text).toMatch(/text-overflow: clip;/);
        expect(text).toMatch(/pointer-events: auto;/);
        expect(css).toMatch(/&\.placeholder \{[^}]*white-space: normal;/);
        // Still never wider than its band
        expect(rule('.split-label-pill')).toMatch(/max-width: min\(18rem, 100%\);/);
    });

    it('falls back to the whole text of a placeholder that has no short form', () => {
        render({ bands: [band('a.tif', { kind: 'missing', text: 'Missing: f/a.tif' }), band('b.tif')] });
        expect(wrapper.find('.split-label-text').text()).toBe('Missing: f/a.tif');
    });
});

describe('RasterSplitOverlay wheel', () => {
    let map;
    let elementsFromPoint;
    const mountOverMap = () => {
        map = document.createElement('div');
        document.body.appendChild(map);
        wrapper = mount(RasterSplitOverlay, { props: { bands: [band('a.tif'), band('b.tif')], positions: [0.5] }, attachTo: document.body });
        // What the browser finds at the point of the wheel: the divider, then the map under the overlay
        elementsFromPoint = document.elementsFromPoint;
        document.elementsFromPoint = vi.fn(() => [wrapper.find('.split-handle').element, map]);
    };
    afterEach(() => {
        document.elementsFromPoint = elementsFromPoint;
        map?.remove();
    });
    const wheelOnHandle = () => {
        const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100, deltaMode: 1 });
        // happy-dom's WheelEvent has no point: the one of a browser's
        Object.defineProperties(event, { clientX: { value: 120 }, clientY: { value: 80 } });
        wrapper.find('.split-handle').element.dispatchEvent(event);
        return event;
    };

    it('a wheel over a divider goes on to the map under its point, with the same delta', () => {
        mountOverMap();
        const got = [];
        map.addEventListener('wheel', e => got.push({ deltaY: e.deltaY, deltaMode: e.deltaMode }));
        wheelOnHandle();
        expect(document.elementsFromPoint).toHaveBeenCalledWith(120, 80);
        expect(got).toEqual([{ deltaY: -100, deltaMode: 1 }]);
    });

    it('the page does not scroll when the map took the wheel, and does when nothing under the overlay did', () => {
        mountOverMap();
        expect(wheelOnHandle().defaultPrevented).toBe(false);
        map.addEventListener('wheel', e => e.preventDefault());
        expect(wheelOnHandle().defaultPrevented).toBe(true);
    });
});
