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
    return defaultBandsParam(await readInfoBands(dataset, path, entry));
}

/**
 * The bands of a raster as its info lists them (libddb's names: Blue, Green, Red, NIR, Red edge for a sensor it knows),
 * null when it needs no read (readsDefaultBands) or the read failed (warned about).
 * @param {{ getRasterInfo: (path: string) => Promise<any> }} dataset
 * @param {string} path
 * @param {any} entry
 * @returns {Promise<{ index: number, name?: string }[] | null>}
 */
async function readInfoBands(dataset, path, entry) {
    if (!readsDefaultBands(entry)) return null;
    try {
        const info = await dataset.getRasterInfo(path);
        return Array.isArray(info && info.bands) ? info.bands : null;
    } catch (e) {
        console.warn(`Failed to read the bands of ${path}:`, e);
        return null;
    }
}

/**
 * The names of the bands of a raster, as Plant Health and its band selector have them, by position (the first band's
 * name first; '' for a band with none); [] when the info is not read. The properties of the raster show them in place of
 * the colour interpretation of the file (Gray for every band of a multispectral raster).
 * @param {{ getRasterInfo: (path: string) => Promise<any> }} dataset
 * @param {string} path
 * @param {any} entry
 * @returns {Promise<string[]>}
 */
export async function readBandNames(dataset, path, entry) {
    const bands = await readInfoBands(dataset, path, entry);
    if (!bands) return [];
    const names = [];
    for (const band of bands) {
        if (Number.isInteger(band.index) && band.index >= 1) names[band.index - 1] = typeof band.name === 'string' ? band.name.trim() : '';
    }
    return Array.from(names, name => name ?? '');
}
