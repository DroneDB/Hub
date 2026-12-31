/**
 * The accent colour of a brand at run time: the PrimeVue preset in use and the tokens of the stylesheets take it, and go
 * back to the Hub's blue without a reload. Warnings, errors and the blue scale of the map are not part of it.
 */
import { describe, it, expect, vi } from 'vitest';

const h = vi.hoisted(() => ({ used: [] }));
vi.mock('@primevue/themes', async importOriginal => ({ ...(await importOriginal()), usePreset: preset => h.used.push(preset) }));

const { applyBrandTheme, brandPreset, brandStyles } = await import('./brandTheme');
const { DdbPreset } = await import('@/theme');
const { brandColors } = await import('./accent');
const { PRIMARY } = await import('@/libs/palette');

const styles = () => document.getElementById('hub-brand-colours')?.textContent ?? null;

describe('applyBrandTheme', () => {
    it('puts the colour in the components and the tokens, and takes it out again', () => {
        applyBrandTheme(null);
        applyBrandTheme('not a colour');
        expect(h.used).toEqual([]);

        applyBrandTheme('#FACC15');
        applyBrandTheme('#facc15');
        expect(h.used).toHaveLength(1);
        expect(styles()).toContain(`--ddb-primary: ${brandColors('#facc15').light.text};`);
        expect(styles()).not.toMatch(/--ddb-(warning|danger|success|map|measure|primary-\d+)[\w-]*:/);

        applyBrandTheme('#0f766e');
        expect(document.querySelectorAll('#hub-brand-colours')).toHaveLength(1);

        applyBrandTheme(null);
        expect(h.used.at(-1)).toBe(DdbPreset);
        expect(styles()).toBeNull();
    });

    it('gives the surfaces that are dark in both themes the shades of the dark theme', () => {
        const colors = brandColors('#111827');
        const css = brandStyles(colors);
        const rule = css.slice(css.indexOf(':root:root .viewer-shell.dark,'), css.indexOf('}', css.indexOf(':root:root .viewer-shell.dark,')));
        expect(rule).toContain('.analysis-panel');
        for (const token of ['--ddb-link', 'accent-color', '--p-button-text-primary-color', '--p-button-outlined-info-color']) {
            expect(rule).toContain(`${token}: ${colors.dark.text};`);
        }
        expect(rule).toContain(`--p-button-primary-border-color: ${colors.dark.edge};`);
    });

    it('fills the buttons with the colour, its text and an edge, and leaves the other severities and the Hub preset alone', () => {
        const colors = brandColors('#facc15');
        const preset = brandPreset(colors);
        for (const scheme of ['light', 'dark']) {
            const button = preset.components.button.colorScheme[scheme].root;
            expect(button.primary).toMatchObject({ background: '#facc15', color: '#000000', borderColor: colors[scheme].edge });
            expect(button.info).toEqual(expect.objectContaining(button.primary));
            expect(button.danger).toEqual(DdbPreset.components.button.colorScheme[scheme].root.danger);
            expect(button.warn).toEqual(DdbPreset.components.button.colorScheme[scheme].root.warn);
            expect(preset.semantic.colorScheme[scheme].primary.color).toBe(colors[scheme].text);
            expect(preset.components.message).toEqual(DdbPreset.components.message);
        }
        expect(DdbPreset.semantic.primary).toEqual(PRIMARY);
        expect(DdbPreset.semantic.colorScheme.light.primary.color).toBe(PRIMARY[500]);
    });
});
