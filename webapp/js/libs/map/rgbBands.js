// @ts-check
/**
 * The bands a multispectral raster shows as red, green and blue when nobody chose: the bands that are called so. A merged
 * raster keeps the order of its files (Blue, Green, Red, NIR, Rededge), so its red band is not the first one.
 */

/** @typedef {{ r: number, g: number, b: number }} RgbBands  the 1-based band number of each channel */

/** The channels and the name of the band each shows. */
const CHANNEL_NAMES = /** @type {const} */ ([['r', 'red'], ['g', 'green'], ['b', 'blue']]);

/** What the bands show when no band has the name of a channel: the first three */
/** @type {Readonly<RgbBands>} */
export const FIRST_THREE_BANDS = Object.freeze({ r: 1, g: 2, b: 3 });

/**
 * The band each channel shows by default: the first band named Red, Green or Blue (the whole name, any case, so Rededge and
 * Red edge are no red). A channel with no such band shows the band that is its number (the first three bands, as the tiles
 * draw a raster that has none named); with none named at all the first three bands.
 * @param {{ index: number, name?: string }[]|null|undefined} bands  the bands of the raster, as its info lists them
 * @returns {RgbBands}
 */
export function defaultRgbBands(bands) {
    /** @type {RgbBands} */
    const found = { ...FIRST_THREE_BANDS };
    for (const [channel, name] of CHANNEL_NAMES) {
        const band = (bands || []).find(b => typeof b.name === 'string' && b.name.trim().toLowerCase() === name);
        if (band) found[channel] = band.index;
    }
    return found;
}
