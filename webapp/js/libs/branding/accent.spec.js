/**
 * The accent colour of a brand: whatever the colour, what the pages draw with it can be read in both themes. The
 * contrasts are measured against the page colours of the tokens (css/_variables.scss), over a few hundred colours.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { brandColors, contrast, mix, textOn } from './accent';

const variables = fs.readFileSync(path.resolve(__dirname, '../../../css/_variables.scss'), 'utf8');
/** @param {string} selector */
const block = selector => {
    const start = variables.indexOf(`${selector} {`);
    return variables.slice(start, variables.indexOf('\n}', start));
};
/** The page colours of a theme. @param {string} selector @param {string[]} names */
const tokens = (selector, names) => names.map(name => {
    const value = new RegExp(`${name}:\\s*(#[0-9a-f]{3,6});`, 'i').exec(block(selector))[1];
    return value.length === 4 ? `#${[...value.slice(1)].map(c => c + c).join('')}` : value;
});
const PAGE = ['--ddb-bg', '--ddb-bg-surface'];
const PANELS = [...PAGE, '--ddb-bg-subtle', '--ddb-bg-hover'];
const THEMES = {
    light: { page: tokens(':root', PAGE), panels: tokens(':root', PANELS) },
    // The viewers, dark in both themes, take the shades of the dark theme
    dark: { page: [...tokens(':root.app-dark', PAGE), ...tokens(':root', ['--ddb-viewer-bg'])], panels: tokens(':root.app-dark', PANELS) }
};

// White, black, the yellows and the greys of middle brightness (where neither white nor a dark grey reads), then a grid
const NAMED = ['#ffffff', '#000000', '#ffff00', '#facc15', '#fef08a', '#777777', '#767676', '#808080', '#0f766e', '#0070e0', '#be185d', '#ff0000'];
const LEVELS = ['00', '33', '66', '99', 'cc', 'ff'];
const GRID = LEVELS.flatMap(r => LEVELS.flatMap(g => LEVELS.map(b => `#${r}${g}${b}`)));
const COLOURS = [...new Set([...NAMED, ...GRID])];

/** @param {string} color @param {string[]} backgrounds */
const worst = (color, backgrounds) => Math.min(...backgrounds.map(background => contrast(color, background)));

describe('brandColors', () => {
    it('is tried on more than 200 colours', () => {
        expect(COLOURS.length).toBeGreaterThanOrEqual(200);
    });

    it('fills a button with the colour itself, with white text where white reads and black where it does not', () => {
        for (const accent of COLOURS) {
            const colors = brandColors(accent);
            expect(colors.accent).toBe(accent);
            expect(colors.onFill, accent).toBe(contrast('#ffffff', accent) >= 4.5 ? '#ffffff' : '#000000');
            for (const fill of [colors.accent, colors.hover, colors.active]) {
                expect(contrast(colors.onFill, fill), `text on ${fill} of ${accent}`).toBeGreaterThanOrEqual(4.5);
            }
        }
    });

    it.each(Object.entries(THEMES))('draws every control, text and focus ring so that it is seen, in the %s theme', (theme, on) => {
        for (const accent of COLOURS) {
            const colors = brandColors(accent);
            const shades = colors[theme];
            expect(worst(shades.edge, on.page), `edge of ${accent}`).toBeGreaterThanOrEqual(3);
            // A selected row is a tint of the colour over the page
            const tints = theme === 'light'
                ? [colors.scale[50], mix(colors.scale[50], colors.scale[100], 0.25)]
                : [mix(on.page[1], shades.text, 0.16), mix(on.page[1], shades.text, 0.24)];
            for (const text of [shades.text, shades.textHover]) {
                expect(worst(text, [...on.panels, ...tints]), `text of ${accent}`).toBeGreaterThanOrEqual(4.5);
            }
            // A filled component that takes the text shade: its own text (the page's) reads on it
            expect(contrast(theme === 'light' ? '#ffffff' : on.page[0], shades.text), `on ${shades.text} of ${accent}`).toBeGreaterThanOrEqual(4.5);
        }
    });

    it('keeps the colour itself where it reads, and lists each shade that is not the colour', () => {
        const teal = brandColors('#0F766E');
        expect(teal.light).toMatchObject({ text: '#0f766e', edge: '#0f766e' });
        expect(teal.corrections).toEqual([{ theme: 'dark', use: 'text', color: teal.dark.text }]);

        const yellow = brandColors('#facc15');
        expect([yellow.accent, yellow.onFill, yellow.hover === '#000000']).toEqual(['#facc15', '#000000', false]);
        expect(yellow.corrections.map(c => [c.theme, c.use])).toEqual([['light', 'text'], ['light', 'edge']]);
        expect(yellow.corrections[1].color).toBe(yellow.light.edge);
        expect(contrast(yellow.light.edge, '#ffffff')).toBeGreaterThanOrEqual(3);
    });

    it('takes white text where it reads at all, and black, never a dark grey, else', () => {
        expect([textOn('#000000'), textOn('#ffffff'), textOn('#808080'), textOn('#0070e0')]).toEqual(['#ffffff', '#000000', '#000000', '#ffffff']);
    });
});
