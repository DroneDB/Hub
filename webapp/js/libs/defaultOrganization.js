// @ts-check
/**
 * The default organization of a user, by the rule of the Registry: what a share without a tag goes to and what
 * "My datasets" opens. Its address is made from the user name; when none of the user's organizations has such an
 * address (after accounts were merged), it is the one that has the user name as its name.
 */
import reg from '@/libs/api/sharedRegistry';
import { formerSlugFromName, slugFromName } from '@/libs/slug';
import { parseTimestamp } from '@/libs/utils';

/**
 * How well `slug` matches the default slug of `userName` (lower is closer), or null when it is not one: 0 for the slug
 * of the name, 1 for the one of the former slug rule ("ops." gave "ops-"), 2 for either with the "-<n>" of a taken slug
 * (`DefaultOrganizationSlugRank` of the Registry).
 * @param {string} slug
 * @param {string} userName
 */
function slugRank(slug, userName) {
    const slugs = [...new Set([slugFromName(userName), formerSlugFromName(userName)])];
    const exact = slugs.indexOf(slug);
    if (exact >= 0) return exact;
    return slugs.some(own => slug.startsWith(`${own}-`) && /^\d+$/.test(slug.slice(own.length + 1))) ? 2 : null;
}

/** When an organization was made, for the oldest first; one without a date is the newest. @param {{ creationDate?: string }} org */
const createdAt = org => parseTimestamp(org.creationDate) ?? Number.MAX_SAFE_INTEGER;

/**
 * The default organization of `userName` among `organizations`, or null. Only an organization the user owns counts
 * (the list also has those the user is only a member of): one whose slug comes from the user name, the closest match
 * and then the oldest; else the oldest one whose name is the user name, ignoring case.
 * @template {{ slug: string, name?: string|null, owner?: string|null, creationDate?: string }} T
 * @param {readonly T[]} organizations  as `GET /orgs` answers them (`owner` is a user name)
 * @param {string|null|undefined} userName
 * @returns {T|null}
 */
export function ownDefaultOrganization(organizations, userName) {
    if (!userName) return null;
    const oldestFirst = organizations.filter(org => org.owner === userName).sort((a, b) => createdAt(a) - createdAt(b));

    let best = null;
    let bestRank = Infinity;
    for (const org of oldestFirst) {
        const rank = slugRank(org.slug, userName);
        if (rank !== null && rank < bestRank) {
            best = org;
            bestRank = rank;
        }
    }

    const name = userName.toLowerCase();
    return best ?? oldestFirst.find(org => org.name?.toLowerCase() === name) ?? null;
}

/**
 * The slug of the organization "My datasets" opens for the signed-in user `userName`: their default organization, or the
 * user name when none is found or the organizations cannot be read. It asks the Registry, so call it on a click.
 * @param {string} userName
 * @returns {Promise<string>}
 */
export async function myOrganizationSlug(userName) {
    try {
        const organizations = (await reg.orgs.getOrganizations(true)).map(instance => instance.org);
        return ownDefaultOrganization(organizations, userName)?.slug ?? userName;
    } catch (e) {
        console.warn('Cannot read your organizations:', e);
        return userName;
    }
}
