// @ts-check
/**
 * brandTheme - puts an accent colour in place of the Hub's blue at run time, and takes it out again: the PrimeVue
 * components through a preset made from the Hub's one (usePreset), and the tokens of the stylesheets through a style
 * element that redefines them. Only what says "this is the Hub" changes: buttons, links, selection and focus. The
 * colours of warnings, errors, deletion, the map and the analysis keep their tokens, and the scale --ddb-primary-* that
 * the map, the canvas and the viewers draw with stays blue.
 */
import { definePreset, usePreset } from '@primevue/themes';
import { DdbPreset } from '@/theme';
import { DARK_CLASS } from '@/libs/colorScheme';
import { brandColors, isAccentColor, mix, SURFACES } from './accent';

const STYLE_ID = 'hub-brand-colours';

/** @typedef {import('./accent').BrandColors} BrandColors */

/**
 * The colour blocks of the preset that the accent colour replaces.
 * @param {BrandColors} colors
 */
export function brandPreset(colors) {
    const { scale } = colors;
    /** @param {'light'|'dark'} theme */
    const primary = theme => ({
        color: colors[theme].text,
        contrastColor: SURFACES[theme].onText,
        hoverColor: colors[theme].textHover,
        activeColor: colors[theme].textActive
    });
    /** A filled button: the accent colour itself, with an edge where it does not stand out from the page. @param {'light'|'dark'} theme */
    const filled = theme => {
        const edge = colors[theme].edge;
        const button = {
            background: colors.accent, hoverBackground: colors.hover, activeBackground: colors.active,
            borderColor: edge, hoverBorderColor: edge, activeBorderColor: edge,
            color: colors.onFill, hoverColor: colors.onFill, activeColor: colors.onFill
        };
        return { primary: button, info: button };
    };
    // The border of an outlined button is its only shape: it takes the text shade, not a pale tint
    const outlined = { primary: { borderColor: '{primary.color}' }, info: { borderColor: '{primary.color}' } };
    return definePreset(DdbPreset, {
        semantic: {
            primary: scale,
            colorScheme: {
                light: {
                    primary: primary('light'),
                    highlight: {
                        background: scale[50], focusBackground: mix(scale[50], scale[100], 0.25), color: scale[600], focusColor: scale[700]
                    },
                    focusRing: { color: colors.light.text }
                },
                dark: { primary: primary('dark'), focusRing: { color: colors.dark.text } }
            }
        },
        components: {
            button: {
                colorScheme: {
                    light: { root: filled('light'), outlined },
                    dark: { root: filled('dark'), outlined }
                }
            }
        }
    });
}

/** The surfaces that are dark in both themes, as css/app.scss names them for the focus ring, and the panels over the map. */
const DARK_SURFACES = ['.viewer-shell.dark', '.video-lightbox-overlay', '.lightbox-toolbar-extra', '.split-overlay', '.analysis-panel', '.map-bottom-panel'];
/** What is inside one of them and takes the colours of the page: the bar, the settings and the page state of a viewer. */
const PAGE_BOXES = ['.viewer-shell.dark .viewer-bar', '.viewer-shell.dark .viewer-settings-panel', '.viewer-shell.dark .resource-state'];

/**
 * What the components and the links draw with on a surface of one theme. Custom properties are worked out where they are
 * declared, so a surface of another theme than the page declares each of them again.
 * @param {BrandColors} colors @param {'light'|'dark'} theme
 */
function surfaceTokens(colors, theme) {
    const { text, textHover, textActive, edge } = colors[theme];
    /** @type {Record<string, string>} */
    const tokens = {
        '--ddb-link': text,
        '--ddb-link-hover': textHover,
        'accent-color': text,
        '--p-primary-color': text,
        '--p-primary-hover-color': textHover,
        '--p-primary-active-color': textActive,
        '--p-primary-contrast-color': SURFACES[theme].onText,
        '--p-button-link-color': text,
        '--p-button-link-hover-color': textHover,
        '--p-button-link-active-color': textActive
    };
    for (const kind of ['primary', 'info']) {
        for (const state of ['', '-hover', '-active']) tokens[`--p-button-${kind}${state}-border-color`] = edge;
        tokens[`--p-button-text-${kind}-color`] = text;
        tokens[`--p-button-outlined-${kind}-color`] = text;
        tokens[`--p-button-outlined-${kind}-border-color`] = text;
    }
    return tokens;
}

/**
 * The tokens of css/_variables.scss that follow the accent colour. The map and the analysis panels keep the blue: the
 * tokens are set back on them. The surfaces that are dark in both themes take the shades of the dark theme.
 * @param {BrandColors} colors
 */
export function brandStyles(colors) {
    const { light, dark, scale } = colors;
    const block = (selector, tokens) => `${selector} {\n${Object.entries(tokens).map(([name, value]) => `    ${name}: ${value};`).join('\n')}\n}`;
    const tint = (color, share) => `color-mix(in srgb, ${color} ${share}%, transparent)`;
    const keep = (root, shade, hover) => block(`${root} .ol-viewport, ${root} .analysis-panel`, {
        '--ddb-primary': `var(--ddb-primary-${shade})`,
        '--ddb-primary-hover': `var(--ddb-primary-${hover})`
    });
    return [
        block(':root:root', {
            '--ddb-primary': light.text,
            '--ddb-primary-hover': light.textHover,
            '--ddb-focus-ring-color': light.text,
            '--ddb-info-bg': scale[50],
            '--ddb-selected-bg': scale[50],
            '--ddb-selected-active-bg': mix(scale[50], scale[100], 0.25),
            '--ddb-link-on-tint': scale[700]
        }),
        block(`:root:root.${DARK_CLASS}`, {
            '--ddb-primary': dark.text,
            '--ddb-primary-hover': dark.textHover,
            '--ddb-focus-ring-color': dark.text,
            '--ddb-info-bg': scale[950],
            '--ddb-selected-bg': tint(dark.text, 16),
            '--ddb-selected-active-bg': tint(dark.text, 24),
            '--ddb-link-on-tint': scale[200]
        }),
        // Their buttons, links, spinners and check boxes: the shades of the dark theme. The analysis panels keep the blue
        // of --ddb-primary (below)
        block(DARK_SURFACES.map(surface => `:root:root ${surface}`).join(', '), {
            ...surfaceTokens(colors, 'dark'),
            '--ddb-primary': dark.text,
            '--ddb-primary-hover': dark.textHover
        }),
        block(PAGE_BOXES.map(box => `:root:root:not(.${DARK_CLASS}) ${box}`).join(', '), {
            ...surfaceTokens(colors, 'light'),
            '--ddb-primary': light.text,
            '--ddb-primary-hover': light.textHover
        }),
        keep(':root:root:root', 500, 600),
        keep(`:root:root:root.${DARK_CLASS}`, 400, 300)
    ].join('\n');
}

/** The accent colour on the page now, null for the Hub's blue. */
let applied = /** @type {string|null} */ (null);

/**
 * Shows the page in `accentColor`, or in the Hub's blue when it is not a colour. Call it once PrimeVue is installed:
 * installing it sets the Hub's preset.
 * @param {string|null|undefined} accentColor
 */
export function applyBrandTheme(accentColor) {
    const accent = isAccentColor(accentColor) ? accentColor.toLowerCase() : null;
    if (accent === applied) return;
    applied = accent;
    document.getElementById(STYLE_ID)?.remove();
    if (!accent) {
        usePreset(DdbPreset);
        return;
    }
    const colors = brandColors(accent);
    usePreset(brandPreset(colors));
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = brandStyles(colors);
    document.head.appendChild(style);
}
