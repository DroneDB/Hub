/**
 * The default bands of a raster as every drawer of its tiles reads them: from its info, for a raster of several bands
 * that is no plain colour image, and '' when the info cannot be read.
 */
import { describe, it, expect, vi } from 'vitest';
import ddb from 'ddb';
import { awaitsDefaultBands, readsDefaultBands, readDefaultBands, readBandNames } from './rasterDefaultBands';

const MERGED = ['Blue', 'Green', 'Red', 'NIR', 'Rededge'].map((name, i) => ({ index: i + 1, name }));
const bandsOf = (type, ...colorInterps) => colorInterps.map(colorInterp => ({ type, colorInterp }));
const georaster = bands => ({ path: 'r.tif', type: ddb.entry.type.GEORASTER, properties: { bands } });

describe('readDefaultBands', () => {
    it('reads the info of a raster of several bands and gives the bands named Red, Green and Blue', async () => {
        const dataset = { getRasterInfo: vi.fn(async () => ({ bands: MERGED })) };
        const entry = georaster(bandsOf('UInt16', 'Gray', 'Gray', 'Gray', 'Gray', 'Gray'));
        expect(readsDefaultBands(entry)).toBe(true);
        expect(await readDefaultBands(dataset, 'r.tif', entry)).toBe('3,2,1');
        expect(dataset.getRasterInfo).toHaveBeenCalledWith('r.tif');
    });

    it('reads nothing for a plain colour image, a single band or no entry', async () => {
        const dataset = { getRasterInfo: vi.fn(async () => ({ bands: MERGED })) };
        for (const entry of [georaster(bandsOf('Byte', 'Red', 'Green', 'Blue', 'Alpha')), georaster(bandsOf('Float32', 'Gray')), null]) {
            expect(readsDefaultBands(entry)).toBe(false);
            expect(await readDefaultBands(dataset, 'r.tif', entry)).toBe('');
        }
        expect(dataset.getRasterInfo).not.toHaveBeenCalled();
    });

    it('gives no bands, with a warning, when the info cannot be read', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const dataset = { getRasterInfo: vi.fn(async () => { throw new Error('500'); }) };
        await expect(readDefaultBands(dataset, 'r.tif', georaster(bandsOf('UInt16', 'Gray', 'Gray', 'Gray')))).resolves.toBe('');
        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockRestore();
    });
});

// The properties of a multispectral raster name its bands as Plant Health does (the file says Gray for each)
describe('readBandNames', () => {
    it('gives the names of the info by position, \'\' for a band with none', async () => {
        const dataset = { getRasterInfo: vi.fn(async () => ({ bands: [...MERGED.slice(0, 4), { index: 5 }] })) };
        const entry = georaster(bandsOf('UInt16', 'Gray', 'Gray', 'Gray', 'Gray', 'Gray'));
        expect(await readBandNames(dataset, 'r.tif', entry)).toEqual(['Blue', 'Green', 'Red', 'NIR', '']);
    });

    it('gives none for a raster whose info is not read, and when the read fails', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const dataset = { getRasterInfo: vi.fn(async () => { throw new Error('500'); }) };
        expect(await readBandNames(dataset, 'r.tif', georaster(bandsOf('Byte', 'Red', 'Green', 'Blue')))).toEqual([]);
        expect(await readBandNames(dataset, 'r.tif', georaster(bandsOf('UInt16', 'Gray', 'Gray', 'Gray')))).toEqual([]);
        expect(dataset.getRasterInfo).toHaveBeenCalledTimes(1);
        warn.mockRestore();
    });
});

describe('awaitsDefaultBands', () => {
    const merged = georaster(bandsOf('UInt16', 'Gray', 'Gray', 'Gray', 'Gray', 'Gray'));

    it('holds the tiles of a raster whose default bands are read, until they are known', () => {
        expect(awaitsDefaultBands(merged, undefined, false)).toBe(true);
        expect(awaitsDefaultBands(merged, { colormap: 'viridis' }, false)).toBe(true);
        expect(awaitsDefaultBands(merged, undefined, true)).toBe(false);
    });

    it('does not hold a style that chooses its own bands, nor a raster whose default bands are not read', () => {
        for (const style of [{ bands: '4,3,1' }, { formula: 'NDVI' }, { preset: 'false-color-ir' }]) expect(awaitsDefaultBands(merged, style, false)).toBe(false);
        expect(awaitsDefaultBands(georaster(bandsOf('Byte', 'Red', 'Green', 'Blue')), undefined, false)).toBe(false);
        expect(awaitsDefaultBands(null, undefined, false)).toBe(false);
    });
});
