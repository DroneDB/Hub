import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { STOCK_LOGO, STOCK_LOGO_DARK, applyPageIcon, headerLogos, instanceLogoUrl } from './hubBranding';

const saved = globalThis.HubOptions;
afterEach(() => { globalThis.HubOptions = saved; });

describe('headerLogos: the banner of the header for each colour scheme', () => {
    it('is the shipped banner and its dark drawing on an instance that configures no branding', () => {
        expect(headerLogos({})).toEqual({ light: STOCK_LOGO, dark: STOCK_LOGO_DARK });
        expect(headerLogos(undefined)).toEqual({ light: STOCK_LOGO, dark: STOCK_LOGO_DARK });
        // options that are not branding do not count
        expect(headerLogos({ showRegistrationLink: true })).toEqual({ light: STOCK_LOGO, dark: STOCK_LOGO_DARK });
    });

    it('gives the shipped banner its dark drawing when the settings name it (the default settings do)', () => {
        expect(headerLogos({ appLogo: STOCK_LOGO })).toEqual({ light: STOCK_LOGO, dark: STOCK_LOGO_DARK });
    });

    it('shows a logo of the instance as it is on both schemes when it has no dark one', () => {
        expect(headerLogos({ appLogo: '/branding/acme.svg' })).toEqual({ light: '/branding/acme.svg', dark: '/branding/acme.svg' });
        expect(headerLogos({ appLogo: '/branding/acme.svg', appLogoDark: '' }).dark).toBe('/branding/acme.svg');
        expect(headerLogos({ appLogo: '/branding/acme.svg', appLogoDark: 7 }).dark).toBe('/branding/acme.svg');
    });

    it('takes the dark logo the instance configures, for its own logo and for the shipped banner', () => {
        expect(headerLogos({ appLogo: '/branding/acme.svg', appLogoDark: '/branding/acme-dark.svg' }))
            .toEqual({ light: '/branding/acme.svg', dark: '/branding/acme-dark.svg' });
        expect(headerLogos({ appLogo: STOCK_LOGO, appLogoDark: '/branding/night.svg' }).dark).toBe('/branding/night.svg');
        expect(headerLogos({ appLogoDark: '/branding/night.svg' })).toEqual({ light: STOCK_LOGO, dark: '/branding/night.svg' });
    });

    it('is null, for the icon and the name, when the logo is empty or only an icon or a name is configured', () => {
        expect(headerLogos({ appLogo: '' })).toBeNull();
        expect(headerLogos({ appIcon: 'fa-solid fa-plane' })).toBeNull();
        expect(headerLogos({ appName: 'Acme Maps' })).toBeNull();
        // a dark logo alone does not bring a banner back
        expect(headerLogos({ appLogo: '', appLogoDark: '/branding/night.svg' })).toBeNull();
        expect(headerLogos({ appName: 'Acme Maps', appLogoDark: '/branding/night.svg' })).toBeNull();
    });

    it('keeps the banner next to a name when both are configured', () => {
        expect(headerLogos({ appLogo: '/branding/acme.svg', appName: 'Acme Maps' }).light).toBe('/branding/acme.svg');
    });

    it('reads window.HubOptions by default', () => {
        globalThis.HubOptions = { appLogo: '/branding/acme.svg' };
        expect(headerLogos().light).toBe('/branding/acme.svg');
    });
});

describe('instanceLogoUrl: the logo for paper and e-mail, which are light', () => {
    it('is the light logo of the instance, never the dark one', () => {
        expect(instanceLogoUrl({ appLogo: '/branding/acme.svg', appLogoDark: '/branding/acme-dark.svg' })).toBe('/branding/acme.svg');
        expect(instanceLogoUrl({ appLogoDark: '/branding/acme-dark.svg' })).toBeNull();
        expect(instanceLogoUrl({ appLogo: '' })).toBeNull();
    });
});

describe('applyPageIcon: the icon of a page with a brand of its own', () => {
    const icons = () => [...document.head.querySelectorAll('link[rel="icon"]')].map(link => link.getAttribute('href'));
    afterEach(() => document.head.querySelectorAll('link[rel="icon"]').forEach(link => link.remove()));

    it('is the only icon while it is there, and then the installation\'s are back', () => {
        document.head.insertAdjacentHTML('beforeend', '<link rel="icon" href="/favicon.ico">');
        applyPageIcon('/brands/1/icon');
        applyPageIcon('/brands/2/icon');
        expect(icons()).toEqual(['/brands/2/icon']);
        applyPageIcon(null);
        applyPageIcon(null);
        expect(icons()).toEqual(['/favicon.ico']);
    });

    it('leaves a blank one on an installation without an icon, as a tab keeps the last one it was given', () => {
        applyPageIcon(null);
        expect(icons()).toEqual([]);
        applyPageIcon('/brands/1/icon');
        applyPageIcon(null);
        expect(icons()).toEqual(['data:,']);
    });
});

describe('the shipped banners', () => {
    const read = url => fs.readFileSync(path.resolve(__dirname, '../../public', `.${url}`), 'utf8');
    const light = read(STOCK_LOGO);
    const dark = read(STOCK_LOGO_DARK);
    /** The fill of the wordmark, the class `st3`. @param {string} svg */
    const wordmark = svg => /\.st3\s*\{\s*fill:\s*(#[0-9a-f]{6});/i.exec(svg)?.[1];
    /** The page colour of a scheme (css/_variables.scss). @param {string} selector */
    const pageColour = selector => {
        const variables = fs.readFileSync(path.resolve(__dirname, '../../css/_variables.scss'), 'utf8');
        const block = variables.slice(variables.indexOf(`${selector} {`));
        return /--ddb-bg:\s*(#[0-9a-f]{6});/i.exec(block)?.[1];
    };
    /** WCAG relative luminance of #rrggbb. @param {string} hex */
    const luminance = hex => [1, 3, 5]
        .map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const contrast = (a, b) => {
        const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
    };

    it('are the same drawing: only the colour of the wordmark differs', () => {
        expect(wordmark(light)).toBeTruthy();
        expect(wordmark(dark)).toBeTruthy();
        expect(wordmark(dark)).not.toBe(wordmark(light));
        expect(dark.replace(wordmark(dark), wordmark(light))).toBe(light);
    });

    it('have a wordmark that reads on the page of their scheme (7:1 at least)', () => {
        expect(contrast(wordmark(light), pageColour(':root'))).toBeGreaterThan(7);
        expect(contrast(wordmark(dark), pageColour(':root.app-dark'))).toBeGreaterThan(7);
        // and the light banner is the one that does not read on the dark page
        expect(contrast(wordmark(light), pageColour(':root.app-dark'))).toBeLessThan(1.5);
    });
});
