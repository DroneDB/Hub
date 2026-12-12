/**
 * The divider of a split at 50 % stands under Split compare, at the top centre of the map. A press just below the button
 * must move the divider: the grip started 1rem below the button (172 px on a map whose button ends at 156), and a press
 * 2 to 12 px below the button hit the box of the row of buttons (which does nothing) or the map (which panned). A press on
 * the button stays the button's. The layout is CSS: the boxes are worked out from the rules, in px at 16 px a rem, on the
 * map's own axis (0 at the top of the map).
 */
import { describe, it, expect } from 'vitest';
import { readSource, ruleOf } from '@/specs/cssSource';

const css = readSource(__dirname, '../../../../css/ol-controls.css');
const split = readSource(__dirname, './RasterSplitOverlay.vue');
const splitStyle = split.slice(split.indexOf('<style'));
const REM = 16;

/** The value of a declaration of a rule, '' when it has none. */
const declaration = (rule, property) => new RegExp(`(?:^|[\\s;{])${property}:\\s*([^;]+);`).exec(rule)?.[1]?.trim() ?? '';
/** The custom properties of the map, in rem. */
const tokenRem = name => Number(new RegExp(`${name}:\\s*([\\d.]+)rem`).exec(ruleOf(css, '.map-container'))?.[1]);
/** A length of the stylesheets in px: rem, px, a map token and calc() of + and - of those. */
function px(length) {
    const terms = String(length).replace(/^calc\((.*)\)$/, '$1').split(/\s+/);
    let total = 0;
    let sign = 1;
    for (const term of terms) {
        if (term === '+' || term === '-') {
            sign = term === '-' ? -1 : 1;
            continue;
        }
        const token = /^(-?)var\((--[\w-]+)\)$/.exec(term);
        let value;
        if (token) value = (token[1] ? -1 : 1) * tokenRem(token[2]) * REM;
        else if (term.endsWith('rem')) value = parseFloat(term) * REM;
        else value = parseFloat(term);
        if (Number.isNaN(value)) throw new Error(`Cannot read the length ${length}`);
        total += sign * value;
        sign = 1;
    }
    return total;
}

// The row of buttons at the top centre: the zone, the control's padding, the button's margin and height
const zoneTop = px(declaration(ruleOf(css, '.ol-zone-top-center'), 'top'));
const padding = px(declaration(ruleOf(css, '.ol-control'), 'padding').replace(/\s*!important/, ''));
const margin = px(declaration(ruleOf(css, '.ol-control button'), 'margin').replace(/\s*!important/, ''));
const height = px(declaration(ruleOf(css, '.ol-control button'), 'height').replace(/\s*!important/, ''));
const button = { top: zoneTop + padding + margin, bottom: zoneTop + padding + margin + height };
const rowBox = { top: zoneTop, bottom: button.bottom + margin + padding };

// The divider: its handle from --map-top-reserve down, and the part of it above (::before) up to its top
const handle = ruleOf(splitStyle, '.split-handle');
const reach = ruleOf(splitStyle, '.split-handle::before');
const handleTop = px(declaration(handle, 'top'));
const gripTop = handleTop + px(declaration(reach, 'top'));

/** What a press at `y` on the line of the divider hits: the topmost box there that takes a press. */
function pressAt(y) {
    // The controls are above the split (ol-controls.css: --map-layer-controls over --map-layer-split)
    if (y >= button.top && y < button.bottom) return 'button';
    const rowTakesPresses = declaration(ruleOf(css, '.ol-zone > .ol-map-display-buttons'), 'pointer-events') !== 'none';
    if (rowTakesPresses && y >= rowBox.top && y < rowBox.bottom) return 'row box';
    if (y >= gripTop) return 'divider';
    return 'map';
}

describe('the grip of a divider under Split compare', () => {
    it('reads the row of buttons as the map draws it: a 2rem button from 1rem to 3rem, in a box down to 3.5rem', () => {
        expect(button).toEqual({ top: 16, bottom: 48 });
        expect(rowBox).toEqual({ top: 8, bottom: 56 });
        expect(tokenRem('--map-top-row-end') * REM).toBe(button.bottom);
    });

    it('reaches up to where the button ends, with no band between them and never over the button', () => {
        expect(declaration(reach, 'content')).toBe("''");
        expect(declaration(reach, 'bottom')).toBe('100%');
        expect(declaration(reach, 'pointer-events')).toBe('');
        // The handle takes presses, and its part above it does too (the property is inherited)
        expect(declaration(handle, 'pointer-events')).toBe('all');
        expect(gripTop).toBe(button.bottom);
        // The handle itself still starts under the row of buttons with its air, where the labels of the split start
        expect(handleTop).toBe(tokenRem('--map-top-reserve') * REM);
    });

    it('lets the presses on the box of the row of buttons through, and keeps those on its buttons', () => {
        expect(declaration(ruleOf(css, '.ol-zone > .ol-map-display-buttons'), 'pointer-events')).toBe('none');
        expect(declaration(ruleOf(css, '.ol-map-display-buttons button'), 'pointer-events')).toBe('auto');
        // Later in the stylesheet than the rule that gives every control of a zone the presses
        expect(css.indexOf('.ol-zone > .ol-map-display-buttons {')).toBeGreaterThan(css.indexOf('.ol-zone > .ol-control,'));
    });

    // The presses the closing check made, below a button that ends at 156 px on the page (48 px on the map)
    it.each([1, 2, 4, 8, 12, 15, 16, 20, 200])('moves the divider for a press %i px below Split compare', below => {
        expect(pressAt(button.bottom + below)).toBe('divider');
    });

    it('leaves a press on Split compare to the button, from its top to its bottom', () => {
        for (let y = button.top; y < button.bottom; y += 4) expect(pressAt(y)).toBe('button');
        expect(pressAt(button.bottom - 1)).toBe('button');
        expect(pressAt(button.bottom)).toBe('divider');
    });
});
