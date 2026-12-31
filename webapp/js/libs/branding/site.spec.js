/**
 * On a customer's site: which addresses are not the customer's, and so are "not found". The list of organizations is
 * filtered where it is read (libs/ddb/organizationsApi.spec.js).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ reg: null }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: new Proxy({}, { get: (_t, key) => h.reg[key] }) }));

const { outsideSite, mainAddress, hostOf } = await import('./site');

const SITE = { id: 'a', name: 'Acme' };
const datasets = { 'north/pit': { id: 'a' }, 'yard/dock': { id: 'b' }, 'old/data': undefined };
const organizations = { north: 'a', yard: 'b' };

let features, owned;
beforeEach(() => {
    features = { site: SITE, mainAddress: 'https://hub.dronedb.app' };
    owned = [{ org: { owner: 'acme' } }];
    h.reg = {
        features: { value: name => features[name] ?? null },
        isLoggedIn: () => true,
        getUsername: () => 'acme',
        orgs: { getOrganizations: vi.fn(async () => owned) },
        Organization: org => ({
            info: async () => ({ brandId: organizations[org] }),
            Dataset: ds => ({
                info: async () => {
                    if (!(`${org}/${ds}` in datasets)) throw Object.assign(new Error('refused'), { status: 403 });
                    return [{ properties: { brand: datasets[`${org}/${ds}`] } }];
                }
            })
        })
    };
});

const route = (params, name = 'Page') => ({ name, params });

describe('outsideSite', () => {
    it.each([
        ['a dataset of the customer', { org: 'north', ds: 'pit' }, false],
        ['a dataset of another customer', { org: 'yard', ds: 'dock' }, true],
        ['a dataset with no brand', { org: 'old', ds: 'data' }, true],
        ['a dataset the Registry does not show: the page says why', { org: 'north', ds: 'private' }, false],
        ['an organization of the customer', { org: 'north' }, false],
        ['another organization', { org: 'yard' }, true],
        ['a page of no organization', {}, false]
    ])('%s', async (_label, params, outside) => {
        expect(await outsideSite(route(params))).toBe(outside);
    });

    it('keeps the pages about the account for the customer', async () => {
        expect(await outsideSite(route({}, 'People'))).toBe(false);
        owned = [];
        expect(await outsideSite(route({}, 'People'))).toBe(true);
        expect(await outsideSite(route({}, 'Branding'))).toBe(true);
    });

    it('is nothing on the main address, which is itself the main address', async () => {
        features = {};
        expect(await outsideSite(route({ org: 'yard', ds: 'dock' }))).toBe(false);
        expect(mainAddress()).toBe(window.location.origin);
    });

    it('takes the main address of a site from the features', () => {
        expect(hostOf(mainAddress())).toBe('hub.dronedb.app');
    });
});
