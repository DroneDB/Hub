/**
 * A WKT definition read as text: the name and the EPSG code it states for the CRS itself. The reader imports nothing,
 * so the dataset page, which names the CRS of a file in its properties, does not load proj4 and the map libraries with it.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { wktIdentity } from './wktText';
import { wktIdentity as fromCrsProjection } from './crsProjection';
import { WGS84_WKT, GEOCENTRIC_WKT, UTM_33N_WKT, UTM_33N_WKT2, COMPOUND_WKT, COMPOUND_WKT2, FOOT_WKT, CUSTOM_TM_WKT } from './crs.fixtures';

/** The import statements of a module of this folder (an import or an export from another module), read from its source */
const importsOf = file => fs.readFileSync(path.join(__dirname, file), 'utf8')
    .match(/^\s*(?:import|export)\b[^;]*?\bfrom\s+['"][^'"]+['"]|^\s*import\s+['"][^'"]+['"]/gm) ?? [];

describe('wktIdentity', () => {
    it('reads the name and the code of the CRS itself from WKT 1 (AUTHORITY) and WKT 2 (ID), not those of its parts', () => {
        expect(wktIdentity(UTM_33N_WKT)).toEqual({ name: 'WGS 84 / UTM zone 33N', epsg: 32633 });
        expect(wktIdentity(UTM_33N_WKT2)).toEqual({ name: 'WGS 84 / UTM zone 33N', epsg: 32633 });
        expect(wktIdentity(WGS84_WKT)).toEqual({ name: 'WGS 84', epsg: 4326 });
        expect(wktIdentity(GEOCENTRIC_WKT)).toEqual({ name: 'WGS 84', epsg: 4978 });
    });

    it('reads a compound CRS by its own name and code, the horizontal part of it is not the whole', () => {
        expect(wktIdentity(COMPOUND_WKT)).toEqual({ name: 'NAD83(2011) / UTM zone 17N + NAVD88 height', epsg: null });
        expect(wktIdentity(COMPOUND_WKT2)).toEqual({ name: 'NAD83(2011) / UTM zone 17N + NAVD88 height', epsg: null });
    });

    it('does not take the code of its unit, its datum or its axes for a CRS with no code of its own', () => {
        // The last AUTHORITY of this text is the unit's (9001): a reader that takes the last one gets the wrong code
        expect(wktIdentity(FOOT_WKT.replace(',AUTHORITY["EPSG","2992"]', ''))).toEqual({ name: 'NAD83 / Oregon GIC Lambert (ft)', epsg: null });
    });

    it('takes the placeholder names of the writers for no name', () => {
        expect(wktIdentity(CUSTOM_TM_WKT)).toEqual({ name: null, epsg: null });
        expect(wktIdentity('GEOCCS["unnamed",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]]]]')).toEqual({ name: null, epsg: null });
    });

    it('is null for text that is not WKT', () => {
        expect(wktIdentity('EPSG:32633')).toBeNull();
        expect(wktIdentity('+proj=utm +zone=33')).toBeNull();
        expect(wktIdentity('')).toBeNull();
        expect(wktIdentity(null)).toBeNull();
    });
});

describe('the WKT reader as a module', () => {
    it('imports nothing, so that what imports it does not load proj4 or the map libraries', () => {
        expect(importsOf('wktText.js')).toEqual([]);
    });

    it('is the one crsProjection gives to the code that imports it from there', () => {
        expect(fromCrsProjection).toBe(wktIdentity);
    });
});
