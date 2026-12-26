/**
 * Unit tests for libs/propertiesUtils.js.
 * Run with: npx vitest run webapp/js/libs/propertiesUtils.spec.js
 */
import { describe, it, expect, afterEach } from 'vitest';
import ddb from 'ddb';
import { bandLabel, formatCadCrs, tidyProperties, formatDimensions, beautifyKey, isUrl, linkCrsCodes, pointCoordinatesText, buildCopyableValues, buildRowNotes, buildAllProperties, visibleMeta, formatModifiedDate, HIDDEN_META_KEYS } from './propertiesUtils';

const entry = (crs, units = 'm') => ({ properties: { vector: { crs, units } } });

describe('formatCadCrs', () => {
    it('says when WGS84 was assumed', () => {
        expect(formatCadCrs(entry({ source: 'lonlat', label: 'EPSG:4326' })))
            .toMatch(/^WGS84 \(EPSG:4326\), assumed/);
    });

    it('names the origin of a real coordinate system', () => {
        expect(formatCadCrs(entry({ source: 'geodata', label: 'EPSG:2193' }))).toBe('EPSG:2193 (stored in the drawing)');
        expect(formatCadCrs(entry({ source: 'prj', label: 'EPSG:32632' }))).toBe('EPSG:32632 (from the .prj file)');
    });

    it('describes local drawings, with units', () => {
        expect(formatCadCrs(entry({ source: 'none', label: '' }))).toMatch(/^None: local drawing coordinates, units: m\./);
        expect(formatCadCrs(entry({ source: 'prj', label: 'local' }, 'mm')))
            .toBe('None: local drawing coordinates, set by the .prj file, units: mm');
    });

    it('returns null without CAD CRS information', () => {
        expect(formatCadCrs({ properties: { vector: { layers: [] } } })).toBeNull();
        expect(formatCadCrs({ properties: {} })).toBeNull();
        expect(formatCadCrs(null)).toBeNull();
    });
});

describe('tidyProperties', () => {
    it('turns the geotransform into a resolution in coordinate system units and merges width and height', () => {
        const props = tidyProperties({ geotransform: [0, 0.126, 0, 0, 0, -0.126], width: 400, height: 300 });
        expect(props).toEqual({ resolution: '0.126 per pixel, in coordinate system units', Dimensions: '400 x 300 ~ 0.1Mpx' });
    });

    it('keeps a ground resolution it is given and drops the geotransform', () => {
        const props = tidyProperties({ geotransform: [0, 0.126, 0, 0, 0, -0.126], resolution: '5.0 cm/px' });
        expect(props).toEqual({ resolution: '5.0 cm/px' });
    });

    it('drops internal fields and upper-cases the sensor', () => {
        const props = tidyProperties({ projection: 'x', focalLength35: 24, orientation: 1, sensor: 'fc6310', make: 'DJI' });
        expect(props).toEqual({ sensor: 'FC6310', make: 'DJI' });
    });
});

describe('formatDimensions', () => {
    it('adds the megapixels, rounded to one decimal', () => {
        expect(formatDimensions(3581, 3854)).toBe('3581 x 3854 ~ 13.8Mpx');
        expect(formatDimensions(8000, 6000)).toBe('8000 x 6000 ~ 48.0Mpx');
    });

    it('leaves the megapixels out when a side is not a positive number', () => {
        expect(formatDimensions(0, 300)).toBe('0 x 300');
        expect(formatDimensions('a', 300)).toBe('a x 300');
    });
});

describe('the megapixels in the locale of the browser', () => {
    const inLocale = locale => Object.defineProperty(navigator, 'language', { value: locale, configurable: true });
    afterEach(() => { delete navigator.language; });

    it.each([
        ['it-IT', '3581 x 3854 ~ 13,8Mpx', '8000 x 6000 ~ 48,0Mpx'],
        ['de-DE', '3581 x 3854 ~ 13,8Mpx', '8000 x 6000 ~ 48,0Mpx'],
        ['en-US', '3581 x 3854 ~ 13.8Mpx', '8000 x 6000 ~ 48.0Mpx']
    ])('%s: the decimal sign of the locale and always one decimal', (locale, photo, round) => {
        inLocale(locale);
        expect(formatDimensions(3581, 3854)).toBe(photo);
        expect(formatDimensions(8000, 6000)).toBe(round);
    });

    it('writes the Dimensions row of a file the same way', () => {
        inLocale('de-DE');
        expect(tidyProperties({ width: 4000, height: 3277 }).Dimensions).toBe('4000 x 3277 ~ 13,1Mpx');
    });
});

describe('beautifyKey', () => {
    it('capitalises and splits camel case, and leaves non-strings alone', () => {
        expect(beautifyKey('focalLength')).toBe('Focal Length');
        expect(beautifyKey('band1')).toBe('Band 1');
        expect(beautifyKey('bandName')).toBe('Band Name');
        expect(beautifyKey('centralWavelength')).toBe('Central Wavelength');
        expect(beautifyKey('cameraRollAxis')).toBe('Camera Roll Axis');
        expect(beautifyKey(3)).toBe(3);
    });

    it('does not throw for an empty key (a property stored under "")', () => {
        expect(beautifyKey('')).toBe('');
    });
});

describe('isUrl', () => {
    it('accepts absolute http and https URLs only', () => {
        expect(isUrl('https://example.com/a')).toBe(true);
        expect(isUrl('http://example.com')).toBe(true);
        expect(isUrl('ftp://example.com')).toBe(false);
        expect(isUrl('not a url')).toBe(false);
        expect(isUrl('')).toBe(false);
    });
});

describe('linkCrsCodes', () => {
    it('links EPSG and ESRI codes to their epsg.io page, by the bare code', () => {
        expect(linkCrsCodes('EPSG:4326 11.2, 46.1')).toEqual([
            { text: 'EPSG:4326', href: 'https://epsg.io/4326' },
            { text: ' 11.2, 46.1' }
        ]);
        expect(linkCrsCodes('WGS84 (EPSG:4326), assumed')).toEqual([
            { text: 'WGS84 ' },
            { text: 'EPSG:4326', href: 'https://epsg.io/4326', before: '(', after: ')' },
            { text: ', assumed' }
        ]);
        expect(linkCrsCodes('ESRI:102100 (from the .prj file)')[0]).toEqual({ text: 'ESRI:102100', href: 'https://epsg.io/102100' });
        expect(linkCrsCodes('urn:ogc:def:crs:EPSG::32633')[1]).toEqual({ text: 'EPSG::32633', href: 'https://epsg.io/32633' });
        expect(linkCrsCodes('epsg:2056')[0].href).toBe('https://epsg.io/2056');
    });

    // The table keeps the part on one line, so a closing parenthesis cannot wrap alone under the info button
    it('keeps the parentheses around a code in its part, and only a pair of them', () => {
        expect(linkCrsCodes('WGS 84 / UTM zone 17N (EPSG:32617)')).toEqual([
            { text: 'WGS 84 / UTM zone 17N ' },
            { text: 'EPSG:32617', href: 'https://epsg.io/32617', before: '(', after: ')' }
        ]);
        expect(linkCrsCodes('(EPSG:4326)')).toEqual([{ text: 'EPSG:4326', href: 'https://epsg.io/4326', before: '(', after: ')' }]);
        expect(linkCrsCodes('ESRI:102100 (from the .prj file)')[0]).toEqual({ text: 'ESRI:102100', href: 'https://epsg.io/102100' });
        expect(linkCrsCodes('NAD83 (EPSG:6318 + EPSG:5703)').filter(p => p.href).map(p => [p.before, p.after])).toEqual([[undefined, undefined], [undefined, undefined]]);
    });

    it('links every code in a text', () => {
        const links = linkCrsCodes('EPSG:32633 + EPSG:5773').filter(p => p.href).map(p => p.href);
        expect(links).toEqual(['https://epsg.io/32633', 'https://epsg.io/5773']);
    });

    it('leaves text without a code, other authorities and non-strings as one plain part', () => {
        expect(linkCrsCodes('DJI FC6310')).toEqual([{ text: 'DJI FC6310' }]);
        expect(linkCrsCodes('IGNF:LAMB93')).toEqual([{ text: 'IGNF:LAMB93' }]);
        expect(linkCrsCodes('NOTEPSG:4326x')).toEqual([{ text: 'NOTEPSG:4326x' }]);
        expect(linkCrsCodes('')).toEqual([{ text: '' }]);
    });
});

const pointEntry = (coordinates, extra = {}) => ({
    entry: {
        type: 3, path: 'a.jpg', hash: 'abc123', size: 10,
        point_geom: {
            crs: { type: 'name', properties: { name: 'EPSG:4326' } },
            geometry: { type: 'Point', coordinates },
            properties: {}, type: 'Feature'
        },
        ...extra
    }
});

describe('resolution row', () => {
    // A 5 cm/px georaster in a projection whose unit is not the metre: the row is
    // measured on the WGS84 footprint, not read from the geotransform
    const ring = [[-91.9944, 46.8430], [-91.9932, 46.8430], [-91.9932, 46.8422], [-91.9944, 46.8422], [-91.9944, 46.8430]];
    const entry = {
        type: ddb.entry.type.GEORASTER,
        path: 'ortho.tif',
        polygon_geom: { type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} },
        properties: { geotransform: [0, 0.164, 0, 0, 0, -0.164], width: 1830, height: 1780 }
    };

    it('shows the ground resolution of a georaster', () => {
        const props = tidyProperties(buildAllProperties({ entry }));
        expect(props.resolution).toBe('5.0 cm/px\n91 x 89 m (8,119 m²)');
        expect(props.geotransform).toBeUndefined();
    });

    it('follows the imperial units', () => {
        const props = tidyProperties(buildAllProperties({ entry }, 'imperial'));
        expect(props.resolution).toBe('2.0 in/px\n299 x 292 ft (2.01 acres)');
    });

    it('falls back to the geotransform without a footprint', () => {
        const props = tidyProperties(buildAllProperties({ entry: { ...entry, polygon_geom: undefined } }));
        expect(props.resolution).toBe('0.164 per pixel, in coordinate system units');
    });
});

describe('speed and length rows', () => {
    const entry = {
        type: ddb.entry.type.GEOIMAGE,
        path: 'DJI_0001.JPG',
        properties: { flightSpeed: 5, flightSpeedZ: -0.5, gpsXYAccuracy: 1.5, gpsZAccuracy: 3, focalLength: 4.5 }
    };

    it('shows speeds and GPS accuracies in metric units', () => {
        const props = buildAllProperties({ entry });
        expect(props.flightSpeed).toBe('18.0 km/h');
        expect(props.flightSpeedZ).toBe('-1.8 km/h');
        expect(props.gpsXYAccuracy).toBe('1.50 m');
        expect(props.focalLength).toBe('4.5 mm');
    });

    it('shows them in imperial units', () => {
        const props = buildAllProperties({ entry }, 'imperial');
        expect(props.flightSpeed).toBe('11.2 mph');
        expect(props.gpsZAccuracy).toBe('9.84 ft');
    });
});

describe('coordinates row', () => {
    it('shows the CRS and longitude first, the altitude in metres as a row of its own, and copies latitude first', () => {
        const file = pointEntry([11.2, 46.1, 300.456]);
        expect(buildAllProperties(file).coordinates).toBe('EPSG:4326 11.2, 46.1');
        expect(buildAllProperties(file).altitude).toBe('300.46 m');
        expect(pointCoordinatesText(file.entry.point_geom)).toBe('46.1, 11.2, 300.46');
    });

    it('shows the altitude in feet for imperial and still copies it in metres', () => {
        const file = pointEntry([11.2, 46.1, 300.456]);
        expect(buildAllProperties(file, 'imperial').altitude).toBe('985.75 ft');
        expect(buildCopyableValues(file).coordinates.text).toBe('46.1, 11.2, 300.46');
    });

    it('writes every part in the browser locale, without group separators, "; " between them where the decimal sign is a comma', () => {
        Object.defineProperty(navigator, 'language', { value: 'it-IT', configurable: true });
        try {
            const props = buildAllProperties(pointEntry([9.1234, 45.678, 1234.5]));
            expect(props.coordinates).toBe('EPSG:4326 9,1234; 45,678');
            expect(props.altitude).toBe('1.234,50 m');
        } finally {
            delete navigator.language;
        }
        expect(buildAllProperties(pointEntry([500000.123456789, 4500000.5, 1234.5])).coordinates)
            .toBe('EPSG:4326 500000.12345679, 4500000.5');
    });

    it('has no altitude part for a 2D point', () => {
        const file = pointEntry([11.2, 46.1]);
        expect(buildAllProperties(file).coordinates).toBe('EPSG:4326 11.2, 46.1');
        expect(buildAllProperties(file).altitude).toBeUndefined();
        // The centre of the footprint of a raster or a drawing is at 0: no altitude row
        expect(buildAllProperties(pointEntry([11.2, 46.1, 0])).altitude).toBeUndefined();
        expect(pointCoordinatesText(file.entry.point_geom)).toBe('46.1, 11.2');
    });

    it('is absent without a point geometry', () => {
        expect(pointCoordinatesText(undefined)).toBeNull();
        expect(pointCoordinatesText({ geometry: { coordinates: [] } })).toBeNull();
    });
});

describe('buildRowNotes', () => {
    it('shows how long ago the entry was modified under the modified row', () => {
        const mtime = Math.floor(Date.now() / 1000) - 120;
        expect(buildRowNotes({ entry: { type: 2, path: 'a.txt', mtime } })).toEqual({ modified: '2 minutes ago' });
    });

    it('has no notes without a modified time', () => {
        expect(buildRowNotes({ entry: { type: 1, path: 'dir' } })).toEqual({});
        expect(buildRowNotes(null)).toEqual({});
    });
});

describe('buildCopyableValues', () => {
    it('copies the hash from the size row and latitude, longitude, altitude from the coordinates row', () => {
        expect(buildCopyableValues(pointEntry([11.2, 46.1, 300]))).toEqual({
            size: { text: 'abc123', label: 'hash' },
            coordinates: { text: '46.1, 11.2, 300.00', label: 'latitude, longitude, altitude' }
        });
        expect(buildCopyableValues(pointEntry([11.2, 46.1])).coordinates)
            .toEqual({ text: '46.1, 11.2', label: 'latitude, longitude' });
    });

    it('copies no altitude for a raster, whose point is the centre of its footprint at 0: the properties show none', () => {
        const raster = pointEntry([11.2, 46.1, 0]);
        expect(buildAllProperties(raster).altitude).toBeUndefined();
        expect(buildCopyableValues(raster).coordinates).toEqual({ text: '46.1, 11.2', label: 'latitude, longitude' });
        expect(pointCoordinatesText(raster.entry.point_geom)).toBe('46.1, 11.2');
        // An altitude the properties show is copied, a small or a negative one too
        expect(buildCopyableValues(pointEntry([11.2, 46.1, -3.5])).coordinates)
            .toEqual({ text: '46.1, 11.2, -3.50', label: 'latitude, longitude, altitude' });
        expect(buildAllProperties(pointEntry([11.2, 46.1, -3.5])).altitude).toBe('-3.50 m');
    });

    it('has only what the entry has', () => {
        expect(buildCopyableValues({ entry: { type: 1, path: 'dir' } })).toEqual({});
        expect(buildCopyableValues(null)).toEqual({});
    });
});

describe('raw metadata rows', () => {
    const file = meta => ({ entry: { type: ddb.entry.type.GENERIC, path: 'a.txt', properties: { meta } } });

    it('hides the saved views but keeps the other keys', () => {
        const props = buildAllProperties(file({ name: { data: 'Site' }, views: [{ id: '1', data: '{}' }] }));
        expect(props.metadata).toEqual({ name: { data: 'Site' } });
    });

    it('leaves no metadata row when only hidden keys exist', () => {
        expect(buildAllProperties(file({ views: [] })).metadata).toBeUndefined();
    });

    it('visibleMeta drops every hidden key and tolerates no meta', () => {
        expect(HIDDEN_META_KEYS).toContain('views');
        expect(HIDDEN_META_KEYS).toContain('reports');
        expect(visibleMeta({ license: 1, views: 2 })).toEqual({ license: 1 });
        expect(visibleMeta({ license: 1, reports: [] })).toEqual({ license: 1 });
        expect(visibleMeta(undefined)).toEqual({});
    });
});

describe('buildAllProperties of the dataset entry', () => {
    it('shows neither the permissions nor the cover flag that the Registry adds to the dataset entry', () => {
        const file = {
            entry: {
                path: 'ddb://h/o/d', type: ddb.entry.type.DRONEDB, size: 5, mtime: 1,
                properties: { entries: 6, meta: {}, permissions: { canRead: true }, hasThumbnail: false }
            }
        };
        const props = buildAllProperties(file);
        expect(props.entries).toBe('6');
        expect(props).not.toHaveProperty('permissions');
        expect(props).not.toHaveProperty('hasThumbnail');
    });
});

describe('the properties of the dataset root', () => {
    const root = {
        path: 'ddb://h/o/explorer-copy', type: ddb.entry.type.DRONEDB, size: 42050000, mtime: 1700000000,
        properties: {
            entries: 16, readme: 'README.md', permissions: { canRead: true }, hasThumbnail: true,
            meta: {
                id: { id: 'e3f1c2a0-5b7d-4c1e-9a64-0d2f8b1a77c3', data: 'f9d2', mtime: 1700000000 },
                name: { id: '0b1d7a22-aaaa-4c5d-8e1f-9a3c5d7e9f10', data: 'T Explorer Copy', mtime: 1700000000 },
                tagline: { id: '7c1d7a22-bbbb-4c5d-8e1f-9a3c5d7e9f11', data: 'Explorer audit copy', mtime: 1700000000 },
                visibility: { id: '2c1d7a22-cccc-4c5d-8e1f-9a3c5d7e9f12', data: 1, mtime: 1700000000 },
                license: { id: '3c1d7a22-dddd-4c5d-8e1f-9a3c5d7e9f13', data: 'CC-BY-4.0', mtime: 1700000000 }
            }
        }
    };

    it('reads the name, tagline, visibility, license, entries, size and date as words', () => {
        const props = buildAllProperties({ entry: root });
        expect(props.name).toBe('T Explorer Copy');
        expect(props.tagline).toBe('Explorer audit copy');
        expect(props.visibility).toBe('Unlisted');
        expect(props.license).toBe('Creative Commons Attribution 4.0 International');
        expect(props.entries).toBe('16');
        expect(props.size).toBe('40.1 MB');
        expect(props.modified).toBe(formatModifiedDate(1700000000));
        expect(props.readme).toBe('README.md');
    });

    it('writes the entry count with the number format (grouped digits)', () => {
        const big = { ...root, properties: { ...root.properties, entries: 12345 } };
        expect(buildAllProperties({ entry: big }).entries).toBe('12,345');
    });

    it('has a Created row from the creation date of the Registry, written as every date is', () => {
        const created = Date.UTC(2026, 2, 4, 10, 30, 15);
        const expected = new Date(created).toLocaleString('en-US', {
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
        });
        expect(buildAllProperties({ entry: root }, 'metric', { created }).created).toBe(expected);
        // an ISO text (the DTO as JSON) is the same moment
        expect(buildAllProperties({ entry: root }, 'metric', { created: '2026-03-04T10:30:15Z' }).created).toBe(expected);
        expect(Object.keys(buildAllProperties({ entry: root }, 'metric', { created }))).toContain('created');
    });

    it('has no Created row until the creation date is known, or when it is not a date', () => {
        expect(buildAllProperties({ entry: root })).not.toHaveProperty('created');
        expect(buildAllProperties({ entry: root }, 'metric', { created: 'soon' })).not.toHaveProperty('created');
    });

    it('shows no id, no epoch time and no number as the visibility by default', () => {
        const text = JSON.stringify(buildAllProperties({ entry: root }));
        expect(text).not.toContain('e3f1c2a0-5b7d-4c1e-9a64-0d2f8b1a77c3');
        expect(text).not.toContain('0b1d7a22');
        expect(text).not.toContain('1700000000');
        expect(buildAllProperties({ entry: root })).not.toHaveProperty('metadata');
        expect(buildAllProperties({ entry: root })).not.toHaveProperty('permissions');
    });

    it('gives the metadata as it is stored with raw, for the "Show raw metadata" toggle', () => {
        const props = buildAllProperties({ entry: root }, 'metric', { raw: true });
        expect(props.metadata.name).toEqual({ id: '0b1d7a22-aaaa-4c5d-8e1f-9a3c5d7e9f10', data: 'T Explorer Copy', mtime: 1700000000 });
        expect(props.metadata.visibility.data).toBe(1);
    });

    it('names a dataset without a display name by its slug, and leaves out what it does not have', () => {
        const bare = { path: 'ddb://h/o/survey-a', type: ddb.entry.type.DRONEDB, size: 0, properties: { entries: 0, meta: { visibility: { data: 0 } } } };
        const props = buildAllProperties({ entry: bare });
        expect(props.name).toBe('survey-a');
        expect(props.visibility).toBe('Private');
        expect(props).not.toHaveProperty('tagline');
        expect(props).not.toHaveProperty('license');
        expect(props).not.toHaveProperty('size');
        expect(props).not.toHaveProperty('modified');
    });

    it('does not change the properties of a file', () => {
        const photo = { path: 'a.jpg', type: ddb.entry.type.IMAGE, size: 1024, mtime: 1, properties: { meta: { x: { id: 'g', data: 'y' } } } };
        expect(buildAllProperties({ entry: photo }).metadata).toEqual({ x: { id: 'g', data: 'y' } });
    });
});

describe('a warning that libddb tags with a code', () => {
    const dwg = properties => ({ entry: { path: 'plan.dwg', type: ddb.entry.type.VECTOR, size: 10, properties } });

    it('says it in words for users, not as the setup message of the server, and shows no code row', () => {
        const props = buildAllProperties(dwg({
            warning: 'vector parse failed: DWG support needs dwg2dxf (LibreDWG); set DDB_DWG2DXF_PATH or install dwg2dxf next to ddb',
            warningCode: 'dwg-converter-missing'
        }));
        expect(props.warning).toBe('DWG drawings cannot be read on this server; export the drawing as DXF and upload that.');
        expect(props).not.toHaveProperty('warningCode');
        expect(JSON.stringify(props)).not.toContain('DDB_DWG2DXF_PATH');
    });

    it('keeps the text of a warning without a code, or with a code it does not know', () => {
        expect(buildAllProperties(dwg({ warning: 'footprint unavailable: no CRS' })).warning).toBe('footprint unavailable: no CRS');
        const props = buildAllProperties(dwg({ warning: 'new reason', warningCode: 'from-a-newer-libddb' }));
        expect(props.warning).toBe('new reason');
        expect(props).not.toHaveProperty('warningCode');
    });

    it('shows the lines of a model build as libddb wrote them, first: what it could not make, the textures it left out', () => {
        const lines = '3D Tiles not generated: Obj2Tiles failed on this model\nTextures outside the dataset left out: ../tex/a.png';
        const props = buildAllProperties({
            entry: { path: 'house.obj', type: ddb.entry.type.MODEL, size: 10, properties: { georeferenced: false, warning: lines, warningCode: '3dtiles-not-generated' } }
        });
        expect(Object.keys(props)[0]).toBe('warning');
        expect(props.warning).toBe(lines);
        expect(props).not.toHaveProperty('warningCode');
    });
});

describe('the coordinate system of a point cloud', () => {
    const cloud = (properties, crs) => ({
        entry: {
            path: 'cloud.laz', type: ddb.entry.type.POINTCLOUD, size: 10, properties,
            artifacts: [{ role: 'pointcloud.copc', url: '/b/copc/cloud.copc.laz', downloadName: 'cloud.copc.laz', ...(crs ? { crs } : {}) }]
        }
    });

    it('says the CRS a COPC built in another CRS is streamed in', () => {
        const props = buildAllProperties(cloud({ pointCount: 5, crsStatus: 'geographic' }, { name: 'WGS 84 / UTM zone 33N', epsg: 32633, transformed: true }));
        expect(props['streamed in']).toBe('WGS 84 / UTM zone 33N (EPSG:32633) (the uploaded file is unchanged)');
    });

    it('has no such row without the crs of the build (an older build or server), or for a COPC in the CRS of its file', () => {
        expect(buildAllProperties(cloud({ pointCount: 5 }))).not.toHaveProperty('streamed in');
        expect(buildAllProperties(cloud({ pointCount: 5 }, { name: 'WGS 84 / UTM zone 33N', epsg: 32633, transformed: false }))).not.toHaveProperty('streamed in');
    });

    it('puts the warning of a coordinate system that was ignored first, and shows no CRS status row', () => {
        const props = tidyProperties(buildAllProperties(cloud({
            pointCount: 5, crsStatus: 'implausible', warning: 'coordinate system ignored: the coordinates do not fit WGS 84'
        })));
        expect(Object.keys(props)[0]).toBe('warning');
        expect(props.warning).toBe('coordinate system ignored: the coordinates do not fit WGS 84');
        expect(props).not.toHaveProperty('crsStatus');
    });
});

describe('the coordinate system and the location of a point cloud in the properties', () => {
    // The entries as the Registry lists them: odm/aukerman odm_georeferencing/odm_georeferenced_model.laz (built, in UTM) and
    // admin/laz_example K_Libusza_ext_28.laz (indexed before crsStatus existed, in a geocentric CRS with no name or code)
    const footprint = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-81.75, 41.3], [-81.74, 41.3], [-81.74, 41.31], [-81.75, 41.3]]] }, properties: {} };
    const centre = { type: 'Feature', geometry: { type: 'Point', coordinates: [-81.752173, 41.304235, 215.031006] }, properties: {} };
    const wkt = 'PROJCS["WGS 84 / UTM zone 17N",GEOGCS["WGS 84"],AUTHORITY["EPSG","32617"]]';
    const copc = crs => [{ role: 'pointcloud.copc', url: '/b/copc/cloud.copc.laz', downloadName: 'cloud.copc.laz', ...(crs ? { crs } : {}) }];
    const located = (properties, crs) => ({
        entry: { path: 'cloud.laz', type: ddb.entry.type.POINTCLOUD, size: 10, polygon_geom: footprint, point_geom: centre, properties: { pointCount: 5, ...properties }, artifacts: copc(crs) }
    });
    const unlocated = properties => ({
        entry: { path: 'K_Libusza_ext_28.laz', type: ddb.entry.type.POINTCLOUD, size: 10, point_geom: null, polygon_geom: null, properties: { pointCount: 5, ...properties }, artifacts: copc(null) }
    });
    const row = (file, key = 'coordinate system') => tidyProperties(buildAllProperties(file))[key];

    it('shows the name and the EPSG code of the CRS as libddb read it', () => {
        const file = located({ crsStatus: 'projected', projection: wkt }, { name: 'WGS 84 / UTM zone 17N', epsg: 32617, transformed: false });
        expect(row(file)).toBe('WGS 84 / UTM zone 17N (EPSG:32617)');
        // A name that has its code in it is not given the code twice
        expect(row(located({ crsStatus: 'projected' }, { name: 'EPSG:32617', epsg: 32617, transformed: false }))).toBe('EPSG:32617');
        // A name with no code is the name alone
        expect(row(located({ crsStatus: 'projected' }, { name: 'NAD83 / Ohio North', epsg: null, transformed: false }))).toBe('NAD83 / Ohio North');
    });

    const WKT2 = 'PROJCRS["NAD83 / Ohio North",BASEGEOGCRS["NAD83",DATUM["North American Datum 1983",ELLIPSOID["GRS 1980",6378137,298.257222101]],ID["EPSG",4269]],CS[Cartesian,2],ID["EPSG",32617]]';
    const WGS84_WKT = 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]],AUTHORITY["EPSG","6326"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4326"]]';

    it('names the CRS of the file from its WKT when the COPC is not built yet (WKT 1 with AUTHORITY, WKT 2 with ID)', () => {
        expect(row(located({ crsStatus: 'projected', projection: wkt }))).toBe('WGS 84 / UTM zone 17N (EPSG:32617)');
        expect(row(located({ crsStatus: 'projected', projection: WKT2 }))).toBe('NAD83 / Ohio North (EPSG:32617)');
        // An entry indexed before the status was recorded has the WKT alone
        expect(row(located({ projection: wkt }))).toBe('WGS 84 / UTM zone 17N (EPSG:32617)');
    });

    it('names the CRS of the FILE, not the one the COPC was built in, for a cloud that was transformed to UTM', () => {
        const file = located({ crsStatus: 'geographic', projection: WGS84_WKT }, { name: 'WGS 84 / UTM zone 33N', epsg: 32633, transformed: true });
        const props = tidyProperties(buildAllProperties(file));
        expect(props['coordinate system']).toBe('WGS 84 (EPSG:4326)');
        expect(props['streamed in']).toBe('WGS 84 / UTM zone 33N (EPSG:32633) (the uploaded file is unchanged)');
    });

    it('falls back to the kind when the WKT has no name or code (an unnamed CRS), and ignores the WKT of a local or ignored CRS', () => {
        const unnamed = 'GEOCCS["unnamed",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563,AUTHORITY["EPSG","7030"]]]]';
        expect(row(located({ crsStatus: 'geocentric', projection: unnamed }))).toBe('Geocentric: X, Y, Z from the centre of the Earth');
        expect(row(located({ crsStatus: 'local', projection: 'LOCAL_CS["Site 1"]' }))).toBe('None: a local coordinate system, with no position on the Earth');
        expect(row(located({ crsStatus: 'implausible', projection: wkt }))).toBeUndefined();
    });

    it('says the kind of the CRS of the file when the COPC has no name for it, or is in another CRS than the file', () => {
        expect(row(located({ crsStatus: 'projected' }))).toBe('Projected');
        expect(row(located({ crsStatus: 'geographic' }, { name: 'WGS 84 / UTM zone 33N', epsg: 32633, transformed: true }))).toBe('Geographic: longitude and latitude');
        expect(row(located({ crsStatus: 'geocentric' }))).toBe('Geocentric: X, Y, Z from the centre of the Earth');
        expect(row(located({ crsStatus: 'none' }))).toBe('None: the file states no coordinate system');
        expect(row(located({ crsStatus: 'local' }))).toBe('None: a local coordinate system, with no position on the Earth');
    });

    it('has no row for an ignored CRS (the warning says it) nor when libddb recorded none', () => {
        expect(row(located({ crsStatus: 'implausible', warning: 'coordinate system ignored: the coordinates do not fit WGS 84' }))).toBeUndefined();
        expect(row(unlocated({ projection: 'GEOCCS["unnamed"]' }))).toBeUndefined();
    });

    it('is a row of point clouds only', () => {
        const raster = { entry: { path: 'o.tif', type: ddb.entry.type.GEORASTER, size: 10, polygon_geom: footprint, properties: { crsStatus: 'projected', projection: wkt, width: 4, height: 4 } } };
        expect(row(raster)).toBeUndefined();
    });

    it('says a cloud with no footprint has no location, in the place of the coordinates', () => {
        expect(row(unlocated({ crsStatus: 'local' }), 'coordinates')).toBe('None: the point cloud has no location, so it cannot be placed on the map');
        expect(row(located({ crsStatus: 'projected' }), 'coordinates')).toContain('-81.752173');
        // Another type of file without a point keeps the rows it had
        expect(row({ entry: { path: 'a.tif', type: ddb.entry.type.GEORASTER, size: 1, properties: {} } }, 'coordinates')).toBeUndefined();
    });
});

describe('the properties of a nested dataset', () => {
    // A DroneDB entry with a plain path is a folder of the dataset with a .ddb of its own: its rows are an entry's, not the dataset's
    it('are the rows of an entry (type, path, date), with no dataset rows', () => {
        const file = { entry: { path: 'a/test', type: ddb.entry.type.DRONEDB, size: 0, mtime: 1700000000, properties: { entries: 3, meta: { visibility: { data: 1 } } } } };
        const props = buildAllProperties(file);
        expect(props.type).toBe('DroneDB');
        expect(props.path).toBe('a/test');
        expect(props).not.toHaveProperty('visibility');
        expect(props).not.toHaveProperty('name');
    });
});

describe('the properties of a picture that are read together', () => {
    // As libddb indexes DJI_0018.JPG of the test data (a Phantom 3), and a thermal picture without camera angles
    const dji = {
        cameraPitch: -89.9000015258789, cameraRoll: 0, cameraYaw: 45, captureTime: 1466717519000, focalLength: 3.4222222222222225,
        focalLength35: 20, hasCameraOrientation: true, height: 2250, make: 'DJI', model: 'FC300S', orientation: 1,
        sensor: 'dji fc300s', sensorHeight: 3.4650000000000003, sensorWidth: 6.16, width: 4000
    };
    const thermal = { ...dji, hasCameraOrientation: false, cameraPitch: -90, cameraYaw: 0, model: 'ZH20T', sensor: 'dji zh20t', sensorCategory: 'thermal' };
    const build = properties => buildAllProperties({ entry: { type: ddb.entry.type.GEOIMAGE, path: 'DJI_0018.JPG', properties } });

    it('writes make and model as one Camera row, and leaves out the sensor that only repeats them', () => {
        const props = build(dji);
        expect(props.camera).toBe('DJI FC300S');
        expect(props).not.toHaveProperty('make');
        expect(props).not.toHaveProperty('model');
        expect(props).not.toHaveProperty('sensor');
    });

    it('keeps a sensor that says something else, and does not write a make the model starts with twice', () => {
        const props = build({ make: 'Canon', model: 'Canon EOS 5D', sensor: 'canon full frame' });
        expect(props.camera).toBe('Canon EOS 5D');
        expect(props.sensor).toBe('canon full frame');
        expect(build({ make: 'Parrot' }).camera).toBe('Parrot');
        expect(build({ model: 'FC300S' }).camera).toBe('FC300S');
    });

    it('gives the focal length and the sensor size in mm, with the 35 mm equivalent', () => {
        const props = build(dji);
        expect(props.focalLength).toBe('3.422 mm (35 mm equiv.: 20 mm)');
        expect(props).not.toHaveProperty('focalLength35');
        expect(props.sensorSize).toBe('6.16 x 3.465 mm');
        expect(props).not.toHaveProperty('sensorWidth');
        expect(build({ focalLength: 8, focalLength35: 0 }).focalLength).toBe('8 mm');
        expect(build({ focalLength: 5.2, focalLength35: 24.856 }).focalLength).toBe('5.2 mm (35 mm equiv.: 25 mm)');
        expect(build({ sensorWidth: 13.2 })).toMatchObject({ sensorWidth: '13.2 mm' });
    });

    it('writes pitch, roll and yaw as one row in degrees, and "Not recorded" for a picture without them', () => {
        const props = build(dji);
        expect(props.cameraAngles).toBe('-89.9° / 0° / 45°');
        for (const key of ['cameraPitch', 'cameraRoll', 'cameraYaw', 'hasCameraOrientation']) expect(props).not.toHaveProperty(key);
        expect(build(thermal).cameraAngles).toBe('Not recorded');
        expect(build({ cameraYaw: 10 }).cameraAngles).toBe('- / - / 10°');
        expect(build({ make: 'DJI' })).not.toHaveProperty('cameraAngles');
    });

    it('writes the pose of a 360° picture and the directions with the north they are measured from', () => {
        const props = build({ poseHeading: 270, posePitch: 0, poseRoll: 1.5, gpsImgDirection: 12.5, gpsImgDirectionRef: 'M', gpsTrack: 90, gpsTrackRef: 'T' });
        expect(props.poseAngles).toBe('270° / 0° / 1.5°');
        expect(props.gpsImgDirection).toBe('12.5° (magnetic north)');
        expect(props.gpsTrack).toBe('90° (true north)');
        for (const key of ['poseHeading', 'gpsImgDirectionRef', 'gpsTrackRef']) expect(props).not.toHaveProperty(key);
        expect(build({ gpsTrack: 90, gpsTrackRef: '' }).gpsTrack).toBe('90°');
    });
});

// The bands of a multispectral raster are named as Plant Health names them; a band with no name keeps the colour
// interpretation of the file
describe('the bands of a raster in its properties', () => {
    const file = { path: 'ddb://a/b/m.tif', entry: { path: 'm.tif', type: ddb.entry.type.GEORASTER, properties: { bands: ['Gray', 'Gray', 'Gray', 'Gray', 'Gray'].map(colorInterp => ({ type: 'UInt16', colorInterp })) } } };

    it('are the names given, else the colour interpretation', () => {
        const props = buildAllProperties(file, 'metric', { bandNames: ['Blue', 'Green', 'Red', 'NIR', ''] });
        expect(props.bands.map(bandLabel)).toEqual(['Blue', 'Green', 'Red', 'NIR', 'Gray']);
        expect(buildAllProperties(file).bands.map(bandLabel)).toEqual(['Gray', 'Gray', 'Gray', 'Gray', 'Gray']);
        // The entry is not changed
        expect(file.entry.properties.bands[0].name).toBeUndefined();
    });
});

describe('the properties of a video', () => {
    const video = properties => buildAllProperties({ entry: { type: ddb.entry.type.GEOVIDEO, path: 'DJI_0316.MP4', properties } });
    // As libddb indexes a video with the flight data of a Matrice 3T
    const m3t = {
        altitudeKind: 'absolute', cameraPitch: -29.3, cameraRoll: 0, cameraYaw: -90, duration: 43.6, frameRate: 29.97002997,
        hasCameraOrientation: true, hasCover: true, height: 1080, make: 'DJI', model: 'M3T', relativeAltitude: 100.41,
        telemetry: 'djmd', videoCodec: 'h264', width: 1920
    };

    it('has a row for each fact in words, and none for what is internal', () => {
        const props = video(m3t);
        expect(props).toMatchObject({
            duration: '0:43', 'frame rate': '29.97 fps', codec: 'H.264', resolution: '1920 x 1080 ~ 2.1Mpx',
            'telemetry source': 'Embedded flight data', 'altitude reference': 'reported by the drone',
            'height above take-off': '100.41 m', camera: 'DJI M3T', cameraAngles: '-29.3° / 0° / -90°'
        });
        for (const key of Object.keys(m3t).filter(k => k !== 'duration')) expect(props, key).not.toHaveProperty(key);
    });

    it('has no row for what the video does not have, and keeps the angles that are known', () => {
        const props = video({ hasCover: false, hasCameraOrientation: false, cameraPitch: -30 });
        expect(props.cameraAngles).toBe('-30° / - / -');
        for (const key of ['duration', 'frame rate', 'codec', 'resolution', 'telemetry source', 'altitude reference', 'height above take-off', 'hasCover']) {
            expect(props, key).not.toHaveProperty(key);
        }
    });
});
