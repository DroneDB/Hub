/**
 * Helpers shared by the dataset map and the single-file map for rendering MVT vector layers
 * backed by the precomputed `/mvt/{hash}/{z}/{x}/{y}.pbf` tile pyramid served by Registry.
 *
 * Plain JS helpers rather than a feature scope because the surrounding logic of the two
 * maps - selection tracking, listener bookkeeping, zoom-to-extent - differs.
 */
import { VectorTile as VectorTileLayer } from 'ol/layer';
import { VectorTile as VectorTileSource } from 'ol/source';
import MVT from 'ol/format/MVT';
import { Circle as CircleStyle, Fill, Stroke, Style, Text } from 'ol/style';
import Point from 'ol/geom/Point';
import { markRaw } from 'vue';
import { extractFeatureDisplayName } from '@/libs/propertiesUtils';
import { labelAnchor, recordTileFeatures } from '@/libs/map/mvtLabels';

const SELECTED_COLOR_DEFAULT = 'rgba(255, 158, 103, 0.8)';

/**
 * Build the styles bundle for a vector layer (normal + selected variants).
 */
export function createMvtVectorStyles(color, selectedColor = SELECTED_COLOR_DEFAULT) {
    return {
        point: new Style({
            image: new CircleStyle({
                radius: 5,
                fill: new Fill({ color }),
                stroke: new Stroke({ color: 'rgba(255, 255, 255, 0.8)', width: 1.5 })
            })
        }),
        line: new Style({
            stroke: new Stroke({ color, width: 3 })
        }),
        polygon: new Style({
            fill: new Fill({ color: color.replace('0.8', '0.3') }),
            stroke: new Stroke({ color, width: 2 })
        }),
        pointSelected: new Style({
            image: new CircleStyle({
                radius: 6,
                fill: new Fill({ color: selectedColor }),
                stroke: new Stroke({ color: 'rgba(255, 255, 255, 0.8)', width: 2 })
            })
        }),
        lineSelected: new Style({
            stroke: new Stroke({ color: selectedColor, width: 4 })
        }),
        polygonSelected: new Style({
            fill: new Fill({ color: selectedColor.replace('0.8', '0.3') }),
            stroke: new Stroke({ color: selectedColor, width: 3 })
        })
    };
}

function pickStyle(styles, geometryType, selected) {
    const suffix = selected ? 'Selected' : '';
    if (geometryType.includes('Point')) return styles[`point${suffix}`];
    if (geometryType.includes('LineString')) return styles[`line${suffix}`];
    if (geometryType.includes('Polygon')) return styles[`polygon${suffix}`];
    return styles[`point${suffix}`];
}

/**
 * Build a style function compatible with RenderFeature emitted by MVT.
 *
 * @param {object} opts
 * @param {object} opts.styles    Result of createMvtVectorStyles().
 * @param {() => number} opts.getZoom         Returns the current map zoom (for labels).
 * @param {() => boolean} [opts.isSelected]   Optional, when omitted features are always
 *                                            rendered with the base styles.
 * @param {number} [opts.labelMinZoom=16]     Zoom threshold above which labels are drawn: the name of a
 *                                            feature, once per feature (libs/map/mvtLabels).
 * @param {(feature: any, resolution: number, selected: boolean) => any} [opts.cad]  The styler of a CAD
 *                                            drawing (libs/map/cadMapStyle): it draws the features that
 *                                            carry a style string, and answers undefined for the others,
 *                                            which keep the usual style.
 */
export function createMvtStyleFunction({ styles, getZoom, isSelected, labelMinZoom = 16, cad }) {
    return function styleFn(feature, resolution) {
        const selected = typeof isSelected === 'function' ? !!isSelected() : false;
        if (cad) {
            const drawn = cad(feature, resolution, selected);
            if (drawn !== undefined) return drawn;
        }
        const geometryType = feature.getType
            ? feature.getType()
            : (feature.getGeometry ? feature.getGeometry().getType() : 'Point');
        const base = pickStyle(styles, geometryType, selected);
        const style = base.clone();

        const zoom = typeof getZoom === 'function' ? getZoom() : 0;
        if (zoom < labelMinZoom) return style;
        const label = extractFeatureDisplayName(feature.getProperties(), null);
        if (!label || label === 'Unknown feature') return style;
        // Once per feature, though its pieces are in several tiles (libs/map/mvtLabels)
        const anchor = labelAnchor(feature);
        if (!anchor) return style;
        return [style, new Style({
            geometry: new Point(anchor),
            text: new Text({
                text: label,
                font: 'bold 0.75rem Arial, Helvetica, sans-serif',
                fill: new Fill({ color: '#000' }),
                stroke: new Stroke({ color: '#fff', width: 3 }),
                offsetY: -15,
                textAlign: 'center',
                overflow: true
            })
        })];
    };
}

/**
 * Build a VectorTileLayer + VectorTileSource backed by the given MVT URL template.
 *
 * @param {number} [opts.maxZoom=18]  Maximum zoom at which tiles are requested.
 *                                     Set to the pyramid's actual maxzoom so OL
 *                                     uses tile overzoom instead of requesting
 *                                     non-existent high-zoom tiles.
 * @param {boolean} [opts.declutter=true]  Hide the texts and symbols that overlap. A CAD drawing draws them
 *                                     all (its texts overlap on purpose), so it turns this off.
 * @returns {{ layer: VectorTileLayer, source: VectorTileSource }}
 */
export function createMvtVectorLayer({ urlTemplate, styleFunction, useMarkRaw = false, maxZoom = 18, declutter = true }) {
    const source = new VectorTileSource({
        format: new MVT(),
        url: urlTemplate,
        minZoom: 0,
        maxZoom,
        overlaps: false
    });

    // lifetime: owner - the source is made here and goes with its layer
    source.on('tileloadend', e => recordTileFeatures(/** @type {any} */ (e.tile)));

    const layerInstance = new VectorTileLayer({
        source,
        declutter,
        style: styleFunction
    });

    const layer = useMarkRaw ? markRaw(layerInstance) : layerInstance;
    return { layer, source };
}

/**
 * Fetch TileJSON metadata from the MVT endpoint served by Registry.
 *
 * @param {object} ddbEntry  A ddb.Entry instance (must expose getMvtMetadataUrl()).
 * @returns {Promise<{ maxZoom: number, bounds: number[]|null }>}
 *   - maxZoom: the tile pyramid's maxzoom (defaults to 18 on error / missing field)
 *   - bounds:  [minLon, minLat, maxLon, maxLat] in WGS84, or null when unavailable
 */
export async function fetchMvtMetadata(ddbEntry) {
    try {
        const resp = await ddbEntry.dataset.registry.fetchRaw(ddbEntry.getMvtMetadataUrl());
        if (!resp.ok) return { maxZoom: 18, bounds: null };
        const meta = await resp.json();
        return {
            maxZoom: meta.maxzoom != null ? meta.maxzoom : 18,
            bounds: meta.bounds ? meta.bounds.split(',').map(Number) : null
        };
    } catch (err) {
        console.warn('Could not fetch MVT metadata:', err);
        return { maxZoom: 18, bounds: null };
    }
}
