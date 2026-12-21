/**
 * Feature scope for Plant Health (multispectral visualization) functionality.
 * Shared by the dataset map and the single-file map (MapCore).
 *
 * Requirements:
 * - Component must have `this.dataset` (Dataset instance)
 * - Component must have a rasterLayer (LayerGroup) with tile layers
 * - Component must import and register PlantHealthPanel component
 * - Component must call `this.refreshRasterLayers()` when vizParams change
 */
import { createRasterSource, sameVizParams, rasterLayerPath, releaseRasterTiles } from '@/libs/map/rasterLayers';
import { FALLBACK_NATIVE_ZOOM } from '@/libs/map/rasterZoom';
import { createFeatureScope } from '@/composables/featureScope';
import { isRasterAnalysisCapable } from '@/libs/entryTypes';
import { defaultVizParams, hasDefaultRamp, layerStyleOf } from '@/libs/map/defaultVizParams';
import { decodeVizParamsHash } from '@/libs/map/vizParamsHash';
import { withDefaultBands, withoutDefaultBands } from '@/libs/map/rgbBands';
import { awaitsDefaultBands, readsDefaultBands, readDefaultBands } from '@/libs/map/rasterDefaultBands';

/** The value infos and raster infos the map reads at once to seed the default styles and bands */
export const SEED_CONCURRENCY = 3;

const definition = {
    data() {
        return {
            plantHealthVisible: false,
            plantHealthFilePath: null,
            plantHealthInitialParams: null,
            // The tiles of the formula of the open panel failed to load: the raster cannot compute it
            plantHealthFormulaError: false,
            // Per-file viz-params cache. Each Plant Health / Raster Analysis
            // panel writes its current params here when the user changes the
            // colormap, formula, or rescale, and reads them back on reopen so
            // switching between mutually-exclusive analysis panels doesn't
            // drop styling. The cache is also consulted by
            // `refreshRasterLayers` so any layer with a remembered viz state
            // stays styled even when no panel is currently open.
            vizParamsByPath: {},
            // The layers that were offered their default style: once each, so that a Reset, the Original
            // view or a style a user removed is not undone by the next load
            _seededPaths: new Set(),
            // The default bands of each raster whose info was read (defaultBandsParam, '' for none or for a read that
            // failed): what its tiles are drawn with while its style chooses no bands. A fact of the raster, not a style:
            // no view records it. A raster that is not in it yet and whose info is read has no tile asked for meanwhile
            _defaultBands: {},
            // The rasters whose info was read for their default bands (or is being read): once each
            _bandsReadPaths: new Set(),
            // The unit of the raster of each layer whose value info was read, for the legend
            rasterUnits: {},
            // The style the open panel shows: the one it opened with, then the last one it gave
            _panelStyle: null,
            // The kept style of the raster of the open panel the last time it was looked at (the object itself): a change
            // made by the panel or from outside it (a saved view applied once the layers are built, Back) replaces it
            _seenPanelLayerStyle: undefined
        };
    },
    watch: {
        // The open panel shows what the map draws: a style its raster is given from outside the panel (the state of a
        // view, applied after the panel of the address opened; another state of the view) is the one it takes
        vizParamsByPath(styles) {
            const path = this.plantHealthFilePath;
            if (!this.plantHealthVisible || !path) return;
            const style = styles[path];
            if (style === this._seenPanelLayerStyle) return;
            this._seenPanelLayerStyle = style;
            if (this._sameRasterStyle(path, style, this._panelStyle)) return;
            this._panelStyle = style || null;
            this.plantHealthInitialParams = { ...style };
        }
    },
    methods: {
        openPlantHealth(file, options) {
            const path = typeof file === 'string' ? file : (file && file.entry ? file.entry.path : null);
            if (!path) return;
            this.plantHealthFilePath = path;
            this.plantHealthVisible = true;
            // Restore previously-applied viz params for this file so the
            // panel UI (formula / colormap / rescale) reflects the live
            // styling of the layer instead of resetting to defaults.
            const cached = this.vizParamsByPath && this.vizParamsByPath[path];
            if (options) {
                this.plantHealthInitialParams = options;
            } else if (cached && Object.keys(cached).length) {
                this.plantHealthInitialParams = { ...cached };
            } else {
                this.plantHealthInitialParams = null;
            }
            this._panelStyle = this.plantHealthInitialParams;
            this._seenPanelLayerStyle = cached;
        },

        closePlantHealth() {
            this.plantHealthVisible = false;
            this.plantHealthFilePath = null;
            this.plantHealthInitialParams = null;
            this.plantHealthFormulaError = false;
            // Note: `vizParamsByPath` is intentionally preserved so the next
            // panel that opens (or the next refreshRasterLayers tick) can
            // restore the styling.
            this.refreshRasterLayers();
        },

        /**
         * Whether two styles of a raster are the same choice: bands equal to the default bands of the raster are no band
         * choice (withoutDefaultBands), as its tiles are drawn with them anyway. A style the panel gives that is the same
         * choice as the one kept (the style it opened with, emitted again; a pick of the default bands; no bands where the
         * default ones are kept) changes nothing, so the style a view recorded, in either form, stays as it is.
         * @param {string} path
         * @param {Record<string, any>|null|undefined} a
         * @param {Record<string, any>|null|undefined} b
         */
        _sameRasterStyle(path, a, b) {
            const defaultBands = this._defaultBands[path];
            return sameVizParams(withoutDefaultBands(a, defaultBands), withoutDefaultBands(b, defaultBands));
        },

        handleVizParamsChanged(chosen) {
            const path = this.plantHealthFilePath;
            this._panelStyle = chosen;
            // Another style: its tiles tell again
            this.plantHealthFormulaError = false;
            // The same choice as the style kept, in another form (the default bands or none): the kept one stays as it is
            if (path && !this._sameRasterStyle(path, this.vizParamsByPath[path], chosen)) {
                const params = withoutDefaultBands(chosen, this._defaultBands[path]);
                if (params && Object.keys(params).length) {
                    this.vizParamsByPath = { ...this.vizParamsByPath, [path]: { ...params } };
                } else if (this.vizParamsByPath[path]) {
                    const next = { ...this.vizParamsByPath };
                    delete next[path];
                    this.vizParamsByPath = next;
                }
            }
            this.refreshRasterLayers();
        },

        /**
         * Gives each raster layer the tiles of its remembered viz params (the per-file cache), with the default bands of
         * the raster when they choose none (withDefaultBands).
         * Only a layer whose params changed is restyled: the others keep their loaded
         * tiles (another layer's plant health, a closed panel, a rebuilt file list). The source is
         * restyled in place, so the tiles of the styles it showed before stay cached and a return to one is drawn at
         * once; no tile of a former style is drawn while those of the new one load (createRasterTileLayer).
         * A layer built held (with no source: the map's FileLayers holds the rasters whose default bands are read) gets its
         * source here, once what its tiles are drawn with is known: its default bands were read (or the read failed), or
         * its style chooses its own bands (awaitsDefaultBands). Its first tiles are then those it keeps, asked once.
         */
        refreshRasterLayers() {
            if (!this.rasterLayer) return;

            this.rasterLayer.getLayers().forEach(layer => {
                const layerPath = this._getLayerPath(layer);
                const url = this._getLayerUrl(layer);
                if (!layerPath || !url) return;
                const style = this.vizParamsByPath && this.vizParamsByPath[layerPath];
                const vizParams = withDefaultBands(style, this._defaultBands[layerPath]);

                let source = layer.getSource();
                if (!source) {
                    // Without a dataset no info is read: there is nothing to wait for
                    const known = !this.dataset || Object.hasOwn(this._defaultBands, layerPath);
                    if (awaitsDefaultBands(layer.file && layer.file.entry, style, known)) return;
                    source = releaseRasterTiles(layer, vizParams);
                    if (!source) return;
                }

                this._watchFormulaTiles(source, layerPath);

                if (sameVizParams(source.vizParams, vizParams)) return;

                if (typeof source.setVizParams === 'function') {
                    source.setVizParams(vizParams || null);
                    return;
                }
                // Another source: the new one keeps the retina flag of the one it replaces and the native GSD
                // zoom stamped on the layer ('rasterNativeZoom'): OL's XYZ source never exposes
                // its maxZoom, so it cannot be read back
                const native = layer.get('rasterNativeZoom');
                layer.setSource(createRasterSource({
                    url,
                    hash: layer.file && layer.file.entry ? layer.file.entry.hash : undefined,
                    native: typeof native === 'number' && isFinite(native) ? native : FALLBACK_NATIVE_ZOOM,
                    retina: typeof source.getTilePixelRatio === 'function' && source.getTilePixelRatio(0) > 1,
                    vizParams
                }));
            });
        },

        /**
         * Tells the panel when the tiles of a formula cannot be made: the server refuses (400) a formula whose
         * bands the raster does not have, and the layer would just stay blank. The tiles are counted per style (the key
         * of the source, which every tile carries): the flag is set only while no tile of the current style has loaded
         * and some failed, so a timeout, a 5xx or a lost connection after tiles of the formula loaded is not a refusal,
         * and neither is a failure while the browser is offline. The panel prefers the formula's disabled flag of the
         * raster metadata; this is the fallback for a formula that the metadata does not list. Once per source.
         */
        _watchFormulaTiles(source, path) {
            if (!source || typeof source.on !== 'function' || source.formulaTilesWatched) return;
            source.formulaTilesWatched = true;
            const keyOf = () => (typeof source.getKey === 'function' ? source.getKey() : '');
            // The tiles of one style: its key, how many loaded and how many failed
            let counts = { key: keyOf(), loaded: 0, failed: 0 };
            // The counts of the current style, or null for a tile of a former style that was still loading
            const countsOf = event => {
                const current = keyOf();
                const tileKey = event && event.tile && typeof event.tile.key === 'string' ? event.tile.key : current;
                if (tileKey !== current) return null;
                if (counts.key !== current) counts = { key: current, loaded: 0, failed: 0 };
                return counts;
            };
            const update = () => {
                if (path !== this.plantHealthFilePath) return;
                const formula = !!(source.vizParams && source.vizParams.formula);
                this.plantHealthFormulaError = formula && counts.key === keyOf() && counts.failed > 0 && counts.loaded === 0;
            };
            // lifetime: owner
            source.on('tileloaderror', event => {
                const c = countsOf(event);
                if (!c) return;
                // Offline: the network failed, not the formula
                if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
                c.failed++;
                update();
            });
            // lifetime: owner
            source.on('tileloadend', event => {
                const c = countsOf(event);
                if (!c) return;
                c.loaded++;
                update();
            });
        },

        /**
         * Gives each single-band non-Byte georaster that has no style the default of its value info:
         * a colour ramp stretched to the range of its values, as Raster Analysis draws it. Once per layer; a layer that
         * has a style (a view's, a link's, a user's) is left as it is, and so is one whose value info cannot be read.
         * A layer of the saved view the map shows keeps the style the view records, none included: that is the
         * user's (`savedLayers`). Opening or closing a panel never changes a style: only a user edit and Reset do.
         *
         * Each raster of several bands (a Plant Health one that is no plain colour image) has its info read once for its
         * default bands, the bands named Red, Green and Blue that the band selector shows: its tiles are drawn with them
         * while its style chooses no bands, a layer of a saved view and a GeoImage base included. They are kept apart from
         * the styles, so no style and no view changes.
         *
         * At most SEED_CONCURRENCY infos are read at once; each layer is restyled as its answer comes.
         */
        async seedRasterDefaults() {
            const dataset = this.dataset;
            if (!dataset || !this.rasterLayer) return;
            const kept = path => (this.savedLayers || []).includes(path);
            const styled = path => !!(this.vizParamsByPath && this.vizParamsByPath[path]);
            const seedRamp = async path => {
                try {
                    const info = await dataset.getRasterValueInfo(path);
                    this.rasterUnits = { ...this.rasterUnits, [path]: defaultVizParams(info, { path }).unit };
                    // Styled by the user, or shown with the style of a saved view, while the info was read
                    if (styled(path) || kept(path)) return;
                    if (!hasDefaultRamp(info)) return;
                    this.vizParamsByPath = { ...this.vizParamsByPath, [path]: layerStyleOf(defaultVizParams(info)) };
                    this.refreshRasterLayers();
                } catch (e) {
                    console.warn(`Failed to read the default style of ${path}:`, e);
                }
            };
            // Kept also when it is none (a read that failed included): the layer held for it gets its plain tiles
            const seedBands = async (path, entry) => {
                const bands = await readDefaultBands(dataset, path, entry);
                this._defaultBands = { ...this._defaultBands, [path]: bands };
                this.refreshRasterLayers();
            };
            /** @type {(() => Promise<void>)[]} */
            const queue = [];
            this.rasterLayer.getLayers().forEach(layer => {
                const path = this._getLayerPath(layer);
                const entry = layer.file && layer.file.entry;
                if (!path || !entry) return;
                if (isRasterAnalysisCapable(entry) && !this._seededPaths.has(path) && !styled(path) && !kept(path)) {
                    this._seededPaths.add(path);
                    queue.push(() => seedRamp(path));
                }
                if (readsDefaultBands(entry) && !this._bandsReadPaths.has(path)) {
                    this._bandsReadPaths.add(path);
                    queue.push(() => seedBands(path, entry));
                }
            });
            const worker = async () => {
                while (queue.length) await /** @type {() => Promise<void>} */ (queue.shift())();
            };
            await Promise.all(Array.from({ length: Math.min(SEED_CONCURRENCY, queue.length) }, worker));
        },

        /**
         * Forgets what was read for the default style and the default bands of rasters whose layer was made again (a build
         * that ended, a file replaced), so the next seedRasterDefaults reads them again: a read made before the build existed
         * failed for a large raster, whose value info is read from its built COG. A style kept for the path stays.
         * @param {string[]} paths
         */
        forgetRasterDefaults(paths) {
            if (!paths.length) return;
            const bands = { ...this._defaultBands };
            for (const path of paths) {
                this._seededPaths.delete(path);
                this._bandsReadPaths.delete(path);
                delete bands[path];
            }
            this._defaultBands = bands;
        },

        /**
         * Restore Plant Health state from URL hash parameters.
         * Call this after raster layers are loaded.
         */
        restorePlantHealthFromHash(files) {
            if (this._phHashRestored) return;
            const hash = window.location.hash;
            if (!hash || hash.length <= 1) return;

            try {
                const decoded = decodeVizParamsHash(hash);
                if (!decoded) return;
                const { path, vizParams } = decoded;

                // Check if file exists in list (dataset map) or matches entry (single-file map)
                if (files) {
                    const file = files.find(f => f.entry && f.entry.path === path);
                    if (!file) return;
                } else if (this.entry) {
                    if (this.entry.path !== path) return;
                } else {
                    return;
                }

                this._phHashRestored = true;

                // The layer is styled at once, and the panel opens with the same parameters (the style of the link wins over
                // the default of the map)
                const styled = Object.keys(vizParams).length > 0;
                if (styled) {
                    this._seededPaths.add(path);
                    this.vizParamsByPath = { ...this.vizParamsByPath, [path]: { ...vizParams } };
                }
                this.openPlantHealth(path, styled ? vizParams : undefined);
                if (styled) this.refreshRasterLayers();
            } catch (e) {
                console.error('Failed to restore plant health from URL hash:', e);
            }
        },

        _getLayerPath(layer) {
            return rasterLayerPath(layer);
        },

        /**
         * Get the DDB URI or file URL from a raster tile layer.
         * Override in consuming component if layer structure differs.
         */
        _getLayerUrl(layer) {
            if (layer.file && layer.file.path) return layer.file.path;
            if (layer.ddbUrl) return layer.ddbUrl;
            return null;
        }
    }
};

/**
 * The feature's state and methods live on their own scope
 * (createFeatureScope); `externals` supplies what it needs from the map view.
 * @param {Record<string, any>} externals
 */
export function usePlantHealth(externals) {
    return createFeatureScope({ ...definition, externals });
}
