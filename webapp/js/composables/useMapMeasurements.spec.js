/**
 * The map's measurements are a working copy of their file: the file is read once per owner
 * (a change of the file list does not add them again), Save makes the file match the map and
 * tells the file list, and a new owner replaces the measurements on the map, after a question
 * about the unsaved ones. The owner is the one file on show, else the folder.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ref, shallowRef, defineComponent, h, effectScope } from 'vue';
import { mount } from '@vue/test-utils';
import ddb from 'ddb';
import Feature from 'ol/Feature';
import { LineString } from 'ol/geom';
import OlMap from 'ol/Map';
import View from 'ol/View';
import MeasureControls from '@/libs/map/controls/measureControl';
import * as csv from '@/libs/csv';
import * as download from '@/libs/download';
import { notify } from '@/libs/notify';
import { PREF, removePref } from '@/libs/preferences';
import { DEFAULT_SCHEMA } from '@/libs/reports/reportSettings';
import { EPSG_32632_WKT, EPSG_3003_WKT } from '@/libs/map/surveyCrs.fixtures';
import { useMapMeasurements } from './useMapMeasurements';

// EPSG:2263, NAD83 / New York Long Island (ftUS), as gdalsrsinfo -o wkt1 writes it: a CRS in US survey feet
const EPSG_2263_WKT = 'PROJCS["NAD83 / New York Long Island (ftUS)",GEOGCS["NAD83",DATUM["North_American_Datum_1983",SPHEROID["GRS 1980",6378137,298.257222101,AUTHORITY["EPSG","7019"]],AUTHORITY["EPSG","6269"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],AUTHORITY["EPSG","4269"]],PROJECTION["Lambert_Conformal_Conic_2SP"],PARAMETER["latitude_of_origin",40.1666666666667],PARAMETER["central_meridian",-74],PARAMETER["standard_parallel_1",41.0333333333333],PARAMETER["standard_parallel_2",40.6666666666667],PARAMETER["false_easting",984250],PARAMETER["false_northing",0],UNIT["US survey foot",0.304800609601219,AUTHORITY["EPSG","9003"]],AXIS["Easting",EAST],AXIS["Northing",NORTH],AUTHORITY["EPSG","2263"]]';

const T = ddb.entry.type;
const lengthFeature = id => ({
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: [[10, 45], [10.001, 45]] },
    properties: { name: id, measurementType: 'length', createdAt: '2026-10-30T10:00:00.000Z' }
});
const fileOf = (...ids) => JSON.stringify({ type: 'FeatureCollection', features: ids.map(lengthFeature) });

let stored;
let dataset;
let files;
let controls;
let events;
let flashes;
let alerts;
let alertTexts;
let unitPref;
let choose;

/**
 * `answer`: what the user answers to the question about unsaved measurements ('confirm': Save, 'secondary': Discard,
 * 'cancel': keep editing). `controlsRef`: the ref the map holds its measure controls in (the map empties it when it goes).
 */
function start({ canWrite = true, answer = 'confirm', controlsRef = shallowRef() } = {}) {
    choose = vi.fn(async () => answer);
    controls = new MeasureControls({});
    controlsRef.value = controls;
    events = { written: [], removed: [], loaded: 0 };
    flashes = [];
    alerts = [];
    alertTexts = [];
    unitPref = ref('metric');
    return useMapMeasurements({
        measureControls: controlsRef,
        files: () => files.value,
        dataset: () => dataset,
        canWrite: () => canWrite,
        canDelete: () => true,
        currentUnitPref: unitPref,
        showAlert: () => (title, text) => { alerts.push(title); alertTexts.push(text); },
        showFlash: () => (message, color) => flashes.push({ message, color }),
        onFileWritten: () => path => events.written.push(path),
        onFileRemoved: () => path => events.removed.push(path),
        onMeasurementsLoaded: () => () => events.loaded++,
        choose: () => choose
    });
}

const onMap = () => controls.source.getFeatures().map(f => f.get('name')).sort();

beforeEach(() => {
    // A change of units is stored as the user's preference: each test starts from the default
    removePref(PREF.MEASURE_UNIT);
    stored = { 'a/ortho_measurements.geojson': fileOf('m1', 'm2') };
    dataset = {
        // Read/Write/Delete: the user may remove the file when nothing is left in it
        info: vi.fn(async () => [{ properties: { permissions: { canRead: true, canWrite: true, canDelete: true } } }]),
        getFileContents: vi.fn(async path => {
            if (!(path in stored)) throw Object.assign(new Error('Not found'), { status: 404 });
            return stored[path];
        }),
        writeObj: vi.fn(async (path, blob) => { stored[path] = await blob.text(); }),
        deleteObj: vi.fn(async path => { delete stored[path]; }),
        // The organization's annotation schema (the default one when the Registry has stored none)
        registry: { getRequest: vi.fn(async () => ({ templates: [], schema: DEFAULT_SCHEMA })) },
        baseApi: '/orgs/o/ds/d'
    };
    files = ref([{ entry: { path: 'a/ortho.tif', type: T.GEORASTER } }]);
});

describe('useMapMeasurements', () => {
    it('tells the map when the measurements of the owner on show were read and are on the map, once per read', async () => {
        const m = start();
        await m.loadSavedMeasurements();
        expect(events.loaded).toBe(1);
        expect(onMap()).toEqual(['m1', 'm2']);
        // The same owner is not read again
        await m.loadSavedMeasurements();
        expect(events.loaded).toBe(1);
        // A file that is not there is read all the same: the map has nothing to show for it
        files.value = [{ entry: { path: 'b/other.tif', type: T.GEORASTER } }];
        await m.loadSavedMeasurements();
        expect(events.loaded).toBe(2);
    });

    it('reads the colour of a group of the file as a measurement colour: a CSS text that is not a colour is the default', async () => {
        const file = JSON.parse(fileOf('m1'));
        file.metadata = { views: { map: { groups: [
            { id: 'g1', name: 'Bad', color: 'red;position:fixed;inset:0;background:url(https://evil.example/x)' },
            { id: 'g2', name: 'Good', color: '#12ab34' },
            { id: 'g3', name: 'None' }
        ] } } };
        stored['a/ortho_measurements.geojson'] = JSON.stringify(file);
        const m = start();
        await m.loadSavedMeasurements();
        const colours = m.measurementGroups.value.map(g => [g.name, g.color]);
        expect(colours[1]).toEqual(['Good', '#12ab34']);
        expect(colours[0][1]).toBe(colours[2][1]);
        expect(colours[0][1]).toMatch(/^#[0-9a-f]{3,8}$/i);
    });

    it('does not tell the map when the file could not be read', async () => {
        dataset.getFileContents.mockRejectedValue(Object.assign(new Error('boom'), { status: 500 }));
        const m = start();
        await m.loadSavedMeasurements();
        expect(events.loaded).toBe(0);
    });

    it('reads the file once per owner: a change of the file list does not add the measurements again', async () => {
        const m = start();
        await m.loadSavedMeasurements();
        files.value = [...files.value, { entry: { path: 'a/ortho_measurements.geojson', type: T.VECTOR } }];
        await m.loadSavedMeasurements();
        expect(onMap()).toEqual(['m1', 'm2']);
        expect(dataset.getFileContents).toHaveBeenCalledTimes(1);
        expect(m.hasSavedMeasurements.value).toBe(true);
    });

    it('a save writes the file and tells the file list', async () => {
        delete stored['a/ortho_measurements.geojson'];
        const m = start();
        await m.loadSavedMeasurements();
        controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
        await m.saveMeasurements();
        expect(events.written).toEqual(['a/ortho_measurements.geojson']);
        expect(JSON.parse(stored['a/ortho_measurements.geojson']).features).toHaveLength(1);
        expect(m.hasSavedMeasurements.value).toBe(true);
        expect(controls.isDirty()).toBe(false);
    });

    it('a refused save says "Failed to save measurements:" once, then the reason of the server', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const m = start();
        await m.loadSavedMeasurements();
        dataset.writeObj.mockRejectedValueOnce(new Error('Your permission level (Read Only) does not allow this'));
        controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
        await m.saveMeasurements();
        expect(alerts).toEqual(['Error']);
        expect(alertTexts).toEqual(['Failed to save measurements: Your permission level (Read Only) does not allow this']);
    });

    it('a refused Delete saved says "Failed to delete measurements:" once, then the reason of the server', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const m = start();
        await m.loadSavedMeasurements();
        dataset.deleteObj.mockRejectedValueOnce(new Error('Your permission level (Read Only) does not allow this'));
        await m.deleteSavedMeasurements();
        expect(alertTexts).toEqual(['Failed to delete measurements: Your permission level (Read Only) does not allow this']);
    });

    it('a save with the last measurement deleted removes the file and tells the file list', async () => {
        const m = start();
        await m.loadSavedMeasurements();
        controls.source.getFeatures().forEach(f => controls.deleteMeasurement(f));
        await m.saveMeasurements();
        expect(stored).not.toHaveProperty('a/ortho_measurements.geojson');
        expect(events.removed).toEqual(['a/ortho_measurements.geojson']);
        expect(m.hasSavedMeasurements.value).toBe(false);
    });

    it('a save with the last measurement deleted leaves the file with no measurements for a user who may not delete, and sends no delete', async () => {
        dataset.info = vi.fn(async () => [{ properties: { permissions: { canRead: true, canWrite: true, canDelete: false } } }]);
        const m = start();
        await m.loadSavedMeasurements();
        controls.source.getFeatures().forEach(f => controls.deleteMeasurement(f));
        await m.saveMeasurements();
        expect(dataset.deleteObj).not.toHaveBeenCalled();
        expect(JSON.parse(stored['a/ortho_measurements.geojson']).features).toEqual([]);
        expect(events.removed).toEqual([]);
        expect(m.hasSavedMeasurements.value).toBe(false);
    });

    it('a save after deleting one measurement keeps the others only', async () => {
        const m = start();
        await m.loadSavedMeasurements();
        controls.deleteMeasurement(controls.source.getFeatures().find(f => f.get('name') === 'm1'));
        await m.saveMeasurements();
        expect(JSON.parse(stored['a/ortho_measurements.geojson']).features.map(f => f.properties.name)).toEqual(['m2']);
    });

    it('Delete saved removes the file and tells the file list', async () => {
        const m = start();
        await m.loadSavedMeasurements();
        await m.deleteSavedMeasurements();
        expect(stored).not.toHaveProperty('a/ortho_measurements.geojson');
        expect(events.removed).toEqual(['a/ortho_measurements.geojson']);
        expect(onMap()).toEqual([]);
    });

    it('a new owner replaces the measurements on the map, with a notice of the file that is shown now and no question when nothing was unsaved', async () => {
        stored['b/notes_measurements.geojson'] = fileOf('b1');
        const m = start();
        await m.loadSavedMeasurements();
        files.value = [{ entry: { path: 'b/notes.tif', type: T.GEORASTER } }];
        await m.loadSavedMeasurements();
        expect(onMap()).toEqual(['b1']);
        expect(flashes).toEqual([{ message: 'Now showing the measurements of "notes_measurements.geojson": the files on the map changed', color: 'info' }]);
        expect(choose).not.toHaveBeenCalled();
    });

    it('says nothing of the file on the first read, nor when the same file is read again', async () => {
        const m = start();
        await m.loadSavedMeasurements();
        await m.loadSavedMeasurements({ reload: true });
        expect(flashes).toEqual([]);
    });

    describe('after a read of the file that failed', () => {
        const FILE = 'a/ortho_measurements.geojson';
        let refused;
        beforeEach(() => {
            refused = vi.spyOn(notify, 'warn').mockImplementation(() => {});
            vi.spyOn(console, 'error').mockImplementation(() => {});
            // The first read of the file fails (a 500), the next ones are the file
            const read = dataset.getFileContents;
            dataset.getFileContents = vi.fn()
                .mockRejectedValueOnce(Object.assign(new Error('Server Error'), { status: 500 }))
                .mockImplementation(read);
        });
        afterEach(() => vi.restoreAllMocks());

        it('refuses a save, and writes nothing, until the file is read again', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            controls.importFromGeoJSON(JSON.parse(fileOf('n1')));

            await m.saveMeasurements();

            expect(dataset.writeObj).not.toHaveBeenCalled();
            expect(JSON.parse(stored[FILE]).features).toHaveLength(2);
            expect(refused).toHaveBeenCalledTimes(1);
            expect(refused.mock.calls[0][1].action.label).toBe('Reload');
            expect(events.written).toEqual([]);
        });

        it('refuses the save that follows a change of units too', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
            m.changeUnitsTargetUnit = 'imperial';

            await m.handleChangeUnitsDialogClose('confirm');

            expect(dataset.writeObj).not.toHaveBeenCalled();
            expect(refused).toHaveBeenCalledTimes(1);
        });

        it('keeps what the file held with what is drawn after Reload, and saves both', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            await m.saveMeasurements();
            expect(dataset.writeObj).not.toHaveBeenCalled();

            // The Reload of the notice: the file is read again, the map shows it
            await refused.mock.calls[0][1].action.run();
            expect(onMap()).toEqual(['m1', 'm2']);
            controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
            await m.saveMeasurements();

            expect(JSON.parse(stored[FILE]).features.map(f => f.properties.name).sort()).toEqual(['m1', 'm2', 'n1']);
            expect(refused).toHaveBeenCalledTimes(1);
        });

        it('warns of what Reload discards', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
            await m.saveMeasurements();

            await refused.mock.calls[0][1].action.run();

            expect(flashes).toEqual([{ message: 'Unsaved measurement changes for "ortho_measurements.geojson" discarded', color: 'warning' }]);
            expect(onMap()).toEqual(['m1', 'm2']);
        });

        it('reads the file again once when two notices are clicked, whether one after the other or together', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
            await m.saveMeasurements();
            await m.saveMeasurements();
            expect(refused).toHaveBeenCalledTimes(2);
            const [first, second] = refused.mock.calls.map(call => call[1].action.run);

            first();
            second();
            await vi.waitFor(() => expect(onMap()).toEqual(['m1', 'm2']));
            // A notice clicked after the read worked does nothing either
            first();
            await Promise.resolve();

            expect(dataset.getFileContents).toHaveBeenCalledTimes(2);
            expect(onMap()).toEqual(['m1', 'm2']);
        });

        it('does nothing when the notice of an earlier owner is clicked after the map moved to another one', async () => {
            stored['b/notes_measurements.geojson'] = fileOf('b1');
            const m = start();
            await m.loadSavedMeasurements();
            await m.saveMeasurements();
            files.value = [{ entry: { path: 'b/notes.tif', type: T.GEORASTER } }];
            await m.loadSavedMeasurements();
            expect(onMap()).toEqual(['b1']);
            const reads = dataset.getFileContents.mock.calls.length;

            refused.mock.calls[0][1].action.run();
            await Promise.resolve();

            expect(dataset.getFileContents).toHaveBeenCalledTimes(reads);
            expect(onMap()).toEqual(['b1']);
        });

        it('does nothing when the notice is clicked after the map was left', async () => {
            let m;
            controls = new MeasureControls({});
            const host = mount(defineComponent({
                setup() {
                    m = useMapMeasurements({
                        measureControls: shallowRef(controls), files: () => files.value, dataset: () => dataset, canWrite: () => true, canDelete: () => true,
                        currentUnitPref: ref('metric'), showAlert: () => () => {}, showFlash: () => () => {}, onFileWritten: () => () => {}, onFileRemoved: () => () => {}
                    });
                    return () => h('div');
                }
            }));
            await m.loadSavedMeasurements();
            await m.saveMeasurements();
            host.unmount();

            refused.mock.calls[0][1].action.run();
            await Promise.resolve();

            expect(dataset.getFileContents).toHaveBeenCalledTimes(1);
        });

        it('lets Delete saved through: the user chose to remove the file', async () => {
            const m = start();
            await m.loadSavedMeasurements();

            await m.deleteSavedMeasurements();

            expect(stored).not.toHaveProperty(FILE);
        });
    });

    it('refuses a save while the file is still being read', async () => {
        const refused = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        let release;
        const read = dataset.getFileContents;
        dataset.getFileContents = vi.fn()
            .mockImplementationOnce(path => new Promise(resolve => { release = () => resolve(read(path)); }))
            .mockImplementation(read);
        const m = start();
        const loading = m.loadSavedMeasurements();
        await vi.waitFor(() => expect(release).toBeTypeOf('function'));
        controls.importFromGeoJSON(JSON.parse(fileOf('n1')));

        await m.saveMeasurements();
        expect(dataset.writeObj).not.toHaveBeenCalled();
        expect(refused.mock.calls[0][1].action).toBeUndefined();

        release();
        await loading;
        await m.saveMeasurements();
        expect(dataset.writeObj).toHaveBeenCalledTimes(1);
        vi.restoreAllMocks();
    });

    it('drops the answer of a read that another read of the same file overtook (a Reload while it was going)', async () => {
        const read = dataset.getFileContents;
        let release;
        dataset.getFileContents = vi.fn()
            .mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(JSON.stringify({ type: 'FeatureCollection', features: [lengthFeature('stale')] })); }))
            .mockImplementation(read);
        const m = start();
        const first = m.loadSavedMeasurements();
        await vi.waitFor(() => expect(release).toBeTypeOf('function'));

        await m.loadSavedMeasurements({ reload: true });
        release();
        await first;

        expect(onMap()).toEqual(['m1', 'm2']);
    });

    describe('the file the measurements belong to', () => {
        const raster = path => ({ entry: { path, type: T.GEORASTER } });
        const pathOnMap = async files_ => {
            files.value = files_;
            const m = start();
            await m.loadSavedMeasurements();
            return { m, path: m.measurementsFilePath.value };
        };

        it('is the sidecar of the one file on show, whatever its type', async () => {
            for (const [entry, sidecar] of [
                [{ path: 'a/ortho.tif', type: T.GEORASTER }, 'a/ortho_measurements.geojson'],
                [{ path: 'a/cloud.laz', type: T.POINTCLOUD }, 'a/cloud_measurements.geojson'],
                [{ path: 'a/photo.jpg', type: T.GEOIMAGE }, 'a/photo_measurements.geojson'],
                [{ path: 'top.tif', type: T.GEORASTER }, 'top_measurements.geojson']
            ]) {
                const { m, path } = await pathOnMap([{ entry }]);
                expect(path).toBe(sidecar);
                expect(m.measurementOwnerEntry().path).toBe(entry.path);
            }
        });

        it('is the file of the folder for the children of a folder, however many rasters they hold', async () => {
            const { path } = await pathOnMap([raster('a/ortho.tif'), raster('a/dtm.tif'), { entry: { path: 'a/notes.txt', type: T.GENERIC } }]);
            expect(path).toBe('a/measurements.geojson');
        });

        it('is the file of the folder of the first file for several files, and the root file in the root', async () => {
            expect((await pathOnMap([raster('a/ortho.tif'), raster('b/dtm.tif')])).path).toBe('a/measurements.geojson');
            expect((await pathOnMap([raster('ortho.tif'), raster('dtm.tif')])).path).toBe('measurements.geojson');
        });

        it('is the file of the folder for a view with layers: its base and a layer that cannot be drawn yet', async () => {
            const layer = { entry: null, placeholder: { path: 'a/building.tif', kind: 'building', text: 'Building' } };
            expect((await pathOnMap([raster('a/ortho.tif'), raster('a/dtm.tif')])).path).toBe('a/measurements.geojson');
            expect((await pathOnMap([raster('a/ortho.tif'), layer])).path).toBe('a/measurements.geojson');
        });

        it('is the sidecar of a single layer that cannot be drawn yet', async () => {
            const layer = { entry: null, placeholder: { path: 'a/building.tif', kind: 'building', text: 'Building' } };
            expect((await pathOnMap([layer])).path).toBe('a/building_measurements.geojson');
        });

        it('does not count the folders of a listing nor the measurements files in it (a save adds one, and must not move the file)', async () => {
            const listing = [
                raster('a/ortho.tif'),
                { entry: { path: 'a/sub', type: T.DIRECTORY } },
                { entry: { path: 'a/ortho_measurements.geojson', type: T.VECTOR } },
                { entry: { path: 'a/measurements.geojson', type: T.VECTOR } }
            ];
            expect((await pathOnMap(listing)).path).toBe('a/ortho_measurements.geojson');
        });

        it('keeps the file after a save that adds the sidecar to the listing', async () => {
            delete stored['a/ortho_measurements.geojson'];
            const m = start();
            await m.loadSavedMeasurements();
            controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
            await m.saveMeasurements();
            files.value = [...files.value, { entry: { path: 'a/ortho_measurements.geojson', type: T.VECTOR } }];
            await m.loadSavedMeasurements();
            expect(m.measurementsFilePath.value).toBe('a/ortho_measurements.geojson');
            expect(onMap()).toEqual(['n1']);
            expect(choose).not.toHaveBeenCalled();
        });

        it('shows the file of the folder when a single file becomes a folder, and the sidecar when it is a single file again', async () => {
            stored['a/measurements.geojson'] = fileOf('f1');
            const m = start();
            await m.loadSavedMeasurements();
            expect(onMap()).toEqual(['m1', 'm2']);

            files.value = [raster('a/ortho.tif'), raster('a/dtm.tif')];
            await m.loadSavedMeasurements();
            expect(onMap()).toEqual(['f1']);
            expect(m.activeMeasurementEntry.value.path).toBe('a/measurements.geojson');

            files.value = [raster('a/ortho.tif')];
            await m.loadSavedMeasurements();
            expect(onMap()).toEqual(['m1', 'm2']);
        });

        it('saves to the file of the folder for several files, and leaves the sidecars alone', async () => {
            files.value = [raster('a/ortho.tif'), raster('a/dtm.tif')];
            const m = start();
            await m.loadSavedMeasurements();
            controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
            await m.saveMeasurements();
            expect(events.written).toEqual(['a/measurements.geojson']);
            expect(JSON.parse(stored['a/measurements.geojson']).features.map(f => f.properties.name)).toEqual(['n1']);
            expect(JSON.parse(stored['a/ortho_measurements.geojson']).features).toHaveLength(2);
        });
    });

    describe('when the owner changes with unsaved measurements', () => {
        const SIDECAR = 'a/ortho_measurements.geojson';
        const raster = path => ({ entry: { path, type: T.GEORASTER } });
        const toFolder = () => { files.value = [raster('a/ortho.tif'), raster('a/dtm.tif')]; };

        beforeEach(() => { stored['a/measurements.geojson'] = fileOf('f1'); });

        async function draft(options) {
            const m = start(options);
            await m.loadSavedMeasurements();
            controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
            expect(controls.isDirty()).toBe(true);
            return m;
        }

        it('asks to Save them to the file they were made in before showing the other one, naming both', async () => {
            const m = await draft();
            toFolder();
            await m.loadSavedMeasurements();
            expect(choose).toHaveBeenCalledTimes(1);
            const question = choose.mock.calls[0][0];
            expect(question.message).toBe(`Save the measurements to <strong>${SIDECAR}</strong> before showing <strong>a/measurements.geojson</strong>?`);
            expect(question).toMatchObject({ confirmText: 'Save', secondaryText: 'Discard', secondaryDanger: true, cancelText: 'Keep editing' });
        });

        it('Save writes what is on the map to the previous file, then shows the new one', async () => {
            const m = await draft({ answer: 'confirm' });
            toFolder();
            await m.loadSavedMeasurements();
            expect(JSON.parse(stored[SIDECAR]).features.map(f => f.properties.name).sort()).toEqual(['m1', 'm2', 'n1']);
            expect(events.written).toEqual([SIDECAR]);
            expect(onMap()).toEqual(['f1']);
            expect(m.measurementsFilePath.value).toBe('a/measurements.geojson');
            expect(controls.isDirty()).toBe(false);
            expect(flashes.map(f => f.color)).toEqual(['positive', 'info']);
        });

        it('Discard shows the new file and writes nothing', async () => {
            const m = await draft({ answer: 'secondary' });
            toFolder();
            await m.loadSavedMeasurements();
            expect(dataset.writeObj).not.toHaveBeenCalled();
            expect(JSON.parse(stored[SIDECAR]).features).toHaveLength(2);
            expect(onMap()).toEqual(['f1']);
            expect(controls.isDirty()).toBe(false);
        });

        it('Keep editing (or a dismissed question) keeps the map, its edits and its own file; their Save then shows the new file', async () => {
            const m = await draft({ answer: 'cancel' });
            toFolder();
            await m.loadSavedMeasurements();
            expect(dataset.writeObj).not.toHaveBeenCalled();
            expect(onMap()).toEqual(['m1', 'm2', 'n1']);
            expect(m.measurementsFilePath.value).toBe(SIDECAR);
            expect(controls.isDirty()).toBe(true);

            await m.saveMeasurements();
            expect(JSON.parse(stored[SIDECAR]).features.map(f => f.properties.name).sort()).toEqual(['m1', 'm2', 'n1']);
            expect(m.measurementsFilePath.value).toBe('a/measurements.geojson');
            expect(onMap()).toEqual(['f1']);
            expect(choose).toHaveBeenCalledTimes(1);
        });

        it('asks nothing when nothing is unsaved, and none of the old notice is shown', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            toFolder();
            await m.loadSavedMeasurements();
            expect(choose).not.toHaveBeenCalled();
            expect(flashes).toEqual([{ message: 'Now showing the measurements of "measurements.geojson": the files on the map changed', color: 'info' }]);
            expect(onMap()).toEqual(['f1']);
        });

        it('asks once for a change that comes while the question is open, and shows what is on show when it is answered', async () => {
            const m = await draft();
            let answer;
            choose.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
            toFolder();
            const first = m.loadSavedMeasurements();
            await vi.waitFor(() => expect(answer).toBeTypeOf('function'));
            // The user picks a single file meanwhile: no second question, and the map is not touched yet
            files.value = [raster('a/dtm.tif')];
            await m.loadSavedMeasurements();
            expect(choose).toHaveBeenCalledTimes(1);
            expect(onMap()).toContain('n1');

            answer('confirm');
            await first;
            expect(JSON.parse(stored[SIDECAR]).features.map(f => f.properties.name)).toContain('n1');
            expect(m.measurementsFilePath.value).toBe('a/dtm_measurements.geojson');
            expect(onMap()).toEqual([]);
        });

        it('keeps the map and its own file when the Save fails, with the alert that says so', async () => {
            const m = await draft({ answer: 'confirm' });
            vi.spyOn(console, 'error').mockImplementation(() => {});
            dataset.writeObj.mockRejectedValueOnce(new Error('disk full'));
            toFolder();
            await m.loadSavedMeasurements();
            vi.restoreAllMocks();
            expect(alerts).toEqual(['Error']);
            expect(onMap()).toEqual(['m1', 'm2', 'n1']);
            expect(m.measurementsFilePath.value).toBe(SIDECAR);
            expect(controls.isDirty()).toBe(true);
        });

        it('drops them with the old notice, without a question, for a user who cannot write', async () => {
            const m = await draft({ canWrite: false });
            toFolder();
            await m.loadSavedMeasurements();
            expect(choose).not.toHaveBeenCalled();
            expect(flashes.map(f => f.color)).toEqual(['warning', 'info']);
            expect(flashes[0].message).toBe('Unsaved measurement changes for "ortho_measurements.geojson" discarded');
            expect(onMap()).toEqual(['f1']);
        });

        it('drops them with the old notice, without a question, when the file was not read (a save would be refused)', async () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            const read = dataset.getFileContents;
            dataset.getFileContents = vi.fn().mockRejectedValueOnce(Object.assign(new Error('Server Error'), { status: 500 })).mockImplementation(read);
            const m = await draft();
            toFolder();
            await m.loadSavedMeasurements();
            vi.restoreAllMocks();
            expect(choose).not.toHaveBeenCalled();
            expect(flashes.map(f => f.color)).toEqual(['warning', 'info']);
            expect(onMap()).toEqual(['f1']);
        });
    });

    describe('a measurement changed while the file is being written or read', () => {
        /** A write that ends when `release()` is called */
        function slowWrite() {
            let release;
            const gate = new Promise(resolve => { release = resolve; });
            const write = dataset.writeObj;
            dataset.writeObj = vi.fn(async (...args) => { await gate; return write(...args); });
            return release;
        }

        it('stays unsaved when it was edited while a save was going, and the next save writes it', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            const release = slowWrite();
            const saving = m.saveMeasurements();
            // The user edits a measurement while the file is being written
            controls.source.getFeatures()[0].set('name', 'edited meanwhile');
            release();
            await saving;

            expect(controls.isDirty()).toBe(true);
            expect(m.hasUnsavedMeasurements.value).toBe(true);
            expect(JSON.parse(stored['a/ortho_measurements.geojson']).features.map(f => f.properties.name)).toEqual(['m1', 'm2']);

            dataset.writeObj = vi.fn(async (path, blob) => { stored[path] = await blob.text(); });
            await m.saveMeasurements();
            expect(controls.isDirty()).toBe(false);
            expect(JSON.parse(stored['a/ortho_measurements.geojson']).features.map(f => f.properties.name)).toContain('edited meanwhile');
        });

        it('stays unsaved when it was drawn or deleted while a save was going', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            const release = slowWrite();
            const saving = m.saveMeasurements();
            controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
            controls.deleteMeasurement(controls.source.getFeatures()[0]);
            release();
            await saving;
            expect(controls.isDirty()).toBe(true);
        });

        it('is saved when nothing changed while the save was going', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
            const release = slowWrite();
            const saving = m.saveMeasurements();
            release();
            await saving;
            expect(controls.isDirty()).toBe(false);
            expect(m.hasUnsavedMeasurements.value).toBe(false);
        });

        it('keeps the id of a measurement deleted while a save was going out of a reload', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            const release = slowWrite();
            const saving = m.saveMeasurements();
            const gone = controls.source.getFeatures()[0];
            controls.deleteMeasurement(gone);
            m.deletedMeasurementIds.value.add(gone.get('id'));
            release();
            await saving;
            expect(m.deletedMeasurementIds.value.has(gone.get('id'))).toBe(true);
        });

        it('keeps a measurement drawn while the file was being read unsaved, and saves it with the file\'s', async () => {
            let release;
            const gate = new Promise(resolve => { release = resolve; });
            const read = dataset.getFileContents;
            dataset.getFileContents = vi.fn(async (...args) => { await gate; return read(...args); });
            const m = start();
            const loading = m.loadSavedMeasurements();
            controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
            release();
            await loading;

            expect(onMap()).toEqual(['m1', 'm2', 'n1']);
            expect(controls.isDirty()).toBe(true);
            expect(m.hasUnsavedMeasurements.value).toBe(true);
            await m.saveMeasurements();
            expect(JSON.parse(stored['a/ortho_measurements.geojson']).features.map(f => f.properties.name).sort()).toEqual(['m1', 'm2', 'n1']);
            expect(controls.isDirty()).toBe(false);
        });
    });

    describe('a file with features the map cannot draw (made by another tool)', () => {
        const foreign = [
            { type: 'Feature', geometry: { type: 'Point', coordinates: [10, 45] }, properties: { name: 'mark', id: 'k1' } },
            { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [[[[10, 45], [10.1, 45], [10.1, 45.1], [10, 45]]]] }, properties: { id: 'k2', measurementType: 'zone' } },
            { type: 'Feature', geometry: null, properties: { id: 'k3', name: 'note' } }
        ];

        it('writes them back unchanged with the measurements it draws, and Clear all does not delete them', async () => {
            const own = JSON.parse(fileOf('m1', 'm2')).features;
            stored['a/ortho_measurements.geojson'] = JSON.stringify({ type: 'FeatureCollection', features: [...own, ...foreign] });
            const m = start();
            await m.loadSavedMeasurements();
            expect(onMap()).toEqual(['m1', 'm2']);
            expect(m.hasUnsavedMeasurements.value).toBe(false);

            controls.confirmClearAll();
            controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
            await m.saveMeasurements();

            const written = JSON.parse(stored['a/ortho_measurements.geojson']).features;
            expect(written).toHaveLength(4);
            foreign.forEach(f => expect(written).toContainEqual(expect.objectContaining({ geometry: f.geometry, properties: expect.objectContaining(f.properties) })));
        });
    });

    describe('the owner when the folder holds measurements an earlier map saved in a sidecar', () => {
        it('shows and saves in the sidecar of the first raster while the folder has no measurements file', async () => {
            const raster = path => ({ entry: { path, type: T.GEORASTER } });
            stored['a/dtm_measurements.geojson'] = fileOf('s1');
            files.value = [raster('a/ortho.tif'), raster('a/dtm.tif'), { entry: { path: 'a/dtm_measurements.geojson', type: T.VECTOR } }];
            const m = start();
            await m.loadSavedMeasurements();
            expect(m.measurementsFilePath.value).toBe('a/dtm_measurements.geojson');
            expect(onMap()).toEqual(['s1']);
        });
    });

    describe('a save over what another session saved since the read', () => {
        it('keeps their measurement and tells the user to reload to see it', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            const file = JSON.parse(stored['a/ortho_measurements.geojson']);
            file.features.push({ ...lengthFeature('theirs'), properties: { ...lengthFeature('theirs').properties, id: 'their-id' } });
            stored['a/ortho_measurements.geojson'] = JSON.stringify(file);

            await m.saveMeasurements();

            expect(JSON.parse(stored['a/ortho_measurements.geojson']).features.map(f => f.properties.name).sort()).toEqual(['m1', 'm2', 'theirs']);
            const notice = flashes.find(f => f.color === 'warning');
            expect(notice.message).toBe('1 measurement saved by another session was kept in the file. Reload the map to see it.');
        });
    });

    describe('the measurements that are not in their file', () => {
        let scope;
        afterEach(() => scope?.stop());

        function startWithControls(externals = {}) {
            const holder = shallowRef(null);
            scope = effectScope();
            const m = scope.run(() => useMapMeasurements({
                measureControls: holder, files: () => files.value, dataset: () => dataset, canWrite: () => true, canDelete: () => true,
                currentUnitPref: ref('metric'), showAlert: () => () => {}, showFlash: () => () => {}, choose: () => async () => 'confirm', ...externals
            }));
            m.createMeasureControls({ openDialog: () => {} });
            controls = holder.value;
            return m;
        }

        it('are told reactively: a drawn measurement makes them unsaved, a save or a load makes them saved', async () => {
            const m = startWithControls();
            await m.loadSavedMeasurements();
            expect(m.hasUnsavedMeasurements.value).toBe(false);
            controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
            expect(m.hasUnsavedMeasurements.value).toBe(true);
            await m.saveMeasurements();
            expect(m.hasUnsavedMeasurements.value).toBe(false);
            controls.deleteMeasurement(controls.source.getFeatures()[0]);
            expect(m.hasUnsavedMeasurements.value).toBe(true);
            files.value = [{ entry: { path: 'b/other.tif', type: T.GEORASTER } }];
            await m.loadSavedMeasurements();
            expect(m.hasUnsavedMeasurements.value).toBe(false);
        });

        it('offer their photos the dataset and the file they are saved in, once it is known, and the write access of the user', async () => {
            const m = startWithControls();
            expect(controls.getPhotoHost()).toBeNull();
            await m.loadSavedMeasurements();
            expect(controls.getPhotoHost()).toEqual({ dataset, measurementPath: 'a/ortho_measurements.geojson', readOnly: false, onWritten: expect.any(Function) });
        });

        it('tell of a photo their tab uploaded as of a file the map wrote, so the file list shows it', async () => {
            const written = [];
            const m = startWithControls({ onFileWritten: () => path => written.push(path) });
            await m.loadSavedMeasurements();
            controls.getPhotoHost().onWritten('a/annotations/m1-1.jpg');
            expect(written).toEqual(['a/annotations/m1-1.jpg']);
        });

        it('name the file they are saved in, once it is known', async () => {
            const m = startWithControls();
            expect(m.measurementsFilePath.value).toBe('');
            await m.loadSavedMeasurements();
            expect(m.measurementsFilePath.value).toBe('a/ortho_measurements.geojson');
        });
    });

    describe('next to a point cloud (the file the 3D viewer saves to)', () => {
        const fromViewer = { type: 'Feature', geometry: { type: 'LineString', coordinates: [[10, 45, 100], [10.001, 45, 101]] },
            properties: { name: 'v1', measurementType: 'distance', localCoordinates: [[0, 0, 0], [1, 0, 1]] } };
        beforeEach(() => {
            stored = { 'a/cloud_measurements.geojson': JSON.stringify({ type: 'FeatureCollection', features: [lengthFeature('m1'), fromViewer] }) };
            files.value = [{ entry: { path: 'a/cloud.laz', type: T.POINTCLOUD } }];
        });
        const inFile = () => JSON.parse(stored['a/cloud_measurements.geojson']).features.map(f => f.properties.name);

        it('shows only the map\'s measurements and saves without touching the 3D viewer\'s', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            expect(onMap()).toEqual(['m1']);
            controls.importFromGeoJSON(JSON.parse(fileOf('m2')));
            await m.saveMeasurements();
            expect(inFile()).toEqual(['m1', 'm2', 'v1']);
        });

        it('Delete saved keeps the file for the 3D viewer and tells the file list it changed', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            await m.deleteSavedMeasurements();
            expect(inFile()).toEqual(['v1']);
            expect(events).toMatchObject({ written: ['a/cloud_measurements.geojson'], removed: [] });
            expect(m.hasSavedMeasurements.value).toBe(false);
            expect(onMap()).toEqual([]);
        });
    });

    it('exports the measurements as CSV with their group names, in the units shown', async () => {
        const saved = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {});
        try {
            const m = start();
            await m.loadSavedMeasurements();
            m.createGroup({ name: 'Site A' });
            controls.setMeasurementGroupId(controls.source.getFeatures()[0], m.measurementGroups.value[0].id);
            m.exportMeasurementsToCsv();
            const [text, filename] = saved.mock.calls[0];
            const rows = text.trim().split('\r\n');
            expect(filename).toMatch(/^measurements_\d+\.csv$/);
            expect(rows).toHaveLength(3);
            expect(rows.slice(1).map(r => r.split(',').slice(0, 3).join(','))).toEqual(['Site A,m1,length', ',m2,length']);
        } finally {
            saved.mockRestore();
        }
    });

    it.each(['geojson', 'csv', 'kml', 'dxf'])('a %s export with nothing on the map warns instead of saving an empty file', async format => {
        const files = [vi.spyOn(csv, 'downloadCsv'), vi.spyOn(download, 'downloadText'), vi.spyOn(download, 'downloadBlob')]
            .map(spy => spy.mockImplementation(() => {}));
        try {
            delete stored['a/ortho_measurements.geojson'];
            const m = start();
            await m.loadSavedMeasurements();
            await m.exportMeasurementsAs(format);
            for (const saved of files) expect(saved).not.toHaveBeenCalled();
            expect(alerts).toEqual(['Warning']);
        } finally {
            files.forEach(spy => spy.mockRestore());
        }
    });

    describe('a change of units with measurements on the map', () => {
        const label = () => controls.source.getFeatures().map(f => f.get('tooltipText'));

        it('saves them in the new units for a user who can write', async () => {
            const m = start();
            await m.loadSavedMeasurements();
            m.handleUnitsChanged('imperial');
            expect(m.changeUnitsDialogOpen.value).toBe(true);
            await m.handleChangeUnitsDialogClose('confirm');
            expect(label().every(t => t.endsWith(' ft'))).toBe(true);
            const saved = JSON.parse(stored['a/ortho_measurements.geojson']);
            expect(saved.features.map(f => f.properties.unit)).toEqual(['ft', 'ft']);
            expect(alerts).toEqual([]);
        });

        it('only shows them in the new units for a user who cannot write: no save, no permission alert', async () => {
            const m = start({ canWrite: false });
            await m.loadSavedMeasurements();
            m.handleUnitsChanged('imperial');
            await m.handleChangeUnitsDialogClose('confirm');
            expect(label().every(t => t.endsWith(' ft'))).toBe(true);
            expect(unitPref.value).toBe('imperial');
            expect(dataset.writeObj).not.toHaveBeenCalled();
            expect(alerts).toEqual([]);
        });
    });

    describe('the ids and the references of the measurements', () => {
        let scope;
        afterEach(() => scope?.stop());

        function startWired() {
            const holder = shallowRef(null);
            scope = effectScope();
            const m = scope.run(() => useMapMeasurements({
                measureControls: holder, files: () => files.value, dataset: () => dataset, canWrite: () => true, canDelete: () => true,
                currentUnitPref: ref('metric'), showAlert: () => () => {}, showFlash: () => (message, color) => flashes.push({ message, color }),
                choose: () => async () => 'confirm'
            }));
            flashes = [];
            m.createMeasureControls({ openDialog: () => {} });
            controls = holder.value;
            return m;
        }
        const drawn = id => {
            const feature = new Feature(new LineString([[0, 0], [100, 0]]));
            feature.setProperties({ measurementType: 'length', name: id, createdAt: '2026-11-01T10:00:00.000Z' });
            controls.source.addFeature(feature);
            return feature;
        };
        const refOf = name => controls.source.getFeatures().find(f => f.get('name') === name).get('ref');

        it('a saved point edited from its callout right after the load keeps its own reference: it is not "already used"', async () => {
            // The callout of a point is made while the file is read, by the measurements of the map: the dialog its
            // Edit button opens compares the point with the ones on the map by identity, so the control must be the
            // object itself there, not a reactive proxy of it (whose features are proxies of the map's features)
            stored['a/ortho_measurements.geojson'] = JSON.stringify({ type: 'FeatureCollection', features: [{
                type: 'Feature', geometry: { type: 'Point', coordinates: [10, 45] },
                properties: { id: 'p1', ref: '1', measurementType: 'point', name: 'Gate', createdAt: '2026-11-01T10:00:00.000Z' }
            }] });
            const opened = [];
            const holder = shallowRef(null);
            scope = effectScope();
            const m = scope.run(() => useMapMeasurements({
                measureControls: holder, files: () => files.value, dataset: () => dataset, canWrite: () => true, canDelete: () => true,
                currentUnitPref: ref('metric'), showAlert: () => () => {}, showFlash: () => () => {}, choose: () => async () => 'confirm'
            }));
            m.createMeasureControls({ openDialog: (component, props) => { opened.push(props); return Object.assign(new Promise(() => {}), { close() {} }); } });
            controls = holder.value;
            const target = document.createElement('div');
            document.body.appendChild(target);
            const map = new OlMap({ target, view: new View({ center: [0, 0], zoom: 10 }) });
            controls.setMap(map);
            try {
                await m.loadSavedMeasurements();
                /** @type {HTMLElement} */ (document.querySelector('.ol-point-popup-edit')).click();

                const dialog = opened.at(-1);
                expect(dialog.feature.get('name')).toBe('Gate');
                expect(dialog.isRefTaken('1')).toBe(false);
                // Another reference of the file is still taken
                controls.importFromGeoJSON({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [10.001, 45] },
                    properties: { id: 'p2', ref: '2', measurementType: 'point', createdAt: '2026-11-01T10:00:00.000Z' } }] });
                expect(dialog.isRefTaken('2')).toBe(true);

                // The same from the Edit of the measurement list, whose rows are reactive state
                m.openMeasurementListDialog();
                m.handleEditMeasurementFromList(m.measurementListItems.value.find(item => item.name === 'Gate'));
                expect(opened.at(-1).feature.get('name')).toBe('Gate');
                expect(opened.at(-1).isRefTaken('1')).toBe(false);
                expect(opened.at(-1).isRefTaken('2')).toBe(true);
            } finally {
                controls.setMap(null);
                map.setTarget(undefined);
                target.remove();
            }
        });

        it('a file with none is loaded with ids and no references, and is not unsaved', async () => {
            const m = startWired();
            await m.loadSavedMeasurements();
            controls.source.getFeatures().forEach(f => {
                expect(f.get('id')).toMatch(/^[0-9a-f]{64}/);
                expect(f.get('ref')).toBeUndefined();
            });
            expect(m.hasUnsavedMeasurements.value).toBe(false);
        });

        it('a save numbers them: the map shows the references the file gave, and is saved', async () => {
            const m = startWired();
            await m.loadSavedMeasurements();
            await m.saveMeasurements();
            expect(['m1', 'm2'].map(refOf).sort()).toEqual(['1', '2']);
            expect(JSON.parse(stored['a/ortho_measurements.geojson']).features.map(f => f.properties.ref).sort()).toEqual(['1', '2']);
            expect(m.hasUnsavedMeasurements.value).toBe(false);
        });

        it('a new measurement has the next reference after the ones of the file, the other view\'s too', async () => {
            stored['a/ortho_measurements.geojson'] = JSON.stringify({
                type: 'FeatureCollection', metadata: { version: '3.0', lastRef: 457 },
                features: [
                    { ...lengthFeature('m1'), properties: { ...lengthFeature('m1').properties, id: 'i1', ref: '2' } },
                    { type: 'Feature', geometry: null, properties: { measurementType: 'distance', localCoordinates: [[0, 0, 0]], id: 'cloud-1', ref: '6' } }
                ]
            });
            const m = startWired();
            await m.loadSavedMeasurements();
            const added = drawn('n1');
            controls.identify(added);
            // The counter an older file kept does not count
            expect(added.get('ref')).toBe('7');
            await m.saveMeasurements();
            expect(refOf('n1')).toBe('7');
            expect(JSON.parse(stored['a/ortho_measurements.geojson']).metadata).not.toHaveProperty('lastRef');
        });

        it('says so when a save finds the reference of a new measurement taken by another session, and the map shows the new one', async () => {
            const m = startWired();
            await m.loadSavedMeasurements();
            const added = drawn('n1');
            controls.identify(added);
            expect(added.get('ref')).toBe('1');
            // The 3D viewer saved an item with that reference since the map read the file
            const doc = JSON.parse(stored['a/ortho_measurements.geojson']);
            doc.features.push({ type: 'Feature', geometry: null, properties: { measurementType: 'distance', localCoordinates: [[0, 0, 0]], id: 'cloud-1', ref: '1' } });
            stored['a/ortho_measurements.geojson'] = JSON.stringify(doc);
            const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
            try {
                await m.saveMeasurements();
                expect(warn).toHaveBeenCalledWith('Reference 1 was taken; the item is now 2', expect.anything());
                expect(refOf('n1')).not.toBe('1');
                const refs = JSON.parse(stored['a/ortho_measurements.geojson']).features.map(f => f.properties.ref);
                expect(new Set(refs).size).toBe(refs.length);
                expect(m.hasUnsavedMeasurements.value).toBe(false);
            } finally {
                warn.mockRestore();
            }
        });

        it('gives the measurement list the references of the 3D viewer\'s annotations of the file, after a load and after a save', async () => {
            const cloudItem = (id, ref) => ({ type: 'Feature', geometry: null, properties: { measurementType: 'distance', localCoordinates: [[0, 0, 0]], id, ref } });
            stored['a/ortho_measurements.geojson'] = JSON.stringify({
                type: 'FeatureCollection', metadata: { version: '3.0', lastRef: 4 },
                features: [{ ...lengthFeature('m1'), properties: { ...lengthFeature('m1').properties, id: 'i1', ref: '3' } }, cloudItem('c1', '3'), cloudItem('c2', '4')]
            });
            const m = startWired();
            await m.loadSavedMeasurements();
            m.openMeasurementListDialog();
            expect(m.measurementListOtherRefs.value).toEqual(['3', '4']);
            expect(m.measurementListItems.value.map(i => i.ref)).toEqual(['3']);

            // The 3D viewer saved another annotation since: the map's save reads it
            const doc = JSON.parse(stored['a/ortho_measurements.geojson']);
            doc.features.push(cloudItem('c3', '9'));
            stored['a/ortho_measurements.geojson'] = JSON.stringify(doc);
            await m.saveMeasurements();
            expect(m.measurementListOtherRefs.value).toEqual(['3', '4', '9']);
        });

        it('gives the dialog of a measurement the organization\'s schema once it is read', async () => {
            const m = startWired();
            const schema = { categories: [{ id: 'c', name: 'C', colour: '#000000' }], severities: [], statuses: [{ id: 's', name: 'S', closed: false }] };
            dataset.registry.getRequest.mockResolvedValue({ templates: [], schema });
            await m.loadSavedMeasurements();
            await vi.waitFor(() => expect(controls.annotationSchema).toBe(schema));
            expect(dataset.registry.getRequest).toHaveBeenCalledWith('/orgs/o/ds/d/report-settings');
        });

        it('exports the id, reference and fields of each measurement in the CSV', async () => {
            const saved = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {});
            try {
                const m = startWired();
                await m.loadSavedMeasurements();
                await m.saveMeasurements();
                controls.source.getFeatures().find(f => f.get('name') === 'm1').setProperties({ category: 'defect', status: 'open', assignee: 'Anna', dueDate: '2026-12-01' });
                m.exportMeasurementsToCsv();
                const [header, ...rows] = saved.mock.calls[0][0].trim().split('\r\n');
                expect(header).toContain('id,ref,category,severity,status,assignee,dueDate,photoCount');
                // The WKT of a line has commas: it is quoted
                const fields = line => line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
                const columns = fields(header);
                const row = fields(rows.find(r => fields(r)[1] === 'm1'));
                expect(row[columns.indexOf('category')]).toBe('defect');
                expect(row[columns.indexOf('status')]).toBe('open');
                expect(row[columns.indexOf('assignee')]).toBe('Anna');
                expect(row[columns.indexOf('dueDate')]).toBe('2026-12-01');
                expect(row[columns.indexOf('ref')]).toMatch(/^[12]$/);
                expect(row[columns.indexOf('photoCount')]).toBe('0');
            } finally {
                saved.mockRestore();
            }
        });
    });
});

describe('useMapMeasurements: the coordinates of the points in a CSV', () => {
    const pointAt = (name, lon, lat, properties = {}) => ({
        type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { name, measurementType: 'point', ...properties }
    });
    /** Exports the points as CSV with the given reference raster; the columns of the elevation and the survey CRS of each row */
    async function exportWith(wkt, points) {
        stored['a/ortho_measurements.geojson'] = JSON.stringify({ type: 'FeatureCollection', features: points });
        const saved = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {});
        try {
            const m = start();
            controls.getReferenceRaster = () => (wkt ? { path: 'a/ortho.tif', entry: { properties: { projection: wkt } } } : null);
            await m.loadSavedMeasurements();
            m.exportMeasurementsToCsv();
            const [header, ...rows] = saved.mock.calls[0][0].trim().split('\r\n');
            const columns = header.split(',');
            return rows.map(r => r.split(',').slice(columns.indexOf('elevation_m'), columns.indexOf('crs') + 1));
        } finally {
            saved.mockRestore();
        }
    }
    const notices = () => flashes.filter(f => f.color === 'warning').map(f => f.message);

    it('are asked of the host: its georasters and its reference raster reach the control, with the dataset', () => {
        const scope = effectScope();
        const holder = shallowRef(null);
        const sources = [{ path: 'dsm.tif', entry: {}, vizParams: null }];
        const reference = { path: 'dsm.tif', entry: {} };
        try {
            const m = scope.run(() => useMapMeasurements({
                measureControls: holder, files: () => files.value, dataset: () => dataset, canWrite: () => true, canDelete: () => true,
                currentUnitPref: ref('metric'), showAlert: () => () => {}, showFlash: () => () => {}, choose: () => async () => 'confirm'
            }));
            m.createMeasureControls({ openDialog: () => {} });
            // A host that says nothing has no georaster and no reference raster
            expect(holder.value.getElevationSources()).toEqual([]);
            expect(holder.value.getReferenceRaster()).toBeNull();
            expect(holder.value.getDataset()).toBe(dataset);
            m.createMeasureControls({ openDialog: () => {}, getElevationSources: () => sources, getReferenceRaster: () => reference });
            expect(holder.value.getElevationSources()).toBe(sources);
            expect(holder.value.getReferenceRaster()).toBe(reference);
        } finally {
            scope.stop();
        }
    });

    it('are in the CRS of the reference raster, with no notice', async () => {
        const [row] = await exportWith(EPSG_32632_WKT, [pointAt('p', 11.25, 43.5, { elevation: 12.5, elevationRaster: 'dsm.tif' })]);
        expect(row).toEqual(['12.5', '681902.261', '4818800.59', 'EPSG:32632']);
        expect(notices()).toEqual([]);
    });

    it('are in UTM, with a notice that names the CRS of the raster that was not used', async () => {
        const [row] = await exportWith(EPSG_3003_WKT, [pointAt('p', 11.25, 43.5)]);
        expect(row).toEqual(['', '681902.261', '4818800.59', 'EPSG:32632']);
        expect(notices()).toHaveLength(1);
        expect(notices()[0]).toContain('Monte Mario');
    });

    it('are in UTM, with no notice, when the map has no reference raster', async () => {
        const [row] = await exportWith(null, [pointAt('p', 11.25, 43.5)]);
        expect(row.slice(1)).toEqual(['681902.261', '4818800.59', 'EPSG:32632']);
        expect(notices()).toEqual([]);
    });

    it('are all in one CRS, the one at the centre of the exported measurements', async () => {
        // Zone 32 is east of 6 E up to 12 E and zone 33 up to 18 E: the centre of the two points (12.6 E) is in zone 33
        const rows = await exportWith(null, [pointAt('west', 11.25, 43.5), pointAt('east', 14, 43.5)]);
        expect(rows.map(r => r[3])).toEqual(['EPSG:32633', 'EPSG:32633']);
    });
});

describe('useMapMeasurements: the KML and the DXF export', () => {
    const feature = (geometry, properties) => ({ type: 'Feature', geometry, properties });
    const pointAt = (name, lon, lat, properties = {}) => feature({ type: 'Point', coordinates: [lon, lat] }, { name, measurementType: 'point', ...properties });
    const RING = [[10, 45], [10.001, 45], [10.001, 45.001], [10, 45]];
    // An elevation is kept with the raster it was read from
    const elevated = elevation => ({ elevation, elevationRaster: 'a/dsm.tif' });
    const mixed = () => [
        pointAt('p1', 10, 45, elevated(12)), pointAt('p2', 10.0005, 45, elevated(13)),
        pointAt('p3', 10.001, 45), pointAt('p4', 10.0015, 45), pointAt('p5', 10.002, 45),
        feature({ type: 'LineString', coordinates: [[10, 45], [10.001, 45]] }, { name: 'l1', measurementType: 'length' }),
        feature({ type: 'Polygon', coordinates: [RING] }, { name: 'a1', measurementType: 'area' }),
        // Another tool's note: the map does not draw it, the GeoJSON keeps it
        feature(null, { name: 'note' })
    ];

    /** What each export wrote: the GeoJSON document, the KML text, the DXF text and its file name, whichever the format made */
    async function exportAs(format, { features = mixed(), wkt = null, items = null } = {}) {
        stored['a/ortho_measurements.geojson'] = JSON.stringify({ type: 'FeatureCollection', features });
        const text = vi.spyOn(download, 'downloadText').mockImplementation(() => {});
        const blob = vi.spyOn(download, 'downloadBlob').mockImplementation(() => {});
        const csvSaved = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {});
        try {
            const m = start();
            controls.getReferenceRaster = () => (wkt ? { path: 'a/ortho.tif', entry: { properties: { projection: wkt } } } : null);
            await m.loadSavedMeasurements();
            await (items ? m.exportMeasurementsOfList(items(m), format) : m.exportMeasurementsAs(format));
            return {
                text: text.mock.calls[0]?.[0], textName: text.mock.calls[0]?.[1],
                dxf: blob.mock.calls[0] ? await blob.mock.calls[0][0].text() : undefined, dxfName: blob.mock.calls[0]?.[1],
                csv: csvSaved.mock.calls[0]?.[0]
            };
        } finally {
            text.mockRestore(); blob.mockRestore(); csvSaved.mockRestore();
        }
    }
    const countOf = {
        geojson: out => JSON.parse(out.text).features.length,
        csv: out => out.csv.trim().split('\r\n').length - 1,
        kml: out => new DOMParser().parseFromString(out.text, 'text/xml').getElementsByTagName('Placemark').length,
        // A point is a POINT, a line or a ring a POLYLINE (the texts are labels, not measurements)
        dxf: out => out.dxf.split('\n').filter(line => line === 'POINT' || line === 'POLYLINE').length
    };
    const notices = color => flashes.filter(f => f.color === color).map(f => f.message);

    it('has the same measurements in every format, the points without an elevation and the one without a geometry too', async () => {
        const counts = {};
        for (const format of Object.keys(countOf)) counts[format] = countOf[format](await exportAs(format));
        // A DXF cannot hold the one without a geometry: its notice counts it
        expect(counts).toEqual({ geojson: 8, csv: 8, kml: 8, dxf: 7 });
        expect(notices('info')).toHaveLength(1);
        expect(notices('info')[0]).toContain('1 measurement without a geometry');
    });

    it('has the selected measurements only, in every format', async () => {
        for (const format of Object.keys(countOf)) {
            const out = await exportAs(format, { items: m => { m.openMeasurementListDialog(); return m.measurementListItems.value.slice(0, 2); } });
            expect(countOf[format](out)).toBe(2);
        }
    });

    it('names the KML like the other files of the export, by the time of the export', async () => {
        const out = await exportAs('kml');
        expect(out.textName).toMatch(/^measurements_\d+\.kml$/);
        expect((await exportAs('geojson')).textName).toMatch(/^measurements_\d+\.geojson$/);
    });

    it('writes the DXF in the UTM zone of the measurements, with the CRS in its name and in a comment', async () => {
        const out = await exportAs('dxf');
        expect(out.dxfName).toMatch(/^measurements_EPSG32632_\d+\.dxf$/);
        expect(out.dxf.split('\n')[0]).toBe('999');
        expect(out.dxf.split('\n')[1]).toContain('32632');
        expect(notices('warning')).toEqual([]);
    });

    it('says how many points have no elevation, and writes them with Z = 0', async () => {
        const out = await exportAs('dxf');
        expect(notices('info')).toHaveLength(1);
        expect(notices('info')[0]).toContain('3 points');
        const lines = out.dxf.split('\n');
        // POINT, 8 and its layer, 10 and x, 20 and y, 30 and z
        const zOfPoints = lines.flatMap((line, i) => (line === 'POINT' ? [lines[i + 8]] : []));
        expect(zOfPoints.map(Number).sort((a, b) => a - b)).toEqual([0, 0, 0, 12, 13]);
    });

    it('says nothing about elevations when every point has one', async () => {
        await exportAs('dxf', { features: [pointAt('p', 10, 45, elevated(5))] });
        expect(notices('info')).toEqual([]);
    });

    it('uses the CRS of the reference raster, and when it cannot, tells it in the notice and in the file', async () => {
        const used = await exportAs('dxf', { wkt: EPSG_32632_WKT });
        expect(used.dxfName).toContain('EPSG32632');
        expect(notices('warning')).toEqual([]);

        const unused = await exportAs('dxf', { wkt: EPSG_3003_WKT });
        expect(notices('warning')).toHaveLength(1);
        expect(notices('warning')[0]).toContain('Monte Mario');
        const comments = unused.dxf.split('\n').flatMap((line, i, all) => (all[i - 1] === '999' ? [line] : []));
        expect(comments.some(c => c.includes('Monte Mario'))).toBe(true);
    });

    it('writes the DXF in US survey feet in a feet CRS of the reference raster, as GDAL projects it', async () => {
        // gdaltransform -s_srs "+proj=longlat +datum=WGS84" -t_srs EPSG:2263 -output_xy
        const expected = [[-73.98, 40.75, 989791.457348593, 212522.519239254], [-73.9805, 40.7505, 989652.880365237, 212704.65411362]];
        const out = await exportAs('dxf', { wkt: EPSG_2263_WKT, features: expected.map(([lon, lat], i) => pointAt(`p${i}`, lon, lat, elevated(10))) });
        expect(out.dxfName).toMatch(/^measurements_EPSG2263_\d+\.dxf$/);
        expect(notices('warning')).toEqual([]);
        const lines = out.dxf.split('\n');
        expect(lines.flatMap((line, i) => (lines[i - 1] === '999' ? [line] : []))).toContain('Unit: US survey foot (ftUS)');
        // POINT, 8 and its layer, 10 and x, 20 and y, 30 and z
        const points = lines.flatMap((line, i) => (line === 'POINT' ? [[lines[i + 4], lines[i + 6], lines[i + 8]].map(Number)] : []));
        expect(points).toHaveLength(2);
        points.forEach(([x, y, z], i) => {
            expect(Math.abs(x - expected[i][2])).toBeLessThan(0.03);
            expect(Math.abs(y - expected[i][3])).toBeLessThan(0.03);
            // 10 m in US survey feet
            expect(z).toBeCloseTo(10 * 3937 / 1200, 3);
        });
    });

    it.each([['kml', '@/libs/map/measurementKml'], ['dxf', '@/libs/map/measurementDxf']])('says why a %s export failed when its writer cannot be loaded', async (format, writer) => {
        vi.doMock(writer, () => { throw new Error('Failed to fetch dynamically imported module'); });
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        const blob = vi.spyOn(download, 'downloadBlob').mockImplementation(() => {});
        try {
            const m = start();
            await m.loadSavedMeasurements();
            await m.exportMeasurementsAs(format);
            expect(blob).not.toHaveBeenCalled();
            expect(alerts).toEqual(['Error']);
            // The alert gives the reason the console holds
            expect(logged).toHaveBeenCalledTimes(1);
            expect(alertTexts[0]).toContain(logged.mock.calls[0][1].message);
        } finally {
            vi.doUnmock(writer);
            logged.mockRestore();
            blob.mockRestore();
        }
    });

    it('does not save a DXF where there is no coordinate system, and says why', async () => {
        const text = vi.spyOn(download, 'downloadText').mockImplementation(() => {});
        const blob = vi.spyOn(download, 'downloadBlob').mockImplementation(() => {});
        try {
            stored['a/ortho_measurements.geojson'] = JSON.stringify({ type: 'FeatureCollection', features: [pointAt('north', 10, 85)] });
            const m = start();
            await m.loadSavedMeasurements();
            await m.exportMeasurementsToDxf();
            expect(blob).not.toHaveBeenCalled();
            expect(alerts).toEqual(['Warning']);
            expect(alertTexts[0]).toContain('UTM');
            // The KML is in WGS 84: the place does not matter
            await m.exportMeasurementsToKml();
            expect(text).toHaveBeenCalledTimes(1);
        } finally {
            text.mockRestore();
            blob.mockRestore();
        }
    });
});

describe('useMapMeasurements: the selected rows of the measurement list', () => {
    const list = m => m.measurementListItems.value;
    const byName = (m, ...names) => list(m).filter(i => names.includes(i.name));
    const open = async () => {
        stored['a/ortho_measurements.geojson'] = fileOf('m1', 'm2', 'm3');
        const m = start();
        await m.loadSavedMeasurements();
        m.openMeasurementListDialog();
        return m;
    };

    it('deletes the selected measurements at once, keeps their ids out of a reload, and closes an empty list', async () => {
        const m = await open();
        controls.source.getFeatures().forEach(f => f.set('id', `id-${f.get('name')}`));
        m.deleteMeasurements(byName(m, 'm1', 'm3'));
        expect(onMap()).toEqual(['m2']);
        expect(list(m).map(i => i.name)).toEqual(['m2']);
        expect([...m.deletedMeasurementIds.value].sort()).toEqual(['id-m1', 'id-m3']);
        expect(m.measurementListDialogOpen.value).toBe(true);
        m.deleteMeasurements(list(m));
        expect(m.measurementListDialogOpen.value).toBe(false);
    });

    it('a group is made of the selected measurements', async () => {
        const m = await open();
        m.openCreateGroupDialog(byName(m, 'm1', 'm2'));
        m.handleGroupDialogSave({ name: 'North', color: '#123456' });
        const [group] = m.measurementGroups.value;
        expect(group.name).toBe('North');
        expect(list(m).filter(i => i.groupId === group.id).map(i => i.name)).toEqual(['m1', 'm2']);
        expect(m.measurementGroupDialogOpen.value).toBe(false);
        expect(m.pendingGroupItems.value).toEqual([]);
    });

    it('moves the selected measurements; one moved into a hidden group hides, one moved out shows', async () => {
        const m = await open();
        const id = m.createGroup({ name: 'Hidden' });
        m.toggleGroupVisibility(id);
        m.moveMeasurementsToGroup(byName(m, 'm1', 'm2'), id);
        const feature = name => controls.source.getFeatures().find(f => f.get('name') === name);
        expect(feature('m1').get('groupId')).toBe(id);
        expect(feature('m1').getStyle()).toEqual([]);
        expect(feature('m3').getStyle()).toBeFalsy();
        m.moveMeasurementsToGroup(byName(m, 'm1'), '');
        expect(feature('m1').get('groupId')).toBeUndefined();
        expect(feature('m1').getStyle()).toBeFalsy();
    });

    it('exports only the selected measurements, with only their groups', async () => {
        const saved = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {});
        try {
            const m = await open();
            m.createGroup({ name: 'Used' }, byName(m, 'm2'));
            m.createGroup({ name: 'Unused' }, byName(m, 'm3'));
            const exported = vi.spyOn(controls, 'exportToGeoJSON');
            m.exportMeasurementsOfList(byName(m, 'm1', 'm2'), 'csv');
            const rows = saved.mock.calls[0][0].trim().split('\r\n').slice(1);
            expect(rows.map(r => r.split(',').slice(0, 2).join(','))).toEqual([',m1', 'Used,m2']);
            expect(exported.mock.results[0].value.metadata.views.map.groups.map(g => g.name)).toEqual(['Used']);
        } finally {
            saved.mockRestore();
        }
    });

    it('marks the selected rows on the map while the list is open, and not once it is closed', async () => {
        const m = await open();
        const marked = vi.spyOn(controls, 'setListSelection');
        m.handleMeasurementListSelection(byName(m, 'm1'));
        expect(marked.mock.calls.at(-1)[0].map(f => f.get('name'))).toEqual(['m1']);
        m.closeMeasurementListDialog();
        expect(marked.mock.calls.at(-1)[0]).toEqual([]);
        expect(m.measurementListDialogOpen.value).toBe(false);
    });

    it('Show on map closes the list, fits the selection and keeps it marked', async () => {
        const m = await open();
        const fit = vi.spyOn(controls, 'fitFeatures').mockReturnValue(true);
        const marked = vi.spyOn(controls, 'setListSelection');
        m.showMeasurementsOnMap(byName(m, 'm2', 'm3'));
        expect(m.measurementListDialogOpen.value).toBe(false);
        expect(fit.mock.calls[0][0].map(f => f.get('name'))).toEqual(['m2', 'm3']);
        expect(marked.mock.calls.at(-1)[0].map(f => f.get('name'))).toEqual(['m2', 'm3']);
    });
});

describe('a map left while its file is being written', () => {
    const SIDECAR = 'a/ortho_measurements.geojson';

    /** The measurements of a map in a page, and the page's teardown: the map lets its storage go, then its controls */
    function mounted(options) {
        const controlsRef = shallowRef();
        let m;
        const host = mount(defineComponent({
            setup() {
                m = start({ ...options, controlsRef });
                return () => h('div');
            }
        }));
        const leave = () => {
            host.unmount();
            controlsRef.value = null;
        };
        return { m, leave };
    }

    /** Holds the next call of `method` of the dataset: `reached` resolves when it is made, `release` lets it go on */
    function held(method) {
        let release;
        let reach;
        const gate = new Promise(resolve => { release = resolve; });
        const reached = new Promise(resolve => { reach = resolve; });
        const original = dataset[method].getMockImplementation();
        dataset[method].mockImplementationOnce(async (...args) => {
            reach();
            await gate;
            return original(...args);
        });
        return { reached, release: () => release() };
    }

    it('ends the Save chosen in the question about another file without an error, and the file list hears of the file', async () => {
        const { m, leave } = mounted({ answer: 'confirm' });
        await m.loadSavedMeasurements();
        controls.importFromGeoJSON(JSON.parse(fileOf('n1')));
        const write = held('writeObj');
        files.value = [{ entry: { path: 'a/ortho.tif', type: T.GEORASTER } }, { entry: { path: 'a/dtm.tif', type: T.GEORASTER } }];
        const switching = m.loadSavedMeasurements();
        await write.reached;

        leave();
        write.release();
        await expect(switching).resolves.toBeUndefined();

        expect(JSON.parse(stored[SIDECAR]).features.map(f => f.properties.name).sort()).toEqual(['m1', 'm2', 'n1']);
        expect(events.written).toEqual([SIDECAR]);
        expect(alerts).toEqual([]);
        expect(flashes).toEqual([]);
        // The other file is not read for a map that is gone
        expect(dataset.getFileContents).not.toHaveBeenCalledWith('a/measurements.geojson');
    });

    it('ends a Delete saved without an error, and the file list hears the file was removed', async () => {
        const { m, leave } = mounted();
        await m.loadSavedMeasurements();
        const removal = held('deleteObj');
        const deleting = m.deleteSavedMeasurements();
        await removal.reached;

        leave();
        removal.release();
        await expect(deleting).resolves.toBeUndefined();

        expect(stored).not.toHaveProperty(SIDECAR);
        expect(events.removed).toEqual([SIDECAR]);
        expect(alerts).toEqual([]);
    });
});
