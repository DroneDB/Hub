/** Organization builds its endpoints and reads paged results. */
import { describe, it, expect, vi } from 'vitest';
import Organization from './organization';
import { ApiError, isNotFound, loadErrorKind, LoadErrorKind } from './apiError';

describe('Organization', () => {
    it('builds the dataset list URL from the query', () => {
        const org = new Organization({}, 'acme');
        expect(org.datasetsUrl()).toBe('/orgs/acme/ds');
        expect(org.datasetsUrl({ skip: 20, take: 10, q: 'roof', sort: 'name', desc: true, includeThumbnailCheck: true }))
            .toBe('/orgs/acme/ds?includeThumbnailCheck=true&skip=20&take=10&q=roof&sort=name&desc=true');
    });

    it('takes the total from X-Total-Count, else from the items', async () => {
        const headers = new Headers({ 'X-Total-Count': '42' });
        const registry = { getRequest: vi.fn(async (url, o) => { o.onHeaders(headers); return [1, 2]; }) };
        expect(await new Organization(registry, 'a').datasetsPage({ skip: 0, take: 2 })).toEqual({ items: [1, 2], total: 42 });

        const bare = { getRequest: vi.fn(async (url, o) => { o.onHeaders(new Headers()); return [1, 2, 3]; }) };
        expect(await new Organization(bare, 'a').datasetsPage({ skip: 0, take: 3 })).toEqual({ items: [1, 2, 3], total: 3 });
    });

    it('reads the locations of the datasets without caching, and passes the signal on', async () => {
        const locations = [{ slug: 'a', name: 'A', bbox: [1, 2, 3, 4] }, { slug: 'b', name: null, bbox: null }];
        const registry = { getRequest: vi.fn(async () => locations) };
        const signal = new AbortController().signal;
        expect(await new Organization(registry, 'acme').datasetLocations({ signal })).toEqual(locations);
        expect(registry.getRequest).toHaveBeenCalledWith('/orgs/acme/locations', { cache: false, signal });
    });

    it('reads the organization descriptor, passing the request options on', async () => {
        const registry = { getRequest: vi.fn(async () => ({ slug: 'acme' })), isLoggedIn: vi.fn(() => true) };
        const org = new Organization(registry, 'acme');
        expect(await org.info({ skipUnauthorized: true })).toEqual({ slug: 'acme' });
        expect(registry.getRequest).toHaveBeenCalledWith('/orgs/acme/', { skipUnauthorized: true });
        await org.info();
        expect(registry.getRequest).toHaveBeenLastCalledWith('/orgs/acme/', {});
        // One request each: an ordinary slug never asks for a list
        expect(registry.getRequest).toHaveBeenCalledTimes(2);
    });

    // An organization the user cannot read is not asked for: the list of those they may read says which (one request,
    // shared by the request cache); its item is the organization's answer
    describe('readableInfo', () => {
        const ACME = { slug: 'acme', name: 'Acme', logoUrl: '/orgs/acme/logo?v=1' };
        const registryWith = (loggedIn, list) => ({ getRequest: vi.fn(async () => list), isLoggedIn: vi.fn(() => loggedIn) });

        it('gives the organization from the list of a signed-in user, with no request of its own', async () => {
            const registry = registryWith(true, [{ slug: 'other' }, ACME]);
            expect(await new Organization(registry, 'acme').readableInfo({ skipUnauthorized: true })).toEqual(ACME);
            expect(registry.getRequest.mock.calls).toEqual([['/orgs', { skipUnauthorized: true }]]);
        });

        it('gives null, asking nothing more, for an organization the user cannot read', async () => {
            const registry = registryWith(true, [{ slug: 'other' }]);
            expect(await new Organization(registry, 'admin').readableInfo()).toBeNull();
            expect(registry.getRequest.mock.calls.map(c => c[0])).toEqual(['/orgs']);
        });

        it('reads the public organizations for a visitor, who cannot read a private one', async () => {
            const registry = registryWith(false, [ACME]);
            expect(await new Organization(registry, 'acme').readableInfo()).toEqual(ACME);
            expect(await new Organization(registry, 'private-org').readableInfo()).toBeNull();
            expect(registry.getRequest.mock.calls.map(c => c[0])).toEqual(['/orgs/public', '/orgs/public']);
        });
    });

    describe('the organization "public", whose address the Registry answers with the list of the public organizations', () => {
        // GET /orgs/public: every public organization, with no permissions of the caller
        const publicList = [
            { slug: 'odm', name: 'ODM', permissions: null },
            { slug: 'public', name: 'Public', permissions: null }
        ];
        // GET /orgs of a signed-in user who is not a member: the same organization, with what the user may do
        const userList = [
            { slug: 'mine', name: 'Mine', permissions: { canRead: true, canWrite: true } },
            { slug: 'public', name: 'Public', permissions: { canRead: true, canWrite: false } }
        ];
        const registryOf = ({ loggedIn, lists = { '/orgs/public/': publicList, '/orgs': userList } }) => ({
            getRequest: vi.fn(async url => lists[url]),
            isLoggedIn: vi.fn(() => loggedIn)
        });

        it('is taken from the signed-in user\'s list, with their permissions, the options passed on', async () => {
            const registry = registryOf({ loggedIn: true });
            const info = await new Organization(registry, 'public').info({ skipUnauthorized: true });
            expect(info).toEqual(userList[1]);
            expect(registry.getRequest.mock.calls).toEqual([
                ['/orgs/public/', { skipUnauthorized: true }],
                ['/orgs', { skipUnauthorized: true }]
            ]);
        });

        it('is taken from the list answered for a visitor, with no second request', async () => {
            const registry = registryOf({ loggedIn: false });
            expect(await new Organization(registry, 'public').info()).toEqual(publicList[1]);
            expect(registry.getRequest).toHaveBeenCalledTimes(1);
        });

        it('is "not found", as a missing organization, when the list does not have it', async () => {
            const without = list => list.filter(organization => organization.slug !== 'public');
            const lists = { '/orgs/public/': without(publicList), '/orgs': without(userList) };
            for (const loggedIn of [true, false]) {
                const error = await new Organization(registryOf({ loggedIn, lists }), 'public').info().catch(e => e);
                expect(error).toBeInstanceOf(ApiError);
                expect(isNotFound(error)).toBe(true);
                expect(loadErrorKind(error)).toBe(LoadErrorKind.NOT_FOUND);
            }
        });

        it('lets a failure of the user\'s list through', async () => {
            const registry = registryOf({ loggedIn: true });
            registry.getRequest.mockImplementation(async url => {
                if (url === '/orgs') throw new ApiError('Invalid user', 401);
                return publicList;
            });
            await expect(new Organization(registry, 'public').info()).rejects.toMatchObject({ status: 401 });
        });
    });

    it('takes an answer that is not a list for no locations, and lets a failure through', async () => {
        expect(await new Organization({ getRequest: async () => null }, 'a').datasetLocations()).toEqual([]);
        const failing = { getRequest: async () => { throw Object.assign(new Error('Forbidden'), { status: 403 }); } };
        await expect(new Organization(failing, 'a').datasetLocations()).rejects.toMatchObject({ status: 403 });
    });
});
