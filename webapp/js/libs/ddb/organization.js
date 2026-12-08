import Dataset from './dataset';
import Visibility from './visibility';
import { ApiError } from './apiError';

export default class Organization {
    constructor(registry, org) {
        this.registry = registry;
        this.org = org;
    }

    /**
     * The datasets of the organization.
     * @param {object} [opts]
     * @param {boolean} [opts.includeThumbnailCheck] whether each dataset has a cover (costs a
     *   server-side check per dataset: combine with `slugs` for the rows shown)
     * @param {string[]} [opts.slugs] only these datasets
     */
    async datasets(opts) {
        return this.registry.getRequest(this.datasetsUrl(opts));
    }

    /**
     * One page of the datasets, searched and sorted by the server.
     * @param {{skip: number, take: number, q?: string, sort?: string, desc?: boolean}} query (datasetListQuery)
     * @param {object} [opts]
     * @param {boolean} [opts.includeThumbnailCheck] whether each dataset of the page has a cover
     * @param {AbortSignal} [opts.signal]
     * @returns {Promise<{items: Array, total: number}>} the page and how many datasets match
     */
    async datasetsPage(query, opts = {}) {
        let total = null;
        const items = await this.registry.getRequest(this.datasetsUrl({ ...query, includeThumbnailCheck: opts.includeThumbnailCheck }), {
            cache: false,
            signal: opts.signal,
            // A missing header (a server without paging) leaves the total to the items
            onHeaders: headers => {
                const count = headers.get('X-Total-Count');
                if (count != null) total = Number(count);
            }
        });
        return { items, total: Number.isFinite(total) ? total : items.length };
    }

    /**
     * Where each dataset of the organization is: the bounding box (minLon, minLat, maxLon, maxLat,
     * WGS84) of its content, or null when it has no location. The server answers for the datasets
     * the user may see.
     * @param {object} [opts]
     * @param {AbortSignal} [opts.signal]
     * @returns {Promise<Array<{slug: string, name: string|null, tagline?: string|null, bbox: number[]|null, point?: number[]|null}>>}
     */
    async datasetLocations(opts = {}) {
        const locations = await this.registry.getRequest(`/orgs/${this.org}/locations`, { cache: false, signal: opts.signal });
        return Array.isArray(locations) ? locations : [];
    }

    datasetsUrl(opts) {
        const params = new URLSearchParams();
        if (opts?.includeThumbnailCheck) params.set('includeThumbnailCheck', 'true');
        if (opts?.slugs?.length) params.set('slugs', opts.slugs.join(','));
        for (const key of ['skip', 'take', 'q', 'sort']) {
            if (opts?.[key] !== undefined && opts[key] !== null && opts[key] !== '') params.set(key, String(opts[key]));
        }
        if (opts?.desc) params.set('desc', 'true');
        const query = params.toString();
        return `/orgs/${this.org}/ds${query ? '?' + query : ''}`;
    }

    /**
     * The organization descriptor. A missing organization, or one that cannot be told apart, rejects with a 404.
     * @param {object} [opts] request options (see Registry.makeRequest), for example
     *   `{ skipUnauthorized: true }` for a look-up the user did not start
     */
    async info(opts = {}) {
        const answer = await this.registry.getRequest(`/orgs/${this.org}/`, opts);
        return Array.isArray(answer) ? this._fromList(answer, opts) : answer;
    }

    /**
     * The organization out of a list, when its own address answers one: the Registry routes GET /orgs/public to the
     * list of the public organizations, so the organization whose slug is "public" never comes back by its slug. A
     * signed-in user takes it from their own list (GET /orgs), which carries their permissions and its dataset count
     * as the organization's own answer does; a visitor cannot ask for that list, and the public list just answered
     * gives what the organization's answer gives a visitor (no permissions), with no second request. Not in the list:
     * the "not found" of a missing organization, never the list.
     * @param {Array<{slug?: string}>} publicList the answer of the organization's address
     * @param {object} opts the request options of info
     */
    async _fromList(publicList, opts) {
        const list = this.registry.isLoggedIn() ? await this.registry.getRequest('/orgs', opts) : publicList;
        const found = this._findIn(list);
        if (!found) throw new ApiError('Organization not found', 404);
        return found;
    }

    /**
     * The organization when the user may read it, else null, without asking for an organization the Registry would
     * refuse: a page that can do without it (the breadcrumb, the creation date of a dataset shared with a visitor or a
     * reader of a public dataset in an organization they cannot read) asks no request that fails in the console. The
     * organizations the user may read are the list the Registry gives them (GET /orgs: their own, those they are a
     * member of, the public ones, every one for an administrator; a visitor: the public ones, GET /orgs/public), one
     * request the request cache shares; its item is the answer of the organization's own address.
     * @param {object} [opts] request options (see Registry.makeRequest)
     * @returns {Promise<any|null>}
     */
    async readableInfo(opts = {}) {
        const list = await this.registry.getRequest(this.registry.isLoggedIn() ? '/orgs' : '/orgs/public', opts);
        return this._findIn(list) ?? null;
    }

    /** This organization in a list of organizations, or undefined */
    _findIn(list) {
        return Array.isArray(list) ? list.find(organization => organization?.slug === this.org) : undefined;
    }

    Dataset(ds) {
        return new Dataset(this.registry, this.org, ds);
    }

    async createDataset(slug, name, visibility = Visibility.PRIVATE, tagline = null) {
        const formData = new FormData();
        formData.append('slug', slug);
        if (name) formData.append('name', name);
        if (visibility !== undefined) formData.append('visibility', visibility);
        if (tagline) formData.append('tagline', tagline);
        return await this.registry.postFormData(`/orgs/${this.org}/ds`, formData);
    }

    // Import sources enabled on this server (registered AND allow-listed).
    async importSources() {
        return await this.registry.getRequest(`/orgs/${this.org}/import/sources`);
    }

    // Probe an import source (reachability, estimated size, suggested name/slug) without creating anything.
    async verifyImport(sourceType, params) {
        return await this.registry.postRequest(`/orgs/${this.org}/import/verify`, { sourceType, params });
    }

    // Browse the remote structure of an import source (organizations or datasets) without creating anything.
    // browseType: 'organizations' | 'datasets'
    async browseImport(sourceType, params, browseType) {
        return await this.registry.postRequest(`/orgs/${this.org}/import/browse`, {
            sourceType,
            params,
            browseType
        });
    }

    // Create an empty dataset and start importing the source into it. Returns { taskId, orgSlug, dsSlug, datasetUrl }.
    async createImport({ sourceType, params, slug, name, visibility }) {
        return await this.registry.postRequest(`/orgs/${this.org}/import`, {
            sourceType, params, slug, name, visibility
        });
    }

};
