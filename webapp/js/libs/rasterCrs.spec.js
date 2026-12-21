/**
 * Set Coordinate System for rasters: which entries the tool takes, which entry has no place on the map, and the words
 * for a coordinate system and for the evidence of a suggestion.
 */
import { describe, it, expect, vi } from 'vitest';
import ddb from 'ddb';
import { isEligibleRaster, isAffectedEntry, crsLabel, indexedCrsLabel, evidenceText, groupSuggestions, centerText } from './rasterCrs';

vi.mock('@/libs/tasks/taskTools', () => ({ taskToolOffered: () => true }));

const T = ddb.entry.type;
const LOCAL = 'LOCAL_CS["Arbitrary",UNIT["metre",1]]';
const LOCAL_2 = 'ENGCRS["Arbitrary",EDATUM["Unknown"],CS[Cartesian,2],AXIS["x",east],AXIS["y",north],UNIT["metre",1]]';
const COMPOUND_LOCAL = 'COMPD_CS["x",LOCAL_CS["Arbitrary",UNIT["metre",1]],VERT_CS["h",VERT_DATUM["d",2005],UNIT["metre",1]]]';
const COMPOUND_PROJECTED = 'COMPD_CS["x",PROJCS["NZGD2000 / New Zealand Transverse Mercator 2000",GEOGCS["NZGD2000",DATUM["d",SPHEROID["GRS 1980",6378137,298.257222101]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],UNIT["metre",1]],VERT_CS["h",VERT_DATUM["d",2005],UNIT["metre",1]]]';

describe('isEligibleRaster', () => {
    it.each([
        ['a TIFF image', { type: T.IMAGE, path: 'a.tif' }, true],
        ['a georaster in capitals', { type: T.GEORASTER, path: 'dir/A.TIFF' }, true],
        ['a panorama', { type: T.PANORAMA, path: 'p.tif' }, true],
        ['a COG', { type: T.GEORASTER, path: 'c.cog' }, true],
        ['a JPEG 2000', { type: T.GEORASTER, path: 'a.jp2' }, false],
        ['a photo with a position', { type: T.GEOIMAGE, path: 'a.tif' }, false],
        ['a JPEG', { type: T.IMAGE, path: 'a.jpg' }, false],
        ['a TIFF named as a folder', { type: T.DIRECTORY, path: 'a.tif' }, false],
        ['nothing', null, false]
    ])('%s: %s', (_, entry, expected) => {
        expect(isEligibleRaster(entry)).toBe(expected);
    });
});

describe('isAffectedEntry', () => {
    const georaster = projection => ({ type: T.GEORASTER, path: 'a.tif', properties: projection === undefined ? {} : { projection } });

    it.each([
        ['no projection', undefined, true],
        ['an empty one', '', true],
        ['one of blanks', '   ', true],
        ['a local one', LOCAL, true],
        ['a local one in WKT 2', LOCAL_2, true],
        ['a compound one with a local horizontal part', COMPOUND_LOCAL, true],
        ['an EPSG code', 'EPSG:2193', false],
        ['a compound one with a projected horizontal part', COMPOUND_PROJECTED, false]
    ])('a georaster with %s: %s', (_, projection, expected) => {
        expect(isAffectedEntry(georaster(projection))).toBe(expected);
    });

    it('is false for an entry that is not a georaster, and for a projection that is no text', () => {
        expect(isAffectedEntry({ type: T.IMAGE, path: 'a.tif', properties: {} })).toBe(false);
        expect(isAffectedEntry(null)).toBe(false);
        expect(isAffectedEntry({ type: T.GEORASTER, path: 'a.tif', properties: { projection: 5 } })).toBe(true);
    });
});

describe('the words for a coordinate system', () => {
    it.each([
        [{ kind: 'none', name: null, epsg: null }, 'None'],
        [{ kind: 'local', name: null, epsg: null }, 'Local'],
        [{ kind: 'local', name: 'Site grid', epsg: null }, 'Local (Site grid)'],
        [{ kind: 'projected', name: 'NZGD2000 / New Zealand Transverse Mercator 2000', epsg: 2193 }, 'EPSG:2193 NZGD2000 / New Zealand Transverse Mercator 2000'],
        [{ kind: 'geographic', name: null, epsg: 4326 }, 'EPSG:4326'],
        [{ kind: 'projected', name: 'Custom', epsg: null }, 'Custom'],
        [null, 'None']
    ])('of %j is %s', (crs, words) => {
        expect(crsLabel(crs)).toBe(words);
    });

    it('of an entry before the Registry is asked comes from its indexed projection', () => {
        expect(indexedCrsLabel({ type: T.GEORASTER, properties: {} })).toBe('None');
        expect(indexedCrsLabel({ type: T.GEORASTER, properties: { projection: LOCAL } })).toBe('Local');
        expect(indexedCrsLabel({ type: T.GEORASTER, properties: { projection: 'EPSG:2193' } })).toBe('EPSG:2193');
        expect(indexedCrsLabel({ type: T.GEORASTER, properties: { projection: 'PROJCS["NZGD2000 / NZTM 2000",GEOGCS["NZGD2000"],UNIT["metre",1],AUTHORITY["EPSG","2193"]]' } }))
            .toBe('EPSG:2193 NZGD2000 / NZTM 2000');
    });

    it('of a center is latitude then longitude', () => {
        expect(centerText([175.14831, -40.76629])).toBe('-40.76629, 175.14831');
        expect(centerText(null)).toBe('');
    });
});

describe('the words for the evidence of a suggestion', () => {
    it.each([
        [{ source: 'file-trace', text: 'NZGD2000 / New Zealand Transverse Mercator 2000' }, 'The name "NZGD2000 / New Zealand Transverse Mercator 2000" is still in the file'],
        [{ source: 'companion', path: 'maps/north.prj' }, 'The file north.prj next to it gives it'],
        [{ source: 'dataset', files: 150, nearestKm: 0.39, nearestPath: 'Kapiti/example.tif' }, 'Used by 150 rasters in this dataset, the nearest 0.39 km away'],
        [{ source: 'dataset', files: 1, nearestKm: 12 }, 'Used by 1 raster in this dataset, the nearest 12 km away'],
        [{ source: 'dataset', files: 2, nearestKm: 0.4 }, 'Used by 2 rasters in this dataset, the nearest 0.4 km away'],
        [{ source: 'other' }, '']
    ])('%j', (evidence, words) => {
        expect(evidenceText(evidence)).toBe(words);
    });
});

describe('groupSuggestions', () => {
    const suggestion = (crs, epsg, evidence) => ({ crs, name: `CRS ${epsg}`, epsg, evidence });

    it('makes one suggestion of the same coordinate system for several files, with each evidence once, the most files first', () => {
        const groups = groupSuggestions([
            { path: 'a.tif', suggestions: [suggestion('EPSG:2113', 2113, [{ source: 'file-trace', text: 'x' }])] },
            { path: 'b.tif', suggestions: [suggestion('EPSG:2193', 2193, [{ source: 'file-trace', text: 'x' }])] },
            { path: 'c.tif', suggestions: [suggestion('EPSG:2193', 2193, [{ source: 'file-trace', text: 'x' }, { source: 'dataset', files: 3, nearestKm: 1 }])] },
            { path: 'd.tif', suggestions: [] }
        ]);
        expect(groups.map(g => [g.crs, g.paths])).toEqual([['EPSG:2193', ['b.tif', 'c.tif']], ['EPSG:2113', ['a.tif']]]);
        expect(groups[0].evidence).toEqual(['The name "x" is still in the file', 'Used by 3 rasters in this dataset, the nearest 1 km away']);
        expect(groups[0].label).toBe('EPSG:2193 CRS 2193');
        expect(groupSuggestions([])).toEqual([]);
    });
});
