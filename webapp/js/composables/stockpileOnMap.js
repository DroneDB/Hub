/**
 * The piles that are measurements of the map, for the stockpile panel (a part of useStockpileVolume: its state and
 * methods are merged into the feature's scope and use its `this`).
 *
 * A click on one chooses it; the outline of the chosen pile is edited with Edit outline (the measure control's edit
 * mode on that feature); and whenever the user changes the outline of a pile, with the panel open or not, the
 * pile's volume is measured again once the outline rests.
 *
 * A pile can carry a comparison with the same pile on another elevation model (its reference). Measuring the pile
 * again, choosing the reference and removing the comparison are the steps of one turn for each pile
 * (_startPileTurn): the latest wins, and what an earlier one measured is not written. The answers go to the pile they
 * were asked for, whichever pile the panel shows. A comparison removed while the pile itself is measured leaves that
 * measuring on: it writes the pile alone, from the base it was asked with.
 */
import { markRaw, toRaw } from 'vue';
import { unByKey } from 'ol/Observable';
import { pathutils } from 'ddb';
import { computeMaterialEstimate, materialOfSavedPile } from '@/libs/stockpileMaterials';
import { stockpileLabel } from '@/libs/format';
import { labelAt, labelFeatureAt, updateLabel } from '@/libs/map/measureLabel';
import {
    COMPARISON_PROPERTIES, RESULT_PROPERTIES, comparisonOfProperties, propertiesOfComparison, propertiesOfResult, resultOfProperties,
    stockpilePolygonOf
} from '@/libs/map/stockpileStorage';
import { isElevationRaster } from '@/libs/map/rasterUnit';
import { friendlyStockpileError } from '@/libs/stockpileErrors';
import { isBaseMethod } from '@/libs/stockpileBase';

// How long the outline of a pile rests before its volume is measured again: a vertex dragged, then another
const REMEASURE_DELAY_MS = 400;

/**
 * Set the properties `keys` of a feature to the values given for them, and remove the ones that are not given.
 * @param {import('ol/Feature').default} feature
 * @param {readonly string[]} keys
 * @param {Record<string, any>} values
 */
function applyProperties(feature, keys, values) {
    keys.forEach(k => {
        if (values[k] !== undefined) feature.set(k, values[k]);
        else feature.unset(k);
    });
}

/** What the card says when the volume on the reference cannot be had (the file named first). */
const comparisonProblem = (/** @type {string} */ path, /** @type {any} */ error) =>
    `${pathutils.basename(path)}: ${friendlyStockpileError(error && error.message, 'The volume on this model could not be calculated.')}`;

/** The state of the piles on the map; `_` members are the feature's own. */
export const onMapState = () => ({
    // The outline of the chosen pile is being edited (Edit outline)
    stockpileEditing: false,
    // The key of the click on the map that chooses a pile, while the panel is open
    _stockpileClickKey: null,
    // The measuring of a pile again, by feature id: the turn that tells an answer is overtaken by a later outline,
    // and the timer of the pause before it starts
    _remeasureTurns: {},
    _remeasureTimers: {},
    // What each pile is waiting for, by feature id: `measuring` 'pile' (its volume, with its comparison) or 'comparison'
    // (its reference being chosen), and `error`, why its comparison could not be had
    _comparisonStates: {}
});

export const onMapMethods = {
    /**
     * A click on the map while the panel is open and no tool draws chooses what is under it: a pile of the
     * list (its row is chosen and scrolled into view), else a pile on the map, which the panel then works on. A click on
     * a label is on its measurement, not on what is under the label.
     */
    _onStockpileMapClick(evt) {
        const mc = this.measureControls;
        if (!this.stockpilePanelVisible || this.stockpileMode || !this.map) return;
        // A measure tool or the edit of the outlines uses the click for itself
        if (mc && (mc.selectedTool || mc.isEditMode)) return;
        if (labelAt(evt)) {
            // Nothing for the label of a measurement that is no pile
            if (mc) this.selectStockpileFeature(labelFeatureAt(evt, toRaw(mc).source));
            return;
        }
        const map = toRaw(this.map);
        const rank = this._stockpilePreview ? this._stockpilePreview.pileAt(map, evt.pixel) : null;
        const listed = rank === null ? null : (this.stockpilePiles ?? []).find(pile => pile.id === rank);
        if (listed) {
            this.chooseStockpilePile(listed, { fit: false });
            return;
        }
        if (!mc) return;
        const feature = map.forEachFeatureAtPixel(evt.pixel,
            f => (f.get('measurementType') === 'stockpile' ? f : undefined),
            { layerFilter: layer => layer === toRaw(mc).vector, hitTolerance: 4 });
        if (feature) this.selectStockpileFeature(feature);
    },

    _bindStockpileMapClick() {
        if (this._stockpileClickKey || !this.map) return;
        // lifetime: owner (removed by _unbindStockpileMapClick: the panel closing, the map ending)
        this._stockpileClickKey = markRaw(toRaw(this.map).on('singleclick', evt => this._onStockpileMapClick(evt)));
    },

    _unbindStockpileMapClick() {
        if (!this._stockpileClickKey) return;
        unByKey(this._stockpileClickKey);
        this._stockpileClickKey = null;
    },

    /**
     * The user changed the outline of a pile on the map (a vertex, a move, an undo): its volume is measured again
     * once the outline rests, from the base, the flat elevation and the elevation model recorded with the pile, whether
     * the panel is open or not. A later outline overtakes the one that waits and the one that is being measured
     * (a turn for each pile). When the volume cannot be had the pile keeps its figures, and its label and a flash
     * say that they are not those of the outline.
     * @param {import('ol/Feature').default} feature
     */
    remeasureStockpileFeature(feature) {
        if (!feature || !feature.get || feature.get('measurementType') !== 'stockpile') return;
        const id = feature.get('id');
        if (!id) return;
        // The outline to export is the outline now
        if (id === this._chosenStockpileFeatureId) {
            this.stockpileDetectedPolygon = stockpilePolygonOf(feature, this._mapProjection());
        }
        this._dropRemeasure(id);
        this._setComparisonState(id, { measuring: 'pile' });
        const raw = toRaw(feature);
        this._remeasureTimers[id] = setTimeout(async () => {
            delete this._remeasureTimers[id];
            const outcome = await this._recalculateStockpile(raw);
            if (outcome.status === 'failed') this._markNotRecalculated(raw);
        }, REMEASURE_DELAY_MS);
    },

    /** The pause before the measuring of a pile again, and the answer being waited for, are over for it. @param {string} id */
    _dropRemeasure(id) {
        clearTimeout(this._remeasureTimers[id]);
        delete this._remeasureTimers[id];
        if (id in this._remeasureTurns) this._remeasureTurns[id]++;
        delete this._comparisonStates[id];
    },

    /**
     * A new turn of a pile: what its earlier turns are still measuring is dropped (the pile's measuring again, the choice
     * of its reference, a pause before them).
     * @param {string} id  the id of the pile's feature
     * @returns {() => boolean}  whether this turn is still the latest, and the pile still on the map
     */
    _startPileTurn(id) {
        const turn = (this._remeasureTurns[id] = (this._remeasureTurns[id] ?? 0) + 1);
        return () => this._remeasureTurns[id] === turn && !!this._stockpileFeatureById(id);
    },

    /** @param {string} id @param {{ measuring?: 'pile'|'comparison'|null, error?: string|null }} [state] */
    _setComparisonState(id, { measuring = null, error = null } = {}) {
        this._comparisonStates[id] = { measuring, error };
    },

    /**
     * Measure a pile on the map again and write the volumes to it, from what it records (its base, its flat
     * elevation, its elevation model; `overrides` replaces the base and the flat elevation, for a pile the panel
     * changes the base of). The weight and the cost are those of the material saved with the pile.
     * @param {import('ol/Feature').default} feature
     * @param {{ baseMethod?: string, flatElevation?: number }} [overrides]
     * @returns {Promise<{ status: 'done' | 'stale' | 'failed', error?: any }>}  `stale`: a later outline or the removal of
     *   the pile overtook it, and nothing was written
     */
    async _recalculateStockpile(feature, overrides = {}) {
        const id = feature.get('id');
        const isCurrent = this._startPileTurn(id);
        // A pile with a comparison is measured on its reference with the same outline and base
        const reference = comparisonOfProperties(feature.getProperties());
        this._setComparisonState(id, { measuring: 'pile' });
        try {
            const { polygon, path, baseMethod, flatElevation } = this._stockpileMeasuringOf(feature, overrides);
            const volumeCall = this._measureStockpile(polygon, path, baseMethod, flatElevation);
            const referenceCall = reference ? this._measureStockpile(polygon, reference.referenceRaster, baseMethod, flatElevation) : null;
            // A reference that fails is not a pile that fails: its answer is waited for below, after the pile's
            referenceCall?.catch(() => {});
            const volume = await volumeCall;
            let comparison = {};
            let failure = null;
            if (referenceCall) {
                try {
                    comparison = this._comparisonProperties(reference.referenceRaster, volume, await referenceCall);
                } catch (e) {
                    failure = e;
                }
            }
            if (!isCurrent()) return { status: 'stale' };
            // The comparison removed meanwhile (_removeComparison) is not written back, nor is why it could not be had
            const compared = !!reference && !!comparisonOfProperties(feature.getProperties());
            if (!compared) failure = null;
            // The pile and its comparison are written together, or the pile alone and the reason the comparison is gone
            this._writeMeasuredStockpile(feature, volume, compared ? comparison : {});
            this._setComparisonState(id, { error: failure && comparisonProblem(reference.referenceRaster, failure) });
            if (failure) console.error('Stockpile comparison failed:', failure);
            return { status: 'done' };
        } catch (e) {
            console.error('Stockpile calculation failed:', e);
            if (!isCurrent()) return { status: 'stale' };
            this._setComparisonState(id);
            return { status: 'failed', error: e };
        }
    },

    /**
     * What a pile is measured with: its outline, the elevation model it was measured on, and its base and flat elevation
     * (`overrides` replaces the base and the flat elevation). A pile saved before the base was recorded with it has none:
     * it is not measured from a guess, which could be another base than the one of its volume, until the user chooses one.
     * @param {import('ol/Feature').default} feature
     * @param {{ baseMethod?: string, flatElevation?: number }} [overrides]
     */
    _stockpileMeasuringOf(feature, overrides = {}) {
        const p = feature.getProperties();
        const polygon = stockpilePolygonOf(feature, this._mapProjection());
        const path = this._stockpileModelOf(p);
        if (!polygon || !path) throw new Error('The pile has no outline or no elevation model to measure on');
        const baseMethod = overrides.baseMethod ?? p.basePlaneMethod;
        if (!isBaseMethod(baseMethod)) throw new Error('The pile does not record the base it was measured from');
        const flatElevation = overrides.flatElevation ?? (typeof p.flatElevation === 'number' ? p.flatElevation : 0);
        return { polygon, path, baseMethod, flatElevation };
    },

    /**
     * The elevation model a pile is measured on: the one it records, else the one its file implies (a pile saved before
     * the model was recorded, see loadStockpile), else the one the panel is on. Null when there is none.
     * @param {{ sourceRaster?: string|null }} p  the properties of the pile, or its result
     * @returns {string|null}
     */
    _stockpileModelOf(p) {
        return p.sourceRaster || this._legacyStockpileRaster || this.rasterFilePath || null;
    },

    /**
     * The properties of the comparison of a pile (or of its new volume) with the volume measured on the reference.
     * @param {string} path  the reference
     * @param {Record<string, any>} pile
     * @param {Record<string, any>} reference
     */
    _comparisonProperties(path, pile, reference) {
        const properties = propertiesOfComparison(path, pile, reference);
        if (!properties.referenceRaster) throw new Error('The reference model gave no volume for this outline');
        return properties;
    },

    /**
     * Write a volume to the pile it is the volume of: the figures, the label on the map, and the panel when it shows
     * this pile. The confidence stays the one of its detection. `comparison` is written with it: the properties of the
     * comparison with the reference measured for this outline, none when the pile has none.
     * @param {Record<string, any>} [comparison]
     */
    _writeMeasuredStockpile(feature, volume, comparison = {}) {
        const p = feature.getProperties();
        const estimate = computeMaterialEstimate(volume, materialOfSavedPile(p));
        applyProperties(feature, RESULT_PROPERTIES, propertiesOfResult({ ...volume, confidence: p.confidence, ...estimate }));
        this._storeComparison(feature, comparison);
        feature.set('tooltipText', stockpileLabel(feature.getProperties(), this.currentUnitPref));
        updateLabel(feature);
        // Its row in the list of the found piles has its volume and its outline
        this._syncPileRowOf(feature);
        if (feature.get('id') !== this._chosenStockpileFeatureId) return;
        this.stockpileResult = resultOfProperties(feature.getProperties());
        this.stockpileBaseMethod = feature.get('basePlaneMethod');
        this.stockpileFlatElevation = feature.get('flatElevation') ?? 0;
    },

    /**
     * Write the properties of a pile's comparison (none removes it), and show it in the panel when the pile is the chosen one.
     * @param {import('ol/Feature').default} feature
     * @param {Record<string, any>} properties  from propertiesOfComparison, `{}` for none
     */
    _storeComparison(feature, properties) {
        applyProperties(feature, COMPARISON_PROPERTIES, properties);
        feature.changed();
        this._showComparisonOf(feature);
    },

    /**
     * The panel shows the comparison a pile has (none when it has none) when the pile is the chosen one.
     * @param {import('ol/Feature').default|null} feature
     */
    _showComparisonOf(feature) {
        if (feature && feature.get('id') === this._chosenStockpileFeatureId) this._stockpileComparison = comparisonOfProperties(feature.getProperties());
    },

    /**
     * Compare a pile with the same pile on another elevation model: its outline, base and flat elevation measured on
     * `path`, and the comparison written to the pile it was asked for, whichever pile the panel shows. A file that is not an
     * elevation model is refused with no volume asked; a reference that cannot be measured leaves the comparison the pile
     * had. A later turn of the pile (outline, base, another reference, the removal) drops the answer.
     * @param {import('ol/Feature').default} feature  a pile that has a volume
     * @param {string} path  the reference
     */
    async _compareStockpile(feature, path) {
        const id = feature.get('id');
        const isCurrent = this._startPileTurn(id);
        this._setComparisonState(id, { measuring: 'comparison' });
        try {
            const info = await this.dataset.getRasterValueInfo(path);
            if (!isCurrent()) return;
            if (!isElevationRaster(info, path)) {
                this._setComparisonState(id, { error: `${pathutils.basename(path)} is not an elevation model, so the pile cannot be compared with it.` });
                return;
            }
            const { polygon, baseMethod, flatElevation } = this._stockpileMeasuringOf(feature);
            const reference = await this._measureStockpile(polygon, path, baseMethod, flatElevation);
            if (!isCurrent()) return;
            this._storeComparison(feature, this._comparisonProperties(path, feature.getProperties(), reference));
            this._setComparisonState(id);
        } catch (e) {
            console.error('Stockpile comparison failed:', e);
            if (isCurrent()) this._setComparisonState(id, { error: comparisonProblem(path, e) });
        }
    },

    /**
     * Take the comparison off a pile. A reference being chosen is dropped. The pile's own volume being measured (for a new
     * outline, or from a base chosen in the panel) goes on, with the base and the flat elevation it was asked with, and is
     * written without a comparison.
     * @param {import('ol/Feature').default} feature
     */
    _removeComparison(feature) {
        const id = feature.get('id');
        const measuringPile = this._comparisonStates[id]?.measuring === 'pile';
        if (!measuringPile) this._startPileTurn(id);
        this._storeComparison(feature, {});
        this._setComparisonState(id, { measuring: measuringPile ? 'pile' : null });
    },

    /** The figures of the pile are those of an outline it no longer has: the label says so, and so does a flash. */
    _markNotRecalculated(feature) {
        if (!this._stockpileFeatureById(feature.get('id'))) return;
        feature.set('tooltipText', `${stockpileLabel(feature.getProperties(), this.currentUnitPref)} (not recalculated)`);
        updateLabel(feature);
        if (typeof this.showFlash !== 'function') return;
        this.showFlash(isBaseMethod(feature.get('basePlaneMethod'))
            ? 'The volume of the pile could not be calculated for its new outline: the figures shown are those of the previous one.'
            : 'The pile does not record the base it was measured from, so its volume was not calculated for its new outline. Choose its base in Stockpile Volume to measure it again.', 'warning');
    },

    /**
     * Edit the outline of the chosen pile (Edit outline), and only that pile: the measure control's edit mode
     * on that one feature. Each change of the outline measures the pile again (remeasureStockpileFeature).
     * A second call ends it, as Esc does.
     */
    toggleStockpileOutlineEdit() {
        if (this.stockpileEditing) {
            this._endStockpileEdit();
            return;
        }
        const mc = this.measureControls;
        const feature = this._stockpileFeatureById(this._chosenStockpileFeatureId);
        if (!feature || !this.map || !mc || typeof mc.enableEditMode !== 'function') return;
        this._stopStockpileInteractions();
        const control = toRaw(mc);
        if (control.selectedTool) control.deselectCurrent();
        // The toolbar's edit of every measurement gives way to this one
        if (control.isEditMode) control.disableEditMode();
        control.enableEditMode(toRaw(this.map), { features: [feature], onExit: () => { this.stockpileEditing = false; } });
        this.stockpileEditing = true;
    },

    /** The edit of the outline of the chosen pile is over (the edit mode of the toolbar ends with it). */
    _endStockpileEdit() {
        if (!this.stockpileEditing) return;
        this.stockpileEditing = false;
        const mc = this.measureControls;
        if (mc && mc.isEditMode) toRaw(mc).disableEditMode();
    },

    /** Every pause before a measuring again is over, and so is every answer being waited for (the map is gone). */
    _dropAllRemeasures() {
        Object.values(this._remeasureTimers).forEach(timer => clearTimeout(timer));
        this._remeasureTimers = {};
        Object.keys(this._remeasureTurns).forEach(id => this._remeasureTurns[id]++);
    }
};
