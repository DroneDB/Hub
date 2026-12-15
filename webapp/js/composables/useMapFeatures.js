/**
 * useMapFeatures - the features of the dataset map, wired together (the composition root of MapCore): measurements, plant health, raster analysis, stockpile
 * volume, contours, tooltip, basemap, the raster list, split compare, the timeline of a view and alerts.
 *
 * Features share the OpenLayers objects as refs (`map`, `measureControls`, `rasterLayer`,
 * `vectorLayers`, filled by the view when it builds the map) and never call each other:
 * the analysis panels open through useMapPanels, one at a time.
 *
 *   setup(props) { return { ...useMapFeatures(props), ... }; }
 */
import { shallowRef, computed, toRaw } from 'vue';
import { fitPile } from '@/libs/map/stockpilePreview';
import { toLonLat } from 'ol/proj';
import { PREF, PREF_DEFAULTS } from '@/libs/preferences';
import { usePreference } from '@/composables/usePreference';
import { isGeoraster, isRasterAnalysisCapable } from '@/libs/entryTypes';
import { useDialogs } from '@/composables/useDialogs';
import { useChoice } from '@/composables/useConfirm';
import { useMapAlerts } from '@/composables/useMapAlerts';
import { useMapBasemap } from '@/composables/useMapBasemap';
import { useMapTooltip } from '@/composables/useMapTooltip';
import { useMapMeasurements } from '@/composables/useMapMeasurements';
import { usePlantHealth } from '@/composables/usePlantHealth';
import { useRasterAnalysis } from '@/composables/useRasterAnalysis';
import { useStockpileVolume } from '@/composables/useStockpileVolume';
import { useContourLines } from '@/composables/useContourLines';
import { useMapPanels } from '@/composables/useMapPanels';
import { useMapSplitCompare } from '@/composables/useMapSplitCompare';
import { useMapTimeline } from '@/composables/useMapTimeline';
import { useRasterLayers } from '@/composables/useRasterLayers';
import { useAnalysisTarget, ANALYSIS_PANELS } from '@/composables/useAnalysisTarget';
import { MAX_SPLIT_LAYERS } from '@/libs/views/viewState';

/**
 * @param {{ files: any[], dataset: any, canWrite: boolean, canDelete: boolean, view?: any, savedLayers?: string[] }} props  `view`: the state of the view the map shows, null on the dataset map;
 *   `savedLayers`: the layers of the saved view, whose styles are the user's
 * @param {{ onFileWritten?: (path: string) => void, onFileRemoved?: (path: string) => void, onMeasurementsLoaded?: () => void,
 *   onViewChange?: (state: any) => void }} [fileEvents]
 *   told when the map writes or removes a file of the dataset (the measurements), and when it has read them; and the new
 *   state of the view when the user changes its timeline (on or off, a stop, a date)
 */
export function useMapFeatures(props, fileEvents = {}) {
    const map = shallowRef(null);
    const measureControls = shallowRef(null);
    const rasterLayer = shallowRef(null);
    const vectorLayers = shallowRef([]);
    const currentUnitPref = usePreference(PREF.MEASURE_UNIT, PREF_DEFAULTS[PREF.MEASURE_UNIT]);
    const dialogs = useDialogs();
    const choose = useChoice(dialogs);
    const alerts = useMapAlerts();
    const dataset = () => props.dataset;
    const showAlert = () => alerts.showAlert;
    const showFlash = () => alerts.showFlash;
    const getMapCenterLatLon = () => {
        const center = map.value && map.value.getView().getCenter();
        return center ? toLonLat(center) : null;
    };

    const rasters = useRasterLayers({
        group: rasterLayer, vectorLayers, splitMode: () => split.splitMode.value,
        // A view has a row, with its own opacity and eye, for a lone raster too
        perRow: () => !!props.view,
        timeline: () => timeline.timelineShown.value
    });
    // The side-by-side compare of a view takes fewer rasters than the view holds; the dataset map splits any number
    const split = useMapSplitCompare({
        map, rasterLayers: rasters.rasterLayerList, onChange: rasters.updateRastersOpacity,
        maxBands: () => (props.view ? MAX_SPLIT_LAYERS : Infinity)
    });
    const timeline = useMapTimeline({
        view: () => props.view || null, rows: rasters.rasterLayerList, map, splitMode: () => split.splitMode.value,
        setView: state => (fileEvents.onViewChange || (() => {}))(state), onChange: rasters.updateRastersOpacity
    });
    // Split compare and the timeline draw the rasters of their own, which the analysis tools cannot work with: a tool asked for leaves them
    const leaveRasterComparison = () => {
        if (split.splitMode.value) split.exitSplitMode();
        timeline.exitTimeline();
    };

    const measurements = useMapMeasurements({
        canWrite: () => props.canWrite, canDelete: () => props.canDelete, measureControls, currentUnitPref,
        files: () => props.files, dataset, showAlert, showFlash,
        // Unsaved measurements are offered a Save before the map shows the measurements of other files
        choose: () => choose,
        onFileWritten: () => fileEvents.onFileWritten || (() => {}),
        onFileRemoved: () => fileEvents.onFileRemoved || (() => {}),
        onMeasurementsLoaded: () => fileEvents.onMeasurementsLoaded || (() => {})
    });
    // The layers of a saved view keep the style it records, none included: the map seeds no default on them
    const plantHealth = usePlantHealth({ dataset, rasterLayer, entry: () => null, savedLayers: () => props.savedLayers || [] });
    const raster = useRasterAnalysis({
        dataset, map, measureControls, rasterLayer, currentUnitPref,
        vizParamsByPath: plantHealth.vizParamsByPath,
        refreshRasterLayers: () => plantHealth.refreshRasterLayers,
        onRasterProfileHover: () => undefined
    });
    const stockpile = useStockpileVolume({
        dataset, map, measureControls, currentUnitPref,
        deletedMeasurementIds: measurements.deletedMeasurementIds,
        // The file the piles are saved in and read from: the measurements the map shows
        measurementsPath: () => measurements.measurementStorage.value?.measurementPath ?? null,
        showFlash,
        rasterFilePath: raster.rasterFilePath,
        getMapCenterLatLon: () => getMapCenterLatLon,
        // The rasters a pile can be compared with, and the dialogs that pick another file
        comparableRasters: () => analysisCandidates().map(({ path, label }) => ({ path, label })),
        dialogs: () => dialogs
    });
    const contours = useContourLines({
        dataset, measureControls, rasterFilePath: raster.rasterFilePath,
        vizParamsByPath: plantHealth.vizParamsByPath,
        shownGroupNamed: () => measurements.shownGroupNamed,
        showAlert, showFlash
    });
    const tooltip = useMapTooltip({ map, vectorLayers, dialogs: () => dialogs });

    const panels = useMapPanels({
        plantHealth: { visible: () => plantHealth.plantHealthVisible.value, open: plantHealth.openPlantHealth, close: plantHealth.closePlantHealth },
        rasterAnalysis: { visible: () => raster.rasterPanelVisible.value, open: raster.openRasterAnalysis, close: raster.closeRasterAnalysis },
        stockpile: { visible: () => stockpile.stockpilePanelVisible.value, open: stockpile.openStockpileVolume, close: stockpile.closeStockpileVolume }
    });

    // The drawn rasters the analysis tools accept, top first. Placeholders are not drawn
    const analysisCandidates = () => rasters.rasterLayerList.value
        .filter(row => row.olLayer && !row.placeholder)
        .map(row => {
            const file = props.files.find(f => f.entry && f.entry.path === row.path) || row.olLayer.file;
            return { path: row.path, label: row.name, entry: file && file.entry, file };
        })
        .filter(c => c.entry && isRasterAnalysisCapable(c.entry));
    const analysisTarget = useAnalysisTarget({
        candidates: analysisCandidates,
        splitMode: () => split.splitMode.value,
        panels: {
            openKind: () => panels.openAmong(ANALYSIS_PANELS),
            open: (kind, file) => panels.open(kind, file),
            close: kind => panels.close(kind)
        }
    });

    // The georasters a point's elevation and coordinates come from, in priority order: the raster of the analysis tools when one
    // was chosen, then the georasters on show top-down (an eye that is closed hides a layer; while the timeline is on only its
    // current layer shows). The first is also the reference raster, whose coordinate system the E and N of a point are in.
    // While the timeline is on, the raster of the analysis tools does not count: it outlives its tool and may be a layer the
    // timeline hides, and the current layer is the one the user sees
    const georastersByPriority = () => {
        const sources = [];
        const add = (path, entry) => {
            if (isGeoraster(entry) && !sources.some(s => s.path === path)) {
                sources.push({ path, entry, vizParams: plantHealth.vizParamsByPath.value?.[path] });
            }
        };
        const shown = timeline.timelineShown.value;
        if (!shown && analysisTarget.targetPath.value) add(analysisTarget.targetPath.value, analysisTarget.targetEntry.value);
        rasters.rasterLayerList.value.forEach(row => {
            if (!row.olLayer || row.placeholder || row.visible === false) return;
            if (shown && shown.layers.has(row.path) && row.path !== shown.current) return;
            add(row.path, row.olLayer.file?.entry);
        });
        return sources;
    };

    return {
        map, measureControls, rasterLayer, vectorLayers, currentUnitPref, dialogs,
        ...alerts,
        ...useMapBasemap(map),
        ...measurements, ...plantHealth, ...raster, ...stockpile, ...contours, ...tooltip, ...rasters, ...split, ...timeline,
        // Opening an analysis panel closes the others
        openPlantHealth: (...args) => panels.open('plantHealth', ...args),
        openRasterAnalysis: (...args) => panels.open('rasterAnalysis', ...args),
        openStockpileVolume: (...args) => panels.open('stockpile', ...args),
        // The Plant Health button of a layer: the same layer's button again closes the panel; opening it is asking for a tool
        togglePlantHealthOf: path => {
            if (plantHealth.plantHealthVisible.value && plantHealth.plantHealthFilePath.value === path) return panels.close('plantHealth');
            leaveRasterComparison();
            return panels.open('plantHealth', path);
        },
        // What the measurements read a point's elevation from, and the raster whose coordinate system its E and N are in
        elevationSources: georastersByPriority,
        referenceRaster: () => {
            const [first] = georastersByPriority();
            return first ? { path: first.path, entry: first.entry } : null;
        },
        // The raster the Raster Analysis and Stockpile Volume tools work on (null until the first
        // is opened), the rasters to choose from, and what the toolbar and the selector call
        analysisTargetPath: analysisTarget.targetPath,
        analysisCandidates: computed(() => analysisTarget.candidates.value.map(({ path, label }) => ({ path, label }))),
        analysisEntry: analysisTarget.toolbarEntry,
        toggleAnalysisPanel: kind => {
            leaveRasterComparison();
            return analysisTarget.requestToggle(kind);
        },
        selectAnalysisTarget: analysisTarget.requestSwitch,
        // A pile of the measurement list: Stockpile Volume opens on the model it was measured on and works on it
        workOnStockpile: feature => {
            if (!feature || !feature.get || feature.get('measurementType') !== 'stockpile') return false;
            leaveRasterComparison();
            if (!analysisTarget.requestOpenOn('stockpile', feature.get('sourceRaster'))) return false;
            stockpile.selectStockpileFeature(feature);
            fitPile(toRaw(map.value), feature.getGeometry());
            return true;
        },
        // What a view records: the model the tools pick when none was chosen, and a saved choice put back without a question
        defaultAnalysisTarget: analysisTarget.defaultTarget,
        restoreAnalysisTarget: analysisTarget.restoreTarget,
        // After the layers were rebuilt: a target that left the map is replaced
        reconcileAnalysisTarget: analysisTarget.onCandidatesChanged
    };
}
