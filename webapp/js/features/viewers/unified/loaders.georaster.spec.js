/**
 * A georaster in the 3D viewer is drawn as the map draws it with no style chosen: a merged multispectral raster whose
 * bands are Blue, Green, Red, ... shows its red, green and blue bands; an unnamed raster and a plain colour image show
 * the plain tiles (a plain colour image with no read of its info), and so does a raster whose info cannot be read.
 */
import { describe, it, expect, vi } from 'vitest';
import ddb from 'ddb';
import Dataset from '@/libs/ddb/dataset';
import { LOADERS, georasterTileUrl } from './loaders';

const MERGED = ['Blue', 'Green', 'Red', 'NIR', 'Rededge'].map((name, i) => ({ index: i + 1, name }));
const UNNAMED = [1, 2, 3, 4].map(index => ({ index, name: '' }));
const bandsOf = (type, ...colorInterps) => colorInterps.map(colorInterp => ({ type, colorInterp }));
const georaster = bands => ({ path: 'f/ortho.tif', hash: 'h1', type: ddb.entry.type.GEORASTER, properties: { bands } });
const MULTISPECTRAL = georaster(bandsOf('UInt16', 'Gray', 'Gray', 'Gray', 'Gray', 'Gray'));
const PLAIN_COLOUR = georaster(bandsOf('Byte', 'Red', 'Green', 'Blue', 'Alpha'));

/** A dataset whose tile addresses are the real ones, its raster info `info` (an Error: the read fails) */
function datasetWith(info) {
    const dataset = new Dataset(/** @type {any} */ ({ remote: 'hub.test', url: '' }), 'acme', 'site');
    dataset.getRasterInfo = vi.fn(async () => {
        if (info instanceof Error) throw info;
        return info;
    });
    return dataset;
}

const plainUrl = dataset => dataset.tileUrl('f/ortho.tif', '{z}', '{x}', '{y}', { hash: 'h1' });

describe('the tiles of a georaster in the 3D viewer', () => {
    it('are drawn with the bands named Red, Green and Blue of a merged multispectral raster', async () => {
        const dataset = datasetWith({ bands: MERGED });
        const url = await georasterTileUrl(dataset, MULTISPECTRAL);
        expect(url).toBe(dataset.tileExUrl('f/ortho.tif', '{z}', '{x}', '{y}', { bands: '3,2,1' }));
        expect(url).toContain('/tiles-ex/{z}/{x}/{y}');
        expect(url).toContain(`bands=${encodeURIComponent('3,2,1')}`);
        expect(dataset.getRasterInfo).toHaveBeenCalledWith('f/ortho.tif');
    });

    it('are the plain tiles of an unnamed raster', async () => {
        const dataset = datasetWith({ bands: UNNAMED });
        expect(await georasterTileUrl(dataset, MULTISPECTRAL)).toBe(plainUrl(dataset));
    });

    it('are the plain tiles of a plain colour image, whose info is not read', async () => {
        const dataset = datasetWith({ bands: MERGED });
        expect(await georasterTileUrl(dataset, PLAIN_COLOUR)).toBe(plainUrl(dataset));
        expect(dataset.getRasterInfo).not.toHaveBeenCalled();
    });

    it('are the plain tiles when the info cannot be read', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const dataset = datasetWith(new Error('500'));
        expect(await georasterTileUrl(dataset, MULTISPECTRAL)).toBe(plainUrl(dataset));
        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockRestore();
    });

    it('is the address the loader gives the layer of the raster', async () => {
        const sources = [];
        class XYZ { constructor(options) { sources.push(options); } }
        class TiledImageSource { constructor(options) { this.options = options; } }
        class ColorLayer { constructor(options) { this.options = options; this.visible = true; } }
        const scene = {
            view: {},
            libs: { XYZ, TiledImageSource, ColorLayer, CoordinateSystem: { epsg3857: 'EPSG:3857' } },
            computeExtent: () => ({ extent: {} }),
            setupInstance() {},
            addBasemap() {},
            map: { addLayer() {} },
            registerLayer() {},
            frameExtent() {}
        };
        const dataset = datasetWith({ bands: MERGED });
        await LOADERS[ddb.entry.type.GEORASTER](scene, MULTISPECTRAL, dataset);
        expect(sources).toHaveLength(1);
        expect(sources[0].url).toBe(dataset.tileExUrl('f/ortho.tif', '{z}', '{x}', '{y}', { bands: '3,2,1' }));
    });
});
