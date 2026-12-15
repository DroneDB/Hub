/**
 * Unit tests for libs/openItemDefaults.js and the local-vector gate of
 * libs/build/fileAvailabilityChecker.js (CAD drawings without geolocation).
 * Run with: npx vitest run webapp/js/libs/openItemDefaults.spec.js
 */
import { describe, it, expect, vi } from 'vitest';
import ddb from 'ddb';
import { isLocalVector, defaultViewFor, VIEWERS, defaultViewerFor } from './openItemDefaults';

vi.mock('@/libs/build/buildManager', () => ({ default: {} }));
vi.mock('@/libs/tasks/taskMonitor', () => ({ default: {} }));

const T = ddb.entry.type;
const localDrawing = { type: T.VECTOR, path: 'site.dwg', properties: { georeferenced: false } };
const drawing = (path, vector, georeferenced = false) => ({ type: T.VECTOR, path, properties: { georeferenced, ...(vector && { vector }) } });
const georefDrawing = { type: T.VECTOR, path: 'site.dwg', properties: { georeferenced: true } };
const geojson = { type: T.VECTOR, path: 'roads.geojson', properties: {} };

describe('isLocalVector', () => {
    it('is true only for vectors flagged georeferenced: false', () => {
        expect(isLocalVector(localDrawing)).toBe(true);
        expect(isLocalVector(georefDrawing)).toBe(false);
        expect(isLocalVector(geojson)).toBe(false);
        expect(isLocalVector({ type: T.MODEL, properties: { georeferenced: false } })).toBe(false);
        expect(isLocalVector(null)).toBe(false);
    });
});

describe('defaultViewFor', () => {
    // The table decides: a local drawing opens in the drawing viewer, or in 3D when it has Z. A drawing indexed by an older
    // libddb has no is3d and is 2D; a georeferenced one stays on the map
    it.each([
        ['a local 2D DXF', drawing('plan.dxf', { is3d: false }), 'drawing'],
        ['a local DWG', drawing('plan.dwg', { is3d: false }), 'drawing'],
        ['a local drawing without is3d (older libddb)', drawing('plan.dxf', { units: 'm' }), 'drawing'],
        ['a local drawing without vector properties', localDrawing, 'drawing'],
        ['a local 3D DXF', drawing('cube.dxf', { is3d: true }), 'unified'],
        ['a local 3D DWG', drawing('cube.dwg', { is3d: true }), 'unified'],
        ['a drawing with is3d as text', drawing('cube.dxf', { is3d: 'true' }), 'drawing'],
        ['a georeferenced drawing', drawing('site.dxf', { is3d: false }, true), 'map'],
        ['a georeferenced 3D drawing', drawing('site.dxf', { is3d: true }, true), 'map']
    ])('opens %s in the %s view', (_, entry, view) => {
        expect(defaultViewFor(entry)).toBe(view);
    });

    it('keeps the type default otherwise', () => {
        expect(defaultViewFor(georefDrawing)).toBe('map');
        expect(defaultViewFor(geojson)).toBe('map');
        expect(defaultViewFor({ type: T.POINTCLOUD })).toBe('pointcloud');
        expect(defaultViewFor(undefined)).toBeUndefined();
    });
});

describe('FileAvailabilityChecker.getRequiredArtifact', () => {
    it('gates local drawings on the local metadata and georeferenced vectors on the MVT pyramid', async () => {
        const { default: checker } = await import('@/libs/build/fileAvailabilityChecker');
        const { ArtifactRole } = await import('@/libs/ddb/buildArtifacts');
        expect(checker.getRequiredArtifact(T.VECTOR, 'unified', localDrawing)).toBe(ArtifactRole.VECTOR_LOCAL);
        expect(checker.getRequiredArtifact(T.VECTOR, 'unified', georefDrawing)).toBe(ArtifactRole.VECTOR_MVT);
        expect(checker.getRequiredArtifact(T.VECTOR, 'unified')).toBe(ArtifactRole.VECTOR_MVT);
        expect(checker.getRequiredArtifact(T.VECTOR, 'map', localDrawing)).toBe(ArtifactRole.VECTOR_MVT);
    });
});

describe('the viewer table', () => {
    const viewersOf = entry => VIEWERS.filter(r => r.accepts(entry)).map(r => r.id);

    it('has one row per viewer, each with a Font Awesome icon', () => {
        const ids = VIEWERS.map(r => r.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const row of VIEWERS) expect(row.icon).toMatch(/^fa-(solid|regular) fa-/);
    });

    it('keeps the default views of the types', () => {
        const views = { [T.MARKDOWN]: 'markdown', [T.GEORASTER]: 'map', [T.POINTCLOUD]: 'pointcloud', [T.MODEL]: 'model',
            [T.PANORAMA]: 'panorama', [T.GEOPANORAMA]: 'panorama', [T.VECTOR]: 'map', [T.GAUSSIAN_SPLAT]: 'splat', [T.TILES3D]: 'unified',
            [T.IMAGE]: undefined, [T.GEOIMAGE]: undefined, [T.GENERIC]: undefined, [T.DIRECTORY]: undefined };
        for (const [type, view] of Object.entries(views)) expect(defaultViewFor({ type: Number(type), path: 'x', properties: {} })).toBe(view);
    });

    it('lists the viewers of a file, and its default one', () => {
        expect(viewersOf({ type: T.POINTCLOUD, path: 'c.laz' })).toEqual(['open-map', 'open-pointcloud']);
        expect(defaultViewerFor({ type: T.POINTCLOUD, path: 'c.laz' }).id).toBe('open-pointcloud');
        expect(viewersOf({ type: T.GEOIMAGE, path: 'a.jpg' })).toEqual(['open-map']);
        expect(defaultViewerFor({ type: T.GEOIMAGE, path: 'a.jpg' })).toBeNull();
        expect(defaultViewerFor({ type: T.GENERIC, path: 'r.PDF' })).toMatchObject({ id: 'open-pdf', label: 'Open', icon: 'fa-regular fa-file-pdf' });
    });

    it.each([
        ['a local 2D DXF', drawing('plan.dxf', { is3d: false }), ['open-drawing', 'open-drawing-3d'], 'open-drawing'],
        ['a local 3D DWG', drawing('cube.dwg', { is3d: true }), ['open-drawing', 'open-drawing-3d'], 'open-drawing-3d'],
        ['a local drawing of an older libddb', localDrawing, ['open-drawing', 'open-drawing-3d'], 'open-drawing'],
        ['a georeferenced DXF', drawing('site.dxf', { is3d: false }, true), ['open-map', 'open-drawing'], 'open-map'],
        ['a GeoJSON', geojson, ['open-map'], 'open-map']
    ])('lists the viewers of %s, and its default one', (_, entry, ids, defaultId) => {
        expect(viewersOf(entry)).toEqual(ids);
        expect(defaultViewerFor(entry).id).toBe(defaultId);
    });

    it('opens a .3tz indexed as a generic file in the 3D viewer', () => {
        expect(defaultViewFor({ type: T.GENERIC, path: 'old/site.3tz' })).toBe('unified');
        expect(defaultViewFor({ type: T.GENERIC, path: 'r.pdf' })).toBeUndefined();
    });
});
