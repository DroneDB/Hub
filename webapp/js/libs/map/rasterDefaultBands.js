// @ts-check
/**
 * The default bands of a raster as every drawer of its tiles reads them: the live map when it seeds its layers, and the
 * drawers outside it (the maps of a report) for the layers of a stored view. Each applies them with withDefaultBands, so a
 * raster whose red band is not the first one (a merged multispectral raster: Blue, Green, Red, ...) is drawn the same
 * everywhere, and a style that chooses its own bands keeps them.
 */
import { isPlantHealthCapable } from '@/libs/entryTypes';
import { choosesBands, defaultBandsParam, isPlainColourImage } from '@/libs/map/rgbBands';

/**
 * Whether the info of a raster is read for its default bands: a raster of several bands (one that Plant Health styles)
 * that is no plain colour image, whose default is the first three bands without reading anything.
 * @param {any} entry
 */
export function readsDefaultBands(entry) {
    return !!entry && isPlantHealthCapable(entry) && !isPlainColourImage(entry.properties && entry.properties.bands);
}

/**
 * Whether the tiles of a raster wait for its default bands before any is asked for: they are read for it
 * (readsDefaultBands), they are not known yet, and its style chooses none of its own (bands, a formula, a preset), so
 * its tiles will be drawn with them. Asking for its tiles before would ask every tile twice, the plain ones (the first
 * three bands, the wrong colours of a Blue, Green, Red raster) and then again with the default bands.
 * @param {any} entry  the entry of the raster
 * @param {Record<string, any>|null|undefined} style  the style kept for it
 * @param {boolean} known  its default bands were read (or the read failed: it has none)
 */
export function awaitsDefaultBands(entry, style, known) {
    return !known && readsDefaultBands(entry) && !choosesBands(style);
}

/**
 * The default bands of a raster (defaultBandsParam of its info), '' when it has none or needs no read
 * (readsDefaultBands). A failed read is warned about and gives '': the tiles are drawn as they are with no default, and
 * whatever draws them goes on.
 * @param {{ getRasterInfo: (path: string) => Promise<any> }} dataset
 * @param {string} path
 * @param {any} entry  the entry of the raster
 * @returns {Promise<string>}
 */
export async function readDefaultBands(dataset, path, entry) {
    if (!readsDefaultBands(entry)) return '';
    try {
        const info = await dataset.getRasterInfo(path);
        return defaultBandsParam(info && info.bands);
    } catch (e) {
        console.warn(`Failed to read the default bands of ${path}:`, e);
        return '';
    }
}
