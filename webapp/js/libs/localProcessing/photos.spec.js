/**
 * The photos of a selection: what the search finds in its folders and the files selected alone, without what the preview
 * of the Registry leaves out and without those with no hash, each once, and the ground control files among them.
 */
import { describe, it, expect, vi } from 'vitest';
import ddb from 'ddb';
import { collectPhotos, commonFolder, mayHoldPhotos } from './photos';

const T = ddb.entry.type;
const file = (path, type = T.GEOIMAGE, more = {}) => ({
    path, type, hash: `h-${path}`, size: 10, properties: { width: 40, height: 30 }, ...more
});
const item = entry => ({ entry, path: `ddb://host/acme/quarry/${entry.path}` });
const folder = path => item({ path, type: T.DIRECTORY });

const DATASET = [
    file('flight/b.jpg'), file('flight/a.jpg', T.IMAGE), file('flight/pano.jpg', T.PANORAMA), file('flight/ortho.tif', T.GEORASTER),
    file('flight/sub/c.jpg'), file('flight/odm_texturing/texture.png', T.IMAGE), file('flight/websfm_model/model.jpg', T.IMAGE),
    file('flight/gcp_list.txt', T.GENERIC), file('flight/odm_georeferencing/gcp_list.txt', T.GENERIC), file('flight/not-a-photo.jpg'),
    file('other/d.jpg'), file('other/GCP_list.txt', T.GENERIC), file('other/no-hash.jpg', T.GEOIMAGE, { hash: undefined })
];
const EXCLUDE = ['flight/odm_texturing', 'flight/websfm_model', 'flight/odm_georeferencing', 'flight/not-a-photo.jpg'];

function datasetOf() {
    return {
        search: vi.fn(async (query, { path, type }) => DATASET.filter(e => (!path || e.path.startsWith(`${path}/`))
            && (type === undefined || e.type === type)
            && (query === '*' || ddb.pathutils.basename(e.path).toLowerCase() === query))),
        previewPhotogrammetry: vi.fn(async () => ({ exclude: EXCLUDE, items: [], totals: { images: 1 } }))
    };
}

describe('the photos of a selection', () => {
    it('are the images of the folders and the selected files, each once, without what the preview leaves out', async () => {
        const dataset = datasetOf();
        const { photos, gcpFiles } = await collectPhotos(dataset, [folder('flight'), item(file('flight/b.jpg')), item(file('other/d.jpg')),
            item(file('other/pano.jpg', T.PANORAMA))]);

        expect(photos.map(p => p.path)).toEqual(['flight/a.jpg', 'flight/b.jpg', 'flight/sub/c.jpg', 'other/d.jpg']);
        expect(photos[0]).toEqual({ path: 'flight/a.jpg', hash: 'h-flight/a.jpg', size: 10, width: 40, height: 30 });
        expect(gcpFiles).toEqual(['flight/gcp_list.txt']);
        // One type for each request, and the preview gets the selection with nothing left out
        expect(dataset.search.mock.calls.filter(([q]) => q === '*').map(([, o]) => [o.path, o.type])).toEqual([['flight', T.GEOIMAGE], ['flight', T.IMAGE]]);
        expect(dataset.previewPhotogrammetry.mock.calls[0][0]).toEqual({ paths: ['flight', 'other/d.jpg', 'other/pano.jpg'] });
    });

    it('come from the whole dataset for its root, with the ground control files of each folder', async () => {
        const dataset = datasetOf();
        const root = item({ path: '', type: T.DRONEDB });
        const { photos, gcpFiles, withoutHash } = await collectPhotos(dataset, [root, folder('flight')]);

        expect(photos.map(p => p.path)).toEqual(['flight/a.jpg', 'flight/b.jpg', 'flight/sub/c.jpg', 'other/d.jpg']);
        expect(gcpFiles).toEqual(['flight/gcp_list.txt', 'other/GCP_list.txt']);
        expect(withoutHash).toBe(1);
        expect(dataset.search.mock.calls.every(([, o]) => o.path === undefined)).toBe(true);
    });

    it('without a hash are counted once, and not when the preview leaves them out', async () => {
        const bare = (path, type) => item(file(path, type, { hash: undefined }));
        const { photos, withoutHash } = await collectPhotos(datasetOf(), [folder('other'), bare('other/no-hash.jpg'), bare('x.jpg'),
            bare('flight/not-a-photo.jpg'), bare('ortho.tif', T.GEORASTER)]);

        expect(photos.map(p => p.path)).toEqual(['other/d.jpg']);
        expect(withoutHash).toBe(2);
    });

    it('take a ground control file selected alone, and no photo of a nested dataset', async () => {
        const dataset = datasetOf();
        const nested = item({ path: 'site', type: T.DRONEDB });
        const { photos, gcpFiles } = await collectPhotos(dataset, [nested, item(file('flight/gcp_list.txt', T.GENERIC))]);

        expect(photos).toEqual([]);
        expect(gcpFiles).toEqual(['flight/gcp_list.txt']);
        expect(dataset.search).not.toHaveBeenCalled();
    });

    it.each([
        [[folder('a')], true],
        [[item(file('a.jpg', T.IMAGE))], true],
        [[item(file('a.jpg', T.PANORAMA)), item(file('b.tif', T.GEORASTER))], false],
        [[item({ path: 'site', type: T.DRONEDB })], false],
        [[], false]
    ])('may be in the selection %#: %s', (selection, expected) => {
        expect(mayHoldPhotos(selection)).toBe(expected);
    });

    it.each([
        [['flight/a.jpg', 'flight/sub/c.jpg'], 'flight'],
        [['flight/a.jpg', 'other/d.jpg'], ''],
        [['a.jpg'], ''],
        [['x/y/a.jpg', 'x/y/b.jpg'], 'x/y'],
        [['x/ya/a.jpg', 'x/y/b.jpg'], 'x']
    ])('have the deepest common folder of %j: "%s"', (paths, expected) => {
        expect(commonFolder(paths)).toBe(expected);
    });
});
