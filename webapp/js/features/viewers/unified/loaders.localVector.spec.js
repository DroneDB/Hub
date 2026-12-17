/**
 * A CAD drawing without a coordinate system in the 3D viewer: each entity in the colours of its drawing (pure white
 * and black in the colour that reads on the dark scene), at its heights when the drawing is 3D and flat when it is not.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import OlGeoJSON from 'ol/format/GeoJSON';
import OlVectorSource from 'ol/source/Vector';
import ddb from 'ddb';
import { LOADERS, zRangeOf } from './loaders';

const wall = (coordinates, OGR_STYLE) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates }, properties: { OGR_STYLE } });
const hatch = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[0, 0], [4, 0], [4, 3], [0, 0]]] }, properties: { OGR_STYLE: 'BRUSH(fc:#00ff00)' } };

/** Loads a drawing into a fake scene; returns the options the feature collection got and the box the scene framed. */
async function load(features, vector = {}) {
    let options;
    let box;
    class FeatureCollection { constructor(o) { options = o; this.visible = true; } }
    const scene = {
        view: {},
        libs: {
            FeatureCollection, OlVectorSource, OlGeoJSON, THREE,
            Extent: class { constructor(...args) { this.args = args; } },
            CoordinateSystem: { unknown: 'unknown' }
        },
        setupInstance() {},
        instance: { add: async () => {} },
        registerLayer() {},
        frameBox(b) { box = b; }
    };
    const entry = { path: 'plans/site.dxf', type: ddb.entry.type.VECTOR, properties: { georeferenced: false, vector } };
    const dataset = { getFeatures: async () => ({ type: 'FeatureCollection', features }) };
    await LOADERS[ddb.entry.type.VECTOR](scene, entry, dataset);
    return { options, box };
}

const feature = style => ({ get: () => style });

describe('a local drawing in the 3D viewer', () => {
    it('draws each entity in its pen and brush colours, and the walls of colour 7 in white on the dark scene', async () => {
        const { options } = await load([wall([[0, 0], [1, 1]], 'PEN(c:#ff0000)')]);
        expect(options.style(feature('PEN(c:#ff0000)')).stroke.color).toBe('#ff0000');
        expect(options.style(feature('PEN(c:#000000)')).stroke.color).toBe('#ffffff');
        expect(options.style(feature('BRUSH(fc:#00ff00)')).fill.color).toBe('#00ff00');
    });

    it('keeps the style of the scene for an entity with no style string (a build before the styles)', async () => {
        const { options } = await load([wall([[0, 0], [1, 1]])]);
        const base = options.style(feature(undefined));
        expect(base.stroke.lineWidth).toBe(2);
        expect(base.fill.opacity).toBe(0.25);
        expect(options.style(feature(null))).toBe(base);
    });

    it('is flat when the drawing is not 3D, though its vertices carry a Z', async () => {
        const { options, box } = await load([wall([[0, 0, 5], [10, 8, 9]])], { is3d: false });
        expect(options.ignoreZ).toBe(true);
        expect([box.min.z, box.max.z]).toEqual([0, 0]);
    });

    it('is flat when no height is told, as an older build leaves it', async () => {
        const { options } = await load([wall([[0, 0, 5], [10, 8, 9]])]);
        expect(options.ignoreZ).toBe(true);
    });

    it('is drawn at its heights, and framed with them, when it is 3D', async () => {
        const { options, box } = await load([wall([[0, 0, 2], [10, 8, 9]]), hatch], { is3d: true });
        expect(options.ignoreZ).toBe(false);
        expect([box.min.z, box.max.z]).toEqual([2, 9]);
        expect([box.min.x, box.max.x, box.min.y, box.max.y]).toEqual([0, 10, 0, 8]);
    });

    it('is flat when it is 3D by its flag and no vertex has a height', async () => {
        const { options } = await load([wall([[0, 0], [10, 8]])], { is3d: true });
        expect(options.ignoreZ).toBe(true);
    });
});

describe('zRangeOf', () => {
    const read = features => new OlGeoJSON().readFeatures({ type: 'FeatureCollection', features });

    it('is the lowest and the highest Z of the vertices of all the features', () => {
        expect(zRangeOf(read([wall([[0, 0, 3], [1, 1, -2]]), wall([[0, 0, 8], [1, 1, 1]])]))).toEqual({ min: -2, max: 8 });
    });

    it('is null for features with no Z', () => {
        expect(zRangeOf(read([wall([[0, 0], [1, 1]])]))).toBeNull();
        expect(zRangeOf([])).toBeNull();
    });
});
