/**
 * The default bands of a raster as every drawer of its tiles reads them: from its info, for a raster of several bands
 * that is no plain colour image, and '' when the info cannot be read.
 */
import { describe, it, expect, vi } from 'vitest';
import ddb from 'ddb';
import { readsDefaultBands, readDefaultBands } from './rasterDefaultBands';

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
