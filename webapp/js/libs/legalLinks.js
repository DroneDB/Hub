// @ts-check
/**
 * The addresses of the legal pages and of the plans page, from the configuration of the server (HubOptions). A link whose
 * address is not configured is not shown.
 */

/** @param {unknown} value @returns {value is string} */
const address = value => typeof value === 'string' && value !== '';

/** The options of the installation. @returns {Record<string, unknown>} */
const options = () => /** @type {any} */ (globalThis).HubOptions ?? {};

/** @returns {{ label: string, href: string }[]} */
export function legalLinks(hubOptions = options()) {
    return [['Privacy notice', hubOptions.privacyUrl], ['Terms', hubOptions.termsUrl], ['Report abuse', hubOptions.abuseUrl]]
        .flatMap(([label, href]) => (address(href) ? [{ label: String(label), href }] : []));
}

/** @returns {string | null} */
export function plansUrl(hubOptions = options()) {
    return address(hubOptions.plansUrl) ? hubOptions.plansUrl : null;
}
