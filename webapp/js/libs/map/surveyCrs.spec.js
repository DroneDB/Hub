/**
 * The survey CRS: the CRS of a reference raster when the browser converts it exactly, else the UTM zone of the location.
 * Expected E and N are literals from GDAL 3.12 (`echo "lon lat" | gdaltransform -s_srs "+proj=longlat +datum=WGS84"
 * -t_srs EPSG:32632 -output_xy`), not computed by the code; the definitions are the output of `gdalsrsinfo -o wkt1`
 * and `-o wkt2`.
 */
import { describe, it, expect } from 'vitest';
import { surveyCrsOf, utmCrsOf, notUsedText, crsFileLabel } from './surveyCrs';
import { LINEAR_UNITS } from './crsProjection';
import { WGS84_WKT, EASE_GRID_WKT, US_FOOT_WKT, COMPOUND_WKT, CUSTOM_TM_WKT } from './crs.fixtures';
import * as gdal from './surveyCrs.fixtures';

// Milan, Paris, Minneapolis
const MILAN = [9.19, 45.46];
const PARIS = [2.35, 48.85];
const MINNEAPOLIS = [-93.27, 44.98];
// Raleigh, Florida
const RALEIGH = [-78.64, 35.78];
const FLORIDA = [-81.5, 30];

describe('surveyCrsOf with a usable raster CRS', () => {
    it.each([
        ['EPSG:32632 (WKT 1)', gdal.EPSG_32632_WKT, MILAN, 'WGS 84 / UTM zone 32N', 32632, [514854.598853279, 5034070.19160852]],
        ['EPSG:32632 (WKT 2)', gdal.EPSG_32632_WKT2, MILAN, 'WGS 84 / UTM zone 32N', 32632, [514854.598853279, 5034070.19160852]],
        ['EPSG:2154 (WKT 1)', gdal.EPSG_2154_WKT, PARIS, 'RGF93 v1 / Lambert-93', 2154, [652301.564830528, 6861302.72589958]],
        ['EPSG:2154 (WKT 2)', gdal.EPSG_2154_WKT2, PARIS, 'RGF93 v1 / Lambert-93', 2154, [652301.564830528, 6861302.72589958]],
        // The datum of NAD83(2011) has the code 6318 on its geographic CRS, which is the code of a datum that is refused
        ['EPSG:6344 (WKT 1)', gdal.EPSG_6344_WKT, MINNEAPOLIS, 'NAD83(2011) / UTM zone 15N', 6344, [478712.467880548, 4980764.11202429]],
        ['EPSG:6344 (WKT 2)', gdal.EPSG_6344_WKT2, MINNEAPOLIS, 'NAD83(2011) / UTM zone 15N', 6344, [478712.467880548, 4980764.11202429]],
        // The CRS of a compound one is its horizontal part
        ['a compound CRS', COMPOUND_WKT, FLORIDA, 'NAD83(2011) / UTM zone 17N', 6346, [451775.848773274, 3318890.56295011]]
    ])('uses %s with its name and its code', (_title, wkt, lonLat, name, epsg, expected) => {
        const crs = surveyCrsOf(wkt, lonLat);
        expect(crs).toMatchObject({ kind: 'raster', name, epsg, label: `EPSG:${epsg}`, unit: LINEAR_UNITS.METRE, notUsed: null });
        const [e, n] = crs.project(...lonLat);
        expect(e).toBeCloseTo(expected[0], 2);
        expect(n).toBeCloseTo(expected[1], 2);
    });

    it('gives the coordinates in the unit of the CRS', () => {
        const crs = surveyCrsOf(US_FOOT_WKT, RALEIGH);
        expect(crs).toMatchObject({ kind: 'raster', epsg: 2264, unit: LINEAR_UNITS.US_FOOT });
        const [e, n] = crs.project(...RALEIGH);
        expect(e).toBeCloseTo(2106778.01154094, 2);
        expect(n).toBeCloseTo(739010.262765746, 2);
    });

    it('uses a CRS that names nothing and has no code', () => {
        // echo "14 46" | gdaltransform -s_srs "+proj=longlat +datum=WGS84" -t_srs "+proj=tmerc +lon_0=13.84 +datum=WGS84"
        const crs = surveyCrsOf(CUSTOM_TM_WKT, [14, 46]);
        expect(crs).toMatchObject({ kind: 'raster', name: null, epsg: null, notUsed: null });
        expect(crs.project(14, 46)[0]).toBeCloseTo(12394.1273193942, 2);
        expect(crsFileLabel(crs)).toBe('unknown-crs');
    });

    it('uses a raster CRS where UTM has no zone', () => {
        // echo "9.19 85" | gdaltransform -s_srs "+proj=longlat +datum=WGS84" -t_srs EPSG:32632 -output_xy
        const crs = surveyCrsOf(gdal.EPSG_32632_WKT, [9.19, 85]);
        expect(crs.kind).toBe('raster');
        expect(crs.project(9.19, 85)[0]).toBeCloseTo(501848.816128969, 2);
    });
});

describe('surveyCrsOf without a usable raster CRS', () => {
    it.each([
        ['north, zone 32', MILAN, 32632, 'WGS 84 / UTM zone 32N', [514854.598853279, 5034070.19160852]],
        // echo "9.19 -45.46" | gdaltransform -s_srs "+proj=longlat +datum=WGS84" -t_srs EPSG:32732 -output_xy
        ['south, zone 32', [9.19, -45.46], 32732, 'WGS 84 / UTM zone 32S', [514854.598853279, 4965929.80839148]],
        // The border of two zones belongs to the east one
        ['on a zone border', [12, 45], 32633, 'WGS 84 / UTM zone 33N', null],
        ['at the antimeridian, east', [180, 10], 32660, 'WGS 84 / UTM zone 60N', null],
        ['at the antimeridian, west', [-180, 10], 32601, 'WGS 84 / UTM zone 1N', null],
        ['at the latitude limit, north', [3, 84], 32631, 'WGS 84 / UTM zone 31N', null],
        ['at the latitude limit, south', [3, -80], 32731, 'WGS 84 / UTM zone 31S', null]
    ])('takes the UTM zone of a point %s', (_title, lonLat, epsg, name, expected) => {
        const crs = surveyCrsOf(null, lonLat);
        expect(crs).toMatchObject({ kind: 'utm', name, epsg, label: `EPSG:${epsg}`, unit: LINEAR_UNITS.METRE, notUsed: null });
        if (expected) {
            const [e, n] = crs.project(...lonLat);
            expect(e).toBeCloseTo(expected[0], 2);
            expect(n).toBeCloseTo(expected[1], 2);
        }
    });

    it.each([undefined, null, '', '  '])('takes UTM for no definition (%j)', wkt => {
        expect(surveyCrsOf(wkt, MILAN)).toMatchObject({ kind: 'utm', epsg: 32632, notUsed: null });
    });

    it.each([
        ['north of 84', [9.19, 85]],
        ['north of 84, just', [9.19, 84.01]],
        ['south of 80, just', [9.19, -80.01]],
        ['at the pole', [0, 90]],
        ['for a longitude that is no number', [NaN, 45]]
    ])('has no CRS for a point %s', (_title, lonLat) => {
        const crs = surveyCrsOf(null, lonLat);
        expect(crs).toMatchObject({ kind: 'none', definition: null, name: null, epsg: null, label: '', notUsed: null });
        expect(crs.project).toBeUndefined();
    });

    it.each([
        // Monte Mario is on the International 1924 ellipsoid
        ['EPSG:3003 (WKT 1)', gdal.EPSG_3003_WKT, MILAN, 'ellipsoid', 'Monte Mario / Italy zone 1', 3003],
        ['EPSG:3003 (WKT 2)', gdal.EPSG_3003_WKT2, MILAN, 'ellipsoid', 'Monte Mario / Italy zone 1', 3003],
        // Vietnam 2000 and Israel 1993 are on WGS 84 and GRS 1980, with a datum that the browser does not convert: by its code in WKT 1, by its name in WKT 2
        ['EPSG:3405 (WKT 1)', gdal.EPSG_3405_WKT, [105.8, 21], 'datum', 'VN-2000 / UTM zone 48N', 3405],
        ['EPSG:3405 (WKT 2)', gdal.EPSG_3405_WKT2, [105.8, 21], 'datum', 'VN-2000 / UTM zone 48N', 3405],
        ['EPSG:2039 (WKT 1)', gdal.EPSG_2039_WKT, [35.2, 31.8], 'datum', 'Israel 1993 / Israeli TM Grid', 2039],
        ['EPSG:2039 (WKT 2)', gdal.EPSG_2039_WKT2, [35.2, 31.8], 'datum', 'Israel 1993 / Israeli TM Grid', 2039],
        // Web Mercator is 41 % too long at 45 N
        ['EPSG:3857 (WKT 1)', gdal.EPSG_3857_WKT, MILAN, 'scale', 'WGS 84 / Pseudo-Mercator', 3857],
        ['EPSG:3857 (WKT 2)', gdal.EPSG_3857_WKT2, MILAN, 'scale', 'WGS 84 / Pseudo-Mercator', 3857],
        ['a geographic CRS', WGS84_WKT, MILAN, 'geographic', 'WGS 84', 4326],
        ['a CRS proj4 cannot use', EASE_GRID_WKT, MILAN, 'unreadable', 'WGS 84 / NSIDC EASE-Grid 2.0 Global', 6933],
        ['an EPSG code with no definition', 'EPSG:2154', PARIS, 'unreadable', null, 2154],
        ['a local CRS', 'LOCAL_CS["site",UNIT["metre",1]]', MILAN, 'unreadable', 'site', null]
    ])('takes UTM for %s and names it', (_title, wkt, lonLat, reason, name, epsg) => {
        const crs = surveyCrsOf(wkt, lonLat);
        expect(crs.kind).toBe('utm');
        expect(crs.notUsed).toEqual({ name, epsg, reason });
        // The UTM zone is the one of the point
        expect(crs).toMatchObject({ epsg: utmCrsOf(lonLat).epsg, name: utmCrsOf(lonLat).name });
    });

    it('has no CRS when the raster CRS is refused where UTM has no zone', () => {
        const crs = surveyCrsOf(gdal.EPSG_3857_WKT, [9.19, 85]);
        expect(crs.kind).toBe('none');
        expect(crs.notUsed).toMatchObject({ epsg: 3857, reason: 'scale' });
    });
});

describe('the datums that the browser does not convert', () => {
    // A UTM-like CRS with the datum named and coded as given
    const withDatum = (name, code) => 'PROJCS["test",GEOGCS["test",DATUM["' + name + '",SPHEROID["GRS 1980",6378137,298.257222101]'
        + (code ? `,AUTHORITY["EPSG","${code}"]` : '') + '],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4326"]],'
        + 'PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",9],PARAMETER["scale_factor",0.9996],'
        + 'PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1]]';

    it.each([
        ['Vietnam_2000', 6756], ['Israel_1993', 6141], ['IG05_12_Intermediate_Datum', 1144], ['Kuwait_Utility', 6319],
        ['National_Geodetic_Network', 6318], ['Cyprus_Geodetic_Reference_System_1993', 1112], ['ST87_Ouvea', 6750]
    ])('refuses %s by its code and by its name', (name, code) => {
        expect(surveyCrsOf(withDatum('anything', code), MILAN).notUsed?.reason).toBe('datum');
        expect(surveyCrsOf(withDatum(name.replace(/_/g, ' ').toUpperCase(), null), MILAN).notUsed?.reason).toBe('datum');
    });

    it('takes another datum, whatever the code of its geographic CRS', () => {
        expect(surveyCrsOf(withDatum('Some_Datum', 6000), MILAN).kind).toBe('raster');
    });
});

describe('notUsedText', () => {
    it('names the CRS, its code, the reason and the CRS in use', () => {
        const crs = surveyCrsOf(gdal.EPSG_3003_WKT, MILAN);
        const text = notUsedText(crs.notUsed, crs);
        expect(text).toContain('Monte Mario / Italy zone 1');
        expect(text).toContain('EPSG:3003');
        expect(text).toContain('WGS 84 / UTM zone 32N');
    });

    it('names a CRS with no name and no code, and says there is no E and N where there is none', () => {
        const text = notUsedText({ name: null, epsg: null, reason: 'unreadable' }, utmCrsOf([0, 90]));
        expect(text).toMatch(/^The coordinate system of the raster is not used/);
        expect(text).toContain('no E and N');
    });

    it.each(['unreadable', 'geographic', 'ellipsoid', 'datum', 'scale'])('has a sentence for %s', reason => {
        expect(notUsedText({ name: 'X', epsg: 1, reason })).toMatch(/^X \(EPSG:1\) is not used: .+\.$/);
    });
});

describe('crsFileLabel', () => {
    it.each([
        [{ name: 'WGS 84 / UTM zone 32N', epsg: 32632 }, 'EPSG32632'],
        [{ name: 'Local grid', epsg: null }, 'Local grid'],
        [{ name: null, epsg: null }, 'unknown-crs'],
        [{ name: '', epsg: null }, 'unknown-crs']
    ])('names %j %s', (crs, expected) => {
        expect(crsFileLabel(crs)).toBe(expected);
    });
});
