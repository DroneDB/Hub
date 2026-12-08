/**
 * The coordinate systems of point clouds through proj4: the horizontal part of a compound CRS, a geocentric CRS
 * in 3-D, and the unit of length of a CRS. Expected positions are literals from GDAL 3.12 / PROJ
 * (`gdaltransform -s_srs EPSG:4326 -t_srs EPSG:32633`, `cs2cs EPSG:4979 EPSG:4978`), not computed by the code.
 */
import { describe, it, expect } from 'vitest';
import { wktIdentity, horizontalDefinition, crsToWgs84, wgs84ToCrs, linearUnitOf, cloudUnitsOf, isGeographicCrs, LINEAR_UNITS } from './crsProjection';
import {
    WGS84_WKT, GEOCENTRIC_WKT, UTM_33N_WKT, UTM_33N_WKT2, COMPOUND_WKT, COMPOUND_WKT2, FOOT_WKT, US_FOOT_WKT, US_FOOT_WKT2,
    US_FOOT_COMPOUND_WKT, CUSTOM_TM_WKT, METRE_US_FOOT_HEIGHT_WKT, METRE_US_FOOT_HEIGHT_WKT2, US_FOOT_METRE_HEIGHT_WKT
} from './crs.fixtures';

// echo "13.8401234 46.6801234 600.5" | gdaltransform -s_srs EPSG:4326 -t_srs EPSG:32633
const UTM = [411295.168136401, 5170271.64613447];
// echo "46.6801234 13.8401234 600.5" | cs2cs -f %.6f EPSG:4979 EPSG:4978
const ECEF = [4256756.969533, 1048721.126765, 4617877.373960];
const GEO = [13.8401234, 46.6801234, 600.5];

describe('horizontalDefinition', () => {
    it('is the projected CRS of a compound CRS, in WKT 1 and in WKT 2', () => {
        expect(horizontalDefinition(COMPOUND_WKT)).toMatch(/^PROJCS\["NAD83\(2011\) \/ UTM zone 17N"/);
        expect(horizontalDefinition(COMPOUND_WKT)).not.toContain('VERT_CS');
        expect(horizontalDefinition(COMPOUND_WKT2)).toMatch(/^PROJCRS\["NAD83\(2011\) \/ UTM zone 17N"/);
        expect(horizontalDefinition(COMPOUND_WKT2)).not.toContain('VERTCRS');
    });

    it('is a geocentric proj string for a geocentric CRS, the UTM definition of a code, and the text of anything else', () => {
        expect(horizontalDefinition(GEOCENTRIC_WKT)).toMatch(/^\+proj=geocent \+a=6378137 \+rf=298.257223563/);
        expect(horizontalDefinition('EPSG:4978')).toContain('+proj=geocent');
        expect(horizontalDefinition('EPSG:32633')).toBe('+proj=utm +zone=33 +datum=WGS84 +units=m +no_defs');
        expect(horizontalDefinition(UTM_33N_WKT)).toBe(UTM_33N_WKT);
        expect(horizontalDefinition('+proj=tmerc +lon_0=9')).toBe('+proj=tmerc +lon_0=9');
    });

    it('is null for a compound CRS with no horizontal part', () => {
        expect(horizontalDefinition('COMPD_CS["only heights",VERT_CS["NAVD88 height",VERT_DATUM["x",2005],UNIT["metre",1]]]')).toBeNull();
    });

    it('is null for a local CRS, which cannot be placed on the Earth', () => {
        expect(horizontalDefinition('LOCAL_CS["Local",UNIT["metre",1]]')).toBeNull();
        expect(horizontalDefinition('ENGCRS["Local",EDATUM["x"],CS[Cartesian,2],AXIS["x",east],AXIS["y",north],LENGTHUNIT["metre",1]]')).toBeNull();
        expect(horizontalDefinition('+proj=identity')).toBeNull();
        expect(crsToWgs84('LOCAL_CS["Local",UNIT["metre",1]]')).toBeNull();
        expect(wgs84ToCrs('LOCAL_CS["Local",UNIT["metre",1]]')).toBeNull();
    });
});

describe('crsToWgs84 and wgs84ToCrs', () => {
    it('reproject the x and y of a compound CRS through its horizontal CRS, and keep its heights', () => {
        // NAD83(2011) / UTM 17N, near Tampa: echo "342000 3045000 12.5" | gdaltransform -s_srs EPSG:6346 -t_srs EPSG:6318
        const toWgs84 = crsToWgs84(COMPOUND_WKT);
        expect(toWgs84).not.toBeNull();
        const [lon, lat, z] = toWgs84(342000, 3045000, 12.5);
        expect(Math.abs(lon - -82.5997962718674)).toBeLessThan(1e-8);
        expect(Math.abs(lat - 27.5195347646543)).toBeLessThan(1e-8);
        expect(z).toBe(12.5);
        const back = wgs84ToCrs(COMPOUND_WKT2)(lon, lat, z);
        expect(back[0]).toBeCloseTo(342000, 3);
        expect(back[1]).toBeCloseTo(3045000, 3);
    });

    it('go from WGS84 to UTM within 1 mm of GDAL, the height unchanged', () => {
        const [x, y, z] = wgs84ToCrs(UTM_33N_WKT)(...GEO);
        expect(Math.abs(x - UTM[0])).toBeLessThan(0.001);
        expect(Math.abs(y - UTM[1])).toBeLessThan(0.001);
        expect(z).toBe(600.5);
    });

    it('transform a geocentric CRS in 3-D: z is the height above the ellipsoid', () => {
        const [lon, lat, height] = crsToWgs84(GEOCENTRIC_WKT)(...ECEF);
        expect(Math.abs(lon - GEO[0])).toBeLessThan(1e-8);
        expect(Math.abs(lat - GEO[1])).toBeLessThan(1e-8);
        expect(height).toBeCloseTo(GEO[2], 3);
        const xyz = wgs84ToCrs('EPSG:4978')(...GEO);
        xyz.forEach((v, i) => expect(Math.abs(v - ECEF[i])).toBeLessThan(0.001));
    });

    it('are null for a CRS proj4 cannot use', () => {
        expect(crsToWgs84('EPSG:2056')).toBeNull();
        expect(wgs84ToCrs('not a crs')).toBeNull();
    });
});

describe('linearUnitOf', () => {
    it('reads metres, feet and US survey feet from WKT 1, WKT 2, a compound CRS and a proj string', () => {
        expect(linearUnitOf(UTM_33N_WKT)).toBe(LINEAR_UNITS.METRE);
        expect(linearUnitOf(UTM_33N_WKT2)).toBe(LINEAR_UNITS.METRE);
        expect(linearUnitOf(CUSTOM_TM_WKT)).toBe(LINEAR_UNITS.METRE);
        expect(linearUnitOf(FOOT_WKT)).toBe(LINEAR_UNITS.FOOT);
        expect(linearUnitOf(US_FOOT_WKT)).toBe(LINEAR_UNITS.US_FOOT);
        expect(linearUnitOf(US_FOOT_WKT2)).toBe(LINEAR_UNITS.US_FOOT);
        expect(linearUnitOf(US_FOOT_COMPOUND_WKT)).toBe(LINEAR_UNITS.US_FOOT);
        expect(linearUnitOf('+proj=utm +zone=17 +datum=NAD83 +units=us-ft')).toBe(LINEAR_UNITS.US_FOOT);
        expect(linearUnitOf('+proj=tmerc +lon_0=9 +units=ft')).toBe(LINEAR_UNITS.FOOT);
    });

    it('labels both feet "ft" and tells them apart by their factor and code', () => {
        expect(LINEAR_UNITS.FOOT.symbol).toBe('ft');
        expect(LINEAR_UNITS.US_FOOT.symbol).toBe('ft');
        expect(LINEAR_UNITS.US_FOOT.code).toBe('ftUS');
        expect(LINEAR_UNITS.US_FOOT.metresPerUnit).toBeCloseTo(0.3048006096, 10);
    });

    it('keeps another unit a CRS names, with its factor', () => {
        const unit = linearUnitOf('+proj=tmerc +lon_0=9 +to_meter=0.201168');
        expect(unit.metresPerUnit).toBe(0.201168);
    });

    it('is metres with no CRS, a CRS proj4 does not know, a geographic and a geocentric CRS', () => {
        for (const crs of [null, undefined, '', 'EPSG:2056', WGS84_WKT, GEOCENTRIC_WKT, 'not a crs']) {
            expect(linearUnitOf(crs)).toBe(LINEAR_UNITS.METRE);
        }
    });
});

describe('cloudUnitsOf', () => {
    it('reads the unit of the heights from the vertical CRS of a compound CRS, in WKT 1 and WKT 2', () => {
        for (const crs of [METRE_US_FOOT_HEIGHT_WKT, METRE_US_FOOT_HEIGHT_WKT2]) {
            const units = cloudUnitsOf(crs);
            expect(units.horizontal).toBe(LINEAR_UNITS.METRE);
            expect(units.vertical).toBe(LINEAR_UNITS.US_FOOT);
            expect(units.mixed).toBe(true);
            expect(units.metresPerAxis).toEqual([1, 1, 1200 / 3937]);
        }
        const reverse = cloudUnitsOf(US_FOOT_METRE_HEIGHT_WKT);
        expect([reverse.horizontal, reverse.vertical, reverse.mixed]).toEqual([LINEAR_UNITS.US_FOOT, LINEAR_UNITS.METRE, true]);
    });

    it('is one unit for a compound CRS with the same unit up and across, and for a CRS without a vertical part', () => {
        expect(cloudUnitsOf(COMPOUND_WKT)).toMatchObject({ mixed: false, vertical: LINEAR_UNITS.METRE });
        expect(cloudUnitsOf(US_FOOT_COMPOUND_WKT)).toMatchObject({ mixed: false, vertical: LINEAR_UNITS.US_FOOT });
        expect(cloudUnitsOf(FOOT_WKT)).toMatchObject({ mixed: false, horizontal: LINEAR_UNITS.FOOT, vertical: LINEAR_UNITS.FOOT });
        expect(cloudUnitsOf(null)).toMatchObject({ mixed: false, metresPerAxis: [1, 1, 1] });
    });
});

describe('isGeographicCrs', () => {
    it('is true for a CRS in longitude and latitude, false for a projected or geocentric one, no CRS and one proj4 cannot read', () => {
        expect(isGeographicCrs('EPSG:4326')).toBe(true);
        expect(isGeographicCrs(WGS84_WKT)).toBe(true);
        expect(isGeographicCrs(UTM_33N_WKT)).toBe(false);
        expect(isGeographicCrs(US_FOOT_WKT)).toBe(false);
        expect(isGeographicCrs(GEOCENTRIC_WKT)).toBe(false);
        expect(isGeographicCrs(null)).toBe(false);
        expect(isGeographicCrs('not a crs')).toBe(false);
    });
});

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
