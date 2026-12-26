/**
 * Unit tests for libs/propertyGroups.js: the sections of the properties table of a file.
 * Run with: npx vitest run webapp/js/libs/propertyGroups.spec.js
 */
import { describe, it, expect } from 'vitest';
import ddb from 'ddb';
import { groupProperties, propertyLabel, PROPERTY_GROUPS } from './propertyGroups';
import { buildAllProperties, tidyProperties } from './propertiesUtils';

const T = ddb.entry.type;

// The rows of an entry as the properties table gets them: built, then tidied
const sectionsOf = (entry, units) => groupProperties(tidyProperties(buildAllProperties({ entry }, units)), entry.type);
const layout = sections => sections.map(s => [s.label, s.rows.map(r => r.key)]);

// As libddb indexes DJI_0018.JPG of the test data, with a GPS fix and a flight speed
const picture = {
    type: T.GEOIMAGE, path: 'images/DJI_0018.JPG', size: 3_900_000, mtime: 1763883815, hash: 'abc',
    point_geom: { type: 'Feature', crs: { type: 'name', properties: { name: 'EPSG:4326' } }, geometry: { type: 'Point', coordinates: [-91.99, 46.84, 198.61] }, properties: {} },
    properties: {
        cameraPitch: -90, cameraRoll: 0, cameraYaw: 45, captureTime: 1466717519000, focalLength: 3.42, focalLength35: 20, hasCameraOrientation: true,
        height: 2250, make: 'DJI', model: 'FC300S', orientation: 1, sensor: 'dji fc300s', sensorHeight: 3.465, sensorWidth: 6.16, width: 4000,
        flightSpeed: 5, gpsXYAccuracy: 1.5, gpsDop: 0.8
    }
};

describe('groupProperties', () => {
    it('puts the rows of a picture under File, Location, Camera, Orientation and Flight, in the order of each section', () => {
        expect(layout(sectionsOf(picture))).toEqual([
            ['File', ['type', 'path', 'size', 'modified', 'captureTime']],
            ['Location', ['coordinates', 'altitude', 'gpsXYAccuracy', 'gpsDop']],
            ['Camera', ['camera', 'focalLength', 'sensorSize', 'Dimensions']],
            ['Orientation', ['cameraAngles']],
            ['Flight', ['flightSpeed']]
        ]);
    });

    it('puts the section that says most about a file right after File', () => {
        const raster = { type: T.GEORASTER, path: 'ortho.tif', size: 10, properties: { bands: [{ colorInterp: 'Red' }], width: 10, height: 10, hasMask: true, projection: 'x' } };
        expect(layout(sectionsOf(raster))).toEqual([
            ['File', ['type', 'path', 'size']],
            ['Raster', ['Dimensions', 'bands', 'hasMask']]
        ]);
        const cloud = { type: T.POINTCLOUD, path: 'a.laz', point_geom: picture.point_geom, properties: { pointCount: 5, dimensions: ['X'], crsStatus: 'projected', projection: 'x' } };
        expect(layout(sectionsOf(cloud)).map(([label]) => label)).toEqual(['File', 'Point Cloud', 'Location']);
        const vector = { type: T.VECTOR, path: 'a.geojson', point_geom: picture.point_geom, properties: { vector: { driver: 'GeoJSON' } } };
        expect(layout(sectionsOf(vector)).map(([label]) => label)).toEqual(['File', 'Vector', 'Location']);
        const tiles = { type: T.TILES3D, path: 'tileset.json', properties: { geometricError: 10, tilesetVersion: '1.1', georeferenced: true } };
        expect(layout(sectionsOf(tiles)).map(([label]) => label)).toEqual(['File', '3D', 'Location']);
    });

    it('shows a key it does not know under Other, last, in the order of the object', () => {
        const entry = { type: T.GEOIMAGE, path: 'a.jpg', properties: { zeta: 1, alpha: 2, make: 'DJI' } };
        const sections = sectionsOf(entry);
        expect(sections.at(-1)).toMatchObject({ id: 'other', label: 'Other' });
        expect(sections.at(-1).rows.map(r => r.key)).toEqual(['zeta', 'alpha']);
    });

    it('shows each key of the stored metadata as a row of its own under Metadata, before Other', () => {
        const entry = { type: T.GENERIC, path: 'a.txt', properties: { meta: { tags: { data: ['a'] }, note: { data: 'x' } }, custom: 1 } };
        const sections = sectionsOf(entry);
        expect(layout(sections).slice(1)).toEqual([['Metadata', ['metadata:tags', 'metadata:note']], ['Other', ['custom']]]);
        expect(sections[1].rows[1]).toEqual({ key: 'metadata:note', label: 'note', value: { data: 'x' } });
    });

    // The photo viewer's Information panel: the docs say it has a Thermal group
    it('puts the fields of a radiometric picture in a Thermal section of their own, after Camera, one row each', () => {
        const thermal = { sensor: 'FLIR XT2', range: '-21.2 °C to 4.5 °C', emissivity: '0.95', 'object distance': '0.0 m' };
        const sections = groupProperties({ type: 'GeoImage', camera: 'FLIR XT2', focalLength: '13 mm', thermal }, T.GEOIMAGE);
        expect(layout(sections)).toEqual([
            ['File', ['type']], ['Camera', ['camera', 'focalLength']],
            ['Thermal', ['thermal:sensor', 'thermal:range', 'thermal:emissivity', 'thermal:object distance']]
        ]);
        expect(sections[2]).toMatchObject({ id: 'thermal', icon: 'fa-solid fa-temperature-half' });
        expect(sections[2].rows[3]).toEqual({ key: 'thermal:object distance', label: 'object distance', value: '0.0 m' });
    });

    it('leaves out the sections without rows, and takes the type as a string or none', () => {
        expect(groupProperties({}, null)).toEqual([]);
        expect(groupProperties({ Dimensions: '1 x 1' }, String(T.GEORASTER))[0].id).toBe('raster');
        expect(groupProperties({ Dimensions: '1 x 1' }, null)[0].id).toBe('camera');
    });

    it('has a named section for every property libddb writes', () => {
        // The keys of entry.properties that libddb's entry handlers write (src/library/entry_handler_*.cpp)
        const written = {
            bandName: 'NIR', bands: [], cameraPitch: 0, cameraRoll: 0, cameraRollAxis: 'forward', cameraYaw: 0, captureTime: 1, centralWavelength: 842,
            croppedHeight: 1, croppedWidth: 1, croppedX: 0, croppedY: 0, crsStatus: 'projected', dimensions: [], flightSpeed: 1, flightSpeed3D: 1,
            flightSpeedX: 1, flightSpeedY: 1, flightSpeedZ: 1, focalLength: 1, focalLength35: 1, geometricError: 1, georef: {}, georeferenced: true,
            geotransform: [0, 1, 0, 0, 0, -1], gpsDop: 1, gpsImgDirection: 1, gpsImgDirectionRef: 'T', gpsTrack: 1, gpsTrackRef: 'T', gpsXYAccuracy: 1,
            gpsZAccuracy: 1, hasCameraOrientation: true, hasMask: false, height: 1, make: 'DJI', model: 'M', orientation: 1, pointCount: 1, poseHeading: 0,
            posePitch: 0, poseRoll: 0, projection: 'x', projectionType: 'equirectangular', sensor: 'other', sensorCategory: 'thermal', sensorHeight: 1,
            sensorWidth: 1, tilesetVersion: '1.0', vector: {}, warning: 'w', warningCode: 'c', width: 1
        };
        // The warning is not a row: the table shows it above the sections
        const { warning, ...rows } = tidyProperties(buildAllProperties({ entry: { type: T.GEOIMAGE, path: 'a.jpg', properties: written } }));
        expect(warning).toBe('w');
        expect(groupProperties(rows, T.GEOIMAGE).find(s => s.id === 'other')).toBeUndefined();
    });

    it('gives each section an icon of its own, the type icon for the sections of a kind of file', () => {
        const iconsOf = PROPERTY_GROUPS.map(g => g.icon);
        expect(iconsOf.every(i => typeof i === 'string' && i.length > 0)).toBe(true);
        expect(new Set(iconsOf).size).toBe(iconsOf.length);
        expect(PROPERTY_GROUPS.find(g => g.id === 'pointCloud').icon).toBe('fa-solid fa-braille');
        expect(sectionsOf(picture)[0].icon).toBe('fa-regular fa-file');
    });

    it('lists each key in one section only, but the size of a file, which is a picture\'s or a raster\'s, and the resolution, which is a video\'s or a raster\'s', () => {
        const keys = PROPERTY_GROUPS.flatMap(g => g.keys).filter(k => k !== 'Dimensions' && k !== 'resolution');
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('puts the rows of a video under Video, right after File, and the resolution of a raster under Raster', () => {
        const video = {
            type: ddb.entry.type.GEOVIDEO, path: 'a.mp4', size: 1,
            properties: { duration: 12, width: 1920, height: 1080, telemetry: 'srt', make: 'DJI', model: 'M3T' }
        };
        const sections = sectionsOf(video);
        expect(sections.map(s => s.id)).toEqual(['file', 'video', 'camera']);
        expect(sections[1].rows.map(r => r.key)).toEqual(['duration', 'resolution', 'telemetry source']);
        expect(groupProperties({ resolution: '5 cm/px' }, ddb.entry.type.GEORASTER).map(s => s.id)).toEqual(['raster']);
    });
});

describe('propertyLabel', () => {
    it('names the keys a camel-case split reads badly, and beautifies the others', () => {
        expect(propertyLabel('gpsDop')).toBe('GPS DOP');
        expect(propertyLabel('gpsXYAccuracy')).toBe('GPS Horizontal Accuracy');
        expect(propertyLabel('cameraAngles')).toBe('Pitch / Roll / Yaw');
        expect(propertyLabel('flightSpeed3D')).toBe('Flight Speed (3D)');
        expect(propertyLabel('focalLength')).toBe('Focal Length');
        expect(propertyLabel('pointCount')).toBe('Point Count');
    });
});
