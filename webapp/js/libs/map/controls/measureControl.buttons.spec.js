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
        expect(control.exportMenu.element.style.display).toBe('none');
    });

    it('offers one export button with a menu of the four formats, with measurements on the map', () => {
        const onExport = vi.fn();
        const withMenu = new MeasureControls({ onExport });
        const { element, button } = withMenu.exportMenu;
        expect(element.style.display).toBe('none');
        withMenu.source.addFeature(line());
        withMenu.refreshButtons();
        expect(element.style.display).toBe('block');
        expect(button.getAttribute('aria-label')).toBe('Export Measurements');
        expect([...element.querySelectorAll('[role="menuitem"]')].map(i => i.textContent)).toEqual(['GeoJSON', 'CSV', 'KML', 'DXF']);
        for (const format of ['geojson', 'csv', 'kml', 'dxf']) {
            button.click();
            element.querySelector(`[data-key="${format}"]`).click();
            expect(onExport).toHaveBeenLastCalledWith(format);
        }
        expect(onExport).toHaveBeenCalledTimes(4);
    });

    it('closes the export menu when the measurements are gone or the control leaves the map', () => {
        control.source.addFeature(line());
        control.refreshButtons();
        control.exportMenu.button.click();
        expect(control.exportMenu.isOpen()).toBe(true);
        control.clearAllMeasurements();
        expect(control.exportMenu.isOpen()).toBe(false);
        control.source.addFeature(line());
        control.refreshButtons();
        control.exportMenu.button.click();
        control.setMap(null);
        expect(control.exportMenu.isOpen()).toBe(false);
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
