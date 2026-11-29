/**
 * The address of the dataset page: every folder name builds an address that the router reads back as the same folder,
 * the readers accept the other forms of an address, and the return locations of the viewer pages.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRouter, createMemoryHistory } from 'vue-router';
import { setActivePinia, createPinia } from 'pinia';
import { b64encode } from '@/libs/base64';
import { createAppRouter } from '@/router';
import { currentPath } from '@/libs/routeQuery';
import {
    normalizeFolder, isValidFolder, datasetUrl, datasetLocation, isDatasetPage, sameDatasetPage, folderOfRoute,
    filePathOfRoute, returnFolderOf, datasetReturnLocation, returnLocationOf, returnFolderQuery, takeReturnFolderFromAddress,
    REVEAL_STATE, RETURN_FOLDER_STATE
} from './datasetLinks';

const dataset = { org: 'odm', ds: 'wietrznia' };
const root = '/r/odm/wietrznia';

/** The table of folder names and their canonical address, after `/r/odm/wietrznia` */
const ROWS = [
    ['', ''],
    ['images', '/files/images'],
    ['images/2024 flight', '/files/images/2024%20flight'],
    ['reports/2024.05', '/files/reports/2024.05'],
    ['files', '/files/files'],
    ['views/north', '/files/views/north'],
    ['view/x/map', '/files/view/x/map'],
    ['reports', '/files/reports'],
    ['a#b/c?d', '/files/a%23b/c%3Fd'],
    ['100%', '/files/100%25'],
    ['già/фото', '/files/gi%C3%A0/%D1%84%D0%BE%D1%82%D0%BE'],
    ['a+b', '/files/a%2Bb'],
    ['r/aa/bb', '/files/r/aa/bb'],
    ['~tilde_-.x', '/files/~tilde_-.x']
];

beforeEach(() => {
    setActivePinia(createPinia());
    globalThis.HubOptions = {};
    window.history.replaceState(null, '', '/');
});
afterEach(() => window.history.replaceState(null, '', '/'));

/** The route of an address, as the app's router reads it (no navigation: the route chunks stay unloaded) */
const reader = createAppRouter();
const read = path => reader.resolve(path);

describe('normalizeFolder and isValidFolder', () => {
    it('drops the slashes at the ends and the empty segments', () => {
        expect(normalizeFolder('/a//b/')).toBe('a/b');
        expect(normalizeFolder('///')).toBe('');
        expect(normalizeFolder('')).toBe('');
        expect(normalizeFolder(null)).toBe('');
        expect(normalizeFolder(undefined)).toBe('');
        expect(normalizeFolder('a b/ c ')).toBe('a b/ c ');
    });

    it('refuses a path with a segment that goes up the tree or stays', () => {
        expect(isValidFolder('a/b')).toBe(true);
        expect(isValidFolder('')).toBe(true);
        expect(isValidFolder('..')).toBe(false);
        expect(isValidFolder('a/../b')).toBe(false);
        expect(isValidFolder('./a')).toBe(false);
        expect(isValidFolder('a/.')).toBe(false);
        expect(isValidFolder('a/..b/c..')).toBe(true);
        expect(isValidFolder('a/.../b')).toBe(true);
    });
});

describe('datasetUrl', () => {
    it.each(ROWS)('builds the address of the folder "%s"', (folder, tail) => {
        expect(datasetUrl(dataset, { folder })).toBe(`${root}${tail}`);
    });

    it('is the root address with no folder, and with a folder of slashes only', () => {
        expect(datasetUrl(dataset)).toBe(root);
        expect(datasetUrl(dataset, { folder: '/' })).toBe(root);
    });

    it('normalizes the folder before it builds', () => {
        expect(datasetUrl(dataset, { folder: '/images//2024/' })).toBe(`${root}/files/images/2024`);
    });

    it('puts the origin in front, and encodes the organization and the dataset', () => {
        expect(datasetUrl({ org: 'a b', ds: 'c/d' }, { baseUrl: 'https://hub.example.org', folder: 'x' }))
            .toBe('https://hub.example.org/r/a%20b/c%2Fd/files/x');
    });

    it('builds the root address for a folder that goes up the tree', () => {
        expect(datasetUrl(dataset, { folder: '../secret' })).toBe(root);
        expect(datasetUrl(dataset, { folder: 'a/./b' })).toBe(root);
    });
});

describe('the address read back by the router', () => {
    it.each(ROWS)('gives the folder "%s" back from its canonical address', (folder, tail) => {
        const route = read(`${root}${tail}`);
        expect(route.name).toBe(folder ? 'DatasetFolder' : 'ViewDataset');
        expect(route.params.org).toBe('odm');
        expect(route.params.ds).toBe('wietrznia');
        expect(folderOfRoute(route)).toBe(folder);
        expect(route.path).toBe(datasetUrl(dataset, { folder: folderOfRoute(route) }));
    });

    it.each(ROWS)('gives the location of the folder "%s" the canonical path', (folder, tail) => {
        const route = read(/** @type {any} */ (datasetLocation(dataset, { folder })));
        expect(route.path).toBe(`${root}${tail}`);
        expect(route.fullPath).toBe(`${root}${tail}`);
        expect(folderOfRoute(route)).toBe(folder);
    });

    it('reads a plus and its encoded form as the same folder', () => {
        expect(folderOfRoute(read(`${root}/files/a+b`))).toBe('a+b');
        expect(folderOfRoute(read(`${root}/files/a%2Bb`))).toBe('a+b');
    });

    it('reads a folder with a space, a literal one or an encoded one', () => {
        expect(folderOfRoute(read(`${root}/files/2024 flight`))).toBe('2024 flight');
        expect(folderOfRoute(read(`${root}/files/2024%20flight`))).toBe('2024 flight');
    });

    it('keeps the letter case', () => {
        expect(folderOfRoute(read(`${root}/files/Images/DJI`))).toBe('Images/DJI');
    });

    it('reads the root from /files alone, and from /files/', () => {
        expect(folderOfRoute(read(`${root}/files`))).toBe('');
        expect(folderOfRoute(read(`${root}/files/`))).toBe('');
        expect(read(`${root}/files`).name).toBe('DatasetFolder');
    });

    it('reads a trailing slash and empty segments as the same folder', () => {
        expect(read(`${root}/files//images`).name).toBe('DatasetFolder');
        expect(folderOfRoute(read(`${root}/files//images`))).toBe('images');
        expect(folderOfRoute(read(`${root}/files/images/`))).toBe('images');
        expect(folderOfRoute(read(`${root}/files/a///b//`))).toBe('a/b');
    });

    it('keeps the query and the hash apart from the folder', () => {
        const route = read(`${root}/files/images?tab=tasks#path=a%2Fb`);
        expect(folderOfRoute(route)).toBe('images');
        expect(route.query).toEqual({ tab: 'tasks' });
        expect(route.hash).toBe('#path=a/b');
    });

    it('reads an address with dot segments as a folder that is not valid', () => {
        const route = read(`${root}/files/%2E%2E/x`);
        expect(route.name).toBe('DatasetFolder');
        expect(isValidFolder(folderOfRoute(route))).toBe(false);
        expect(isValidFolder(folderOfRoute(read(`${root}/files/a/%2e/b`)))).toBe(false);
    });

    it('reads an address that is cut in a percent sign as the folder as typed', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => { });
        expect(folderOfRoute(read(`${root}/files/100%`))).toBe('100%');
        warn.mockRestore();
    });

    it('is the root, with no folder, for the root route and for any other page', () => {
        expect(folderOfRoute(read(root))).toBe('');
        expect(folderOfRoute(read('/r/odm'))).toBe('');
        expect(folderOfRoute(null)).toBe('');
    });

    it('opens a folder whose name is that of a route of the dataset', () => {
        for (const name of ['reports', 'views', 'view', 'files']) {
            const route = read(`${root}/files/${name}/x`);
            expect(route.name).toBe('DatasetFolder');
            expect(folderOfRoute(route)).toBe(`${name}/x`);
        }
    });

    it('keeps the routes of the dataset that are not folders', () => {
        expect(read(`${root}/reports/r_1`).name).toBe('Report');
        expect(read(`${root}/views/v_1`).name).toBe('SavedView');
        expect(read(`${root}/view/${encodeURIComponent(b64encode('a.tif'))}/map`).name).toBe('MapViewer');
    });

    it('does not let a navigation between two spellings of a folder replace the address by itself', async () => {
        // The router takes two spellings with the same parameters for one location: a navigation to the second is
        // a duplicate and leaves the first on the address. Whatever makes an address canonical must not wait for a
        // navigation to do it.
        const stub = { template: '<div />' };
        const router = createRouter({
            history: createMemoryHistory(),
            routes: reader.getRoutes().filter(isDatasetPage).map(({ path, name }) => ({ path, name, component: stub }))
        });
        await router.push(`${root}/files/a+b`);
        const failure = await router.replace(`${root}/files/a%2Bb`);
        expect(failure).toBeTruthy();
        expect(router.currentRoute.value.path).toBe(`${root}/files/a+b`);
    });
});

describe('isDatasetPage and sameDatasetPage', () => {
    const at = path => read(path);

    it('knows the root and the folders of a dataset from the other pages', () => {
        expect(isDatasetPage(at(root))).toBe(true);
        expect(isDatasetPage(at(`${root}/files/a`))).toBe(true);
        expect(isDatasetPage(at(`${root}/reports/r_1`))).toBe(false);
        expect(isDatasetPage(at('/r/odm'))).toBe(false);
        expect(isDatasetPage(null)).toBe(false);
    });

    it('holds for two addresses of the same dataset, whatever their folders', () => {
        expect(sameDatasetPage(at(root), at(`${root}/files/a`))).toBe(true);
        expect(sameDatasetPage(at(`${root}/files/a`), at(`${root}/files/b/c`))).toBe(true);
        expect(sameDatasetPage(at(`${root}/files/a?tab=x`), at(`${root}/files/a`))).toBe(true);
    });

    it('does not hold for another dataset, or for a page that is not the dataset page', () => {
        expect(sameDatasetPage(at('/r/odm/other'), at(root))).toBe(false);
        expect(sameDatasetPage(at('/r/acme/wietrznia/files/a'), at(`${root}/files/a`))).toBe(false);
        expect(sameDatasetPage(at(`${root}/reports/r_1`), at(root))).toBe(false);
        expect(sameDatasetPage(at(root), at(`${root}/views/v_1`))).toBe(false);
        expect(sameDatasetPage(at(root), null)).toBe(false);
    });
});

describe('datasetLocation', () => {
    it('is a path, never a route name with parameters', () => {
        expect(datasetLocation(dataset)).toEqual({ path: root });
        expect(datasetLocation(dataset, { folder: 'images' })).toEqual({ path: `${root}/files/images` });
    });

    it('carries the file to reveal in the state of the location, not in the address', () => {
        const location = datasetLocation(dataset, { folder: 'images', reveal: 'images/DJI_0001.JPG' });
        expect(location).toEqual({ path: `${root}/files/images`, state: { reveal: 'images/DJI_0001.JPG' } });
        expect(location.path).not.toContain('DJI');
    });

    it('keeps the state keys apart from those of the router and of the map', () => {
        for (const key of [REVEAL_STATE, RETURN_FOLDER_STATE]) {
            expect(['current', 'back', 'forward', 'position', 'replaced', 'scroll', 'mapView']).not.toContain(key);
        }
    });
});

describe('filePathOfRoute', () => {
    const viewer = path => read(`${root}/view/${encodeURIComponent(b64encode(path))}/map`);

    it('decodes the path of the file the address names', () => {
        expect(filePathOfRoute(viewer('survey/2024/images/DJI_0001.JPG'))).toBe('survey/2024/images/DJI_0001.JPG');
        expect(filePathOfRoute(viewer('già/фото.tif'))).toBe('già/фото.tif');
        expect(filePathOfRoute(viewer('a+b/c=d.tif'))).toBe('a+b/c=d.tif');
    });

    it('is empty for an address that names no file or cannot be decoded', () => {
        expect(filePathOfRoute(read(`${root}/views/v_1`))).toBe('');
        expect(filePathOfRoute(read(`${root}/view/not%20base64!/map`))).toBe('');
        expect(filePathOfRoute(null)).toBe('');
    });
});

describe('returnFolderOf', () => {
    afterEach(() => window.history.replaceState(null, '', '/'));
    const viewer = path => read(`${root}/view/${encodeURIComponent(b64encode(path))}/map`);

    it('is the folder on show of a dataset page', () => {
        expect(returnFolderOf(read(`${root}/files/survey/2024`))).toBe('survey/2024');
        expect(returnFolderOf(read(root))).toBe('');
    });

    it('is the root for a folder that is not valid', () => {
        expect(returnFolderOf(read(`${root}/files/%2E%2E/x`))).toBe('');
    });

    it('is the folder of the file of a file viewer', () => {
        expect(returnFolderOf(viewer('survey/2024/images/DJI_0001.JPG'))).toBe('survey/2024/images');
        expect(returnFolderOf(viewer('ortho.tif'))).toBe('');
        expect(returnFolderOf(read(`${root}/view/not%20base64!/map`))).toBe('');
    });

    it('is the folder the page kept for a report page and a saved view, else the root', () => {
        expect(returnFolderOf(read(`${root}/reports/r_1`))).toBe('');
        window.history.replaceState({ [RETURN_FOLDER_STATE]: 'images/2024' }, '');
        expect(returnFolderOf(read(`${root}/reports/r_1`))).toBe('images/2024');
        expect(returnFolderOf(read(`${root}/views/v_1`))).toBe('images/2024');
    });

    it('ignores a kept folder that is not valid', () => {
        window.history.replaceState({ [RETURN_FOLDER_STATE]: '../x' }, '');
        expect(returnFolderOf(read(`${root}/reports/r_1`))).toBe('');
        window.history.replaceState({ [RETURN_FOLDER_STATE]: 42 }, '');
        expect(returnFolderOf(read(`${root}/reports/r_1`))).toBe('');
    });
});

describe('datasetReturnLocation', () => {
    const route = read(`${root}/view/${encodeURIComponent(b64encode('x.tif'))}/map`);

    it('goes back to the folder of the file, which is selected', () => {
        expect(datasetReturnLocation(route, 'survey/2024/images/DJI_0001.JPG', '')).toEqual({
            path: `${root}/files/survey/2024/images`, state: { reveal: 'survey/2024/images/DJI_0001.JPG' }
        });
    });

    it('goes back to the root for a file at the root, which is selected', () => {
        expect(datasetReturnLocation(route, 'ortho.tif', 'images')).toEqual({ path: root, state: { reveal: 'ortho.tif' } });
    });

    it('builds the address of a folder whose name needs encoding', () => {
        expect(datasetReturnLocation(route, 'a#b/c?d/x.tif', '')).toEqual({
            path: `${root}/files/a%23b/c%3Fd`, state: { reveal: 'a#b/c?d/x.tif' }
        });
    });

    it('goes back to the root when the address names no file that can be read', () => {
        expect(datasetReturnLocation(route, '', '')).toEqual({ path: root });
        expect(datasetReturnLocation(route, undefined, undefined)).toEqual({ path: root });
    });

    it('goes back to the return folder of a page that names no file', () => {
        expect(datasetReturnLocation(route, '', 'images/2024')).toEqual({ path: `${root}/files/images/2024` });
    });

    it('goes back to the root when the return folder is not valid', () => {
        expect(datasetReturnLocation(route, '', '../x')).toEqual({ path: root });
        expect(datasetReturnLocation(route, '', 'a/./b')).toEqual({ path: root });
    });

    it('does not trust a file that goes up the tree', () => {
        expect(datasetReturnLocation(route, '../x/a.tif', 'images')).toEqual({ path: `${root}/files/images` });
    });

    it('takes the dataset from the parameters of the route, and is null without one', () => {
        expect(datasetReturnLocation(read('/r/acme/site/views/v_1'), '', '')).toEqual({ path: '/r/acme/site' });
        expect(datasetReturnLocation(read('/login'), '', '')).toBeNull();
    });
});

describe('returnLocationOf', () => {
    it('is the return location of the page: the folder of a file viewer with the file, the kept folder of a report page', () => {
        const file = read(`${root}/view/${encodeURIComponent(b64encode('survey/a.tif'))}/map`);
        expect(returnLocationOf(file)).toEqual({ path: `${root}/files/survey`, state: { reveal: 'survey/a.tif' } });
        window.history.replaceState({ [RETURN_FOLDER_STATE]: 'images' }, '');
        expect(returnLocationOf(read(`${root}/reports/r_1`))).toEqual({ path: `${root}/files/images` });
    });

    it('goes to the root for a file address that cannot be read, whatever the history state says', () => {
        window.history.replaceState({ [RETURN_FOLDER_STATE]: 'images' }, '');
        expect(returnLocationOf(read(`${root}/view/%25%25%25/map`))).toEqual({ path: root });
    });

    it('is null for a route that names no dataset', () => {
        expect(returnLocationOf(read('/login'))).toBeNull();
        expect(returnLocationOf(undefined)).toBeNull();
    });
});

describe('returnFolderQuery', () => {
    it('has the folder, encoded, when it is a folder', () => {
        expect(returnFolderQuery('images')).toEqual(['from=images']);
        expect(returnFolderQuery('/a b/c#d/')).toEqual(['from=a%20b%2Fc%23d']);
    });

    it('has nothing for the root, for nothing or for a folder that is not valid', () => {
        expect(returnFolderQuery('')).toEqual([]);
        expect(returnFolderQuery(undefined)).toEqual([]);
        expect(returnFolderQuery('../x')).toEqual([]);
    });
});

describe('takeReturnFolderFromAddress', () => {
    beforeEach(() => window.history.replaceState(null, '', '/'));

    it('takes the folder out of the address, with no history entry, and keeps it in the state of the entry', () => {
        window.history.replaceState(null, '', `${root}/reports/r_1?from=images%2F2024&x=1#item-a`);
        const before = window.history.length;
        expect(takeReturnFolderFromAddress(read(currentPath()))).toBe('images/2024');
        expect(currentPath()).toBe(`${root}/reports/r_1?x=1#item-a`);
        expect(window.history.length).toBe(before);
        expect(window.history.state[RETURN_FOLDER_STATE]).toBe('images/2024');
        expect(returnFolderOf(read(`${root}/reports/r_1`))).toBe('images/2024');
    });

    it('takes a folder that is not valid out of the address and keeps none', () => {
        window.history.replaceState(null, '', `${root}/views/v_1?from=..%2Fx`);
        expect(takeReturnFolderFromAddress(read(currentPath()))).toBe('');
        expect(currentPath()).toBe(`${root}/views/v_1`);
        expect(window.history.state?.[RETURN_FOLDER_STATE]).toBeUndefined();
    });

    it('leaves what the entry kept when the address has no folder (a reload, a step back)', () => {
        window.history.replaceState({ [RETURN_FOLDER_STATE]: 'images' }, '', `${root}/reports/r_1`);
        expect(takeReturnFolderFromAddress(read(currentPath()))).toBeNull();
        expect(window.history.state[RETURN_FOLDER_STATE]).toBe('images');
    });

    it('takes the first of a key that is repeated', () => {
        window.history.replaceState(null, '', `${root}/views/v_1?from=a&from=b`);
        expect(takeReturnFolderFromAddress(read(currentPath()))).toBe('a');
        expect(currentPath()).toBe(`${root}/views/v_1`);
    });
});
