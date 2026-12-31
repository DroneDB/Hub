/**
 * Hub branding and customization options.
 *
 * The values are sourced from the backend `/sys/features` endpoint
 * (see `FeaturesDto.HubOptions` server-side) and surfaced as the
 * frozen global `window.HubOptions`, which components read directly.
 *
 * This module also injects favicon / manifest / theme-color tags
 * into <head> based on the optional `Favicon` block, so neither
 * `index.html` nor user-customized files need to hold any branding state.
 * The icon of a page with a brand of its own takes the place of these for
 * as long as the page is shown (applyPageIcon).
 */
import { ref } from 'vue';

const FAVICON_LINK_REL_DATA_KEY = 'hubBrandingInjected';

/**
 * Empty defaults - every getter consumer in the codebase already handles
 * `=== undefined` fallbacks, so we deliberately avoid populating values
 * we don't have.
 */
const EMPTY_OPTIONS = Object.freeze({});

/** Raised each time window.HubOptions is replaced: what reads it reactively reads it again (stores/brand.js). */
export const installationVersion = ref(0);

/**
 * Installs `window.HubOptions` from the features payload returned by
 * `loadFeatures()` and applies the branding side-effects (title, favicons).
 *
 * Idempotent: calling it twice replaces the previously-injected tags.
 *
 * @param {object|null|undefined} hubOptions The `hubOptions` block from /sys/features.
 */
function applyHubBranding(hubOptions) {
    const opts = hubOptions || EMPTY_OPTIONS;

    // Replace any prior frozen object (initial bootstrap may have a stub).
    try {
        Object.defineProperty(window, 'HubOptions', {
            value: Object.freeze({ ...opts }),
            writable: false,
            configurable: true
        });
    } catch {
        // Fallback if the property is non-configurable for some reason.
        window.HubOptions = Object.freeze({ ...opts });
    }

    applyDocumentTitle(opts.appName);
    applyFavicon(opts.favicon);
    installationVersion.value++;
}

function applyDocumentTitle(appName) {
    if (typeof appName === 'string' && appName.length > 0) {
        document.title = appName;
    }
}

function applyFavicon(favicon) {
    // Remove tags previously injected by us so reapplying is idempotent.
    document
        .querySelectorAll(`[data-${FAVICON_LINK_REL_DATA_KEY}="1"]`)
        .forEach(node => node.parentNode && node.parentNode.removeChild(node));
    // The ones set aside for the icon of a page go too: these take their place
    setAside = setAside.filter(node => node.dataset[FAVICON_LINK_REL_DATA_KEY] !== '1');

    if (!favicon) return;

    const head = document.head;
    if (!head) return;

    const links = [
        { rel: 'icon', href: favicon.faviconIco, attrs: { sizes: 'any' } },
        { rel: 'icon', href: favicon.favicon32, attrs: { type: 'image/png', sizes: '32x32' } },
        { rel: 'icon', href: favicon.favicon16, attrs: { type: 'image/png', sizes: '16x16' } },
        { rel: 'apple-touch-icon', href: favicon.appleTouchIcon, attrs: { sizes: '180x180' } },
        { rel: 'manifest', href: favicon.manifest, attrs: {} }
    ];

    for (const def of links) {
        if (!def.href) continue;
        const link = document.createElement('link');
        link.rel = def.rel;
        link.href = def.href;
        for (const [k, v] of Object.entries(def.attrs)) link.setAttribute(k, v);
        link.dataset[FAVICON_LINK_REL_DATA_KEY] = '1';
        head.appendChild(link);
    }

    if (favicon.themeColor) {
        const meta = document.createElement('meta');
        meta.name = 'theme-color';
        meta.content = favicon.themeColor;
        meta.dataset[FAVICON_LINK_REL_DATA_KEY] = '1';
        head.appendChild(meta);
    }
}

/** An icon with nothing in it. */
export const BLANK_ICON = 'data:,';

/** The icon links that wait while a page shows its own icon. @type {HTMLLinkElement[]} */
let setAside = [];
/** @type {HTMLLinkElement | null} */
let pageIcon = null;

/**
 * Shows `url` as the icon of the tab in place of the installation's, or gives the installation's back (null). Browsers
 * choose among all the icon links of a page, so the others leave the document meanwhile.
 * @param {string|null} url
 */
export function applyPageIcon(url) {
    if (!url && !pageIcon) return;
    pageIcon?.remove();
    pageIcon = null;
    const head = document.head;
    const link = /** @param {string} href */ href => Object.assign(document.createElement('link'), { rel: 'icon', href });
    if (url) {
        const others = /** @type {HTMLLinkElement[]} */ ([...head.querySelectorAll('link[rel="icon"]')]);
        others.forEach(node => node.remove());
        setAside.push(...others);
        pageIcon = head.appendChild(link(url));
        return;
    }
    // A tab keeps the last icon it was given until it gets another: without one of the installation, a blank one
    if (setAside.length === 0 && !head.querySelector('link[rel="icon"]')) setAside = [link(BLANK_ICON)];
    setAside.forEach(node => head.appendChild(node));
    setAside = [];
}

/** The banner the application ships, and the one it shows on the dark scheme (the same drawing with a light wordmark). */
export const STOCK_LOGO = '/images/logo-banner.svg';
export const STOCK_LOGO_DARK = '/images/logo-banner-dark.svg';

/** @param {unknown} value @returns {string | null} the URL, or null for anything that is not one */
const url = value => (typeof value === 'string' && value ? value : null);

/**
 * The banner of the header for each colour scheme, or null when the header shows the icon and the name instead.
 *
 * The light one is HubOptions.appLogo ('' asks for the icon and the name), or the shipped banner on an instance that
 * configures no logo, icon or name. The dark one is HubOptions.appLogoDark; without it the shipped banner has its own
 * dark drawing, and a logo of the instance is shown as it is on both schemes.
 * @param {{ appLogo?: unknown, appLogoDark?: unknown, appIcon?: unknown, appName?: unknown } | undefined} [hubOptions]
 * @returns {{ light: string, dark: string } | null}
 */
export function headerLogos(hubOptions = /** @type {any} */ (globalThis).HubOptions) {
    const options = hubOptions ?? {};
    const unbranded = options.appLogo === undefined && options.appIcon === undefined && options.appName === undefined;
    const light = unbranded ? STOCK_LOGO : url(options.appLogo);
    if (!light) return null;
    return { light, dark: url(options.appLogoDark) ?? (light === STOCK_LOGO ? STOCK_LOGO_DARK : light) };
}

/**
 * The logos of the header for a customer's brand, or null without a logo: the name alone then.
 * @param {{ logoUrl?: string|null, logoDarkUrl?: string|null }} brand
 * @returns {{ light: string, dark: string } | null}
 */
export function brandLogos(brand) {
    const light = url(brand.logoUrl);
    return light ? { light, dark: url(brand.logoDarkUrl) ?? light } : null;
}

/**
 * The logo the instance configures (HubOptions.appLogo), or null when it configures none: the banner the header shows
 * when nothing is configured is the application's own, not the instance's.
 * @param {{ appLogo?: unknown } | undefined} [hubOptions]
 * @returns {string | null}
 */
export function instanceLogoUrl(hubOptions = /** @type {any} */ (globalThis).HubOptions) {
    return url(hubOptions?.appLogo);
}

/**
 * Loads the feature flags of `registry` and applies the branding they carry
 * (window.HubOptions, title, favicons). The endpoint is anonymous, so this also
 * works before sign-in. Never throws.
 * @param {{ features: { load: () => Promise<Record<string, any>> } }} registry
 */
export async function loadFeaturesAndBranding(registry) {
    const features = await registry.features.load();
    try {
        applyHubBranding(features ? features.hubOptions : null);
    } catch (e) {
        console.error('Failed to apply Hub branding:', e);
    }
    return features;
}
