/**
 * The origin of an address that is copied or shared: the site the root entry of the dataset names, also from the main
 * address, else the page's. Calls of the API are not concerned.
 */
import { describe, it, expect } from 'vitest';
import Dataset from '@/libs/ddb/dataset';
import { shareAddressOf } from '@/libs/shareLinks/shareItems';
import { absoluteUrl, reportUrl } from '@/libs/views/viewLinks';
import { isHubUrl, sharedOrigin } from './sharedOrigin';

const SITE = 'https://acme.dronedb.app';
const here = () => window.location.origin;

let brand;
const registry = /** @type {any} */ ({ getRequest: async () => [{ path: '', properties: { brand } }] });
const dataset = new Dataset(registry, 'acme', 'pit');

describe('the origin of a shared address', () => {
    it('is the site of the dataset once its root entry has named one, and the page\'s for any other', async () => {
        expect(sharedOrigin(dataset)).toBe(here());
        brand = { id: 'a', address: SITE };
        await dataset.info();

        expect(sharedOrigin({ org: 'acme', ds: 'pit' })).toBe(SITE);
        expect(absoluteUrl(reportUrl(dataset, 'r_1'), dataset)).toBe(`${SITE}/r/acme/pit/reports/r_1`);
        expect(shareAddressOf('tok', null, dataset)).toBe(`${SITE}/s/tok`);
        expect(sharedOrigin({ org: 'acme', ds: 'other' })).toBe(here());
        expect(absoluteUrl('/r/acme/other')).toBe(`${here()}/r/acme/other`);
        // A report prints a code for the pages of this Hub, the site included
        expect([isHubUrl(`${SITE}/r/x`), isHubUrl(`${here()}/r/x`), isHubUrl('https://evil.example/r/x')]).toEqual([true, true, false]);

        // The customer lost the site: the addresses are the page's again
        brand = { id: 'a', address: null };
        await dataset.info();
        expect(sharedOrigin(dataset)).toBe(here());
        expect(isHubUrl(`${SITE}/r/x`)).toBe(false);
    });
});
