// @ts-check
/**
 * The bands a multispectral raster shows as red, green and blue when nobody chose: the bands that are called so. A merged
 * raster keeps the order of its files (Blue, Green, Red, NIR, Rededge), so its red band is not the first one. The names
 * are those of libddb's raster info (`bands`), which names the bands of a sensor it knows even without descriptions; its
 * `autoBands` is the band filter of the formulas (which symbols the raster has, not where they are) and gives no mapping.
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

/**
 * The `bands` parameter of the tiles for a mapping: "r,g,b".
 * @param {RgbBands} rgb
 */
export function bandsParam({ r, g, b }) {
    return `${r},${g},${b}`;
}

/**
 * The `bands` parameter the tiles of a raster are asked with when nobody chose bands: its default mapping
 * (defaultRgbBands), or '' when the tiles asked with no parameter draw that mapping already (the first three bands: the
 * server's plain tile) or the raster has fewer than three bands to map.
 * @param {{ index: number, name?: string }[]|null|undefined} bands  the bands of the raster, as its info lists them
 */
export function defaultBandsParam(bands) {
    if (!Array.isArray(bands) || bands.length < 3) return '';
    const param = bandsParam(defaultRgbBands(bands));
    return param === bandsParam(FIRST_THREE_BANDS) ? '' : param;
}

/**
 * Whether a style chooses the bands its tiles draw: bands of its own, a formula, or a preset (which maps its own bands).
 * @param {Record<string, any>|null|undefined} style
 */
export const choosesBands = style => !!style && !!(style.bands || style.formula || style.preset);

/**
 * The style the tiles of a raster are drawn with: the style kept for it, with the default bands of the raster
 * (defaultBandsParam) when it chooses none. The default bands are what the band selector shows with no choice, so the
 * map draws what the panel says; they are no choice of the user's, so the style kept (what a saved view records) never
 * holds them, and a view saved with no band choice opens unchanged. withoutDefaultBands is the other side of this rule.
 * @param {Record<string, any>|null|undefined} style  the style kept for the raster
 * @param {string} defaultBands  defaultBandsParam of the raster, '' when it has none or they are not known yet
 * @returns {Record<string, any>|null|undefined}
 */
export function withDefaultBands(style, defaultBands) {
    if (!defaultBands || choosesBands(style)) return style;
    return { ...(style || {}), bands: defaultBands };
}

/**
 * The style to keep for what a panel chose: bands that are the default of the raster are no band choice, as the tiles
 * draw them anyway (withDefaultBands), so picking the bands the selector showed changes no view.
 * @param {Record<string, any>|null|undefined} style  the style the panel chose
 * @param {string} defaultBands  defaultBandsParam of the raster
 * @returns {Record<string, any>|null|undefined}
 */
export function withoutDefaultBands(style, defaultBands) {
    if (!style || !defaultBands || style.bands !== defaultBands || style.formula || style.preset) return style;
    const kept = { ...style };
    delete kept.bands;
    return kept;
}

/** The colour interpretations of the first three bands of a plain colour image */
const PLAIN_COLOURS = ['Red', 'Green', 'Blue'];

/**
 * Whether the bands an entry lists are those of a plain colour image: three bands of bytes, or four with an alpha band
 * last, interpreted as Red, Green and Blue. libddb matches no sensor profile to such an image and names its bands by their
 * colour interpretation, so its default bands are the first three: the map need not read its info to know.
 * @param {{ type?: string, colorInterp?: string }[]|null|undefined} entryBands  the bands of the entry's properties
 */
export function isPlainColourImage(entryBands) {
    if (!Array.isArray(entryBands)) return false;
    const layout = entryBands.length === 3 || (entryBands.length === 4 && entryBands[3]?.colorInterp === 'Alpha');
    return layout && entryBands.every(b => b?.type === 'Byte') && PLAIN_COLOURS.every((c, i) => entryBands[i]?.colorInterp === c);
}
