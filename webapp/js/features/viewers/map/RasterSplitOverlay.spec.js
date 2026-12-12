import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick, reactive } from 'vue';
import RasterSplitOverlay from './RasterSplitOverlay.vue';

const band = (name, placeholder = null) => ({ name, placeholder });
// The style of the component, and the declarations of one of its top-level rules
const css = readFileSync(path.resolve(__dirname, 'RasterSplitOverlay.vue'), 'utf8').match(/<style[^>]*>([\s\S]*?)<\/style>/)[1];
const rule = selector => css.match(new RegExp(`(^|\\n)${selector.replace(/\./g, '\\.')} \\{([^}]*)\\}`))?.[2] ?? '';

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
        // The last one is held at the rail, so a least width takes it out to the left
        expect(wrapper.vm.bandLabelStyle(1)).toEqual({ right: 'var(--map-rail-reserve)', width: 'calc(100% - var(--map-rail-reserve) - 40%)' });
    });

    // A narrow first band (a divider at 11 %): the label was centred on 5.5 % and ran out of the window on the left
    it('keeps the label of a narrow band in its band, and lets one wider than it out on the inner side only', () => {
        render({ bands: [band('a.tif', { kind: 'missing', text: 'Missing: a-long-name.tif' }), band('b.tif'), band('c.tif')], positions: [0.11, 0.6] });
        expect(wrapper.vm.bandLabelStyle(0)).toEqual({ left: '0%', width: '11%' });
        expect(wrapper.vm.bandLabelStyle(1)).toEqual({ left: '11%', width: '49%' });
        // Centred in the band, never past its start; the pill is never wider than the band (its text is cut)
        expect(rule('.split-band-label')).toMatch(/justify-content: safe center;/);
        expect(rule('.split-band-label')).not.toMatch(/transform/);
        expect(rule('.split-label-pill')).toMatch(/max-width: min\(18rem, 100%\);/);
    });
});

// A saved comparison whose left raster was deleted, the divider at 11 %: the label was cut to "Missing: od..." and its
// path was in a title that never showed (the text let the pointer through)
describe('RasterSplitOverlay label of a missing raster in a narrow band', () => {
    const LONG = 'odm/brighton-beach/odm_orthophoto/survey_2026_flight_03/odm_orthophoto_cut.tif';
    const missing = { kind: 'missing', text: `Missing: ${LONG}`, shortText: 'Missing: odm_orthophoto_cut.tif' };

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

    /**
     * At 5 % (and in the right band at 89 or 95 % after a swap) the label is 6rem wide with its three buttons beside its
     * text: the text had a column of about 30 px and broke inside its words, over 8 lines ("Mis / sin / g: / ds / ...").
     */
    it('puts its buttons on a row of their own under the text where the label does not hold both on a line', () => {
        const pill = css.match(/&\.placeholder \{([^}]*)\}/)[1];
        // A flex row that wraps: the text first (its whole width before it wraps decides), the buttons after it
        expect(pill).toMatch(/flex-wrap: wrap;/);
        expect(pill).toMatch(/justify-content: center;/);
        const text = rule('.split-label-pill.placeholder .split-label-text');
        expect(text).toMatch(/order: -1;/);
        expect(text).toMatch(/flex: 1 1 auto;/);
        // A drawn layer's name stays on one line beside its buttons
        const ownRules = rule('.split-label-pill').split('&.placeholder')[0];
        expect(ownRules).toMatch(/white-space: nowrap;/);
        expect(ownRules).not.toMatch(/flex-wrap/);
        // The buttons stay in the order of the document after the text: Pick another raster, Remove layer, Move right
        render({ removable: true, bands: [band('dsm_aligned.tif', { kind: 'missing', text: 'Missing: dsm_aligned.tif' }), band('dtm.tif')], positions: [0.05] });
        const pillEl = wrapper.find('.split-label-pill.placeholder');
        expect(pillEl.element.firstElementChild.classList.contains('split-label-text')).toBe(true);
        expect(pillEl.findAll('button').map(b => b.attributes('aria-label'))).toEqual(['Pick another raster', 'Remove layer', 'Move right']);
    });

    it('falls back to the whole text of a placeholder that has no short form', () => {
        render({ bands: [band('a.tif', { kind: 'missing', text: 'Missing: f/a.tif' }), band('b.tif')] });
        expect(wrapper.find('.split-label-text').text()).toBe('Missing: f/a.tif');
    });
});

// A saved comparison at 1500 x 1000 (a map 1464 px wide), the divider at 11 %: the last button of the missing raster's
// label, Move right (141 to 152 across), was under the divider's grip (145 to 177, drawn above the label), and a click
// on it moved nothing
describe('RasterSplitOverlay labels and the grip of the dividers', () => {
    const declaration = (selector, property) => rule(selector).match(new RegExp(`(?:^|\\s)${property}: ([^;]+);`))?.[1];
    const MAP_WIDTH = 1464;
    const REM = 16;
    /** The pixels of a length of the overlay on the map: % of its width, px and rem, in a calc() of + - and the rail token */
    function px(length) {
        const value = term => (term.endsWith('%') ? parseFloat(term) * MAP_WIDTH / 100 : term.endsWith('rem') ? parseFloat(term) * REM : parseFloat(term));
        const terms = String(length).replace('var(--map-rail-reserve)', '4rem').replace(/^calc\((.*)\)$/, '$1').split(/\s+/);
        let total = 0;
        let sign = 1;
        for (const term of terms) {
            if (term === '+' || term === '-') sign = term === '+' ? 1 : -1;
            else total += sign * value(term);
        }
        return total;
    }
    /**
     * The box across of the label of band i and of the grip of divider i, in px of the map: the label's at least its
     * least width, from its left, or from its right for the last one (held at the rail)
     */
    const labelBox = i => {
        const { left, right, width } = wrapper.vm.bandLabelStyle(i);
        const across = Math.max(px(width), px(declaration('.split-band-label', 'min-width')));
        if (right !== undefined) return [MAP_WIDTH - px(right) - across, MAP_WIDTH - px(right)];
        return [px(left), px(left) + across];
    };
    const gripBox = i => {
        const left = px(wrapper.findAll('.split-handle')[i].element.style.left) + px(declaration('.split-handle', 'margin-left'));
        return [left, left + px(declaration('.split-handle', 'width'))];
    };
    const overlap = ([a, b], [c, d]) => Math.max(0, Math.min(b, d) - Math.max(a, c));
    // Which is drawn on top where a label and a grip meet: the label's buttons take the clicks only when it is above
    const labelAboveGrip = () => Number(declaration('.split-band-label', 'z-index') ?? 0) > Number(declaration('.split-handle', 'z-index') ?? 0);
    const missing = { kind: 'missing', text: 'Missing: odm_dem/dsm_aligned.tif', shortText: 'Missing: dsm_aligned.tif' };

    it('the grip is 32 px wide, centred on the divider: at 11 % from 145 to 177', () => {
        render({ positions: [0.11] });
        expect(gripBox(0).map(Math.round)).toEqual([145, 177]);
    });

    it('a divider at 11 %: the grip reaches into both labels, which are drawn above it', () => {
        render({ removable: true, bands: [band('dsm_aligned.tif', missing), band('dtm.tif')], positions: [0.11] });
        // The left label ends on the line (161), its last 16 px under the grip; the right one begins there
        expect(labelBox(0).map(Math.round)).toEqual([0, 161]);
        expect(Math.round(overlap(labelBox(0), gripBox(0)))).toBe(16);
        expect(Math.round(overlap(labelBox(1), gripBox(0)))).toBe(16);
        expect(labelAboveGrip()).toBe(true);
    });

    it('a divider at 89 %: the narrow right band\'s label, under the grip too, is drawn above it', () => {
        render({ removable: true, bands: [band('dsm_aligned.tif', missing), band('dtm.tif')], positions: [0.89] });
        // From the line (1303) to the rail (1400)
        expect(labelBox(1).map(Math.round)).toEqual([1303, 1400]);
        expect(Math.round(overlap(labelBox(1), gripBox(0)))).toBe(16);
        expect(labelAboveGrip()).toBe(true);
    });

    // A divider at 95 %: the last band (9 px up to the rail) held its pill to 9 px and the pill's buttons ran out of it to
    // the right, under the rail's buttons, where a click went to them
    it('a band narrower than the buttons of its label: the label reaches out on the inner side, never under the rail', () => {
        render({ removable: true, bands: [band('dsm_aligned.tif', missing), band('dtm.tif')], positions: [0.95] });
        expect(declaration('.split-band-label', 'min-width')).toBe('6rem');
        // Up to the rail (1400), 96 px wide, over the grip and so above it
        expect(labelBox(1).map(Math.round)).toEqual([1304, 1400]);
        expect(overlap(labelBox(1), gripBox(0))).toBeGreaterThan(0);
        expect(labelAboveGrip()).toBe(true);
        wrapper.unmount();
        // At 5 % the first band's label reaches out to the right, from the edge of the map
        render({ removable: true, bands: [band('dsm_aligned.tif', missing), band('dtm.tif')], positions: [0.05] });
        expect(labelBox(0).map(Math.round)).toEqual([0, 96]);
    });

    it('only the buttons and the text of a placeholder take the pointer above a grip: it is dragged through the rest of the label', () => {
        expect(declaration('.split-band-label', 'pointer-events')).toBe('none');
        expect(declaration('.split-label-pill', 'pointer-events')).toBeUndefined();
        expect(declaration('.split-label-btn', 'pointer-events')).toBe('auto');
        expect(declaration('.split-handle', 'pointer-events')).toBe('all');
    });

    it('breaks the name of a missing file after its _ and . first, not inside a word', () => {
        render({ removable: true, bands: [band('dsm_aligned.tif', missing), band('dtm.tif')], positions: [0.11] });
        const text = wrapper.find('.split-label-pill.placeholder .split-label-text');
        expect(text.text()).toBe('Missing: dsm_aligned.tif');
        expect(text.html()).toMatch(/Missing: dsm_<wbr[^>]*>aligned\.<wbr[^>]*>tif/);
        // The breaks inside a word stay the last resort, for a piece wider than the pill
        expect(rule('.split-label-pill.placeholder .split-label-text')).toMatch(/overflow-wrap: anywhere;/);
        // The name of a layer that is drawn stays on one line: no break in it
        const layer = wrapper.findAll('.split-label-text')[1];
        expect(layer.text()).toBe('dtm.tif');
        expect(layer.find('wbr').exists()).toBe(false);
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

// The label of a raster whose build waits follows the build as the row of the layer panel does: one rule
describe('RasterSplitOverlay label of a raster that is built', () => {
    it('says Queued, then Building with its progress, by the name of the file, with the path as its title', async () => {
        const state = reactive({ phase: 'queued', percent: null });
        const waiting = {
            path: 'f/w5.tif', name: 'w5.tif', kind: 'building', text: 'Queued: f/w5.tif', shortText: 'Queued: w5.tif',
            phase: () => state.phase, progress: () => state.percent
        };
        render({ bands: [band('w5.tif', waiting), band('b.tif')] });
        const text = () => wrapper.find('.split-label-pill.placeholder .split-label-text');
        expect(text().text()).toBe('Queued: w5.tif');

        state.phase = 'building';
        state.percent = 40;
        await nextTick();
        expect(text().text()).toBe('Building 40 %: w5.tif');
        expect(text().attributes('title')).toBe('Building 40 %: f/w5.tif');

        state.phase = 'failed';
        await nextTick();
        expect(text().text()).toBe('Build failed: w5.tif');
    });
});
