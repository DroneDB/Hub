// @ts-check
/**
 * site - the custom subdomain of a customer, where the Hub shows that customer only. The features name it (`site`, the
 * customer's brand) with the main address of the installation. The list of organizations is filtered where it is read
 * (libs/ddb/organizationsApi.js); what is here is for the pages: is this address one of the customer's, is the signed-in
 * user the customer, where is everything else.
 */
import reg from '@/libs/api/sharedRegistry';
import { Features } from '@/libs/features';

/** The brand of the site the page is on, or null on the main address. @returns {import('./pageBrand').Brand|null} */
export const currentSite = () => reg.features?.value?.(Features.SITE) ?? null;

/**
 * Whether something of the brand `brandId` may show here: anything on the main address, on a site only what is its
 * customer's.
 * @param {string|null|undefined} brandId
 */
export function belongsHere(brandId) {
    const site = currentSite();
    return !site || brandId === site.id;
}

/** The origin of the main address of the installation: on a site as the features say it, '' when they do not. */
export function mainAddress() {
    return currentSite() ? String(reg.features.value(Features.MAIN_ADDRESS) ?? '') : window.location.origin;
}

/** The host of an address, to name it. @param {string} address */
export function hostOf(address) {
    try {
        return new URL(address).host;
    } catch {
        return address;
    }
}

/**
 * Whether the signed-in user is the customer of the site: every organization of the site is the customer's, so one that
 * the user owns tells.
 */
export async function ownsSite() {
    const userName = reg.getUsername();
    if (!userName) return false;
    try {
        return (await reg.orgs.getOrganizations(true)).some(organization => organization.org.owner === userName);
    } catch (e) {
        console.warn('Cannot read your organizations:', e);
        return false;
    }
}

/**
 * Whether an address belongs elsewhere than the site the page is on: a dataset or an organization of another customer,
 * or a page about the account of somebody who is not the customer. False on the main address. When the Registry does
 * not say whose it is (sign in, no access, not there, busy), the page itself says why, and shows nothing of it: "no
 * access" reads "not found" there (components/ResourceState.vue), and what the page reads later is compared too
 * (composables/usePageRoot.js, features/datasets/DatasetsPage.vue).
 * @param {{ name?: unknown, params: Record<string, any> }} route
 */
export async function outsideSite(route) {
    if (!currentSite()) return false;
    if (route.name === 'People' || route.name === 'Branding') return reg.isLoggedIn() && !(await ownsSite());
    const { org, ds } = route.params;
    if (!org) return false;
    try {
        // Request options of Registry.makeRequest: a refusal here is not a reason to sign in, the page decides that
        const options = /** @type {any} */ ({ skipUnauthorized: true });
        if (ds) {
            const [root] = await reg.Organization(String(org)).Dataset(String(ds)).info(options);
            return !belongsHere(root?.properties?.brand?.id);
        }
        return !belongsHere((await reg.Organization(String(org)).info(options))?.brandId);
    } catch {
        return false;
    }
}
