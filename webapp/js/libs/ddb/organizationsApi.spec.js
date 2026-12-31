/**
 * OrganizationsApi, the logo of an organization: the file goes as the multipart field `file` of PUT /orgs/{slug}/logo and
 * the removal is DELETE of the same address, each only for a signed-in user; a refusal of the Registry reaches the caller.
 */
import { describe, it, expect, vi } from 'vitest';
import OrganizationsApi, { ORG_LOGO_BYTES, ORGANIZATION_CHANGED, orgLogoProblem } from './organizationsApi';
import { ApiError } from './apiError';

const api = (registry = {}) => {
    const reg = { ensureLoggedIn: () => true, emit: vi.fn(), ...registry };
    return new OrganizationsApi(/** @type {any} */ (reg));
};

describe('OrganizationsApi.uploadLogo', () => {
    it('puts the file as the field "file" and answers the new address', async () => {
        const putFormData = vi.fn(async () => ({ logoUrl: '/orgs/acme/logo?v=1' }));
        const file = new File(['x'], 'logo.png', { type: 'image/png' });
        expect(await api({ putFormData }).uploadLogo('acme', file)).toEqual({ logoUrl: '/orgs/acme/logo?v=1' });
        const [url, form] = putFormData.mock.calls[0];
        expect(url).toBe('/orgs/acme/logo');
        expect(form.get('file')).toBeInstanceOf(File);
    });

    it('escapes the slug in the address', async () => {
        const putFormData = vi.fn(async () => ({}));
        await api({ putFormData }).uploadLogo('a b', new File(['x'], 'l.png'));
        expect(putFormData.mock.calls[0][0]).toBe('/orgs/a%20b/logo');
    });

    it('lets a refusal through (403, 413, 400)', async () => {
        const putFormData = vi.fn(async () => { throw new ApiError('Too large', 413); });
        await expect(api({ putFormData }).uploadLogo('acme', new File(['x'], 'l.png'))).rejects.toMatchObject({ status: 413 });
    });

    it('sends nothing for a user who is not signed in', async () => {
        const putFormData = vi.fn();
        await expect(api({ putFormData, ensureLoggedIn: () => false }).uploadLogo('acme', new File(['x'], 'l.png'))).rejects.toThrow('not logged in');
        expect(putFormData).not.toHaveBeenCalled();
    });
});

describe('OrganizationsApi.getOrganizations', () => {
    const list = [{ slug: 'north', brandId: 'a' }, { slug: 'yard', brandId: 'b' }, { slug: 'public', brandId: null }];
    const slugsOn = async site => (await api({ getRequest: vi.fn(async () => list), features: { value: () => site } }).getOrganizations()).map(o => o.org.slug);

    it('lists every organization on the main address, and the ones of the customer on a customer\'s site', async () => {
        expect(await slugsOn(null)).toEqual(['north', 'yard', 'public']);
        expect(await slugsOn({ id: 'a' })).toEqual(['north']);
    });
});

describe('OrganizationsApi.deleteLogo', () => {
    it('deletes the logo of the organization', async () => {
        const deleteRequest = vi.fn(async () => undefined);
        await api({ deleteRequest }).deleteLogo('acme');
        expect(deleteRequest).toHaveBeenCalledWith('/orgs/acme/logo');
    });

    it('sends nothing for a user who is not signed in', async () => {
        const deleteRequest = vi.fn();
        await expect(api({ deleteRequest, ensureLoggedIn: () => false }).deleteLogo('acme')).rejects.toThrow('not logged in');
        expect(deleteRequest).not.toHaveBeenCalled();
    });
});

describe('OrganizationsApi: a write tells that the organization changed', () => {
    it('after the name, the description or the visibility is saved', async () => {
        const emit = vi.fn();
        const putFormData = vi.fn(async () => ({ slug: 'acme', name: 'Acme Survey' }));
        expect(await api({ putFormData, emit }).updateOrganization('acme', 'Acme Survey', '', false)).toEqual({ slug: 'acme', name: 'Acme Survey' });
        expect(ORGANIZATION_CHANGED).toBe('organizationChanged');
        expect(emit).toHaveBeenCalledWith(ORGANIZATION_CHANGED, 'acme');
        // Told once the write is done, not before
        expect(putFormData.mock.invocationCallOrder[0]).toBeLessThan(emit.mock.invocationCallOrder[0]);
    });

    it('after the logo is sent or removed', async () => {
        const emit = vi.fn();
        await api({ putFormData: vi.fn(async () => ({ logoUrl: '/orgs/acme/logo?v=2' })), emit }).uploadLogo('acme', new File(['x'], 'l.png'));
        await api({ deleteRequest: vi.fn(async () => undefined), emit }).deleteLogo('acme');
        expect(emit.mock.calls).toEqual([[ORGANIZATION_CHANGED, 'acme'], [ORGANIZATION_CHANGED, 'acme']]);
    });

    it('tells nothing when the write is refused', async () => {
        const emit = vi.fn();
        const refuse = vi.fn(async () => { throw new ApiError('Forbidden', 403); });
        await expect(api({ putFormData: refuse, emit }).updateOrganization('acme', 'X')).rejects.toMatchObject({ status: 403 });
        await expect(api({ putFormData: refuse, emit }).uploadLogo('acme', new File(['x'], 'l.png'))).rejects.toMatchObject({ status: 403 });
        await expect(api({ deleteRequest: refuse, emit }).deleteLogo('acme')).rejects.toMatchObject({ status: 403 });
        expect(emit).not.toHaveBeenCalled();
    });
});

describe('orgLogoProblem', () => {
    it('allows 256 KB, where a report logo allows 512 KB', () => {
        expect(ORG_LOGO_BYTES).toBe(256 * 1024);
        expect(orgLogoProblem({ type: 'image/svg+xml', size: ORG_LOGO_BYTES })).toBeNull();
        expect(orgLogoProblem({ type: 'image/png', size: ORG_LOGO_BYTES + 1 })).toBe('The logo is at most 256 KB');
        expect(orgLogoProblem({ type: 'image/gif', size: 1 })).toMatch(/PNG, JPEG, WebP or SVG/);
    });
});

describe('OrganizationsApi.getOrganizations', () => {
    it('asks for the list of a signed-in user, all of it or their own', async () => {
        const getRequest = vi.fn(async () => [{ slug: 'acme' }]);
        const orgs = api({ getRequest });
        expect((await orgs.getOrganizations()).map(o => o.org)).toEqual([{ slug: 'acme' }]);
        await orgs.getOrganizations(true);
        expect(getRequest.mock.calls.map(c => c[0])).toEqual(['/orgs', '/orgs?ownedOnly=true']);
    });

    it('sends nothing without a session and answers the refusal of a visitor (401)', async () => {
        const getRequest = vi.fn();
        const orgs = api({ getRequest, ensureLoggedIn: () => false });
        await expect(orgs.getOrganizations(true)).rejects.toMatchObject({ name: 'ApiError', status: 401 });
        await expect(orgs.getOrganizations()).rejects.toMatchObject({ status: 401 });
        expect(getRequest).not.toHaveBeenCalled();
    });
});
