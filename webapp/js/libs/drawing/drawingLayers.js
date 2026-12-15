// @ts-check
/**
 * The rows of the layer panel of the drawing viewer, from the layers dxf-viewer reports.
 */

/**
 * @typedef {object} LayerRow
 * @property {string} name  the layer as the drawing spells it: what dxf-viewer takes to show or hide it
 * @property {string} label  the text of its checkbox (never HTML: the name comes from the file)
 * @property {string} color  CSS colour of its swatch, as drawn on the current background
 * @property {boolean} visible
 */

/** The label of a layer that has no name. */
export const UNNAMED_LAYER = '(no name)';

/** @param {number} rgb  0xRRGGBB @returns {string} */
export function cssColor(rgb) {
    return `#${(rgb & 0xffffff).toString(16).padStart(6, '0')}`;
}

/**
 * @param {Iterable<{ name: string, displayName?: string, color: number, visible: boolean }>} layers  `GetLayers(true)`:
 *   the layers that have entities
 * @returns {LayerRow[]}
 */
export function layerRows(layers) {
    return Array.from(layers, layer => ({
        name: layer.name,
        label: layer.displayName || layer.name || UNNAMED_LAYER,
        color: cssColor(layer.color),
        visible: layer.visible
    }));
}
