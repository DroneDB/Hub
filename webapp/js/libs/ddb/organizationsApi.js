/**
 * Organisations and their members: `reg.orgs`.
 * Datasets of one organisation are reached with `reg.Organization(slug)`.
 */
import Organization from './organization';
import { logoProblem } from '@/libs/logoCheck';
import { Features } from '@/libs/features';
import { ApiError } from './apiError';

/** The most the Registry takes for the logo of an organization (the logo of a report template has its own, larger limit). */
export const ORG_LOGO_BYTES = 256 * 1024;

/**
 * What is wrong with the logo file of an organization, or null: its type and its size, as the Registry checks them.
 * @param {{ type?: string, size?: number } | null | undefined} file
 * @returns {string | null}
 */
export const orgLogoProblem = file => logoProblem(file, ORG_LOGO_BYTES);

/**
 * Event of the Registry client (addEventListener) after a write changed what an organization shows (its name,
 * description, visibility or logo), with its slug: what shows the organization outside the page that changed it (the
 * breadcrumb of the header) reads it again. The write has dropped the cached answers, so that read is the new one.
 */
export const ORGANIZATION_CHANGED = 'organizationChanged';

/**
 * Event of the Registry client after an organization was made or deleted: what depends on whether the user owns one
 * reads the account again.
 */
export const OWNED_ORGANIZATIONS_CHANGED = 'ownedOrganizationsChanged';

export default class OrganizationsApi {
    /** @param {import('./registry').default} registry */
    constructor(registry) {
        this.registry = registry;
    }

    async createOrganization(slugOrData, name, description, isPublic) {
        if (!this.registry.ensureLoggedIn())
            throw new Error("not logged in");

        const formData = new FormData();

        // Takes positional arguments (slug, name, desc, isPublic) or one object
        if (typeof slugOrData === 'object') {
            // One object: createOrganization({slug, name, description, isPublic})
            if (slugOrData.slug) formData.append('slug', slugOrData.slug);
            if (slugOrData.name) formData.append('name', slugOrData.name);
            if (slugOrData.description) formData.append('description', slugOrData.description);
            if (slugOrData.isPublic !== undefined) formData.append('isPublic', slugOrData.isPublic);
        } else {
            // Positional: createOrganization(slug, name, description, isPublic)
            if (slugOrData) formData.append('slug', slugOrData);
            if (name) formData.append('name', name);
            if (description) formData.append('description', description);
            if (isPublic !== undefined) formData.append('isPublic', isPublic);
        }

        const answer = await this.registry.postFormData('/orgs', formData);
        this.registry.emit?.(OWNED_ORGANIZATIONS_CHANGED);
        return answer;
    }

    async updateOrganization(slug, name, description, isPublic) {
        if (!this.registry.ensureLoggedIn())
            throw new Error("not logged in");

        const formData = new FormData();
        formData.append('slug', slug);
        if (name !== undefined) formData.append('name', name);
        if (description !== undefined) formData.append('description', description);
        if (isPublic !== undefined) formData.append('isPublic', isPublic);
        const answer = await this.registry.putFormData(`/orgs/${slug}`, formData);
        this._changed(slug);
        return answer;
    }

    /** Tells the listeners of ORGANIZATION_CHANGED that a write to the organization went through. */
    _changed(slug) {
        this.registry.emit(ORGANIZATION_CHANGED, slug);
    }

    /**
     * The organizations the signed-in user can see, the public ones included (GET /orgs; `ownedOnly`: only their own
     * and those they belong to). The Registry lists them to a signed-in user only: without a session nothing is sent and the
     * caller gets the refusal the Registry would have answered (401, the sign-in state of a page), so a visitor
     * causes no refused request.
     */
    async getOrganizations(ownedOnly = false) {
        if (!this.registry.ensureLoggedIn()) throw new ApiError('Not signed in', 401);
        const res = await this.registry.getRequest(`/orgs${ownedOnly ? '?ownedOnly=true' : ''}`);
        // On the custom subdomain of a customer, its organizations only: nothing that lists them leads elsewhere
        const site = this.registry.features?.value?.(Features.SITE);
        return (site ? res.filter(org => org.brandId === site.id) : res).map(org => new Organization(this.registry, org));
    }

    async deleteOrganization(orgSlug) {

        if (!this.registry.ensureLoggedIn())
            throw new Error("not logged in");

        const answer = await this.registry.deleteRequest(`/orgs/${orgSlug}`);
        this.registry.emit?.(OWNED_ORGANIZATIONS_CHANGED);
        return answer;
    }

    /**
     * Gets all members of an organization
     * @param {string} orgSlug - The organization slug
     * @returns {Promise<Array>} List of organization members
     */
    async getOrganizationMembers(orgSlug) {
        if (!this.registry.ensureLoggedIn())
            throw new Error("not logged in");

        return await this.registry.getRequest(`/orgs/${encodeURIComponent(orgSlug)}/members`);
    }

    /**
     * Adds a member to an organization
     * @param {string} orgSlug - The organization slug
     * @param {string} userName - The username to add
     * @param {number} permissions - Permission level: the `value` of a level of PERMISSION_LEVELS (libs/generated/permissionMatrix.js)
     * @returns {Promise<void>}
     */
    async addOrganizationMember(orgSlug, userName, permissions = 1) {
        if (!this.registry.ensureLoggedIn())
            throw new Error("not logged in");

        return await this.registry.postRequest(`/orgs/${encodeURIComponent(orgSlug)}/members`, {
            userName: userName,
            permissions: permissions
        });
    }

    /**
     * Updates a member's permission level
     * @param {string} orgSlug - The organization slug
     * @param {string} userName - The username to update
     * @param {number} permissions - New permission level (0-3)
     * @returns {Promise<void>}
     */
    async updateMemberPermissions(orgSlug, userName, permissions) {
        if (!this.registry.ensureLoggedIn())
            throw new Error("not logged in");

        return await this.registry.putRequest(
            `/orgs/${encodeURIComponent(orgSlug)}/members/${encodeURIComponent(userName)}`,
            { permissions: permissions }
        );
    }

    /**
     * Removes a member from an organization
     * @param {string} orgSlug - The organization slug
     * @param {string} userName - The username to remove
     * @returns {Promise<void>}
     */
    async removeOrganizationMember(orgSlug, userName) {
        if (!this.registry.ensureLoggedIn())
            throw new Error("not logged in");

        return await this.registry.deleteRequest(
            `/orgs/${encodeURIComponent(orgSlug)}/members/${encodeURIComponent(userName)}`
        );
    }

    /**
     * Sets the logo of an organization (an administrator of it): a PNG, JPEG, WebP or SVG of at most
     * `ORG_LOGO_BYTES`, sent as the multipart field `file`. The write drops the cached answers, so the lists that
     * follow carry the new address.
     * @param {string} orgSlug - The organization slug
     * @param {Blob} file
     * @returns {Promise<{ logoUrl: string }>} the versioned address of the new logo
     */
    async uploadLogo(orgSlug, file) {
        if (!this.registry.ensureLoggedIn())
            throw new Error("not logged in");

        const formData = new FormData();
        formData.append('file', file);
        const answer = await this.registry.putFormData(`/orgs/${encodeURIComponent(orgSlug)}/logo`, formData);
        this._changed(orgSlug);
        return answer;
    }

    /**
     * Removes the logo of an organization (an administrator of it); an organization without one is not an error.
     * @param {string} orgSlug - The organization slug
     * @returns {Promise<void>}
     */
    async deleteLogo(orgSlug) {
        if (!this.registry.ensureLoggedIn())
            throw new Error("not logged in");

        await this.registry.deleteRequest(`/orgs/${encodeURIComponent(orgSlug)}/logo`);
        this._changed(orgSlug);
    }
}
