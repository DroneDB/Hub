/**
 * The breakdown of a folder by the types of its files: bars of size, a donut of count, one colour per type in both.
 * The expected texts are written out, not computed by the code under test.
 */
import { describe, it, expect } from 'vitest';
import ddb from 'ddb';
import { folderBreakdown, breakdownKeyOf, TYPE_COLOURS, OTHER_COLOUR } from './folderBreakdown';

const T = ddb.entry.type;
const MB = 1048576;
const item = (path, type, size = 0) => ({ path: `ddb://h/o/d/${path}`, label: path, entry: { path, type, size } });
const [BLUE, AQUA, YELLOW, MAGENTA, GREEN] = TYPE_COLOURS.light;

describe('folderBreakdown', () => {
    it('has bars of size, largest first, and a donut of count, most first, a type in one colour in both; folders are left out', () => {
        const b = folderBreakdown([
            item('odm_dem', T.DIRECTORY), item('a.tif', T.GEORASTER, 100 * MB), item('b.tif', T.GEORASTER, 100 * MB),
            item('c.laz', T.POINTCLOUD, 300 * MB), item('d.jpg', T.GEOIMAGE, MB), item('e.jpg', T.GEOIMAGE, MB), item('f.jpg', T.GEOIMAGE, MB)
        ]);
        expect(b.bars.map(({ label, count, sizeText, colour, width, title }) => ({ label, count, sizeText, colour, width, title }))).toEqual([
            { label: 'Point Cloud', count: 1, sizeText: '300 MB', colour: YELLOW, width: '100%', title: 'Point Cloud: 1 file, 300 MB. Click to select them' },
            { label: 'GeoRaster', count: 2, sizeText: '200 MB', colour: AQUA, width: `${(200 / 300) * 100}%`, title: 'GeoRaster: 2 files, 200 MB. Click to select them' },
            { label: 'GeoImage', count: 3, sizeText: '3 MB', colour: BLUE, width: '1%', title: 'GeoImage: 3 files, 3 MB. Click to select them' }
        ]);
        expect(b.donut.middle).toEqual({ number: '6', word: 'files' });
        expect(b.donut.counts).toEqual([
            { key: String(T.GEOIMAGE), label: 'GeoImage', count: 3, share: '50%', colour: BLUE },
            { key: String(T.GEORASTER), label: 'GeoRaster', count: 2, share: '33%', colour: AQUA },
            { key: String(T.POINTCLOUD), label: 'Point Cloud', count: 1, share: '17%', colour: YELLOW }
        ]);
    });

    it('folds the types after the fifth into Other in the donut, keeps a bar for each, grey', () => {
        const types = [T.GEOIMAGE, T.IMAGE, T.GEORASTER, T.POINTCLOUD, T.MODEL, T.VECTOR, T.MARKDOWN];
        // GeoImage has 7 files, Image 6, ... Markdown 1
        const items = types.flatMap((type, i) => Array.from({ length: types.length - i }, (_, n) => item(`${i}-${n}`, type, MB)));
        const b = folderBreakdown(items);
        expect(b.donut.counts.map(c => [c.label, c.count, c.colour])).toEqual([
            ['GeoImage', 7, BLUE], ['Image', 6, AQUA], ['GeoRaster', 5, YELLOW], ['Point Cloud', 4, MAGENTA], ['3D Model', 3, GREEN],
            ['Other', 3, OTHER_COLOUR]
        ]);
        expect(b.bars).toHaveLength(7);
        expect(b.bars.filter(bar => bar.colour === OTHER_COLOUR).map(bar => bar.label)).toEqual(['Vector', 'Markdown']);
    });

    it('tells the files of no known type apart by their extension, in any case; one without an extension is File', () => {
        const b = folderBreakdown([
            item('a.zip', T.GENERIC, 3 * MB), item('B.ZIP', T.GENERIC, MB), item('notes.txt', T.GENERIC, 10), item('LICENSE', T.GENERIC, 5),
            item('cloud.laz', T.POINTCLOUD, 2 * MB)
        ]);
        expect(b.bars.map(bar => [bar.key, bar.label, bar.count])).toEqual([
            ['.zip', '.zip', 2], [String(T.POINTCLOUD), 'Point Cloud', 1], ['.txt', '.txt', 1], [String(T.GENERIC), 'File', 1]
        ]);
        expect(breakdownKeyOf({ path: 'x/B.ZIP', type: T.GENERIC })).toBe('.zip');
        // a known type keeps its name whatever its extension
        expect(breakdownKeyOf({ path: 'x/ortho.tif', type: T.GEORASTER })).toBe(String(T.GEORASTER));
    });

    it('takes the hues of the dark scheme there, and is null for a folder without files', () => {
        expect(folderBreakdown([item('a.jpg', T.IMAGE, 5)], 'dark').donut.counts[0].colour).toBe(TYPE_COLOURS.dark[0]);
        expect(folderBreakdown([item('sub', T.DIRECTORY)])).toBeNull();
        expect(folderBreakdown([])).toBeNull();
    });
});
