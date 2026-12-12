/**
 * The management buttons follow the map and the saved file: Save makes the file match the
 * map, so it stays while a saved file exists, and Delete saved stays until the file is gone.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import OlMap from 'ol/Map';
import Feature from 'ol/Feature';
import LineString from 'ol/geom/LineString';
import MeasureControls from './measureControl';
import { can, permissionsOfLevel } from '@/libs/datasetPermissions';

let control;
let map;

const line = () => {
    const f = new Feature(new LineString([[0, 0], [100, 0]]));
    f.set('measurementType', 'length');
    f.set('createdAt', '2026-10-30T10:00:00.000Z');
    return f;
};
const shown = btn => btn.style.display === 'block';

beforeEach(() => {
    control = new MeasureControls({});
    const target = document.createElement('div');
    document.body.appendChild(target);
    map = new OlMap({ target });
    control.setMap(map);
});
afterEach(() => {
    control.setMap(null);
    map.setTarget(undefined);
});

describe('MeasureControls buttons', () => {
    it('keeps Save and Delete saved when the last measurement of a saved file is deleted', () => {
        const f = line();
        control.source.addFeature(f);
        control.setSavedState(true);
        control.deleteMeasurement(f);
        expect(shown(control.btnSave)).toBe(true);
        expect(shown(control.btnDelete)).toBe(true);
        // Shown with the display of its style: in the rail, a grid of the rows the rail holds (it was 'block', which put
        // every button of the group in one column past the end of the rail of a low map)
        expect(control.toolbar2.style.display).toBe('');
        expect(shown(control.btnList)).toBe(false);
        expect(shown(control.btnExport)).toBe(false);
        expect(shown(control.btnExportCsv)).toBe(false);
    });

    it('offers the GeoJSON and the CSV export with measurements on the map, each with its own name', () => {
        const onExportCsv = vi.fn();
        const withCsv = new MeasureControls({ onExportCsv });
        withCsv.source.addFeature(line());
        withCsv.refreshButtons();
        expect(shown(withCsv.btnExport)).toBe(true);
        expect(shown(withCsv.btnExportCsv)).toBe(true);
        expect(withCsv.btnExport.getAttribute('aria-label')).toBe('Export Measurements as GeoJSON');
        expect(withCsv.btnExportCsv.getAttribute('aria-label')).toBe('Export Measurements as CSV');
        withCsv.btnExportCsv.click();
        expect(onExportCsv).toHaveBeenCalledTimes(1);
    });

    it('keeps Save and Delete saved after Clear all', () => {
        control.source.addFeature(line());
        control.setSavedState(true);
        control.clearAllMeasurements();
        expect(shown(control.btnSave)).toBe(true);
        expect(shown(control.btnDelete)).toBe(true);
    });

    it('hides everything with nothing on the map and no file', () => {
        control.setSavedState(false);
        expect(control.toolbar2.style.display).toBe('none');
        expect(shown(control.btnSave)).toBe(false);
        expect(shown(control.btnDelete)).toBe(false);
    });

    it('an import does not make the measurements saved', () => {
        control.importFromGeoJSON({ type: 'FeatureCollection', features: [] });
        expect(control.hasSaved).toBe(false);
    });

    it('follows the permissions', () => {
        const readOnly = new MeasureControls({ canSave: false, canDeleteSaved: false });
        readOnly.source.addFeature(line());
        readOnly.setSavedState(true);
        expect(shown(readOnly.btnSave)).toBe(false);
        expect(shown(readOnly.btnDelete)).toBe(false);
    });

    it.each([
        [0, 'Read Only'],
        [1, 'Read/Write'],
        [2, 'Read/Write/Delete'],
        [3, 'Admin']
    ])('at level %i (%s) shows Save and Delete saved exactly when can() allows entry.edit and entry.delete', (level) => {
        const granted = permissionsOfLevel(level);
        const levelled = new MeasureControls({ canSave: can('entry.edit', granted), canDeleteSaved: can('entry.delete', granted) });
        levelled.source.addFeature(line());
        levelled.setSavedState(true);
        expect([shown(levelled.btnSave), shown(levelled.btnDelete)]).toEqual([level >= 1, level >= 2]);
    });

    it('tells unsaved changes from the saved measurements', () => {
        const f = line();
        control.source.addFeature(f);
        control.markSaved();
        expect(control.isDirty()).toBe(false);
        f.set('name', 'Fence');
        expect(control.isDirty()).toBe(true);
        control.markSaved();
        control.deleteMeasurement(f);
        expect(control.isDirty()).toBe(true);
    });
});
