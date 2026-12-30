<template>
    <!-- The map's keyboard shortcuts (Ctrl to select, H to reset, Esc) apply while the pointer or the focus is on it -->
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- tracks pointer/focus only, no action -->
    <div id="map" ref="map-root" role="region" aria-label="Map" @mouseover="pointerInside = true" @mouseleave="pointerInside = false"
         @focusin="focusInside = true" @focusout="focusInside = false">
        <DialogHost :dialogs="dialogs" />
        <!-- Focusable from code (tabindex -1): a focus in the photo popup comes back here when it closes -->
        <div ref="map-container" class="map-container" tabindex="-1" :class="{
            'cursor-pointer': selectSingle,
            'cursor-crosshair': selectPolygon,
            // The size class of the map itself (not of the window): the rules of ol-controls.css and the panels read it
            'is-narrow': mapSize.narrow,
            'is-short': mapSize.short,
            'is-compact': mapSize.compact,
            // The zoom buttons and what follows them stand under the title (ol-controls.css)
            'has-title': showTitle
        }">
            <!-- The way back and the name of the view, in the map: in full screen the map covers the page around it -->
            <ViewerTitle v-if="showTitle" class="map-title" :back-to="backLocation" :name="viewInfo?.name ?? ''">
                <!-- A narrow map keeps the name its room: the state is a dot with a text alternative -->
                <span v-if="viewStateText" class="map-view-state" :class="{ 'is-dot': mapSize.narrow }" :title="viewStateTitle"
                      :role="mapSize.narrow ? 'img' : undefined" :aria-label="mapSize.narrow ? viewStateText : undefined">{{ mapSize.narrow ? '' : viewStateText }}</span>
            </ViewerTitle>
            <!-- A view always has the layer panel (a row has its eye, badge and Pick another; with no georaster yet, a view of
                 another file, it is the Add layer); the dataset map has the one opacity control up to one raster -->
            <OpacityControl v-if="!view && rasterLayerList.length <= 1 && !splitMode" v-model="rasterOpacity" :visible="hasRasters"
                            :show-plant-health-btn="rasterLayerList.length === 1 && !!rasterLayerList[0]?.plantHealthCapable"
                            :plant-health-active="plantHealthVisible"
                            :can-add="layersEditable && canAddLayers" :add-disabled="addLayerDisabled" :add-title="addLayerTitle"
                            @plant-health="togglePlantHealthOf(rasterLayerList[0]?.path)" @add="$emit('addLayer')" />
            <RasterLayerOpacityPanel v-else-if="!splitMode && (rasterLayerList.length || view)" v-model:layers="rasterLayerList"
                                     :active-plant-health-path="plantHealthVisible ? plantHealthFilePath : null"
                                     :removable="layersEditable && !!view" :can-repick="layersEditable && !!view"
                                     :changed-paths="changedPaths" :dates="timelineDates"
                                     :can-add="layersEditable && canAddLayers" :add-disabled="addLayerDisabled" :add-title="addLayerTitle"
                                     @reorder="handleRasterLayerReorder"
                                     @plant-health="togglePlantHealthOf"
                                     @toggle-visible="toggleRasterLayerVisible"
                                     @remove="path => $emit('removeLayer', path)"
                                     @repick="path => $emit('repick', path)"
                                     @zoom-to="zoomToLayer" @set-date="({ path, date }) => changeLayerDate(path, date)"
                                     @add="$emit('addLayer')" />
            <RasterSplitOverlay v-if="splitMode" :bands="splitBands" :positions="splitPositions" :removable="layersEditable && !!view"
                                @update:positions="onSplitPositionsChange"
                                @move="(index, to) => handleRasterLayerReorder({ fromIndex: index, toIndex: to })"
                                @remove="index => $emit('removeLayer', rasterLayerList[index].path)"
                                @repick="index => $emit('repick', rasterLayerList[index].path)" />
            <!-- The timeline of a view: the layers one at a time, in the order of their dates -->
            <MapTimelineBar v-if="timelineOn" :stops="timelineStops" :current="timelineCurrent()" :playing="timelinePlaying" :status="timelineStatus"
                            @select="selectTimelineStop" @previous="timelinePrevious" @next="timelineNext" @toggle-play="toggleTimelinePlay" />
            <!-- The colours of the styled rasters, from the style of the layers (not in the split, whose layers share the map; the timeline's is that of the layer it shows) -->
            <RasterLegend v-if="!splitMode" :rows="legendRows" :styles="vizParamsByPath" :units="rasterUnits" :dataset="dataset" />
            <PlantHealthPanel :visible="plantHealthVisible" :dataset="dataset" :file-path="plantHealthFilePath"
                              :initial-params="plantHealthInitialParams" :visible-bbox="visibleBbox"
                              :formula-error="plantHealthFormulaError" @close="closePlantHealth"
                              @viz-params-changed="handleVizParamsChanged" @busy="text => mapBusy = text" />
            <!-- A panel reads what the map needs before it draws (the formula chosen): say so on the map, which has not
                 changed yet -->
            <MapStatusChip v-if="mapBusy" :text="mapBusy" />
            <RasterAnalysisControls :visible="rasterPanelVisible" :dataset="dataset" :file-path="rasterFilePath"
                                    :target-candidates="analysisCandidates" :target-path="analysisTargetPath"
                                    :initial-params="rasterInitialParams" :visible-bbox="visibleBbox" :spot-info="rasterSpotInfo" :area-stats="rasterAreaStats"
                                    :profile="rasterProfile" :profile-loading="rasterProfileLoading" :profile-error="rasterProfileError"
                                    :drawing-profile="rasterProfileDrawing" :inspect-active="rasterInspectActive"
                                    :area-stats-loading="rasterAreaStatsLoading" :area-stats-error="rasterAreaStatsError"
                                    :drawing-area="rasterAreaDrawing" @close="closeRasterAnalysis"
                                    @viz-params-changed="handleRasterVizParamsChanged" @pick-profile="handlePickProfile"
                                    @clear-profile="handleClearProfile" @cancel-draw-profile="cancelRasterProfileDrawing"
                                    @toggle-inspect-value="toggleRasterInspect" @profile-hover="handleProfileHover"
                                    @toggle-area-stats="toggleRasterAreaDrawing" @clear-area-stats="handleClearAreaStats" @clear-spot="handleClearSpot"
                                    @open-contour-dialog="openContourDialog" @select-target="selectAnalysisTarget" />
            <ContourOptionsDialog v-model:visible="contourDialogVisible" :loading="contourLoading" :unit="contourUnit"
                                  :raster-min="contourRasterMin" :raster-max="contourRasterMax" :initial-options="contourLastOptions"
                                  :dataset="dataset" :task="contourTask" :error="contourError || ''" :elevation="contourElevation"
                                  @generate="generateContourLines" @cancel="closeContourDialog" />
            <StockpileVolumePanel v-model:sensitivity="stockpileSensitivity"
                                  v-model:radius="stockpileRadius" v-model:material="stockpileMaterial"
                                  v-model:custom-density="stockpileCustomDensity" v-model:custom-cost-per-ton="stockpileCustomCostPerTon"
                                  v-model:title="stockpileTitle" v-model:description="stockpileDescription"
                                  :base-method="stockpileBaseMethod" :base-unknown="stockpileBaseUnknown" :flat-elevation="stockpileFlatElevation"
                                  :visible="stockpilePanelVisible" :loading="stockpileLoading" :error="stockpileError"
                                  :result="stockpileResult" :piles="stockpilePiles" :piles-loading="stockpilePilesLoading" :piles-error="stockpilePilesError"
                                  :piles-base="stockpilePilesBase" :added-piles="stockpileAddedPiles"
                                  :pile-name="stockpileChosenName" :measured-on="stockpileMeasuredOn"
                                  :can-edit-outline="stockpileCanEditOutline" :editing="stockpileEditing"
                                  :chosen-pile="stockpileChosenPile" :materials="stockpileMaterials" :currency="stockpileCurrency" :mode="stockpileMode" :unit-pref="currentUnitPref"
                                  :target-candidates="analysisCandidates" :target-path="analysisTargetPath"
                                  :comparison="stockpileComparison" :compare-candidates="stockpileCompareCandidates" :can-compare="stockpileCanCompare"
                                  :comparison-loading="stockpileComparisonLoading" :comparison-error="stockpileComparisonError"
                                  @compare-with="compareStockpileWith" @pick-comparison="pickStockpileComparison" @remove-comparison="removeStockpileComparison"
                                  @find-all="findAllStockpiles" @pick-pile="chooseStockpilePile" @hover-pile="hoverStockpilePile"
                                  @add-piles="addStockpilePiles" @edit-outline="toggleStockpileOutlineEdit"
                                  @update:base-method="chooseStockpileBaseMethod" @update:flat-elevation="chooseStockpileFlatElevation"
                                  @close="closeStockpileVolume" @click-on-map="startStockpileClickMode"
                                  @draw-polygon="startStockpilePolygonDrawing" @clear-overlay="clearStockpileOverlay"
                                  @cancel-mode="stopStockpileInteractions" @export-geo-json="exportStockpileGeoJson"
                                  @select-target="selectAnalysisTarget" />
            <!-- The toolbar's Copy link button opens and closes it: a press on it is not a press outside -->
            <MapLinkPanel v-if="linkPanelOpen && canCopyLink" :dataset="dataset" :link-target="linkTarget" :note="shareNote" :can-save="canSave"
                          toggle="[data-map-link-toggle]" @close="linkPanelOpen = false" @save="$emit('save')"
                          @share="shareLinkTarget" />
            <!-- The player of a video, in the map: every map has it (the viewer, a saved view, an embed), with no page to ask -->
            <MapVideoPanel v-if="videoFile" :key="videoFile.path" ref="videoPanel" :map="map" :dataset="dataset" :file="videoFile"
                           :start-at="videoStart" :units="currentUnitPref" :tool-has-escape="toolHasEscape" @close="closeVideo" />
            <!-- What the page puts over the map (DatasetMap: its hint): in the map, so it has its reserves -->
            <slot name="overlay" />
        </div>
        <MapDialogs :alert-dialog-open="alertDialogOpen" :alert-title="alertTitle" :alert-message="alertMessage"
                    :clear-measurements-dialog-open="clearMeasurementsDialogOpen"
                    :delete-saved-measurements-dialog-open="deleteSavedMeasurementsDialogOpen" @alert-close="handleAlertDialogClose"
                    @clear-measurements-close="handleClearMeasurementsDialogClose"
                    @delete-saved-measurements-close="handleDeleteSavedMeasurementsDialogClose" />
        <ChangeUnitsDialog v-if="changeUnitsDialogOpen" :target-unit="changeUnitsTargetUnit"
                           :measurements-count="changeUnitsMeasurementsCount" @close="handleChangeUnitsDialogClose" />
        <MeasurementListDialog v-if="measurementListDialogOpen" :measurements="measurementListItems"
                               :groups="measurementGroups" :other-refs="measurementListOtherRefs" :saved-path="measurementsFilePath"
                               :can-work-on-stockpiles="!!analysisEntry" :units="currentUnitPref" :can-edit="canWrite"
                               @close="closeMeasurementListDialog"
                               @work-on-stockpile="item => { closeMeasurementListDialog(); workOnStockpile(item.feature); }"
                               @delete-measurements="deleteMeasurements"
                               @edit-measurement="handleEditMeasurementFromList"
                               @create-group="openCreateGroupDialog"
                               @rename-group="openRenameGroupDialog"
                               @delete-group="deleteGroup"
                               @toggle-group-visibility="toggleGroupVisibility"
                               @move-measurements-to-group="moveMeasurementsToGroup"
                               @show-on-map="showMeasurementsOnMap"
                               @export-measurements="exportMeasurementsOfList"
                               @selection-change="handleMeasurementListSelection" />
        <MeasurementGroupDialog v-if="measurementGroupDialogOpen"
                                :group="pendingGroupForRename" :count="pendingGroupItems.length"
                                @close="closeGroupDialog"
                                @save="handleGroupDialogSave" />
        <MapSettingsDialog v-if="mapSettingsDialogOpen" :basemaps="basemaps" :selected-basemap="selectedBasemap"
                           :unit-pref="currentUnitPref" @close="mapSettingsDialogOpen = false"
                           @basemap-changed="handleBasemapChanged" @units-changed="handleUnitsChanged" />
        <MapFilePopup ref="filePopup" :map="map" @play-video="file => openVideo(file)" @dismiss="onFilePopupDismissed" />
        <MapToolbar v-if="zones" :zones="zones" :can-save-view="standalone && canSave" :saved-view="!!viewInfo?.uid"
                    :unsaved="!!viewStateText" :saving="saving" :copy-link="canCopyLink"
                    :report="canWrite && !embed && !!dataset"
                    :save-view="!view && canWrite && !embed && !!dataset" :save-view-disabled="!rasterLayerList.length"
                    save-image :image-busy="mapImageBusy"
                    :display-options="!standalone"
                    :split-toggle="!standalone || !!view"
                    :analysis-entry="analysisEntry" :raster-count="rasterLayerList.length"
                    :direction-indicators="showDirectionIndicators" :flight-path="showFlightPath"
                    :split-mode="splitMode" :can-compare="canCompare" :pick-to-compare="!view" :split-unavailable-reason="splitUnavailableReason"
                    :timeline-toggle="!!view && timelineAvailable" :timeline-on="timelineOn"
                    @save="$emit('save')" @save-as-new="$emit('saveAsNew')" @reset="resetToInitialView" @fullscreen="toggleFullscreen" @copy-link="toggleLinkPanel" @report="startReport" @save-view="saveMapAsView" @save-image="saveMapImage"
                    @analysis="toggleAnalysisPanel"
                    @update:direction-indicators="setDirectionIndicators" @update:flight-path="setFlightPath"
                    @toggle-split="toggleSplit" @compare-to="compareTo" @toggle-timeline="toggleTimeline" />
    </div>
</template>

<script>
/**
 * MapCore - the map shared by the dataset Map tab (DatasetMap.vue) and the map viewer
 * (MapViewer.vue: `standalone`, showing a `view`). It wires OpenLayers to the map features
 * (composables), the file layers (libs/map/fileLayers) and its child components
 * (title, toolbar, popup, panels, dialogs).
 */
// First, as the page of the map viewer loads it: the styles of the two map chunks keep one order
import ViewerTitle from '@/components/ViewerTitle.vue';
import 'ol/ol.css';
import { Map, View } from 'ol';
import { ScaleLine } from 'ol/control';
import { defaults as defaultInteractions } from 'ol/interaction/defaults';
import { toLonLat } from 'ol/proj';
import { isEmpty as isEmptyExtent, extend as extendExtent, getWidth as extentWidth, getHeight as extentHeight, intersects as extentsIntersect } from 'ol/extent';
import { inject, provide, ref, shallowRef } from 'vue';

import ddb from 'ddb';
import emitter from '@/libs/eventBus';
import Keyboard from '@/libs/keyboard';
import { isFullScreenCurrently, toggleFullScreen } from '@/libs/utils';
import { fullscreenRoot } from '@/libs/views/viewerFullscreen';
import { formatSpeed } from '@/libs/format';
import { PREF, PREF_DEFAULTS } from '@/libs/preferences';
import SelectionControl from '@/libs/map/controls/selectionControl';
import SettingsControl from '@/libs/map/controls/settingsControl';
import { defaultMapControls } from '@/libs/map/controls/defaultControls';
import { createControlZones, moveToZone, fitControlZones, fitBottomPanel } from '@/libs/map/controlZones';
import { labelAt, requestLabelPlacement } from '@/libs/map/measureLabel';
import { FileLayers, createVectorFileLayer, mercatorExtent, drawnBuildsKey } from '@/libs/map/fileLayers';
import { readsDefaultBands } from '@/libs/map/rasterDefaultBands';
import { featureAt, toggleSelectionAt, filesInPolygon } from '@/libs/map/fileSelection';
import { ViewZoomCap, rasterFootprint, remadeRasterPaths } from '@/libs/map/rasterLayers';
import { visibleBbox } from '@/libs/map/rasterExport';
import { endSessionOf, drawingOwnsContextMenu, hasDrawingSession } from '@/libs/map/drawingSession';
import { timeNear } from '@/libs/map/videoTrack';
import { loadedVideoTrack, videoTrackUrl } from '@/libs/map/videoTrackStore';
import { getVectorColor, FILE_FIT_OPTIONS, POINT_FIT_MIN_RESOLUTION } from '@/libs/map/mapUtils';

import { useListenerBag } from '@/composables/useEventListener';
import { useTimerGroup } from '@/composables/useTimers';
import { useMapSize } from '@/composables/useMapSize';
import { useMapFeatures } from '@/composables/useMapFeatures';
import { useMapViewState } from '@/composables/useMapViewState';
import { useMapItemFocus } from '@/composables/useMapItemFocus';
import { useMapReport } from '@/composables/useMapReport';
import { useMapImage } from '@/composables/useMapImage';
import { timelineShowsRow } from '@/composables/useMapTimeline';
import { useViewActions } from '@/composables/useViewActions';
import { useViewMeasurements } from '@/composables/useViewMeasurements';
import { useReportActions } from '@/features/reports/useReportActions';
import { useChoice } from '@/composables/useConfirm';
import { useRouter } from 'vue-router';
import { usePreference } from '@/composables/usePreference';
import { fileViewUrl, openInNewTab } from '@/libs/views/viewLinks';
import { returnLocationOf } from '@/libs/dataset/datasetLinks';

import DialogHost from '@/components/DialogHost.vue';
import { SAVE_HELP } from './viewSaveTexts';
import MapToolbar from './MapToolbar.vue';
import MapFilePopup from './MapFilePopup.vue';
import MapVideoPanel from './MapVideoPanel.vue';
import OpacityControl from './OpacityControl.vue';
import RasterLayerOpacityPanel from './RasterLayerOpacityPanel.vue';
import RasterSplitOverlay from './RasterSplitOverlay.vue';
import MapTimelineBar from './MapTimelineBar.vue';
import RasterLegend from './RasterLegend.vue';
import PlantHealthPanel from './PlantHealthPanel.vue';
import MapStatusChip from './MapStatusChip.vue';
import RasterAnalysisControls from './RasterAnalysisControls.vue';
import ContourOptionsDialog from './ContourOptionsDialog.vue';
import StockpileVolumePanel from './StockpileVolumePanel.vue';
import MapLinkPanel from './MapLinkPanel.vue';
import ShareEmbed from '@/features/dataset/ShareEmbed.vue';
import { mapShareItem } from '@/libs/shareLinks/shareItems';
import MapDialogs from './MapDialogs.vue';
import ChangeUnitsDialog from './ChangeUnitsDialog.vue';
import MapSettingsDialog from './MapSettingsDialog.vue';
import MeasurementListDialog from './MeasurementListDialog.vue';
import MeasurementGroupDialog from '@/components/measurements/MeasurementGroupDialog.vue';
import { onColorSchemeChange } from '@/libs/colorScheme';
import { notify } from '@/libs/notify';
import { isTypingTarget } from '@/libs/typingTarget';
import { appliedPixelRatio, watchPixelRatio } from '@/libs/pixelRatio';
import { hasWhatItsBuildMakes } from '@/libs/build/entryBuild';
import { useDatasetSessionStore } from '@/stores/datasetSession';

// A layer added to a view is looked for this often, this long apart, until the map has drawn it
const ADDED_LAYER_WAIT_TRIES = 20;
const ADDED_LAYER_WAIT_MS = 150;

/** The options to fit the view to the extent of the files: the whole extent in the map; an extent with no size (one point) stops at a small scale */
function fileFitOptions(extent) {
    return extentWidth(extent) === 0 && extentHeight(extent) === 0 ? { ...FILE_FIT_OPTIONS, minResolution: POINT_FIT_MIN_RESOLUTION } : FILE_FIT_OPTIONS;
}

/** Whether an element is laid out on the page (not under display: none); a browser without checkVisibility says yes */
const laidOut = el => !el || typeof el.checkVisibility !== 'function' || el.checkVisibility();

/** The ScaleLine units of a measurement-units preference: metric or imperial (anything else reads as metric) */
const scaleLineUnits = unit => (unit === 'imperial' ? 'imperial' : 'metric');

// Pointer over one of these: no feature tooltip
const MAP_CONTROLS = '.ol-map-display-buttons, .ol-map-buttons, .ol-measure-control, .ol-selection, .ol-zoom, .ol-settings';

export default {
    name: 'MapCore',
    components: {
        DialogHost, ViewerTitle, MapToolbar, MapFilePopup, MapVideoPanel, OpacityControl, RasterLayerOpacityPanel, RasterSplitOverlay, MapTimelineBar, RasterLegend, PlantHealthPanel, MapStatusChip,
        RasterAnalysisControls, ContourOptionsDialog, StockpileVolumePanel, MapDialogs, ChangeUnitsDialog, MapSettingsDialog,
        MeasurementListDialog, MeasurementGroupDialog, MapLinkPanel
    },
    props: {
        files: {
            type: Array,
            required: true
        },
        dataset: {
            type: Object,
            default: null
        },
        // Build the map on the first activate() (a tab that is not on show yet)
        deferLoad: {
            type: Boolean,
            default: false
        },
        canWrite: {
            type: Boolean,
            default: true
        },
        canDelete: {
            type: Boolean,
            default: true
        },
        // The map viewer route (MapViewer): the way back and the name over the map, no selection tools, and a photo with a
        // footprint is drawn as a raster instead of a camera marker
        standalone: {
            type: Boolean,
            default: false
        },
        // The view the map shows (the map viewer): its state is the parent's, the map shows it and
        // emits what the user changes (update:view, the complete new state), plus removeLayer and
        // repick (a path) and addLayer for the parent to apply. `files` are its
        // layers in draw order (the rows follow them), and the map fits its base file once unless
        // the state has a position. Set before the map mounts; null on the dataset map, whose
        // rasters are the files of the folder. Every map emits fileWritten / fileRemoved (a path)
        // when it saves or removes a file of the dataset (the measurements)
        view: {
            type: Object,
            default: null
        },
        // The view on show in the map viewer: the uid of its saved view ('' for a new view of a file), its name and whether it
        // has unsaved changes. A report from this map uses the saved view as it is, or saves the state on show as a new view
        viewInfo: {
            type: /** @type {import('vue').PropType<import('@/composables/useMapReport').MapViewInfo | null>} */ (Object),
            default: null
        },
        // Paths of the layers of the saved view the map shows, as it was saved: the style the view records for them
        // (none included) is the user's, so the map gives them no default style. Empty on a new view and on
        // the dataset map, whose rasters without a style get the default of their value info
        savedLayers: {
            type: Array,
            default: () => []
        },
        // Paths of the layers whose file is not the one the saved view was made with (a badge on their rows)
        changedPaths: {
            type: Array,
            default: () => []
        },
        // A view takes georasters: the parent owns them and applies addLayer / removeLayer (a
        // path). The add action is off while `addLayerDisabled`, whose reason is `addLayerTitle`
        canAddLayers: {
            type: Boolean,
            default: false
        },
        addLayerDisabled: {
            type: Boolean,
            default: false
        },
        addLayerTitle: {
            type: String,
            default: ''
        },
        // What the Copy link panel links to: { uid } for a saved view, { path } for a file; null
        // has no panel. `shareNote`: the link does not show what the map shows, so the panel says
        // to save; `canSave`: the user can save the view, offered there, in the toolbar and by the mark beside its name
        linkTarget: {
            type: Object,
            default: null
        },
        shareNote: {
            type: Boolean,
            default: false
        },
        canSave: {
            type: Boolean,
            default: false
        },
        // A save of the view is running
        saving: {
            type: Boolean,
            default: false
        },
        // The id of the annotation the map frames and selects once it has read its measurements (the `item` of the address
        // of the viewer); one that no annotation has is told with a notice. The page reads it once: it is not the view's
        focusItem: {
            type: String,
            default: ''
        }
    },
    emits: ['scrollTo', 'openItem', 'update:view', 'removeLayer', 'repick', 'addLayer', 'save', 'saveAsNew', 'fileWritten', 'fileRemoved', 'viewSaved'],
    setup(props, { emit }) {
        // The size class of the map's container: the panels over the map inject it
        const { size: mapSize, observe: observeMapSize } = useMapSize();
        provide('mapSize', mapSize);
        let itemFocus = null;
        const features = useMapFeatures(props, {
            onFileWritten: path => emit('fileWritten', path),
            onFileRemoved: path => emit('fileRemoved', path),
            onMeasurementsLoaded: () => itemFocus && itemFocus.onMeasurementsLoaded(),
            // The timeline's own changes (on or off, a stop, a date) go up as the new state of the view, like the others
            onViewChange: state => emit('update:view', state)
        });
        itemFocus = useMapItemFocus({ item: () => props.focusItem, measureControls: features.measureControls });
        // "Report": a new report from this map's measurement file and view (the editor opens over it)
        const router = useRouter();
        const reportActions = props.dataset
            ? useReportActions({ dataset: props.dataset, org: props.dataset.org, ds: props.dataset.ds, dialogs: features.dialogs, router })
            : null;
        const viewBinding = useMapViewState({ ...features, view: () => props.view, emit });
        const viewActions = props.dataset ? useViewActions({ dataset: props.dataset, dialogs: features.dialogs, onChanged: () => emit('viewSaved') }) : null;
        const viewMeasurements = useViewMeasurements({
            dataset: props.dataset,
            choose: useChoice(features.dialogs),
            measurements: {
                isDirty: () => features.hasUnsavedMeasurements.value,
                save: () => features.saveMeasurements(),
                owner: () => features.activeMeasurementEntry.value,
                count: () => features.measureControls.value?.getMeasurementsCount() ?? 0
            },
            onFileWritten: path => emit('fileWritten', path)
        });
        // What the map shows as a view: the viewer's own, or the georasters of the dataset map
        const shownState = () => props.view ?? viewBinding.datasetMapState();
        const report = useMapReport({
            actions: reportActions,
            choose: useChoice(features.dialogs),
            state: shownState,
            viewInfo: () => props.viewInfo,
            measurements: {
                isDirty: () => features.hasUnsavedMeasurements.value,
                hasSaved: () => features.hasSavedMeasurements.value,
                filePath: () => features.measurementsFilePath.value,
                save: () => features.saveMeasurements()
            }
        });
        // "Save map image": the map as a PNG, drawn by code that is loaded on the first click. The name of the view, else
        // that of the dataset, names the file
        const mapImage = useMapImage({
            map: () => features.map.value,
            rows: () => features.rasterLayerList.value,
            shown: () => features.timelineShown.value,
            basemap: () => features.selectedBasemap.value,
            measureControls: () => features.measureControls.value,
            timelineStop: () => (features.timelineOn.value ? features.timelineStops.value[features.timelineIndex.value] ?? null : null),
            scaleUnits: () => scaleLineUnits(features.currentUnitPref.value),
            viewName: () => props.viewInfo?.name ?? '',
            dataset: () => props.dataset
        });
        return {
            ...features,
            ...report,
            mapImageBusy: mapImage.busy,
            saveMapImage: mapImage.saveMapImage,
            onFilesFitted: itemFocus.onFilesFitted,
            // Provided by the app: true on a map embedded in another page
            embed: inject('embed', false),
            ...viewBinding,
            // "Save as view" of the dataset map: its georasters as a new saved view (the dataset page lists it: viewSaved)
            // The measurements of the map go with it (saved first, or copied into the file of the view)
            saveMapAsView: async () => {
                const state = viewBinding.datasetMapState();
                if (state && viewActions && await viewMeasurements.include(state)) await viewActions.saveAsNew(state);
            },
            showFlightPath: usePreference(PREF.SHOW_FLIGHT_PATH, PREF_DEFAULTS[PREF.SHOW_FLIGHT_PATH]),
            showDirectionIndicators: usePreference(PREF.SHOW_DIRECTION_INDICATORS, PREF_DEFAULTS[PREF.SHOW_DIRECTION_INDICATORS]),
            // The units of the scale bar: the measurement units, which the Preferences page and the measure tools change
            measureUnit: usePreference(PREF.MEASURE_UNIT, PREF_DEFAULTS[PREF.MEASURE_UNIT]),
            mapSize,
            observeMapSize,
            // Toolbar zones (createControlZones), set when the map is built
            zones: shallowRef(null),
            // Stops fitting the columns of controls to the height of the map (fitControlZones), set when the map is built
            stopZoneFit: /** @type {(() => void) | null} */ (null),
            // Stops keeping the bottom panel as low as it fits (fitBottomPanel), set when the map is built
            stopPanelFit: /** @type {(() => void) | null} */ (null),
            // The explorer item of the video in the player, and the time (s) it was opened at
            videoFile: /** @type {import('vue').ShallowRef<any>} */ (shallowRef(null)),
            videoStart: ref(/** @type {number | null} */ (null)),
            // Whether a tool of the map was at work when the last Escape was pressed
            escapeForTool: false,
            // Whether the map is built (its layers, controls and zones), set once when it is
            loaded: false,
            // The layers of the files of the map (FileLayers), set when the map is built
            fileLayers: /** @type {FileLayers | null} */ (null),
            // Caps the zoom of the view at the deepest native zoom of the rasters, set when the map is built
            viewZoomCap: /** @type {ViewZoomCap | null} */ (null),
            later: useTimerGroup(),
            // The coalesced rebuild of the file layers (scheduleFileLayers) alone: a new burst clears it, not a pending fit
            laterFileLayers: useTimerGroup(),
            // Whether the burst scheduleFileLayers coalesces changed the files, not only their builds
            filesChanged: false,
            // The hash of each vector file on the map whose build is complete, by path (reloadFileLayers, refreshBuiltLayers)
            builtVectorHashes: /** @type {Record<string, string>} */ ({}),
            listeners: useListenerBag()
        };
    },
    data: function () {
        return {
            selectSingle: false,
            pointerInside: false,
            focusInside: false,
            selectPolygon: false,
            initialExtent: null,
            // The extent of the files of a map that was not on show when they changed: fitted when it shows (fitFiles)
            hiddenFitExtent: null,
            // The path of a video to play once the map has the layers of its files, and whether it has them
            videoToShow: null,
            filesSettled: false,
            vectorLayerColors: {},
            // The number of the last build of the vector layers: a layer that finishes loading for an older one is dropped
            vectorGeneration: 0,
            mapSettingsDialogOpen: false,
            linkPanelOpen: false,
            // The visible extent in WGS 84, for 'Export visible extent' of the raster panels
            visibleBbox: null,
            // What the map waits for before it draws, as a panel says it ("Computing NDVI…"), '' for nothing
            mapBusy: ''
        };
    },
    computed: {
        // The Copy link button and its panel: a link to a page of the dataset, which who came by a share link does not give
        canCopyLink: function () {
            return !!this.linkTarget && !!this.dataset && !useDatasetSessionStore().sharedLink;
        },
        // The map viewer has no view bar: the way back and the name are over the map. An embedded map has neither
        showTitle: function () {
            return this.standalone && !this.embed;
        },
        // The dataset page the viewer goes back to: the folder of the file, with the file selected
        backLocation: function () {
            return returnLocationOf(this.$route);
        },
        // What a user who can save has yet to save, as said after the name; '' for nothing, and for a reader
        viewStateText: function () {
            if (!this.canSave || !this.viewInfo) return '';
            if (this.viewInfo.dirty) return 'Unsaved changes';
            return this.viewInfo.uid ? '' : 'Not saved';
        },
        // A new view says what a saved view is for, as the mark alone does not
        viewStateTitle: function () {
            if (this.viewInfo?.uid) return this.viewStateText;
            return this.mapSize.narrow ? `${this.viewStateText}. ${SAVE_HELP}` : SAVE_HELP;
        },
        // A viewer-only map is locked to its layers: they can be hidden, faded and reordered
        // (that changes the view only), not added, removed or picked again
        layersEditable: function () {
            return !this.embed;
        },
        // Identity of the file set: a change (added, removed, reordered, replaced in place)
        // rebuilds the layers; anything else is a selection change. A placeholder is another file than the layer
        // drawn at its path, and than another placeholder: a raster whose build ends (or fails) keeps its path, and
        // its row and its layer are made again
        filesKey: function () {
            return this.files.map(/** @param {any} f */ f => {
                const path = f.path || (f.entry && f.entry.path);
                return f.placeholder && !f.entry ? `${path}\t${f.placeholder.kind}\t${f.placeholder.text}` : path;
            }).join('\n');
        },
        // The builds of the files the map draws from them: a file of the dataset map whose build ends (the listing reads its
        // build fields again, in place) has its tiles or its vector from then on, and only its layer is made again
        buildsKey: function () {
            return drawnBuildsKey(this.files);
        },
        // The flight track of the video in the player has been read, by the map or by the player
        videoTrackRead: function () {
            return !!this.videoFile && !!loadedVideoTrack(videoTrackUrl(this.videoFile.entry));
        },
        // The entry of the base file of the view, when it is on the map (a missing one is a placeholder)
        baseEntry: function () {
            const path = this.view && this.view.base.path;
            const base = path && this.files.find(f => f.entry && f.entry.path === path);
            return base ? base.entry : null;
        },
        // A panel that opens over the link panel's place (they share the corner)
        analysisPanelOpen: function () {
            return this.plantHealthVisible || this.rasterPanelVisible || this.stockpilePanelVisible;
        },
        // The rows the colour legend reads: with the timeline on, the layer of the view it shows (the others are not on the map)
        legendRows: function () {
            const shown = this.timelineShown;
            if (!shown) return this.rasterLayerList;
            return this.rasterLayerList.filter(/** @param {any} row */ row => timelineShowsRow(shown, row.path));
        }
    },
    watch: {
        // Also changes from outside (the Preferences page, another tab, the account)
        showFlightPath: {
            flush: 'sync',
            handler: function (on) {
                if (this.fileLayers) this.fileLayers.setFlightPathVisible(on);
            }
        },
        showDirectionIndicators: {
            flush: 'sync',
            handler: function () {
                if (this.fileLayers) this.fileLayers.setShotStyle(this.shotStyleKey());
            }
        },
        measureUnit: {
            flush: 'sync',
            handler: function (unit) {
                if (this.scaleLine) this.scaleLine.setUnits(scaleLineUnits(unit));
            }
        },
        // The permissions of the dataset came or changed: the labels offer what the user may do now
        canWrite: function () {
            if (this.measureControls) this.measureControls.refreshLabels();
        },
        // One panel at a time in that corner: an analysis panel replaces the link panel
        analysisPanelOpen: function (open) {
            if (open) this.linkPanelOpen = false;
        },
        filesKey: function () {
            this.scheduleFileLayers(true);
        },
        buildsKey: function () {
            this.scheduleFileLayers(false);
        },
        // A track the player read again, after a read that failed, has its line without waiting for the map to move
        videoTrackRead: function (read) {
            if (read) this.loadVideoTracks();
        },
        files: {
            deep: true,
            handler: function () {
                // Selection change: restyle without rebuilding
                if (this.fileLayers) {
                    this.fileLayers.shotLayer.changed();
                    this.updateRastersOpacity();
                    this.followVideoFile();
                    // A selected video has its track drawn, in view or not
                    this.loadVideoTracks();
                }
            }
        }
    },
    mounted: function () {
        this.observeMapSize(this.$refs['map-container']);
        if (!this.deferLoad) this.activate();
    },
    beforeUnmount: function () {
        if (this.stopColorScheme) this.stopColorScheme();
        this.stopColorScheme = null;
        if (this.stopPixelRatio) this.stopPixelRatio();
        this.stopPixelRatio = null;
        if (this.stopZoneFit) this.stopZoneFit();
        this.stopZoneFit = null;
        if (this.stopPanelFit) this.stopPanelFit();
        this.stopPanelFit = null;
        Keyboard.offKeyDown(this.handleKeyDown);
        Keyboard.offKeyUp(this.handleKeyUp);
        if (this.viewZoomCap) this.viewZoomCap.dispose();
        // A tool that is armed on the map (its keys are on the document) ends with it, and a vector layer still
        // loading is not added to it
        endSessionOf(this.map);
        this.vectorGeneration++;
        if (this.map) {
            if (this.tooltipOverlay) this.map.removeOverlay(this.tooltipOverlay);
            // Releases the control's subscription to the unit preference
            if (this.measureControls) this.map.removeControl(this.measureControls);
            if (this.scaleLine) this.map.removeControl(this.scaleLine);
            // The layers outlive the map: the rows of the raster list and the refs of the features still hold them. A layer
            // refers to its map while it is on it (getMapInternal) and its renderer keeps the last frame, which holds the
            // map's tile queue: leaving the map and being disposed lets the map go
            const layers = this.map.getAllLayers();
            this.map.getLayers().clear();
            layers.forEach(layer => layer.dispose());
            // OpenLayers' own teardown: its interactions, controls and overlays leave the map, and the map leaves its
            // element. The wheel-zoom interaction listens to the keys on the document and only stops when it leaves the
            // map, so a map that is only dropped stays reachable (with its layers and its DOM) after every close
            this.map.dispose();
        }
        // The features hold the OpenLayers objects in refs (useMapFeatures), and createFeatureScope defines getters over
        // them: the engine keeps the first closure it sees for such a property, so a ref that still holds the map keeps the
        // map, its layers and its DOM for the life of the page
        this.map = null;
        this.measureControls = null;
        this.rasterLayer = null;
        this.zones = null;
        this.tooltipOverlay = null;
        this.tooltipElement = null;
        this.vectorLayers = [];
    },
    methods: {
        // Builds the map on first use, else fits it to its (maybe resized) container
        activate: function () {
            if (this.loaded) {
                this.$nextTick(() => this.updateSize());
                return;
            }
            this.loadMap();
            this.reloadFileLayers();
        },

        updateSize: function () {
            if (this.map) this.map.updateSize();
        },

        // The styles of the file layers, the measurements and the selection, made again from the
        // colour tokens, and the map drawn with them
        restyleCanvas: function () {
            if (this.fileLayers) this.fileLayers.restyle();
            if (this.measureControls) this.measureControls.restyle();
            if (this.selectionControl) this.selectionControl.restyle();
            if (this.map) this.map.render();
        },

        loadMap: function () {
            this.loaded = true;
            // A view fits once, unless its state has a position; the standalone map fits once
            this.fitPending = this.view ? !this.view.view : this.standalone;
            this.vectorLayers = [];
            // The canvas colours are tokens: draw again with the values of a new scheme
            this.stopColorScheme = onColorSchemeChange(() => this.restyleCanvas());
            // A raster whose default bands are read asks for no tile before they are known (usePlantHealth gives it its source)
            this.fileLayers = new FileLayers({ waitsForStyle: readsDefaultBands });
            this.fileLayers.setFlightPathVisible(this.showFlightPath);
            // Shared with the raster features (plant health, raster analysis)
            this.rasterLayer = this.fileLayers.rasters;

            this.selectionControl = this.standalone ? null : new SelectionControl({
                onSelectionComplete: (polygon) => { this.handlePolygonSelection(polygon); },
                onActivated: () => {
                    this.selectSingle = false;
                    this.measureControls.deselectCurrent();
                },
                onDeactivated: () => {
                    this.selectPolygon = false;
                    this.updateRastersOpacity();
                },
                onClearSelection: () => {
                    this.clearSelection();
                    this.updateRastersOpacity();
                }
            });

            this.createMeasureControls({
                openDialog: (component, props) => this.dialogs.open(component, props),
                onToolSelected: () => { if (this.selectionControl) this.selectionControl.deactivate(); },
                // The stockpile panel resets when its chosen pile is erased
                onFeatureRemoved: feature => this.onStockpileFeatureRemoved(feature),
                // A pile whose outline was edited gets its volume again
                onFeatureModified: feature => this.remeasureStockpileFeature(feature),
                // The georasters a point's elevation is read from, and the one whose coordinate system its E and N are in
                getElevationSources: () => this.elevationSources(),
                getReferenceRaster: () => this.referenceRaster()
            });

            this.map = new Map({
                target: this.$refs['map-container'],
                layers: [this.createBasemapLayer(), ...this.fileLayers.layers, this.measureControls.getLayer()],
                view: new View({ center: [0, 0], zoom: 2 }),
                controls: defaultMapControls(),
                // Drag, wheel and keys act whether or not the map has the focus. OpenLayers waits for the focus when its
                // element has a tabindex, and this one has (the photo popup gives the focus back to it): the first drag
                // only focused the map, and the wheel did nothing until a click had
                interactions: defaultInteractions({ onFocusOnly: false }),
                // The canvas is the CSS size x the applied ratio: OpenLayers would draw at the device ratio, uncapped
                pixelRatio: appliedPixelRatio()
            });
            this.stopPixelRatio = watchPixelRatio(() => this.map.setPixelRatio(appliedPixelRatio()));

            this.setupTooltipOverlay();
            this.map.addOverlay(this.tooltipOverlay);
            this.map.once('postrender', () => {
                this.map.getTargetElement().querySelector('canvas').style.cursor = 'inherit';
            });

            // The View's max zoom follows the deepest native zoom of the loaded rasters
            this.viewZoomCap = new ViewZoomCap(this.map, [this.fileLayers.rasters, this.fileLayers.footprints]);

            // Map listeners are removed with the component (this.listeners)
            this.listeners.ol([
                this.map.on('pointermove', e => this.onPointerMove(e)),
                this.map.on('click', e => this.onMapClick(e)),
                this.map.on('dblclick', e => this.onMapDoubleClick(e)),
                this.map.on('moveend', () => {
                    this.loadSplatFootprints();
                    this.loadVideoTracks();
                    this.updateVisibleBbox();
                }),
                this.map.on('contextmenu', e => this.onContextMenu(e)),
                this.map.on('change:size', () => { if (this.hiddenFitExtent) this.fitFiles(this.hiddenFitExtent); })
            ]);
            this.listeners.bus(emitter, 'addItems', () => this.reloadFileLayers());

            if (this.selectionControl) this.map.addControl(this.selectionControl);
            this.map.addControl(this.measureControls);
            this.settingsControl = new SettingsControl({
                onOpenSettings: () => { this.mapSettingsDialogOpen = true; }
            });
            this.map.addControl(this.settingsControl);
            // The scale bar, at the bottom left beside the settings button (ol-controls.css)
            this.scaleLine = new ScaleLine({ bar: true, minWidth: 100, units: scaleLineUnits(this.measureUnit) });
            this.map.addControl(this.scaleLine);

            // Toolbar zones: the controls stack without overlapping; MapToolbar teleports in
            const zones = createControlZones(this.map);
            if (this.selectionControl) moveToZone(this.selectionControl, zones.topLeft);
            moveToZone(this.measureControls, zones.topRight);
            moveToZone(this.settingsControl, zones.bottomLeft);
            this.zones = zones;
            // The columns of controls hold their tools in the height of the map, in more columns when it is low
            this.stopZoneFit = fitControlZones(this.map, zones);
            // The layers or opacity panel goes down to the bottom row where it fits; the labels keep off where it is
            this.stopPanelFit = fitBottomPanel(this.map, () => requestLabelPlacement(this.map));

            Keyboard.onKeyDown(this.handleKeyDown);
            Keyboard.onKeyUp(this.handleKeyUp);
            // Before the tools hear Escape (this listener is older than theirs): a tool ends on it, and the video
            // player, which hears it after them, has to know that the key was theirs
            this.listeners.add(window, 'keydown', e => {
                if (e.key === 'Escape') this.escapeForTool = this.toolArmed();
            }, true);

            // Redraw, otherwise openlayers does not draw the map correctly
            this.later(() => this.updateSize(), 1);
        },

        // Coalesces bursts (the explorer replaces the array, then patches entries): other files reload every layer and fit the
        // map as before; a build that ended or started again only makes the layers of its files again, and the view stays
        scheduleFileLayers: function (filesChanged) {
            this.filesChanged = this.filesChanged || filesChanged;
            this.laterFileLayers.clear();
            this.laterFileLayers(() => {
                const reload = this.filesChanged;
                this.filesChanged = false;
                if (reload) this.reloadFileLayers();
                else this.refreshBuiltLayers();
            }, 5);
        },

        reloadFileLayers: function () {
            if (!this.loaded) return;
            // Another folder: the popup and the footprint of a photo of the previous one go
            if (this.$refs.filePopup && this.$refs.filePopup.closeUnlessIn(this.files)) this.fileLayers.clearFootprints();
            this.vectorLayers.forEach(layer => this.map.removeLayer(layer));
            this.vectorLayers = [];
            const generation = ++this.vectorGeneration;
            this.filesSettled = false;
            const vectorFiles = this.drawFileLayers();
            // The hash of each vector file whose build is complete: one whose build ends later, or that is replaced by one
            // built already (another hash, so other tiles), gets its layer then (refreshBuiltLayers). An object: Map is OpenLayers'
            this.builtVectorHashes = Object.fromEntries(vectorFiles.filter(f => hasWhatItsBuildMakes(f.entry)).map(f => [f.entry.path, f.entry.hash || '']));

            // Zoom once every vector file's metadata is in (resolves at once without vectors). The layers of a build that
            // another build replaced meanwhile (another folder) are not added, and do not fit the map
            Promise.all(vectorFiles.map(f => this.addVectorLayer(f, generation))).then(() => {
                if (generation !== this.vectorGeneration) return;
                this.filesSettled = true;
                // A video that was asked for gives the map its position, else the files do
                const video = this.takeVideoToShow();
                if (video) this.playAndFrame(video);
                else if (this.fitsToFiles()) this.zoomToFilesExtent();
                // The first position is settled: the annotation the address asked for may frame the map now
                this.onFilesFitted();
            });
            this.loadSplatFootprints();
            // The player of a video the map no longer shows closes, and its track with it
            this.followVideoFile();
            this.loadVideoTracks();
            this.updateRastersOpacity();
            // A tool target that left the map is replaced
            this.reconcileAnalysisTarget();
            this.loadSavedMeasurements();
            this.restorePlantHealthFromHash(this.files);
            // After the link's style: a raster without a style gets the default of its value info
            this.seedRasterDefaults();
            this.viewZoomCap.schedule();
        },

        // Builds the layers of the files (FileLayers.build) and the rows of the rasters; returns the vector files to load
        drawFileLayers: function () {
            const rasters = this.fileLayers.rasters.getLayers();
            const before = rasters.getArray().slice();
            const vectorFiles = this.fileLayers.build(this.files, { standalone: this.standalone, shotStyle: this.shotStyleKey() });
            // A raster whose layer is made again (its build ended, its file was replaced) has its default style and bands read
            // again: a read made before its build existed failed for a large raster, whose value info comes from its built
            // COG. Before the layers are restyled, so a new layer held for its default bands waits for the new read
            this.forgetRasterDefaults(remadeRasterPaths(before, rasters.getArray()));
            // The dataset map keeps the order the user gave the layers; a view's order is its state's
            this.syncRasterLayers(this.fileLayers.rasterSlots, { keepOrder: !this.view });
            // New layers get the plant-health styling remembered for their file
            this.refreshRasterLayers();
            return vectorFiles;
        },

        // A build of files the map draws ended or started again: the layers of the rasters are made again where their build
        // ended (FileLayers.build keeps the others, and the one of a file built again until that build ends), a vector file
        // whose build ended, or that was replaced by one built already, gets its layer; the other vector layers and the view
        // of the user stay
        refreshBuiltLayers: function () {
            if (!this.loaded) return;
            const vectorFiles = this.drawFileLayers();
            // A video whose track build ended has its line now
            this.loadVideoTracks();
            this.updateRastersOpacity();
            this.reconcileAnalysisTarget();
            this.seedRasterDefaults();
            for (const f of vectorFiles) {
                const path = f.entry.path;
                if (!hasWhatItsBuildMakes(f.entry)) {
                    delete this.builtVectorHashes[path];
                    continue;
                }
                const hash = f.entry.hash || '';
                if (this.builtVectorHashes[path] === hash) continue;
                this.builtVectorHashes[path] = hash;
                const stale = this.vectorLayers.filter(layer => layer.file?.entry?.path === path);
                stale.forEach(layer => this.map.removeLayer(layer));
                this.vectorLayers = this.vectorLayers.filter(layer => !stale.includes(layer));
                this.addVectorLayer(f, this.vectorGeneration);
            }
            this.viewZoomCap.schedule();
        },

        // A view and the standalone map keep their position: the map fits its files once, on the
        // first load (of a view without a saved position; the world view the map starts with is
        // reported before that fit), so adding or removing a layer never moves it
        fitsToFiles: function () {
            if (!this.view && !this.standalone) return true;
            const first = this.fitPending;
            this.fitPending = false;
            return first;
        },

        // A view opens on its base file, not on all of its layers
        mainFileExtent: function () {
            const geom = this.baseEntry && this.baseEntry.polygon_geom;
            return geom ? mercatorExtent(geom) : null;
        },

        // The window the map shows, as the WGS 84 box of the export of the visible extent
        updateVisibleBbox: function () {
            const size = this.map && this.map.getSize();
            this.visibleBbox = size ? visibleBbox(this.map.getView().calculateExtent(size)) : null;
        },

        // The footprints of the georeferenced splats in view (the points of the others stay)
        loadSplatFootprints: function () {
            if (!this.map || !this.fileLayers) return;
            const extent = this.map.getView().calculateExtent(this.map.getSize());
            const dataset = /** @type {import('@/libs/ddb/dataset').default | null} */ (this.dataset);
            this.fileLayers.splats.loadInView(extent, dataset).catch(error => console.error('Error loading splat footprints:', error));
        },

        // The lines of the videos that are selected, in view or in the player (those read before stay). Done when they are
        // drawn
        loadVideoTracks: async function () {
            if (!this.map || !this.fileLayers) return;
            const extent = this.map.getView().calculateExtent(this.map.getSize());
            const dataset = /** @type {import('@/libs/ddb/dataset').default | null} */ (this.dataset);
            await this.fileLayers.videoTracks.loadInView(extent, dataset, this.videoFile?.path)
                .catch(error => console.error('Error loading flight tracks:', error));
        },

        // Plays a video in the player of the map, from `startAt` seconds when given. One player: another video takes
        // its place
        openVideo: function (file, startAt = null) {
            this.popupOfFiles().close();
            this.fileLayers.clearFootprints();
            if (this.videoFile?.path === file.path) {
                this.player().play(startAt);
                return;
            }
            this.videoStart = startAt;
            this.videoFile = file;
            this.loadVideoTracks();
        },

        // The page asks for a video of the files (its flight, from the list): it plays, and the map looks at where it flew.
        // A map that is still reading its files does it when it has them, in place of the fit to all of them
        showVideo: function (path) {
            this.videoToShow = path;
            if (!this.filesSettled) return;
            const video = this.takeVideoToShow();
            if (video) this.playAndFrame(video);
        },

        takeVideoToShow: function () {
            const path = this.videoToShow;
            this.videoToShow = null;
            return path ? this.files.find(/** @param {any} f */ f => f.entry?.path === path && f.entry.type === ddb.entry.type.GEOVIDEO) : undefined;
        },

        // The map looks at the line of the video, or at its start while the track is not built
        playAndFrame: async function (file) {
            this.openVideo(file);
            await this.loadVideoTracks();
            if (!this.map || this.videoFile?.path !== file.path) return;
            const flown = this.fileLayers.videoTracks.extentOf(file.path);
            const extent = isEmptyExtent(flown) ? mercatorExtent(file.entry.point_geom) : flown;
            if (extent) this.fitFiles(extent);
        },

        // The children the videos are driven through
        popupOfFiles: function () {
            return /** @type {any} */ (this.$refs.filePopup);
        },

        player: function () {
            return /** @type {any} */ (this.$refs.videoPanel);
        },

        closeVideo: function () {
            this.videoFile = null;
        },

        // The files changed: the player takes the item that stands for its video now, and closes when there is none
        followVideoFile: function () {
            if (this.videoFile) this.videoFile = this.files.find(/** @param {any} f */ f => f.entry && f.path === this.videoFile.path) ?? null;
        },

        // Whether the pointer is a measurement's or a drawing tool's (Inspect, a rectangle, a profile, a stockpile): nothing
        // under it is clicked then, and the tool hears the event after the map
        toolHasClicks: function () {
            return !!(/** @type {any} */ (this).measuring || hasDrawingSession(this.map));
        },

        // Whether a tool of the map is at work: Escape is for it then
        toolArmed: function () {
            return !!(this.toolHasClicks() || this.isSelecting() || this.measureControls?.isEditMode);
        },

        toolHasEscape: function () {
            return this.escapeForTool;
        },

        addVectorLayer: async function (file, generation) {
            try {
                const layer = await createVectorFileLayer({
                    dataset: this.dataset,
                    file,
                    color: getVectorColor(file.entry.path, this.vectorLayers.length, this.vectorLayerColors),
                    getZoom: () => (this.map ? this.map.getView().getZoom() : 0)
                });
                if (generation !== this.vectorGeneration) return;
                this.map.addLayer(layer);
                this.vectorLayers.push(layer);
            } catch (error) {
                console.error('Error loading vector file:', error);
            }
        },

        isSelecting: function () {
            return this.selectPolygon || !!(this.selectionControl && this.selectionControl.isActive());
        },

        // Tooltip over vector features and shots; pointer cursor over anything clickable
        onPointerMove: function (e) {
            const target = e.originalEvent && e.originalEvent.target;
            if (e.dragging || this.toolHasClicks() || labelAt(e) || (target instanceof Element && target.closest(MAP_CONTROLS))) {
                this.hideFeatureTooltip();
                return;
            }
            const vectorHit = featureAt(this.map, e.pixel, l => this.vectorLayers.includes(l));
            const shotHit = vectorHit ? null : featureAt(this.map, e.pixel, l => l === this.fileLayers.shotLayer);
            const splatHit = vectorHit || shotHit ? null : featureAt(this.map, e.pixel, l => l === this.fileLayers.splats.layer);
            const trackHit = vectorHit || shotHit || splatHit ? null : this.trackAt(e.pixel);
            this.map.getTargetElement().style.cursor = vectorHit || shotHit || splatHit || trackHit ? 'pointer' : 'inherit';

            const shots = shotHit && shotHit.feature.get('features');
            if (vectorHit) this.showFeatureTooltip(vectorHit.feature, e.pixel, vectorHit.layer);
            else if (shots && shots.length) this.showTextTooltip(this.shotsLabel(shots), e.pixel);
            else if (splatHit) this.showTextTooltip(ddb.pathutils.basename(splatHit.feature.file.entry.path), e.pixel);
            else if (trackHit) this.showTextTooltip(ddb.pathutils.basename(trackHit.file.entry.path), e.pixel);
            else this.hideFeatureTooltip();
        },

        // "name - 12.3 km/h" for one shot (speed with the direction indicators), "N images" for a cluster
        shotsLabel: function (shots) {
            if (shots.length !== 1) return `${shots.length} images`;
            const label = ddb.pathutils.basename(shots[0].file.entry.path);
            const speed = shots[0].computedSpeed;
            return this.showDirectionIndicators && speed !== undefined && speed !== null
                ? `${label} - ${formatSpeed(speed, this.currentUnitPref)}`
                : label;
        },

        onMapClick: function (e) {
            if (this.toolHasClicks() || this.isSelecting() || labelAt(e)) return;
            if (this.selectSingle) {
                this.selectAt(e.pixel);
                return;
            }
            this.$refs.filePopup.close();
            this.fileLayers.clearFootprints();

            // Raster extents do not highlight on click
            const { shotLayer, extentLayer } = this.fileLayers;
            const hit = featureAt(this.map, e.pixel, l => l.getVisible() && (l === shotLayer || l === extentLayer));
            const shots = hit && hit.feature.get('features');
            // A marker wins over a flight track under it
            if (shots) this.openShot(shots[0].file, e.coordinate);
            else this.clickTrack(e);
            shotLayer.changed();
        },

        // The flight track under the pointer: that of the video in the player wins over the others
        trackAt: function (pixel) {
            return this.fileLayers.videoTracks.hitAt(this.map, pixel, this.videoFile?.path);
        },

        // The track of the video in the player seeks it; the track of another opens the popup of its video
        clickTrack: function (e) {
            const track = this.trackAt(e.pixel);
            if (!track) return;
            if (track.file.path === this.videoFile?.path) this.player().seekToPosition(toLonLat(e.coordinate));
            else this.popupOfFiles().show(track.file, e.coordinate);
        },

        // As a click for the video in the player (from its start when the track does not drive it); another video opens
        // in the player, at the place of the track that was pressed
        doubleClickTrack: function (track, coordinate) {
            if (track.file.path === this.videoFile?.path) {
                if (!this.player().seekToPosition(toLonLat(coordinate))) this.player().play(0);
            } else this.openVideo(track.file, timeNear(track.track, toLonLat(coordinate)));
        },

        // The user closed the photo popup (Escape, its Close button): the footprint goes. The
        // overlay stack gives a focus that was in the popup back to the map
        onFilePopupDismissed: function () {
            if (this.fileLayers) this.fileLayers.clearFootprints();
        },

        // A clicked shot: panoramas open, photos and videos get the popup, photos their footprint
        openShot: function (file, coordinate) {
            const T = ddb.entry.type;
            const type = file.entry.type;
            if (type === T.PANORAMA || type === T.GEOPANORAMA) {
                this.$emit('openItem', file, 'panorama');
                return;
            }
            if (type === T.GEOIMAGE || type === T.GEOVIDEO) this.$refs.filePopup.show(file, coordinate);
            if (type === T.GEOIMAGE && file.entry.polygon_geom) this.fileLayers.showFootprint(file);
        },

        // Double click: a vector feature's properties, or play a video
        onMapDoubleClick: function (e) {
            if (this.toolHasClicks() || labelAt(e)) return;
            const vectorHit = featureAt(this.map, e.pixel, l => this.vectorLayers.includes(l));
            if (vectorHit) {
                e.stopPropagation();
                this.showFeaturePropertiesDialog(vectorHit.feature, vectorHit.layer);
                return;
            }
            if (this.isSelecting()) return;
            const hit = featureAt(this.map, e.pixel, l => l.getVisible() && l === this.fileLayers.shotLayer);
            const file = hit && hit.feature.get('features')[0].file;
            // A splat opens in its viewer
            const splat = hit ? null : featureAt(this.map, e.pixel, l => l === this.fileLayers.splats.layer);
            if (splat) {
                this.$refs.filePopup.close();
                this.$emit('openItem', splat.feature.file);
                e.stopPropagation();
                e.preventDefault();
                return;
            }
            const track = hit ? null : this.trackAt(e.pixel);
            if (file && file.entry.type === ddb.entry.type.GEOVIDEO) this.openVideo(file);
            else if (track) {
                this.popupOfFiles().close();
                this.doubleClickTrack(track, e.coordinate);
            } else return;
            // Stopped, so the map does not zoom in on the same double click
            e.stopPropagation();
            e.preventDefault();
        },

        // Right click. Finishing a drawing is the tool's (a measurement, the raster profile line, a stockpile outline or
        // pick): the browser menu stays away and nothing is selected, also for the contextmenu that a browser sends after
        // the release of the right click that ended the drawing. The map viewer has no selection to toggle (the dataset
        // map's file list), so there the browser keeps its own menu
        onContextMenu: function (e) {
            if (this.measuring || drawingOwnsContextMenu(this.map)) {
                e.stopPropagation();
                e.preventDefault();
                return false;
            }
            // A label is not the file under it
            if (this.standalone || labelAt(e)) return undefined;
            this.selectAt(e.pixel);
            e.stopPropagation();
            e.preventDefault();
            return false;
        },

        // Ctrl+click / right click: toggle the selection of what is under the pointer
        selectAt: function (pixel) {
            const file = toggleSelectionAt(this.map, pixel, this.vectorLayers);
            if (file) this.$emit('scrollTo', file);
            this.updateRastersOpacity();
            this.updateClearSelectionButton();
        },

        handlePolygonSelection: function (polygon) {
            this.selectPolygon = true;
            const files = filesInPolygon(polygon, {
                shots: this.fileLayers.shotFeatures.getFeatures(),
                extents: this.fileLayers.extentFeatures.getFeatures(),
                vectorLayers: this.vectorLayers
            });
            files.forEach(file => { file.selected = true; });
            if (files.length) this.$emit('scrollTo', files[0]);
            this.updateRastersOpacity();
            this.updateClearSelectionButton();
        },

        clearSelection: function () {
            this.files.forEach(f => f.selected = false);
            this.updateClearSelectionButton();
        },

        updateClearSelectionButton: function () {
            if (this.selectionControl) this.selectionControl.setClearButtonVisible(this.files.some(f => f.selected));
        },

        zoomToFilesExtent: function () {
            const own = this.mainFileExtent();
            const ext = own || this.fileLayers.extent();
            // Vector files: the entry's geometry (a VectorTileSource only knows its loaded tiles)
            if (!own) {
                this.files.forEach(f => {
                    const geom = f.entry && f.entry.type === ddb.entry.type.VECTOR && (f.entry.polygon_geom || f.entry.point_geom);
                    if (geom) extendExtent(ext, mercatorExtent(geom));
                });
                // A raster that is building has no layer yet: the map looks at where it will be
                this.files.forEach(f => {
                    if (f.placeholder?.footprint) extendExtent(ext, mercatorExtent(f.placeholder.footprint));
                });
            }
            if (!isEmptyExtent(ext)) {
                // Remember the first extent for Reset view
                if (!this.initialExtent) this.initialExtent = ext.slice();
                this.later(() => this.fitFiles(ext), 10);
            } else if (this.vectorLayers.length === 0 && this.files.length === 0) {
                this.hiddenFitExtent = null;
                this.map.getView().setCenter([0, 0]);
                this.map.getView().setZoom(2);
            }
        },

        // The map fits the extent of its files. A map that is not on show (the Map tab is hidden: a file was replaced or
        // another folder opened while another tab shows) has no size, so the fit, its size less the padding below zero,
        // would stop at the deepest zoom: it fits when it is on show again (its size changes), as a map loaded then does
        fitFiles: function (ext) {
            if (!this.map) return;
            if (!laidOut(this.map.getTargetElement())) {
                this.hiddenFitExtent = ext;
                return;
            }
            this.hiddenFitExtent = null;
            this.map.getView().fit(ext, fileFitOptions(ext));
        },

        // The footprint (EPSG:3857) of the file of the raster layer of `path` (rasterFootprint); null while it is not drawn yet.
        // A raster that is building is not drawn: its footprint stands in for the layer
        layerExtent: function (path) {
            const row = this.rasterLayerList.find(r => r.path === path);
            const footprint = row?.placeholder?.footprint;
            const extent = row?.olLayer ? rasterFootprint(row.olLayer) : (footprint ? mercatorExtent(footprint) : null);
            return extent && !isEmptyExtent(extent) ? extent : null;
        },

        // "Zoom to layer": the map fits the extent of one raster layer
        zoomToLayer: function (path) {
            const extent = this.layerExtent(path);
            if (!this.map || !extent) return false;
            this.map.getView().fit(extent, fileFitOptions(extent));
            return true;
        },

        // A layer was added to the view (the parent calls it with the path). A layer that lands where the map is not
        // looking would show nothing happened: the toast says where it is, with "Zoom to layer".
        // The layer is drawn a moment after the add: it is asked for until it is there
        announceAddedLayer: function (path, attempt = 0) {
            const extent = this.layerExtent(path);
            if (!extent) {
                if (attempt < ADDED_LAYER_WAIT_TRIES) this.later(() => this.announceAddedLayer(path, attempt + 1), ADDED_LAYER_WAIT_MS);
                return;
            }
            const size = this.map?.getSize();
            if (!size || extentsIntersect(extent, this.map.getView().calculateExtent(size))) return;
            const name = this.rasterLayerList.find(r => r.path === path)?.name ?? path;
            notify.info(`${name} is outside the part of the map you are looking at.`, {
                summary: 'Layer added',
                action: { label: 'Zoom to layer', run: () => this.zoomToLayer(path) }
            });
        },

        resetToInitialView: function () {
            if (this.initialExtent && !isEmptyExtent(this.initialExtent)) this.map.getView().fit(this.initialExtent, fileFitOptions(this.initialExtent));
            else this.zoomToFilesExtent();
        },

        // The shortcuts are the map's while the pointer or focus is on it, not while typing
        shortcutsFor: function (e) {
            const t = e && e.target;
            return (this.pointerInside || this.focusInside) && !isTypingTarget(t);
        },

        shotStyleKey: function () {
            return this.showDirectionIndicators ? 'direction' : 'shot';
        },

        setDirectionIndicators: function (on) {
            this.showDirectionIndicators = on;
        },

        setFlightPath: function (on) {
            this.showFlightPath = on;
        },

        toggleLinkPanel: function () {
            if (!this.linkPanelOpen) {
                // One panel at a time in that corner
                if (this.plantHealthVisible) this.closePlantHealth();
                if (this.rasterPanelVisible) this.closeRasterAnalysis();
                if (this.stockpilePanelVisible) this.closeStockpileVolume();
            }
            this.linkPanelOpen = !this.linkPanelOpen;
        },

        // "Share with a link..." of the Copy link panel: the Share window for what the panel links to
        shareLinkTarget: function () {
            const item = mapShareItem(this.dataset, this.linkTarget, this.viewInfo?.name);
            // The panel goes, so the focus that the window gives back goes to the button that opened the panel
            this.$el.querySelector?.('[data-map-link-toggle]')?.focus();
            this.linkPanelOpen = false;
            this.dialogs.open(ShareEmbed, { page: { dataset: this.dataset, item } });
        },

        // The compare button of the dataset map with one georaster opens a view of it, with the
        // picker, in a new tab. A view has no such button: it adds a layer in its layer panel, and
        // only a view that starts from several files turns split on by itself
        compareTo: function () {
            if (this.dataset && this.rasterLayerList.length) openInNewTab(fileViewUrl(this.dataset, this.rasterLayerList[0].path, { pick: true }));
        },

        toggleFullscreen: function () {
            const entering = !isFullScreenCurrently();
            // The page, not the map: the dialogs, toasts and lists of PrimeVue are outside the map and would not be drawn;
            // the map fills the page in full screen (the style below)
            toggleFullScreen(fullscreenRoot());
            if (entering) this.later(() => this.updateSize(), 500);
        },

        handleKeyDown: function (e) {
            if (!this.shortcutsFor(e)) return;
            if (Keyboard.isToggleSelectPressed()) {
                this.selectSingle = true;
                if (this.selectionControl) this.selectionControl.deactivate();
            }
            // H: reset view
            if (e.keyCode === 72) this.resetToInitialView();
        },

        handleKeyUp: function (e) {
            // ESC
            if (e.keyCode === 27) {
                this.selectSingle = false;
                this.measureControls.deselectCurrent();
                if (this.selectionControl) this.selectionControl.deactivate();
            }
            if (!Keyboard.isToggleSelectPressed() && this.shortcutsFor(e)) this.selectSingle = false;
        }
    }
};
</script>

<style scoped>
#map {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
}

/* In full screen the page is the fullscreen element (libs/views/viewerFullscreen.js): the map fills it, over the Hub
   header and under the overlays of PrimeVue (z-index 1000 and more) */
html:fullscreen #map {
    position: fixed;
    inset: 0;
    width: auto;
    height: auto;
    z-index: 900;
}

/* The state of the view after its name, on the dark surface of the title: the warning fill is legible there in both
   themes, its text colour (made for the page) is not */
.map-view-state {
    flex-shrink: 0;
    padding-right: 0.25rem;
    color: var(--ddb-warning);
    font-size: var(--ddb-font-size-sm);
    white-space: nowrap;

    &.is-dot {
        width: 0.6rem;
        height: 0.6rem;
        margin-right: 0.25rem;
        padding: 0;
        border-radius: 50%;
        background: currentColor;
    }
}

.map-container {
    -webkit-tap-highlight-color: transparent;
    position: relative;
    width: 100%;
    height: 100%;

    &.cursor-pointer {
        cursor: pointer;
    }

    &.cursor-crosshair {
        cursor: crosshair;
    }
}
</style>
