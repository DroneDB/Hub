/**
 * Whether a point cloud has a place on the Earth, from its entry. The rule imports nothing, so the dataset page, which
 * asks it for Open Map and the properties of a cloud, does not load proj4 and the map libraries with it.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { isPointCloudLocated } from './pointCloudLocation';
import { isPointCloudLocated as fromPointCloudGeometry } from './pointCloudGeometry';

/** The import statements of a module of this folder (an import or an export from another module), read from its source */
const importsOf = file => fs.readFileSync(path.join(__dirname, file), 'utf8')
    .match(/^\s*(?:import|export)\b[^;]*?\bfrom\s+['"][^'"]+['"]|^\s*import\s+['"][^'"]+['"]/gm) ?? [];

describe('isPointCloudLocated', () => {
    const polygon = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }, properties: {} };

    it('is true for a cloud with the footprint the map draws it by', () => {
        expect(isPointCloudLocated({ polygon_geom: polygon })).toBe(true);
    });

    it('is false for a cloud libddb recorded no footprint for, and for no entry', () => {
        expect(isPointCloudLocated({ polygon_geom: null, point_geom: null })).toBe(false);
        expect(isPointCloudLocated({})).toBe(false);
        expect(isPointCloudLocated(null)).toBe(false);
        expect(isPointCloudLocated(undefined)).toBe(false);
    });
});

describe('the location rule as a module', () => {
    it('imports nothing, so that what imports it does not load proj4 or the map libraries', () => {
        expect(importsOf('pointCloudLocation.js')).toEqual([]);
    });

    it('is the one pointCloudGeometry gives to the code that imports it from there', () => {
        expect(fromPointCloudGeometry).toBe(isPointCloudLocated);
    });
});
