// @ts-check
/**
 * sharedOrigin - the origin of an address that a user copies or shares. A dataset of a customer with a site is shared
 * with the address of the site, also from the main address: its root entry names it (`brand.address`). Calls of the API
 * stay on the host of the page. Each root entry that is read is noted here (libs/ddb/dataset.js), so that a copy action
 * asks without a request.
 */
import { shallowReactive } from 'vue';
import { isOriginUrl } from '@/libs/originUrl';

/** The address of the site of each dataset whose root entry named one. */
const addresses = shallowReactive(/** @type {Map<string, string>} */ (new Map()));

/** @typedef {{ org?: string, ds?: string } | null | undefined} DatasetRef */

/** @param {DatasetRef} dataset */
const keyOf = dataset => `${dataset?.org}/${dataset?.ds}`;

/** @param {DatasetRef} dataset @param {any} root  its root entry, as it was just read */
export function noteRootAddress(dataset, root) {
    const address = root?.properties?.brand?.address;
    if (typeof address === 'string' && address) addresses.set(keyOf(dataset), address);
    else addresses.delete(keyOf(dataset));
}

/** The site of the dataset, or null. @param {DatasetRef} dataset @returns {string|null} */
export const siteAddress = dataset => addresses.get(keyOf(dataset)) ?? null;

/** The origin of the shared addresses of the dataset. @param {DatasetRef} [dataset] */
export const sharedOrigin = dataset => siteAddress(dataset) ?? window.location.origin;

/** Whether `url` is an address of this Hub: of the page's host, or of a site it was told of. @param {unknown} url */
export const isHubUrl = url => [window.location.origin, ...addresses.values()].some(origin => isOriginUrl(url, origin));
