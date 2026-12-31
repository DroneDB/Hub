/**
 * The brand of an owner account: `reg.brand`. A brand is a name and an accent colour (`save`), the files of it, sent one
 * by one, and the custom subdomain. The reads are not cached: a second window may have changed the brand.
 */
import { ApiError } from './apiError';
import { ORG_LOGO_BYTES, orgLogoProblem } from './organizationsApi';

/** A file of a brand follows the rule of the logo of an organization: the same types and the same limit. */
export const BRAND_FILE_BYTES = ORG_LOGO_BYTES;
export const brandFileProblem = orgLogoProblem;

/** Where the logo of the brand `id` is (the `brandId` of an organization), or null without one. @param {string|null|undefined} id */
export const brandLogoUrl = id => (id ? `/brands/${encodeURIComponent(id)}/logo` : null);

export default class BrandApi {
    /** @param {import('./registry').default} registry */
    constructor(registry) {
        this.registry = registry;
    }

    /** Without a session nothing is sent: the caller gets the refusal the Registry would answer. */
    _requireSession() {
        if (!this.registry.ensureLoggedIn()) throw new ApiError('Not signed in', 401);
    }

    /**
     * The brand of the signed-in owner, what the plan allows and the custom subdomain:
     * `{ name, accentColor, version, logoUrl, logoDarkUrl, iconUrl, logoMailUrl, plan: { branding, subdomain, trial,
     * poweredBy }, subdomain: null|{ name, address, state: 'active'|'stopped'|'noRight' }, baseDomain }`; before the
     * first save the values are null and `version` is 0.
     */
    async get() {
        this._requireSession();
        return this.registry.getRequest('/brand', { cache: false });
    }

    /**
     * @param {{ name: string, accentColor: string, version: number }} brand  `version` as it was read: the Registry
     *   refuses the write (409, `code: 'oldVersion'`) when the brand changed since
     */
    async save({ name, accentColor, version }) {
        this._requireSession();
        return this.registry.putRequest('/brand', { name, accentColor, version });
    }

    /** @param {'logo'|'logo-dark'|'logo-mail'|'icon'} kind @param {Blob} file */
    async uploadFile(kind, file) {
        this._requireSession();
        const formData = new FormData();
        formData.append('file', file);
        return this.registry.putFormData(`/brand/${kind}`, formData);
    }

    /** @param {'logo'|'logo-dark'|'logo-mail'|'icon'} kind */
    async deleteFile(kind) {
        this._requireSession();
        return this.registry.deleteRequest(`/brand/${kind}`);
    }

    /** @param {string} name  the label under the base domain of the sites */
    async setSubdomain(name) {
        this._requireSession();
        return this.registry.putRequest('/brand/subdomain', { name });
    }

    async removeSubdomain() {
        this._requireSession();
        return this.registry.deleteRequest('/brand/subdomain');
    }
}
