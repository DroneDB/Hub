<template>
    <AnalysisPanel v-if="visible" variant="raster" class="raster-panel"
                   :icon="panelIconClass" :title="panelTitle" @close="close">
        <!-- The tool bar: what puts the map in a mode or starts a map action. It stays in view with the header -->
        <template v-if="rasterInfo" #tools>
            <button type="button" class="panel-btn tool-btn"
                    :class="{ 'is-active': drawingProfile }"
                    :aria-pressed="String(drawingProfile)"
                    :disabled="profileLoading"
                    :title="drawingProfile
                        ? 'Stop drawing and discard the partial profile (Esc)'
                        : (profile ? 'Discard the current profile and draw a new one'
                            : 'Draw a profile line on the map')"
                    @click="onProfileButtonClick">
                <i :class="profileLoading ? 'fas fa-spinner fa-spin'
                    : (drawingProfile ? 'fas fa-stop' : 'fas fa-route')" />
                <span class="tool-label">{{ drawingProfile ? 'Stop' : (profile ? 'Redraw' : 'Profile') }}</span>
            </button>
            <button type="button" class="panel-btn tool-btn"
                    :class="{ 'is-active': inspectActive }"
                    :aria-pressed="String(inspectActive)"
                    :title="inspectActive
                        ? 'Stop inspecting raster values (Esc)'
                        : 'Click on the map to read the raster value'"
                    @click="toggleInspect">
                <i :class="inspectActive ? 'fas fa-eye-slash' : 'fas fa-magnifying-glass'" />
                <span class="tool-label">Inspect</span>
            </button>
            <button type="button" class="panel-btn tool-btn"
                    :class="{ 'is-active': drawingArea }"
                    :aria-pressed="String(drawingArea)"
                    :disabled="areaStatsLoading"
                    :title="drawingArea
                        ? 'Stop drawing the rectangle (Esc)'
                        : 'Draw a rectangle on the map to get the statistics of the values inside it'"
                    data-testid="raster-area-stats-btn"
                    @click="$emit('toggleAreaStats')">
                <i :class="drawingArea ? 'fas fa-stop' : 'far fa-square'" />
                <span class="tool-label">{{ drawingArea ? 'Stop' : 'Area' }}</span>
            </button>
            <button v-if="!isThermal && !loadError" type="button" class="panel-btn tool-btn"
                    :title="isElevation ? 'Generate contour lines from this elevation raster' : 'Generate contour lines from the values of this raster'"
                    data-testid="raster-contours-btn"
                    @click="onGenerateContoursClick">
                <i class="fas fa-layer-group" />
                <span class="tool-label">Contours</span>
            </button>
        </template>

        <div v-if="rasterInfo" class="panel-body">
            <!-- Raw counts of a sensor (no calibration, not temperatures): the notice. A raster whose values are temperatures
                 says the unit they are in -->
            <PanelNote v-if="isThermal && !thermalUnit" severity="warn" class="section" data-testid="raster-thermal-notice">
                No thermal calibration data: Showing raw values.
            </PanelNote>
            <div v-else-if="isThermal && !rasterInfo.calibration" class="section">
                <div class="thermal-file-unit" data-testid="raster-thermal-file-unit">
                    <i class="fas fa-info-circle" />&nbsp;Values in {{ thermalUnit }} from the file.
                </div>
            </div>

            <!-- Spot value: the last value read with Inspect -->
            <div v-if="spotInfo" class="result-card" data-testid="raster-spot-value">
                <div class="result-card-header">
                    <span class="result-card-title">{{ isThermal ? 'Spot temperature' : 'Spot value' }}</span>
                    <button type="button" class="result-card-clear" title="Clear the spot value" aria-label="Clear the spot value"
                            data-testid="raster-spot-clear" @click="$emit('clearSpot')">
                        <i class="fas fa-times" />
                    </button>
                </div>
                <div class="spot-info">
                    <span class="spot-temp" :class="{ thermal: isThermal }">{{ formatValue(spotInfo.value, spotInfo.unit) }}</span>
                    <span class="spot-coords">{{ spotPlace }}</span>
                </div>
            </div>

            <!-- Area statistics: the values in the rectangle drawn with Area -->
            <div v-if="areaStats || areaStatsLoading || areaStatsError" class="result-card" data-testid="raster-area-stats">
                <div class="result-card-header">
                    <span class="result-card-title">Area statistics</span>
                    <button v-if="areaStats || areaStatsError" type="button" class="result-card-clear"
                            title="Clear the statistics and remove the rectangle from the map"
                            aria-label="Clear the statistics and remove the rectangle from the map"
                            data-testid="raster-area-stats-clear"
                            @click="$emit('clearAreaStats')">
                        <i class="fas fa-times" />
                    </button>
                </div>
                <LoadingSpinner v-if="areaStatsLoading" inline label="Computing statistics..." />
                <PanelNote v-else-if="areaStatsError" severity="error">{{ areaStatsError }}</PanelNote>
                <dl v-else class="stats-grid area-stats">
                    <div v-for="row in areaStatsRows" :key="row.label">
                        <dt>{{ row.label }}</dt>
                        <dd>{{ row.value }}</dd>
                    </div>
                </dl>
            </div>

            <!-- Profile (elevation / value along a polyline): no card until there is a line, a refusal or an answer on its way -->
            <div v-if="!loadError && (profile || profileError || profileLoading)" class="result-card" data-testid="raster-profile">
                <div class="result-card-header">
                    <span class="result-card-title">{{ isThermal ? 'Thermal profile' : 'Value profile' }}</span>
                    <button type="button" class="result-card-clear"
                            title="Clear the chart and remove the line from the map" aria-label="Clear the chart and remove the line from the map"
                            data-testid="raster-profile-clear" @click="clearProfile">
                        <i class="fas fa-times" />
                    </button>
                </div>
                <LoadingSpinner v-if="profileLoading && !profile" inline label="Computing profile..." />
                <PanelNote v-if="profileError" severity="error">{{ profileError }}</PanelNote>
                <RasterProfileChart v-if="profile"
                                    :profile="profile"
                                    :unit="valueUnit(profile.unit)"
                                    :is-thermal="isThermal"
                                    :elevation="isElevation"
                                    @active-sample="onProfileHover" />
            </div>

            <AnalysisTargetSelect :candidates="targetCandidates" :model-value="targetPath" label="Raster"
                                  @update:model-value="path => $emit('selectTarget', path)" />

            <!-- Sensor Info -->
            <div v-if="rasterInfo.sensorId" class="panel-row">
                <span class="section-label">Sensor</span>
                <span class="sensor-badge" :class="{ thermal: isThermal }">{{ rasterInfo.sensorId }}</span>
            </div>

            <!-- Colormap -->
            <div class="panel-row">
                <label id="raster-analysis-controls-colormap-label" for="raster-analysis-controls-colormap" class="section-label">Colors</label>
                <ColormapDropdown
                    v-model="selectedColormap"
                    input-id="raster-analysis-controls-colormap" aria-labelledby="raster-analysis-controls-colormap-label"
                    :colormaps="availableColormaps"
                    @update:model-value="debouncedApply" />
            </div>

            <!-- Range: Min and Max, numbers in the user's locale; a bad range shows its error here and the map keeps the last valid
                 one. The caption has the range of the values in the unit the panel shows, which Fit to data
                 takes the range to -->
            <div class="panel-row range-row">
                <span id="raster-analysis-controls-rescale-label" class="section-label">{{ rescaleLabel }}</span>
                <RescaleFields v-model="rescale" id-prefix="raster-analysis-controls-rescale"
                               labelledby="raster-analysis-controls-rescale-label"
                               :unit="rangeUnit" :data-range="dataRange" :data-unit="dataUnit" :format-value="formatBareValue"
                               @commit="onRescaleChange" @fit="onRescaleFit" />
            </div>

            <!-- Data settings: what is set once per raster (the unit of its values and which value is no data). Folded, with
                 its values in the summary, unless a NoData value needs the user's attention -->
            <button type="button" class="panel-fold" :aria-expanded="String(dataSettingsOpen)"
                    aria-controls="raster-analysis-controls-data-settings" data-testid="raster-data-settings-toggle"
                    @click="dataSettingsOpened = !dataSettingsOpened">
                <i class="fas fa-chevron-right" aria-hidden="true" />
                <span class="panel-fold-name">Data settings</span>
                <span class="panel-fold-summary" data-testid="raster-data-settings-summary">{{ dataSettingsSummary }}</span>
            </button>
            <div v-show="dataSettingsOpen" id="raster-analysis-controls-data-settings" class="panel-fold-body" role="region"
                 aria-label="Data settings" data-testid="raster-data-settings">
                <!-- Unit (thermal: °C, K or °F, converted by ddb from the unit of the band; generic: free text with autodetected default) -->
                <div v-if="isThermal && thermalUnit" class="panel-row">
                    <label for="raster-analysis-controls-unit" class="section-label">Unit</label>
                    <select id="raster-analysis-controls-unit" v-model="selectedFormula" class="panel-select" @change="onFormulaChange">
                        <option v-for="option in thermalUnitOptions" :key="option.formula" :value="option.formula">{{ option.label }}</option>
                    </select>
                </div>
                <div v-else-if="!isThermal" class="panel-row">
                    <label for="raster-analysis-controls-unit-name" class="section-label">Unit</label>
                    <input id="raster-analysis-controls-unit-name" v-model="unitLabel" class="panel-input" placeholder="e.g. m, ft">
                </div>

                <!-- NoData value: replaces the one of the file, for the tiles and for every number the panel shows -->
                <div class="panel-row" data-testid="raster-nodata-section">
                    <label for="raster-analysis-controls-nodata" class="section-label">NoData</label>
                    <input id="raster-analysis-controls-nodata" v-model="nodata" class="panel-input"
                           inputmode="decimal" :placeholder="nodataPlaceholder"
                           data-testid="raster-nodata-input" @change="onNodataChange">
                </div>
                <div v-if="nodataError" class="panel-row-note">
                    <PanelNote severity="error" data-testid="raster-nodata-error">{{ nodataError }}</PanelNote>
                </div>
                <div v-else-if="nodataInvalid" class="panel-row-note">
                    <PanelNote severity="warn" data-testid="raster-nodata-invalid">
                        The NoData value of the file ({{ fileNodataText }}) cannot be held
                        by its data type: no pixel is treated as no data. Enter the value of the background (for example 0).
                    </PanelNote>
                </div>
            </div>
        </div>

        <div v-else class="panel-body loading">
            <LoadingSpinner inline label="Loading raster info..." />
        </div>
        <!-- Actions: one row, the foot of the panel, always in view -->
        <template v-if="rasterInfo" #actions>
            <div class="panel-footer-row">
                <StyleViewActions :original-view="originalView" reset-title="Reset all visualization parameters to their defaults"
                                  reset-aria-label="Reset all visualization parameters to their defaults"
                                  original-aria-label="Original raster (no styling applied)"
                                  @reset="reset" @toggle-original="toggleOriginalView" />

                <!-- The one export control: the styled image as a task, or the visible extent. This panel is for a
                     raster of one data band, so its colormap makes the styled image -->
                <RasterExportButton :dataset="dataset" :file-path="filePath" :viz-params="vizParams()" :bbox="visibleBbox"
                                    :info="rasterInfo" :raster-info="fileInfo" :read-estimate="false" single-band />
            </div>
        </template>
    </AnalysisPanel>
</template>

<script>
import AnalysisPanel from './AnalysisPanel.vue';
import PanelNote from '@/components/PanelNote.vue';
import LoadingSpinner from '@/components/LoadingSpinner.vue';
import ColormapDropdown from '@/features/viewers/map/ColormapDropdown.vue';
import AnalysisTargetSelect from './AnalysisTargetSelect.vue';
import RescaleFields from './RescaleFields.vue';
import StyleViewActions from './StyleViewActions.vue';
import RasterExportButton from './RasterExportButton.vue';
import { colormapList, THERMAL_COLORMAPS, GENERIC_COLORMAPS } from '@/libs/map/colormaps';
import RasterProfileChart from './RasterProfileChart.vue';
import { useTimerGroup } from '@/composables/useTimers';
import { noDataPixelCount } from '@/libs/map/rasterAreaStats';
import { nodataNumber } from '@/libs/ddb/dataset';
import { rasterValueParts, rasterUnitSymbol, isElevationRaster, THERMAL_UNIT_OPTIONS, thermalBandUnit, thermalFormulaOfUnit, thermalUnitOfFormula } from '@/libs/map/rasterUnit';
import { defaultVizParams } from '@/libs/map/defaultVizParams';
import { formatNumber, formatNumberList } from '@/libs/format';
import { RASTER_ANALYSIS_ICON } from '@/libs/glyphs';

const formatCount = n => formatNumber(n, 'count');

export default {
    components: { AnalysisPanel, PanelNote, ColormapDropdown, RasterProfileChart, LoadingSpinner, AnalysisTargetSelect, RescaleFields, StyleViewActions, RasterExportButton },
    props: {
        visible: { type: Boolean, default: false },
        dataset: { type: Object, default: null },
        filePath: { type: String, default: null },
        // The rasters the panel can work on ({ path, label }) and the one it works on: the
        // elevation model selector shows with two or more
        targetCandidates: { type: Array, default: () => [] },
        targetPath: { type: String, default: null },
        initialParams: { type: Object, default: null },
        // The visible extent of the map in WGS 84 (minLon, minLat, maxLon, maxLat), for 'Export visible extent'
        visibleBbox: { type: Array, default: null },
        spotInfo: { type: Object, default: null },
        areaStats: { type: Object, default: null },
        areaStatsLoading: { type: Boolean, default: false },
        areaStatsError: { type: String, default: null },
        // True while the host has an active OL Draw interaction for the statistics rectangle.
        drawingArea: { type: Boolean, default: false },
        profile: { type: Object, default: null },
        profileLoading: { type: Boolean, default: false },
        profileError: { type: String, default: null },
        // True while the host has an active OL Draw interaction for the profile.
        drawingProfile: { type: Boolean, default: false },
        // True while the inspect-value tool is active on the host.
        inspectActive: { type: Boolean, default: false }
    },

    emits: ['close', 'vizParamsChanged', 'pickProfile', 'clearProfile',
            'profileHover', 'cancelDrawProfile', 'toggleInspectValue',
            'openContourDialog', 'toggleAreaStats', 'clearAreaStats', 'clearSpot', 'selectTarget'],

    setup() {
        return { applyLater: useTimerGroup() };
    },    data() {
        return {
            // The value info the panel shows: the range in the selected unit
            rasterInfo: null,
            // The value info of the file as it is: in the unit of its band, the one of the defaults
            bandInfo: null,
            // The raster info of the file (raster-info): its coordinate system says whether the export can cut the visible
            // extent from it (a camera photo the map places by its footprint has none). Null while it is read or when the
            // read failed: the export then offers the extent and its submit decides
            fileInfo: null,
            loadError: false,
            // The thermal formula of the Unit select; '' for a raster whose values are no temperatures
            selectedFormula: '',
            selectedColormap: 'ironbow',
            rescale: '',
            // The unit the rescale was written in: the unit of the band for the default one, the unit selected when the
            // user typed it. Changing the unit keeps the temperatures of the rescale: it is sent with this unit
            rescaleUnit: '',
            // The NoData value typed in the panel ('' keeps the one of the file)
            nodata: '',
            unitLabel: '',
            originalView: false,
            // The user opened the Data settings fold; see dataSettingsOpen
            dataSettingsOpened: false
        };
    },
    computed: {
        isThermal() {
            return !!(this.rasterInfo && this.rasterInfo.isThermal);
        },
        // An elevation model has elevations; any other raster has values
        isElevation() {
            return isElevationRaster(this.rasterInfo, this.filePath);
        },
        panelTitle() {
            return this.isThermal ? 'Thermal' : 'Raster Analysis';
        },
        panelIconClass() {
            return this.isThermal ? 'fas fa-temperature-high' : RASTER_ANALYSIS_ICON;
        },
        availableColormaps() {
            return colormapList(this.isThermal ? THERMAL_COLORMAPS : GENERIC_COLORMAPS);
        },
        // Where the spot value was read: longitude and latitude when the raster is georeferenced
        spotPlace() {
            const s = this.spotInfo;
            if (!s) return '';
            // The point that was clicked (the server answers with it); the centre of its pixel for an answer that has none
            if (typeof s.lon === 'number' && typeof s.lat === 'number') {
                return formatNumberList([s.lat, s.lon], 6);
            }
            if (s.hasGeo && typeof s.geoX === 'number' && typeof s.geoY === 'number') {
                return formatNumberList([s.geoY, s.geoX], 6);
            }
            return `pixel ${s.x}, ${s.y}`;
        },
        // Min, max, mean, median and standard deviation in the raster's unit, then the pixels
        // counted and those without data
        areaStatsRows() {
            const s = this.areaStats;
            if (!s) return [];
            const rows = [
                { label: 'Min', value: this.formatValue(s.min, s.unit) },
                { label: 'Max', value: this.formatValue(s.max, s.unit) },
                { label: 'Mean', value: this.formatValue(s.mean, s.unit) },
                { label: 'Median', value: this.formatValue(s.median, s.unit) },
                { label: 'Std dev', value: this.formatSpread(s.stddev, s.unit) },
                { label: 'Pixels', value: formatCount(s.pixelCount) }
            ];
            const noData = noDataPixelCount(s);
            if (noData) rows.push({ label: 'No data', value: formatCount(noData) });
            return rows;
        },
        // The NoData value of the panel as a number; null for none or for text that is not a number
        nodataValue() {
            return nodataNumber(this.nodata);
        },
        nodataError() {
            const text = String(this.nodata ?? '').trim();
            return text !== '' && this.nodataValue === null ? 'The NoData value must be a number.' : '';
        },
        // True when the NoData value of the file cannot be held by its data type (65536 in a UInt16 band) and none was typed
        nodataInvalid() {
            return !!(this.rasterInfo && this.rasterInfo.nodataInvalid && !this.rasterInfo.nodataOverridden);
        },
        fileNodataText() {
            const v = this.rasterInfo && this.rasterInfo.nodata;
            // As typed, so that it can be entered again (no thousands separator)
            return typeof v === 'number' ? String(v) : 'none';
        },
        nodataPlaceholder() {
            const v = this.rasterInfo && !this.rasterInfo.nodataOverridden ? this.rasterInfo.nodata : null;
            return typeof v === 'number' ? `${v} (of the file)` : 'e.g. 0 (none if empty)';
        },
        // The raster the open panel works on; null while it is closed
        activePath() {
            return this.visible ? this.filePath : null;
        },
        // The unit of the band of a thermal raster ('°C', 'K', '°F'); '' for raw counts, which are no temperatures
        thermalUnit() {
            return thermalBandUnit(this.bandInfo || this.rasterInfo);
        },
        thermalUnitOptions() {
            return THERMAL_UNIT_OPTIONS;
        },
        // The unit the numbers of the panel are in: the one of the selected formula, which ddb converts the values to
        displayUnit() {
            if (this.isThermal) return thermalUnitOfFormula(this.selectedFormula);
            return this.unitLabel || '';
        },
        // The unit a thermal rescale was written in; '' when the range is in the unit the panel shows
        rescaleUnitShown() {
            return this.isThermal && this.thermalUnit && this.rescale && this.rescaleUnit ? this.rescaleUnit : '';
        },
        // The range has the unit it was written in when that is a temperature unit
        rescaleLabel() {
            return this.rescaleUnitShown ? `Range (${this.rescaleUnitShown})` : 'Range';
        },
        // The unit written after the range fields
        rangeUnit() {
            return this.rescaleUnitShown || this.displayUnit;
        },
        // The range of the values of the raster, for the caption of the range. It is given in its own unit (dataUnit), which
        // after a change of unit is not the one a thermal range was written in, so the caption stays after the change. Fit
        // to data writes the range in that unit (onRescaleFit), so the label and the unit of the fields follow
        dataRange() {
            const info = this.rasterInfo;
            if (this.loadError || !info || typeof info.valueMin !== 'number' || typeof info.valueMax !== 'number') return null;
            return { min: info.valueMin, max: info.valueMax };
        },
        // The unit of the numbers of the info, as its symbol ('Celsius' is °C): the one the panel shows, unless the server
        // answered in another
        dataUnit() {
            return rasterUnitSymbol(this.rasterInfo ? this.valueUnit(this.rasterInfo.unit) : this.displayUnit);
        },
        // The Data settings fold is open when the user opened it, and stays open while a NoData value needs their attention
        // (a value that is no number, a value of the file that cannot be used), even after they closed it
        dataSettingsOpen() {
            return this.dataSettingsOpened || !!this.nodataError || this.nodataInvalid;
        },
        // What is folded, so that it can be read without opening it: the unit and the NoData value that is in force (the one typed,
        // else the one of the file)
        dataSettingsSummary() {
            const typed = String(this.nodata ?? '').trim();
            const nodata = typed || this.fileNodataText;
            return `Unit ${this.displayUnit || 'none'} \u00b7 NoData ${nodata}`;
        }
    },

    watch: {
        // The panel reads and styles a raster only while it is open: another tool that takes the raster (Stockpile Volume,
        // contours) changes the file path without it
        activePath: {
            handler(path) {
                // A panel opened again takes the style of the layer again
                this._initialParamsApplied = false;
                if (!path) return;
                // The same raster after a close keeps its Original view and its NoData value; another raster starts anew,
                // without the NoData value typed for the one before (it would be sent with every tile, value and export)
                if (path !== this._lastPath) {
                    this.originalView = false;
                    this.nodata = '';
                }
                this._lastPath = path;
                this.loadRasterInfo();
            },
            immediate: true
        }
    },

    methods: {
        async loadRasterInfo() {
            if (!this.filePath || !this.dataset) return;

            const path = this.filePath;
            this.loadError = false;
            // Read beside the value info, which does not wait for it
            this.loadFileInfo(path);
            try {
                const info = await this.readInfo('');
                // The panel closed or moved to another raster while the info was read
                if (!this.visible || path !== this.filePath) return;
                this.bandInfo = info;
                this.rasterInfo = info;
                this.useDefaults();
                await this.applyInitialParams();
            } catch (e) {
                console.error('Failed to load raster info:', e);
                if (!this.visible || path !== this.filePath) return;
                // Fallback so colormap/rescale controls still work
                this.bandInfo = { valueMin: 0, valueMax: 65535, isThermal: false, isDirectValue: true, sensorId: '', unit: '' };
                this.rasterInfo = this.bandInfo;
                this.loadError = true;
                this.useDefaults();
                await this.applyInitialParams();
            }
        },

        // The raster info of the file (fileInfo); nothing of the raster before stays while it is read
        async loadFileInfo(path) {
            this.fileInfo = null;
            try {
                const info = await this.dataset.getRasterInfo(path);
                // The panel closed or moved to another raster while the info was read
                if (!this.visible || path !== this.filePath) return;
                this.fileInfo = info;
            } catch (e) {
                console.warn(`Failed to read the raster info of ${path}:`, e);
            }
        },

        // The value info of the file with the NoData value of the panel; with a thermal formula, ddb gives the range and the unit
        // in the unit of the formula, without one in the unit of the band
        readInfo(formula) {
            const options = { nodata: this.nodataValue ?? undefined };
            if (formula) options.formula = formula;
            return this.dataset.getRasterValueInfo(this.filePath, options);
        },

        // The info the panel shows, in the unit of the Unit select: the info of the file for the unit of the band, else ddb's
        // answer for the formula. A later change of the unit wins over an answer that comes late. Rejects when ddb cannot
        // answer: the panel keeps showing the unit it showed (_shownFormula)
        async showSelectedUnit() {
            const formula = this.selectedFormula;
            if (!this.isThermal || !formula || formula === thermalFormulaOfUnit(this.thermalUnit)) {
                this.rasterInfo = this.bandInfo;
                this._shownFormula = formula;
                return;
            }
            const path = this.filePath;
            const info = await this.readInfo(formula);
            if (path !== this.filePath || formula !== this.selectedFormula) return;
            this.rasterInfo = info;
            this._shownFormula = formula;
        },

        // The panel's fields at the default style of the raster: the one function the map seeds a layer with.
        // Without value info there is no range to stretch to: the tiles keep the server's own stretch (no rescale), not
        // the range of the fallback info
        useDefaults() {
            const defaults = defaultVizParams(this.bandInfo, { path: this.filePath });
            this.selectedFormula = defaults.formula || '';
            this.selectedColormap = defaults.colormap;
            this.rescale = this.loadError ? '' : defaults.rescale;
            this.unitLabel = defaults.unit;
            // The stretch of ddb is in the unit of the band
            this.rescaleUnit = this.thermalUnit;
            this.rasterInfo = this.bandInfo;
            this._shownFormula = this.selectedFormula;
        },

        // The style the layer has (URL hash, the panel's cache) over the defaults; a layer without one is styled with them,
        // unless the user chose its original view
        async applyInitialParams() {
            const initial = this.initialParams;
            if (initial && !this._initialParamsApplied) {
                this._initialParamsApplied = true;
                // Only a thermal formula of a raster whose values are temperatures is a unit; an index of Plant Health on the same
                // file is not
                if (initial.formula && this.thermalUnit && thermalUnitOfFormula(initial.formula)) this.selectedFormula = initial.formula;
                if (initial.colormap) this.selectedColormap = initial.colormap;
                if (initial.rescale !== undefined) {
                    this.rescale = initial.rescale;
                    // A rescale of the layer was written in the unit it says, else in the unit of its formula
                    this.rescaleUnit = initial.rescaleUnit || thermalUnitOfFormula(initial.formula) || this.thermalUnit;
                }
                if (initial.nodata !== undefined && initial.nodata !== null) {
                    this.nodata = String(initial.nodata);
                }
                await this.showSelectedUnit();
                this.apply();
            } else if (!this.originalView) {
                this.apply();
            }
        },

        // The unit changed: ddb gives the range in it, and the style carries the formula (the rescale keeps its temperatures).
        // When ddb cannot give the range in it, the Unit select goes back to the unit the panel shows and the style is kept
        async onFormulaChange() {
            const previous = this._shownFormula;
            const formula = this.selectedFormula;
            try {
                await this.showSelectedUnit();
            } catch (e) {
                console.error('Failed to read the raster info in the selected unit:', e);
                this.$notify.error(e, { summary: 'Unit' });
                // Unless the user picked another unit meanwhile
                if (previous !== undefined && this.selectedFormula === formula) this.selectedFormula = previous;
                return;
            }
            this.apply();
        },

        // A rescale the user types is in the unit the panel shows
        onRescaleChange() {
            this.rescaleUnit = this.displayUnit;
            this.debouncedApply();
        },

        // Fit to data has committed the range of the info (onRescaleChange, whose apply waits): its numbers are in the unit
        // of the info, which is the one the panel shows unless the server answered in another
        onRescaleFit() {
            this.rescaleUnit = this.dataUnit;
        },

        // A NoData value changes which pixels have a value: the range of the info is that of the new ones
        async onNodataChange() {
            if (this.nodataError || !this.filePath || !this.dataset) return;
            try {
                this.bandInfo = await this.readInfo('');
                this.rescale = defaultVizParams(this.bandInfo).rescale;
                this.rescaleUnit = this.thermalUnit;
                await this.showSelectedUnit();
            } catch (e) {
                console.error('Failed to reload the raster info with the NoData value:', e);
                this.$notify.error(e, { summary: 'NoData value' });
                return;
            }
            this.apply();
        },

        // The style of the panel: what the layer and the export carry. The formula is the thermal unit, so only a thermal
        // raster whose values are temperatures has one
        vizParams() {
            const params = {};
            const thermalFormula = this.isThermal && this.thermalUnit ? this.selectedFormula : '';
            if (thermalFormula) params.formula = thermalFormula;
            params.colormap = this.selectedColormap;
            if (this.rescale) {
                params.rescale = this.rescale;
                // The rescale written in another unit than the formula's keeps its temperatures: ddb converts it
                if (thermalFormula && this.rescaleUnit && this.rescaleUnit !== thermalUnitOfFormula(thermalFormula)) {
                    params.rescaleUnit = this.rescaleUnit;
                }
            }
            // Sent with the vizParams of the layer: tiles, the numbers and the export read the same pixels
            if (this.nodataValue !== null) params.nodata = this.nodataValue;
            return params;
        },

        apply() {
            // A closed panel styles nothing
            if (!this.visible) return;
            this.originalView = false;
            this.$emit('vizParamsChanged', this.vizParams());
        },

        debouncedApply() {
            this.applyLater.clear();
            this.applyLater(() => this.apply(), 300);
        },

        // Every setting goes back to the default style of the raster, the Unit and the NoData value too
        async reset() {
            const hadNodata = this.nodata !== '' && this.nodata !== null;
            this.nodata = '';
            if (hadNodata && this.filePath && this.dataset) {
                // The range of the values is that of the file's own NoData value again
                try {
                    this.bandInfo = await this.readInfo('');
                    this.loadError = false;
                } catch (e) {
                    console.error('Failed to reload the raster info after Reset:', e);
                }
            }
            this.useDefaults();
            this.apply();
        },

        // Closing keeps the style of the layer: only a user edit and Reset change it
        close() {
            this.$emit('close');
        },

        toggleOriginalView() {
            this.originalView = !this.originalView;
            if (this.originalView) {
                this.$emit('vizParamsChanged', {});
            } else {
                this.apply();
            }
        },

        /**
         * Single button that toggles between starting a draw, redrawing, and
         * stopping an in-progress draw. Exact behaviour is decided by the host.
         */
        onProfileButtonClick() {
            if (this.drawingProfile) this.$emit('cancelDrawProfile');
            else this.$emit('pickProfile');
        },

        toggleInspect() {
            this.$emit('toggleInspectValue');
        },

        onGenerateContoursClick() {
            // Forward the raster info upward so the host's contour composable can pre-fill the dialog with min/max hints,
            // with the unit the panel shows (the file's band may have none: an elevation model is in metres)
            this.$emit('openContourDialog', this.rasterInfo ? { ...this.rasterInfo, unit: this.dataUnit } : null);
        },

        clearProfile() {
            this.$emit('clearProfile');
        },

        onProfileHover(sample) {
            this.$emit('profileHover', sample);
        },

        // The unit of numbers the server answered with `unit`: the temperatures of a thermal raster are in the unit ddb
        // says it gave them in, which is the one of the selected formula unless the answer was read in another (a value read
        // before the unit changed, a server that did not apply the formula); the unit of the panel only when the answer has
        // none. The raw counts of a sensor have no unit, and the values of any other raster have the unit of the panel
        valueUnit(unit) {
            if (this.isThermal && this.thermalUnit && unit) return unit;
            return this.displayUnit;
        },

        // A value of the raster in its unit: the one format of the Hub. It does not convert: ddb answers in the unit
        // of the selected formula, so a Kelvin raster reads 284.6 K, and 11.5 °C once the user picks °C
        formatValue(val, unit) {
            if (typeof val !== 'number') return val === undefined || val === null ? '-' : val;
            return rasterValueParts(val, this.valueUnit(unit)).text;
        },

        // A value of the raster as formatValue writes it, without its unit: the unit is written once, after the range fields
        formatBareValue(val) {
            const parts = rasterValueParts(val, this.valueUnit(this.rasterInfo && this.rasterInfo.unit));
            return parts.unit ? parts.text.slice(0, -(parts.unit.length + 1)) : parts.text;
        },

        // A spread of values (a standard deviation): in the unit of the values
        formatSpread(val, unit) {
            return typeof val === 'number' ? rasterValueParts(val, this.valueUnit(unit)).text : '-';
        }
    }
};
</script>

<style scoped>
/* Shared look and palette: css/_analysis-panel.scss */

.raster-panel :deep(.panel-title i.fa-temperature-high) {
    color: var(--panel-thermal-strong);
}

/* The label of the Range row sits beside its fields, the line above the caption, not in the middle of both */
.range-row {
    align-items: start;
}

.range-row .section-label {
    line-height: 1.9rem;
}

/* The badge is as wide as its text, not as the field column */
.panel-row .sensor-badge {
    justify-self: start;
}

.sensor-badge.thermal {
    background: rgba(var(--panel-thermal-strong-rgb), 0.25);
    border-color: rgba(var(--panel-thermal-strong-rgb), 0.5);
}

.spot-info {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
}

.spot-temp {
    font-size: 1.1rem;
    font-weight: 700;
    color: var(--panel-accent);
}

.spot-temp.thermal {
    color: var(--panel-thermal);
}

/* The statistics in three columns, each a label over its value: a label beside its value would not fit three in a row of a narrow panel */
.analysis-panel .area-stats {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.15rem 0.5rem;
    margin: 0.25rem 0 0;
}

.area-stats div {
    display: flex;
    flex-direction: column;
    min-width: 0;
}

.area-stats dt {
    font-size: 0.6875rem;
    font-weight: normal;
    color: var(--panel-text-faint);
}

.area-stats dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
}

.spot-coords {
    font-size: 0.7rem;
    color: var(--panel-text-faint);
}

.thermal-file-unit {
    font-size: 0.75rem;
    color: var(--panel-text-faint);
}
</style>
