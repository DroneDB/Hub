/**
 * The address a share link gives for a page of its dataset, and the page of the dataset it leads to. The routes are the
 * app's own: what follows the token is taken only when it is a page of that dataset.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { createAppRouter } from '@/router';
import { pageOfShareRoute, shareLinkPath } from './shareAddresses';

const dataset = { org: 'o', ds: 'd' };
let router;
beforeAll(() => {
    globalThis.HubOptions = {};
    router = createAppRouter();
});

/** The share route of an address, as the router reads it */
const pageOf = address => pageOfShareRoute(router, dataset, router.resolve(address).fullPath);

describe('pageOfShareRoute', () => {
    it.each([
        ['', '/r/o/d'],
        ['/', '/r/o/d'],
        ['/files/a%20b/c', '/r/o/d/files/a%20b/c'],
        ['/views/v_aaaaaaaa', '/r/o/d/views/v_aaaaaaaa'],
        ['/reports/r_k3x9q2m7', '/r/o/d/reports/r_k3x9q2m7'],
        // A file path in a viewer address is base64: its encoded slash stays encoded
        ['/view/6ZW%2F5Z%2BOLnRpZg%3D%3D/map', '/r/o/d/view/6ZW%2F5Z%2BOLnRpZg%3D%3D/map'],
        // Anything that is not a page of this dataset opens the dataset
        ['/..%2F..%2Fadmin/users', '/r/o/d'],
        ['/..%2F..%2Fadmin%2Fusers', '/r/o/d'],
        ['/%2F..%2F..%2Fother', '/r/o/d'],
        ['//admin/users', '/r/o/d'],
        ['//evil.example/x', '/r/o/d'],
        ['/unknown', '/r/o/d'],
        ['/view/abc/nothing', '/r/o/d']
    ])('/s/{token}%s opens %s', (rest, path) => {
        expect(pageOf(`/s/tok${rest}`)).toEqual({ address: path });
    });

    it.each([
        '?x=1&x=2#item-a',
        '?q=a%26b%2Bc+d%25&q=&n#path=ortho%2Bdtm.tif&formula=NDVI',
        '#path=a%26b%25.tif&rescale=-0.2%2C0.6'
    ])('keeps %s as it is written', rest => {
        expect(pageOf(`/s/tok/views/v_aaaaaaaa${rest}`)).toEqual({ address: `/r/o/d/views/v_aaaaaaaa${rest}` });
    });

    it.each([
        ['/files/a', '/r/o/d/files/a', 'a/b c.jpg'],
        ['', '/r/o/d', 'b c.jpg']
    ])('turns select of /s/{token}%s into the file the folder reveals, out of the address', (rest, path, reveal) => {
        expect(pageOf(`/s/tok${rest}?select=b%20c.jpg&y=%2B#h=%26`)).toEqual({ address: `${path}?y=%2B#h=%26`, state: { reveal } });
    });

    it('drops select on a page that is not a folder', () => {
        expect(pageOf('/s/tok/views/v_aaaaaaaa?select=b.jpg')).toEqual({ address: '/r/o/d/views/v_aaaaaaaa' });
    });
});

describe('shareLinkPath', () => {
    it.each([
        [undefined, undefined, '/s/tok'],
        ['/r/o/d', undefined, '/s/tok'],
        ['/r/o/d/', undefined, '/s/tok'],
        ['/r/o/d/views/v_1', undefined, '/s/tok/views/v_1'],
        ['https://hub.example/r/o/d/view/a%2Fb/map?x=1#h', undefined, '/s/tok/view/a%2Fb/map?x=1#h'],
        ['/r/o/d/files/a', { select: 'b&c.jpg' }, '/s/tok/files/a?select=b%26c.jpg'],
        ['/r/o/d?x=1#h', { select: 'b.jpg' }, '/s/tok?x=1&select=b.jpg#h'],
        ['/r/o/d', { baseUrl: 'https://hub.example' }, 'https://hub.example/s/tok'],
        // Not an address of a dataset page: the dataset
        ['/admin/users', undefined, '/s/tok']
    ])('of %s with %o is %s', (address, options, expected) => {
        expect(shareLinkPath('tok', address, options)).toBe(expected);
    });
});
