// @ts-check
/**
 * pageBrand - what the page on show says of its brand, and for which address. A page writes it (composables/usePageRoot
 * for a dataset, features/team/InvitePage for an invitation) and stores/brand.js reads it. It is apart from the store so
 * that a page can write it without the app around it.
 */
import { shallowRef } from 'vue';

/**
 * @typedef {object} Brand  the `brand` of a root entry, of an invitation and of a site
 * @property {string} id
 * @property {string} name
 * @property {string|null} [logoUrl]
 * @property {string|null} [logoDarkUrl]
 * @property {string|null} [iconUrl]
 * @property {string|null} [accentColor]
 * @property {boolean} [poweredBy]
 * @property {string|null} [address]  the origin of the customer's site
 */

/**
 * The last thing a page said, null before the first. `failed`: whose page this is could not be read, which is not the
 * same as a page without a brand.
 */
export const pageAnswer = shallowRef(/** @type {{ scope: string, brand: Brand|null, signedInToo: boolean, failed?: boolean } | null} */ (null));

/** @param {unknown} token */
export const inviteScope = token => `invite:${token}`;

/**
 * The address a brand is said for: a dataset, or an invitation; null for a page that has none.
 * @param {{ name?: unknown, params?: Record<string, any> } | null | undefined} route
 * @returns {string|null}
 */
export function brandScope(route) {
    const { org, ds, token } = route?.params ?? {};
    if (org && ds) return `${org}/${ds}`;
    return route?.name === 'Invite' ? inviteScope(token) : null;
}

/**
 * A page says the brand of the dataset (or the invitation) it shows.
 * @param {string} scope  brandScope of the page
 * @param {Brand|null|undefined} brand  null: it has none
 * @param {{ signedInToo?: boolean }} [options]  show it to a signed-in user too
 */
export function setPageBrand(scope, brand, { signedInToo = false } = {}) {
    pageAnswer.value = { scope, brand: brand ?? null, signedInToo };
}

/**
 * The brand of the page could not be read, for a passing reason. What the page said before stays.
 * @param {string} scope  brandScope of the page
 */
export function failPageBrand(scope) {
    if (pageAnswer.value?.scope !== scope) pageAnswer.value = { scope, brand: null, signedInToo: false, failed: true };
}
