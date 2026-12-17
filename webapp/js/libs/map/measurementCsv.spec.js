/**
 * The CSV of the map's measurements reads the GeoJSON export: the values in the units the map
 * shows, one area scale with the labels, the geometry as WKT in WGS84, the group's name and the
 * other properties of each measurement.
 */
import { describe, it, expect } from 'vitest';
import Feature from 'ol/Feature';
import { LineString, Point, Polygon } from 'ol/geom';
import { fromLonLat } from 'ol/proj';
import { Vector as VectorSource } from 'ol/source';
import { exportMeasurements } from './olMeasurementConverter';
import { measurementsToCsv, geometryToWkt } from './measurementCsv';
import { surveyCrsOf } from './surveyCrs';

const feature = (geometry, props) => {
    const f = new Feature(geometry);
    Object.entries(props).forEach(([k, v]) => f.set(k, v));
    return f;
};
// About 100 m x 100 m at the equator: 9,999.06 m² on the WGS84 ellipsoid (the sphere of ol/sphere gave 10,0xx)
const square = new Polygon([[[0, 0], [0.0008983, 0], [0.0008983, 0.0009043], [0, 0.0009043], [0, 0]].map(c => fromLonLat(c))]);
const line = new LineString([[0, 0], [0.0004492, 0]].map(c => fromLonLat(c)));

function exported(units) {
    const source = new VectorSource();
    source.addFeatures([
        feature(new Point(fromLonLat([11.25, 43.5])), { measurementType: 'point', name: 'Gate, north', description: 'Say "open"', groupId: 'g1', createdAt: 't0' }),
        feature(line.clone(), { measurementType: 'length', name: 'Fence', createdAt: 't1' }),
        feature(square.clone(), { measurementType: 'area', name: 'Field', groupId: 'g1', createdAt: 't2' })
    ]);
    return exportMeasurements(source, 'ortho.tif', units);
}
const parse = csv => csv.trim().split('\r\n');
const groups = [{ id: 'g1', name: 'Site A' }];

describe('measurementsToCsv', () => {
    it('writes one row per measurement with its group, value, unit and WKT', () => {
        const [header, point, length, area] = parse(measurementsToCsv(exported('metric'), groups, 'metric'));
        expect(header).toBe('group,name,type,value,unit,longitude,latitude,elevation_m,easting,northing,crs,wkt,description,id,ref,category,severity,status,assignee,dueDate,photoCount,createdAt,length_m,area_m2');
        expect(point).toMatch(/^Site A,"Gate, north",point,,,11\.25,43\.5,,,,,POINT \(11\.25\d* 43\.5\d*\),"Say ""open""",,,,,,,,0,t0,,$/);
        expect(length).toMatch(/^,Fence,length,(49\.9\d|50(\.0\d?)?),m,,,,,,,"LINESTRING \(0 0, 0\.000449\d* 0\)",,,,,,,,,0,t1,(49\.9\d|50(\.0\d?)?),$/);
        expect(area).toMatch(/^Site A,Field,area,9999\.06,m²,,,,,,,"POLYGON \(\(0 0, .*\)\)",,,,,,,,,0,t2,,9999\.06$/);
    });

    it('gives the values in the units the map shows: the same area scale as the labels', () => {
        const [, , length, area] = parse(measurementsToCsv(exported('imperial'), groups, 'imperial'));
        expect(length).toMatch(/^,Fence,length,16[34]\.\d+,ft,/);
        expect(area).toMatch(/^Site A,Field,area,2\.4\d,acres,/);
    });

    it('gives the net volume of a stockpile in the volume unit of the units shown', () => {
        const geojson = { features: [{ type: 'Feature', geometry: null,
            properties: { measurementType: 'stockpile', name: 'Pile', netVolume: 76.4554857984, materialName: 'Gravel' } }] };
        const [header, row] = parse(measurementsToCsv(geojson, [], 'imperial'));
        expect(header).toBe('group,name,type,value,unit,longitude,latitude,elevation_m,easting,northing,crs,wkt,description,id,ref,category,severity,status,assignee,dueDate,photoCount,netVolume,materialName');
        expect(row).toBe(',Pile,stockpile,100,yd³,,,,,,,,,,,,,,,,0,76.4554857984,Gravel');
    });

    it('names the unit of the figures of the comparison of a pile in their headers, in metric whatever the units shown', () => {
        const geojson = { features: [{ type: 'Feature', geometry: null, properties: {
            measurementType: 'stockpile', name: 'Pile', netVolume: 100, referenceRaster: 'old/dsm.tif', referenceVolume: 60,
            referenceBaseElevation: 5, referenceArea2d: 48, volumeChange: 40
        } }] };
        const [header, row] = parse(measurementsToCsv(geojson, [], 'imperial'));
        expect(header.split(',').slice(-6)).toEqual(['netVolume', 'referenceRaster', 'referenceVolume_m3', 'referenceBaseElevation_m', 'referenceArea2d_m2', 'volumeChange_m3']);
        expect(row.split(',').slice(-5)).toEqual(['old/dsm.tif', '60', '5', '48', '40']);
    });

    it('writes an object property as JSON in one field', () => {
        const geojson = { features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [1, 2] },
            properties: { measurementType: 'point', longitude: 1, latitude: 2, extra: { a: 1 } } }] };
        expect(parse(measurementsToCsv(geojson))[1]).toBe(',,point,,,1,2,,,,,POINT (1 2),,,,,,,,,0,"{""a"":1}"');
    });

    it('writes the id, ref and fields of an annotation, and how many photos it has', () => {
        const geojson = { features: [
            { type: 'Feature', geometry: null, properties: { measurementType: 'length', name: 'Crack', id: 'abc', ref: '7', category: 'defect', severity: 'high', status: 'open',
                assignee: 'Anna, B.', dueDate: '2026-12-01', photos: [{ path: 'a.jpg', source: 'dataset' }, { path: 'b.jpg', source: 'upload' }], report: false } },
            { type: 'Feature', geometry: null, properties: { measurementType: 'length', name: 'Plain' } }
        ] };
        const [header, crack, plain] = parse(measurementsToCsv(geojson));
        expect(header).toBe('group,name,type,value,unit,longitude,latitude,elevation_m,easting,northing,crs,wkt,description,id,ref,category,severity,status,assignee,dueDate,photoCount,report');
        expect(crack).toBe(',Crack,length,,,,,,,,,,,abc,7,defect,high,open,"Anna, B.",2026-12-01,2,false');
        expect(plain).toBe(',Plain,length,,,,,,,,,,,,,,,,,,0,');
    });

    describe('the elevation and the coordinates of a point', () => {
        const withElevation = (lonLat = [11.25, 43.5]) => {
            const source = new VectorSource();
            source.addFeatures([
                feature(new Point(fromLonLat(lonLat)), { measurementType: 'point', name: 'Gate', elevation: 123.456, elevationRaster: 'dsm.tif' }),
                feature(line.clone(), { measurementType: 'length', name: 'Fence' })
            ]);
            return exportMeasurements(source, 'ortho.tif', 'metric');
        };
        /** The columns from the elevation to the CRS of the rows, after latitude */
        const survey = (csv, row) => parse(csv)[row].split(',').slice(7, 11);

        it('come after the latitude, once each, and are empty for a line', () => {
            const csv = measurementsToCsv(withElevation(), [], 'metric', surveyCrsOf(null, [11.25, 43.5]));
            const columns = parse(csv)[0].split(',');
            expect(columns.slice(columns.indexOf('latitude'), columns.indexOf('latitude') + 5)).toEqual(['latitude', 'elevation_m', 'easting', 'northing', 'crs']);
            expect(columns).not.toContain('elevation');
            expect(columns).not.toContain('elevationRaster');
            expect(survey(csv, 1)).toEqual(['123.456', '681902.261', '4818800.59', 'EPSG:32632']);
            expect(survey(csv, 2)).toEqual(['', '', '', '']);
        });

        // E and N from gdaltransform (WGS 84 to EPSG:32632): the point is finer than its rounded longitude and
        // latitude properties, which are centimetres away
        it('project the point as it is, not its rounded longitude and latitude', () => {
            const lonLat = [11.2512345678, 43.5098765432];
            const csv = measurementsToCsv(withElevation(lonLat), [], 'metric', surveyCrsOf(null, lonLat));
            const [, easting, northing] = survey(csv, 1).map(Number);
            expect(easting).toBeCloseTo(681972.387, 2);
            expect(northing).toBeCloseTo(4819900.206, 2);
        });

        it.each([
            ['no CRS is given', null],
            ['the place has no UTM zone', surveyCrsOf(null, [11.25, 85])]
        ])('keep the elevation and leave E, N and the CRS empty when %s', (_, crs) => {
            expect(survey(measurementsToCsv(withElevation(), [], 'metric', crs), 1)).toEqual(['123.456', '', '', '']);
        });
    });

    it('writes only the header when there is nothing to export', () => {
        expect(measurementsToCsv({ features: [] })).toBe('group,name,type,value,unit,longitude,latitude,elevation_m,easting,northing,crs,wkt,description,id,ref,category,severity,status,assignee,dueDate,photoCount\r\n');
    });
});

describe('geometryToWkt', () => {
    it('writes points, lines and polygons with holes in two dimensions', () => {
        expect(geometryToWkt({ type: 'Point', coordinates: [1, 2, 3] })).toBe('POINT (1 2)');
        expect(geometryToWkt({ type: 'LineString', coordinates: [[0, 0], [1, 1]] })).toBe('LINESTRING (0 0, 1 1)');
        expect(geometryToWkt({ type: 'Polygon', coordinates: [[[0, 0], [4, 0], [4, 4], [0, 0]], [[1, 1], [2, 1], [2, 2], [1, 1]]] }))
            .toBe('POLYGON ((0 0, 4 0, 4 4, 0 0), (1 1, 2 1, 2 2, 1 1))');
        expect(geometryToWkt(null)).toBe('');
    });
});
