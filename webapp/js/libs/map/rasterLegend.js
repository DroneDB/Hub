// @ts-check
/**
 * The colour legend of a styled raster on the map (the `RasterLegend`): what it draws is derived
 * from the style of the layer (`vizParams`: colormap, rescale, formula), which saved views already keep, so it needs no
 * state of its own and shows in a saved view and in an embed. One function turns the style into the model the component
 * draws; the numbers are written by the raster value formatter with the unit of the raster.
 */
import { colormap, colormapGradient } from '@/libs/map/colormaps';
import { rasterValueParts, rasterUnitSymbol } from '@/libs/map/rasterUnit';
import { machineRange } from '@/libs/rescale';
import { defaultRescale } from '@/libs/map/defaultVizParams';

/**
 * @typedef {{ colormap?: string, rescale?: string, formula?: string, rescaleUnit?: string }} LayerStyle  the vizParams a layer is drawn with
 * @typedef {{ path: string, name?: string, visible?: boolean, placeholder?: unknown }} LayerRow  a row of the layer list; one with a
 *             `placeholder` is a layer that is not on the map (a missing file, one that cannot be drawn or is still being built)
 * @typedef {{ path: string, name: string, colormap: string, colormapName: string, discrete: boolean, min: number, max: number,
 *             formula: string, rescaleUnit?: string }} LegendLayer  a layer that has a legend: its colormap and the range the colours
 *             span (in `rescaleUnit` when the rescale was written in another temperature unit than the formula's)
 * @typedef {LegendLayer & { unit: string, gradient: string, minText: string, maxText: string, label: string }} LegendEntry
 */

/** The formulas that give a temperature, and the unit each gives */
const FORMULA_UNITS = new Map([['CELSIUS', '°C'], ['KELVIN', 'K'], ['FAHRENHEIT', '°F']]);

/**
 * The rows that are on the map and have a style with a colormap: the visible ones that are drawn (a placeholder row
 * keeps the place of a layer that is not on the map, and has no legend), top first, each with its style.
 * @param {LayerRow[]|null|undefined} rows
 * @param {Record<string, LayerStyle>|null|undefined} styles
 * @returns {{ row: LayerRow, style: LayerStyle }[]}
 */
function coloured(rows, styles) {
    /** @type {{ row: LayerRow, style: LayerStyle }[]} */
    const found = [];
    for (const row of rows || []) {
        if (row.visible === false || row.placeholder) continue;
        const style = styles && styles[row.path];
        if (style && style.colormap) found.push({ row, style });
    }
    return found;
}

/**
 * The rasters whose legend needs the range of their values: a colormap with no rescale of its own, on a raster without
 * a formula (a formula changes the values, and its range is that of the index or the unit it gives). The server stretches
 * such a layer to its own range, which the value info of the raster tells.
 * @param {LayerRow[]|null|undefined} rows  the layer list, top first
 * @param {Record<string, LayerStyle>|null|undefined} styles  the style of each layer by path
 * @returns {string[]}  the paths
 */
export function automaticRangePaths(rows, styles) {
    return coloured(rows, styles).filter(({ style }) => !style.rescale && !style.formula).map(({ row }) => row.path);
}

/**
 * The layers that have a legend, top first: the visible layers that are on the map, whose style has a colormap and a range
 * to stretch to. A layer without a style (its own colours), one that is not on the map, or one without a range (the
 * server's own stretch) that is not known either (`automatic`), has none.
 * @param {LayerRow[]} rows  the layer list, top first
 * @param {Record<string, LayerStyle>|null|undefined} styles  the style of each layer by path
 * @param {Record<string, { min: number, max: number }|null|undefined>} [automatic]  the range the server stretches a layer without
 *   a rescale to, by path (`automaticRange` of its value info)
 * @returns {LegendLayer[]}
 */
export function legendLayers(rows, styles, automatic = {}) {
    /** @type {LegendLayer[]} */
    const layers = [];
    for (const { row, style } of coloured(rows, styles)) {
        // The machine value, which has an exponent for a very small range ("1e-7,2e-7")
        const range = style.rescale ? machineRange(style.rescale) : (style.formula ? null : automatic[row.path]);
        if (!range) continue;
        const { min: lo, max: hi } = range;
        const map = colormap(/** @type {string} */ (style.colormap));
        if (map.colors.length === 0) continue;
        layers.push({
            path: row.path,
            name: row.name || row.path,
            colormap: /** @type {string} */ (style.colormap),
            colormapName: map.name,
            discrete: !!map.discrete,
            min: lo,
            max: hi,
            formula: style.formula || '',
            ...(style.rescaleUnit ? { rescaleUnit: style.rescaleUnit } : {})
        });
    }
    return layers;
}

/**
 * The range the server stretches a raster to when the layer has no rescale: the default stretch of its value info (ddb's,
 * the one a layer is seeded with), or null for a raster that has none (several bands, no values).
 * @param {Parameters<typeof defaultRescale>[0]} info  what the Registry's raster value info says of the raster
 * @returns {{ min: number, max: number }|null}
 */
export function automaticRange(info) {
    return machineRange(defaultRescale(info));
}

/**
 * The unit of the values a layer shows: that of its thermal formula (°C, K, °F); none for a vegetation index; else the unit
 * of the raster (the legend shows the unit of the values the tiles are drawn in). A thermal layer whose rescale was
 * written in another temperature unit (`rescaleUnit`, kept across a change of the unit) has its range in that unit.
 * @param {{ formula?: string, rescaleUnit?: string }} layer
 * @param {string|null|undefined} rasterUnit  the unit of the raster, when it is known: `defaultVizParams(info).unit` of its value info
 * @returns {string}
 */
export function legendUnit(layer, rasterUnit) {
    if (layer.formula) {
        const unit = FORMULA_UNITS.get(layer.formula.toUpperCase());
        if (!unit) return '';
        const rescaleUnit = rasterUnitSymbol(layer.rescaleUnit);
        return [...FORMULA_UNITS.values()].includes(rescaleUnit) ? rescaleUnit : unit;
    }
    return rasterUnitSymbol(rasterUnit);
}

/**
 * What the legend of a layer draws: the colour bar and the two ends of its range, written with the unit.
 * @param {LegendLayer} layer
 * @param {string|null|undefined} rasterUnit  see legendUnit
 * @returns {LegendEntry}
 */
export function legendEntry(layer, rasterUnit) {
    const unit = legendUnit(layer, rasterUnit);
    const minText = rasterValueParts(layer.min, unit).text;
    const maxText = rasterValueParts(layer.max, unit).text;
    return {
        ...layer,
        unit,
        gradient: colormapGradient(colormap(layer.colormap).colors, layer.discrete),
        minText,
        maxText,
        label: `${layer.name}: ${layer.colormapName} colours from ${minText} to ${maxText}`
    };
}
