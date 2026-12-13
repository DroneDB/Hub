// @ts-check
/**
 * organizationList - how the organizations page shows its list: the page holds every organization
 * the user can see, so it sorts them in the browser (the datasets of an organization are sorted
 * by the server, see datasetList.js) and builds each row from the server's organization the same
 * way whether it was listed or just created.
 */
import { compareText } from '@/libs/compareText';
import { parseTimestamp } from '@/libs/utils';
import { can } from '@/libs/datasetPermissions';
import { organizationDeleteBlockReason } from '@/libs/deleteBlockReason';
import { Features } from '@/libs/features';
import { userNodesEnabled } from '@/libs/processingNodes/pickerRows';
import reg from '@/libs/api/sharedRegistry';

/** Fields the list can be sorted by. */
export const ORG_SORT_FIELDS = Object.freeze(['name', 'creationDate', 'lastModified', 'datasetCount']);

/** What the sort controls call each field. */
export const ORG_SORT_LABELS = Object.freeze({
    name: 'Name',
    creationDate: 'Creation date',
    lastModified: 'Last modified',
    datasetCount: 'Number of datasets'
});

/** The sort fields as the options of a select. */
export const ORG_SORT_OPTIONS = Object.freeze(ORG_SORT_FIELDS.map(value => ({ value, label: ORG_SORT_LABELS[value] })));

/** The two sort directions. */
export const SORT_DIRECTIONS = Object.freeze(['asc', 'desc']);

/**
 * The row of an organization from the server's organization. The date of the last change and the
 * count of datasets are null for an organization the user is not a member of: they stay null
 * (unknown), never 0.
 * @param {any} org the server's organization
 */
export function organizationRow(org) {
    return {
        slug: org.slug,
        name: org.name,
        editing: false,
        deleting: false,
        description: org.description,
        // The versioned address of the logo, null without one
        logoUrl: org.logoUrl ?? null,
        creationDate: parseTimestamp(org.creationDate),
        lastModified: parseTimestamp(org.lastModified),
        datasetCount: Number.isFinite(org.datasetCount) ? org.datasetCount : null,
        owner: org.owner,
        isPublic: org.isPublic,
        permissions: org.permissions
    };
}

// What the user may do with an organization: the one rule of each action, for every page and dialog that offers it (the
// Organizations page, the header of an organization's datasets, the report settings). Each asks can() first, then the
// server's feature switches, which are not part of the permission matrix: read-only organizations (the Hub option, which
// the Registry does not enforce: this is the only place it applies) and member management.

/** @typedef {{ slug?: string | null, permissions?: object | null } | null | undefined} OrganizationLike */

/** The instance hides the edit, delete and member actions of every organization (the Read-Only Organizations option). */
const organizationsReadOnly = () => !!(/** @type {any} */ (globalThis).HubOptions?.readOnlyOrgs);

/**
 * Whether the user may edit an organization: its name, description, visibility, logo and report settings. The Registry
 * allows it to an Admin of the organization, its owner and an administrator of the instance, the owner of the Public
 * organization included.
 * @param {OrganizationLike} org  the server's organization
 * @param {boolean} [instanceAdmin]  the user administers the instance
 */
export function mayEditOrganization(org, instanceAdmin = false) {
    return (can('organization.edit', org?.permissions) || instanceAdmin) && !organizationsReadOnly();
}

/**
 * Whether the user may add, change and remove the members of an organization: an Admin of it, while the instance manages
 * members (Enable Organization Member Management).
 * @param {OrganizationLike} org  the server's organization
 */
export function mayManageMembers(org) {
    return can('organization.manageMembers', org?.permissions) && !organizationsReadOnly()
        && !!reg.features.get(Features.ORGANIZATION_MEMBER_MANAGEMENT);
}

/**
 * Whether the user may open the report settings of an organization: every member of it (its owner included) and an
 * administrator of the instance; who may edit them is mayEditOrganization. The Registry says it of a member
 * (`isMember`), and of one only it sends the count of datasets; a visitor of a public organization has neither.
 * @param {(OrganizationLike & { datasetCount?: number | null }) | null | undefined} org  the server's organization
 * @param {boolean} [instanceAdmin]  the user administers the instance
 */
export function mayOpenReportSettings(org, instanceAdmin = false) {
    const permissions = /** @type {{ isMember?: boolean } | null | undefined} */ (org?.permissions);
    return instanceAdmin || permissions?.isMember === true || org?.datasetCount != null
        || can('dataset.create', org?.permissions) || can('organization.manageMembers', org?.permissions);
}

/**
 * Whether the user may open the processing nodes of an organization: who may edit it, while the Registry offers stored
 * nodes to the user. The Registry can still refuse them for one organization (the dialog emits `unavailable`).
 * @param {OrganizationLike} org  the server's organization
 * @param {boolean} [instanceAdmin]  the user administers the instance
 */
export function mayManageProcessingNodes(org, instanceAdmin = false) {
    return mayEditOrganization(org, instanceAdmin) && userNodesEnabled(reg);
}

/**
 * Whether the user may delete an organization. The Registry refuses the owner of the Public organization (whom it lets
 * edit it), and that organization is never offered for deletion.
 * @param {OrganizationLike} org  the server's organization
 */
export function mayDeleteOrganization(org) {
    return can('organization.delete', org?.permissions) && !organizationsReadOnly() && !organizationDeleteBlockReason(org);
}

/** @param {unknown} value @returns {value is number} */
const known = value => typeof value === 'number' && Number.isFinite(value);

/**
 * The organizations ordered by `column`, in `direction`: a new array (the list is not changed),
 * stable, with the organizations that have no value for a date or a count after the others in
 * both directions, and equal ones ordered by slug. Names compare the way people read them
 * (compareText) and an organization without a name sorts as its slug, which is what its card shows.
 * An unknown column sorts by name.
 * @template {{ slug: string, name?: string|null, creationDate?: number|null, lastModified?: number|null, datasetCount?: number|null }} T
 * @param {readonly T[]} list
 * @param {string} column one of ORG_SORT_FIELDS
 * @param {'asc'|'desc'|string} direction
 * @returns {T[]}
 */
export function sortOrganizations(list, column, direction) {
    const sign = direction === 'desc' ? -1 : 1;
    const field = ORG_SORT_FIELDS.includes(column) ? column : 'name';

    /** @param {T} a @param {T} b */
    function compareField(a, b) {
        if (field === 'name') return sign * compareText(a.name || a.slug, b.name || b.slug);
        const x = /** @type {any} */ (a)[field];
        const y = /** @type {any} */ (b)[field];
        if (!known(x) || !known(y)) return known(x) ? -1 : known(y) ? 1 : 0;
        return sign * (x - y);
    }

    return [...list].sort((a, b) => compareField(a, b) || compareText(a.slug, b.slug));
}
