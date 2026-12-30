// @ts-check
/**
 * accent - every colour the interface takes from the accent colour of a brand, worked out so that it reads: pure
 * functions, with no DOM and no UI framework.
 *
 * A button is filled with the accent colour itself. Its text is white when white has a contrast of 4.5:1 on it, else
 * black. Where the accent colour cannot be told apart from the page (less than 3:1), a button gets an edge in a corrected
 * shade; where it cannot be read as text (less than 4.5:1), links, icons, small text and the focus ring take a corrected
 * shade. The light and the dark theme have their own shades.
 */
import { relativeLuminance } from '@/libs/readableText';

/**
 * The colours of the page of each theme: the values of the tokens of css/_variables.scss, which code cannot read for the
 * theme that is not on the screen.
 */
export const SURFACES = Object.freeze({
    light: Object.freeze({
        page: '#fefefe', surface: '#ffffff', ground: '#fafbfc', subtle: '#f5f5f5', hover: '#f0f0f0',
        text: '#1a1a2e', muted: '#6b6b6b', border: '#dddddd', onText: '#ffffff'
    }),
    dark: Object.freeze({
        page: '#09090b', surface: '#18181b', ground: '#18181b', subtle: '#1f1f23', hover: '#27272a',
        // Behind the 3D and drawing viewers, which are dark in both themes
        viewer: '#1a1a2e',
        text: '#f4f4f5', muted: '#a1a1aa', border: '#3f3f46', onText: '#09090b'
    })
});

export const TEXT_CONTRAST = 4.5;
export const CONTROL_CONTRAST = 3;

const WHITE = '#ffffff';
const BLACK = '#000000';
const HEX = /^#[0-9a-f]{6}$/i;

/** A colour that the Hub and the Registry take: # and six hexadecimal digits. @param {unknown} value @returns {value is string} */
export const isAccentColor = value => typeof value === 'string' && HEX.test(value);

/** @param {string} hex */
const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

/** `a` moved toward `b` by the share `t` (0: `a`, 1: `b`). @param {string} a @param {string} b @param {number} t @returns {string} */
export function mix(a, b, t) {
    const to = channels(b);
    return `#${channels(a).map((value, i) => Math.round(value + (to[i] - value) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** The WCAG contrast ratio of two colours. @param {string} a @param {string} b @returns {number} */
export function contrast(a, b) {
    const [high, low] = [relativeLuminance(channels(a)), relativeLuminance(channels(b))].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
}

/** @param {string} color @returns {'#ffffff' | '#000000'} */
export const textOn = color => (contrast(WHITE, color) >= TEXT_CONTRAST ? WHITE : BLACK);

/**
 * The accent colour, or the first step from it toward `toward` that has the contrast `min` with every background.
 * @param {string} accent
 * @param {string} toward  black on a light page, white on a dark one: the last step, which always reads
 * @param {(candidate: string) => string[]} backgrounds  what the candidate is drawn on (a tint can depend on it)
 * @param {number} min
 */
function reach(accent, toward, backgrounds, min) {
    const STEPS = 50;
    for (let step = 0; step < STEPS; step++) {
        const candidate = mix(accent, toward, step / STEPS);
        if (backgrounds(candidate).every(background => contrast(candidate, background) >= min)) return candidate;
    }
    return toward;
}

/**
 * The fill of a button while the pointer is on it or presses it: a step away from its text colour (which only raises the
 * contrast), or the other way where that step would not be seen (a black button with white text).
 * @param {string} accent @param {string} text @param {number} share
 */
function pressed(accent, text, share) {
    const away = mix(accent, text === WHITE ? BLACK : WHITE, share);
    if (contrast(away, accent) >= 1.1) return away;
    const back = mix(accent, text, share);
    return contrast(back, text) >= TEXT_CONTRAST ? back : away;
}

/**
 * The shades of one theme.
 * @param {string} accent
 * @param {'light'|'dark'} theme
 */
function themeShades(accent, theme) {
    const on = SURFACES[theme];
    const light = theme === 'light';
    const toward = light ? BLACK : WHITE;
    const pages = light ? [on.page, on.surface] : [on.page, on.surface, SURFACES.dark.viewer];
    const panels = [...pages, on.subtle, on.hover];
    // The tints of a selected row and of a selected row with the focus: the light theme takes them from the accent colour,
    // the dark one from the shade itself, seen through
    const tint = mix(accent, WHITE, 0.94);
    const tintActive = mix(tint, mix(accent, WHITE, 0.82), 0.25);
    const text = reach(accent, toward, light
        ? () => [...panels, tint, tintActive]
        : candidate => [...panels, mix(on.page, candidate, 0.16), mix(on.surface, candidate, 0.16), mix(on.surface, candidate, 0.24)],
    TEXT_CONTRAST);
    return {
        text,
        textHover: mix(text, toward, 0.2),
        textActive: mix(text, toward, 0.35),
        edge: reach(accent, toward, () => pages, CONTROL_CONTRAST)
    };
}

/**
 * @typedef {{ text: string, textHover: string, textActive: string, edge: string }} ThemeShades
 *   `text`: links, icons, small text and the focus ring; `edge`: the border of a filled button
 * @typedef {object} Correction  a shade that is not the accent colour itself
 * @property {'light'|'dark'} theme  where it is used
 * @property {'text'|'edge'} use  links, icons, small text and the focus ring, or the edge of the buttons
 * @property {string} color
 */

/**
 * Every colour of an accent colour.
 * @param {string} accentColor  # and six hexadecimal digits
 */
export function brandColors(accentColor) {
    const accent = accentColor.toLowerCase();
    const onFill = textOn(accent);
    const light = themeShades(accent, 'light');
    const dark = themeShades(accent, 'dark');
    // The scale of the primary colour of the components: tints for backgrounds, the text shade of each theme (400 dark,
    // 500 light), darker shades for text on a tint
    const scale = {
        50: mix(accent, WHITE, 0.94),
        100: mix(accent, WHITE, 0.82),
        200: mix(dark.text, WHITE, 0.4),
        300: mix(dark.text, WHITE, 0.2),
        400: dark.text,
        500: light.text,
        600: mix(light.text, BLACK, 0.12),
        700: mix(light.text, BLACK, 0.3),
        800: mix(light.text, BLACK, 0.45),
        900: mix(light.text, BLACK, 0.65),
        950: mix(light.text, BLACK, 0.8)
    };
    /** @type {Correction[]} */
    const corrections = [];
    for (const [theme, shades] of /** @type {const} */ ([['light', light], ['dark', dark]])) {
        for (const use of /** @type {const} */ (['text', 'edge'])) {
            if (shades[use] !== accent) corrections.push({ theme, use, color: shades[use] });
        }
    }
    return {
        accent,
        onFill,
        hover: pressed(accent, onFill, 0.12),
        active: pressed(accent, onFill, 0.24),
        light,
        dark,
        scale,
        corrections
    };
}

/** @typedef {ReturnType<typeof brandColors>} BrandColors */
