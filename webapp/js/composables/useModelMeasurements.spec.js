/**
 * The saved measurements of a model in the 3D viewer: they are read when the model is placed and shown where they were
 * measured, in the same or in the other frame; Save makes the file match the view, Delete saved removes them, a view that has
 * more than it can place does not overwrite the file, and the measurements of the other views in the file stay as they are.
 * The file, the storage, the converter and the frame are the real ones; the scene and the shapes are stand-ins.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref } from 'vue';
import * as THREE from 'three';
import { notify } from '@/libs/notify';
import { useTestScope } from '@/composables/testScope.fixtures';
import { createModelFrame } from '@/features/viewers/unified/modelFrame';
import { measureFormatters } from '@/features/viewers/unified/sceneUtils';
import { pathLength } from '@/libs/map/scaledGeometry';
import { permissionsOfLevel, can } from '@/libs/datasetPermissions';

const inTestScope = useTestScope();

const flash = vi.fn();
vi.mock('@/composables/useMapAlerts', () => ({ flash: (...args) => flash(...args) }));

const { useModelMeasurements } = await import('./useModelMeasurements');

const ENU_TO_ECEF = [
    0.9895365974240738, 0.144282092992812, 0, 0,
    -0.09508711820781401, 0.6521404109026098, 0.7521112447096563, 0,
    0.10851618455013821, -0.7442416019743783, 0.6590361716789842, 0,
    693139.4980681655, -4753790.898311776, 4181366.8952291664, 1
];
const placement = new THREE.Matrix4().fromArray(ENU_TO_ECEF);
const ECEF_UP = new THREE.Vector3(ENU_TO_ECEF[8], ENU_TO_ECEF[9], ENU_TO_ECEF[10]);
const PATH = 'odm/model_measurements.geojson';

// What the viewer does to the model in each scene
const GLOBE = shift => ({ mode: 'globe', world: new THREE.Matrix4().makeTranslation(...ECEF_UP.clone().multiplyScalar(-shift).toArray()), rootTransform: ENU_TO_ECEF });
const FLAT = turn => ({ mode: 'local', world: new THREE.Matrix4().multiplyMatrices(turn, placement.clone().invert()), rootTransform: ENU_TO_ECEF });
const FLAT_NO_PLACE = { mode: 'local', world: new THREE.Matrix4(), rootTransform: undefined };
const UPRIGHT = new THREE.Matrix4().makeRotationX(Math.PI / 2);

// A scene whose model is placed as `how` says, and a measure tool that keeps the shapes it was given
function fakeView(how) {
    const frame = createModelFrame({ THREE }, how);
    const sceneOf = content => new THREE.Vector3(...content).applyMatrix4(placement).applyMatrix4(how.world);
    let counted = () => {};
    const tool = {
        shapes: [],
        exportShapes() {
            return this.shapes.map(s => ({ kind: s.kind, points: s.points.map(p => ({ x: p.x, y: p.y, z: p.z })), holder: s.userData }));
        },
        restore(kind, points, userData = {}) {
            const shape = { kind, points: points.map(p => ({ x: p.x, y: p.y, z: p.z })), userData: { ...userData, kind } };
            this.shapes.push(shape);
            counted(this.shapes.length);
            return shape;
        },
        draw(kind, contents) {
            this.shapes.push({ kind, points: contents.map(sceneOf), userData: { kind } });
            counted(this.shapes.length);
        },
        clear() {
            this.shapes = [];
            counted(0);
        }
    };
    const scene = { whenPlaced: run => { run(); return () => {}; }, modelFrame: () => frame, lengthScale: [1, 1, 1] };
    return { scene, tool, frame, sceneOf, onCount: fn => { counted = fn; } };
}

let stored;
let dataset;
const file = () => (stored[PATH] ? JSON.parse(stored[PATH]) : null);

function open({ how = FLAT(new THREE.Matrix4()), level = 2, error = ref('') } = {}) {
    const permissions = ref(permissionsOfLevel(level));
    const canWrite = ref(can('entry.edit', permissions.value));
    const m = inTestScope(() => useModelMeasurements({ entry: ref({ path: 'odm/model.obj' }), dataset: ref(dataset), canWrite, error }));
    const view = fakeView(how);
    view.onCount(m.onCount);
    m.attach(view.scene, view.tool);
    return { m, view, error };
}
// A load that finds nothing to tell says nothing: wait for the state instead
const loaded = async m => { await vi.waitFor(() => expect(m.settled.value).toBe(true)); };

const mapFeature = id => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [9, 45] }, properties: { id, measurementType: 'point', createdAt: '2026-01-01T00:00:00.000Z' } });
const cloudFeature = id => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [9, 45, 1] }, properties: { id, measurementType: 'distance', localCoordinates: [[1, 2, 3]], createdAt: '2026-01-01T00:00:00.000Z' } });

beforeEach(() => {
    flash.mockClear();
    stored = {};
    dataset = {
        info: vi.fn(async () => [{ properties: { permissions: permissionsOfLevel(2) } }]),
        // The listing of the folder holds the file when it is there
        list: vi.fn(async () => (PATH in stored ? [{ path: PATH }] : [])),
        getFileContents: vi.fn(async path => {
            if (!(path in stored)) throw Object.assign(new Error('Not found'), { status: 404 });
            return stored[path];
        }),
        writeObj: vi.fn(async (path, blob) => { stored[path] = await blob.text(); }),
        deleteObj: vi.fn(async path => { delete stored[path]; })
    };
});

const CONTENT = [[0, 0, 0], [30, 0, 0], [30, 40, 0]];
const near = (a, b, digits = 3) => {
    expect(a.x).toBeCloseTo(b.x, digits);
    expect(a.y).toBeCloseTo(b.y, digits);
    expect(a.z).toBeCloseTo(b.z, digits);
};

describe('a model in a flat scene', () => {
    it('saves its measurements in the model\'s own frame and shows them again in the next session, where they were, with the same labels', async () => {
        const first = open({ how: FLAT(new THREE.Matrix4()) });
        await loaded(first.m);
        first.view.tool.draw('distance', CONTENT.slice(0, 2));
        first.view.tool.draw('area', CONTENT);
        first.view.tool.draw('point', CONTENT.slice(0, 1));
        await first.m.save();

        const saved = file();
        expect(saved.crs).toBeUndefined();
        expect(saved.metadata.views.model).toEqual({ modelFile: 'odm/model.obj' });
        expect(saved.features.map(f => [f.properties.measurementType, f.properties.frame])).toEqual([['distance', 'local'], ['area', 'local'], ['point', 'local']]);
        expect(saved.features[0].properties).toMatchObject({ distance: 30, unit: 'm' });
        expect(saved.features[1].properties).toMatchObject({ area: 600, perimeter: 120, unit: 'm²' });
        expect(saved.features.every(f => f.properties.id && f.properties.ref)).toBe(true);
        expect(flash).toHaveBeenLastCalledWith('Saved 3 measurements to "model_measurements.geojson"');

        // Another session: the model is turned upright now, which it was not when they were saved
        const second = open({ how: FLAT(UPRIGHT) });
        await loaded(second.m);
        expect(second.view.tool.shapes.map(s => s.kind)).toEqual(['distance', 'area', 'point']);
        second.view.tool.shapes.forEach((shape, i) => {
            const expected = [CONTENT.slice(0, 2), CONTENT, CONTENT.slice(0, 1)][i];
            shape.points.forEach((p, j) => near(p, second.view.sceneOf(expected[j])));
        });
        // The label of the distance is the same
        const label = view => measureFormatters(() => 1, () => 'm', () => 'metric').length({ length: pathLength(view.tool.shapes[0].points) });
        expect(label(second.view)).toBe(label(first.view));
        expect(label(second.view)).toBe('30 m');
        expect(flash).toHaveBeenLastCalledWith('3 measurements loaded');
        expect(second.m.hasSavedMeasurements.value).toBe(true);
        expect(second.m.isDirty.value).toBe(false);
    });

    it('keeps the identity of a measurement when it is loaded and saved again', async () => {
        const first = open();
        await loaded(first.m);
        first.view.tool.draw('distance', CONTENT.slice(0, 2));
        await first.m.save();
        const { id, ref: number } = file().features[0].properties;

        const second = open();
        await loaded(second.m);
        second.view.tool.draw('point', CONTENT.slice(0, 1));
        await second.m.save();
        const features = file().features;
        expect(features.find(f => f.properties.measurementType === 'distance').properties).toMatchObject({ id, ref: number });
        expect(features).toHaveLength(2);
    });
});

describe('a model on the globe', () => {
    it('saves WGS84 positions of the model\'s own georeference, without the shift that rests it on the ground, and shows them in the next session whatever its shift is', async () => {
        const first = open({ how: GLOBE(40) });
        await loaded(first.m);
        first.view.tool.draw('distance', CONTENT.slice(0, 2));
        await first.m.save();

        const feature = file().features[0];
        expect(file().crs).toEqual({ type: 'name', properties: { name: 'EPSG:4326' } });
        expect(feature.properties).toMatchObject({ frame: 'wgs84', distance: 30, unit: 'm' });
        // The model's ground is at the height of its georeference: the first point is its origin, whatever the shift
        const none = open({ how: GLOBE(0) });
        none.view.tool.draw('distance', CONTENT.slice(0, 2));
        const unshifted = none.view.frame.toStored(none.view.tool.shapes[0].points[0]);
        feature.geometry.coordinates[0].forEach((v, i) => expect(v).toBeCloseTo(unshifted[i], i === 2 ? 3 : 8));

        const second = open({ how: GLOBE(7) });
        await loaded(second.m);
        second.view.tool.shapes[0].points.forEach((p, j) => near(p, second.view.sceneOf(CONTENT[j])));
    });
});

describe('a saved measurement in the other frame', () => {
    it('one saved in the local frame shows at the same place of the model when it is shown on the globe', async () => {
        const local = open({ how: FLAT(UPRIGHT) });
        await loaded(local.m);
        local.view.tool.draw('area', CONTENT);
        await local.m.save();
        expect(file().features[0].properties.frame).toBe('local');

        const globe = open({ how: GLOBE(25) });
        await loaded(globe.m);
        expect(globe.view.tool.shapes).toHaveLength(1);
        globe.view.tool.shapes[0].points.forEach((p, j) => {
            near(p, globe.view.sceneOf(CONTENT[j]));
            // Where the model is on the Earth, 6.37e6 m from its centre
            expect(Math.hypot(p.x, p.y, p.z)).toBeGreaterThan(6.3e6);
        });
        // Nothing left out, so a save is not refused
        expect(globe.m.isDirty.value).toBe(false);
        expect(dataset.writeObj).toHaveBeenCalledTimes(1);
        await globe.m.save();
        expect(dataset.writeObj).toHaveBeenCalledTimes(2);
    });

    it('one saved on the globe shows at the same place of the model when it is shown in its local frame', async () => {
        const globe = open({ how: GLOBE(25) });
        await loaded(globe.m);
        globe.view.tool.draw('distance', CONTENT.slice(0, 2));
        await globe.m.save();

        const local = open({ how: FLAT(UPRIGHT) });
        await loaded(local.m);
        expect(local.view.tool.shapes).toHaveLength(1);
        local.view.tool.shapes[0].points.forEach((p, j) => near(p, local.view.sceneOf(CONTENT[j])));
    });
});

describe('measurements the model has no way to place', () => {
    const globeFile = () => {
        const globe = open({ how: GLOBE(0) });
        globe.view.tool.draw('distance', CONTENT.slice(0, 2));
        return globe;
    };

    it('are not shown, the user is told, and a save is refused so that the file keeps them: nothing is written', async () => {
        const first = globeFile();
        await loaded(first.m);
        await first.m.save();
        const before = stored[PATH];
        dataset.writeObj.mockClear();
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        try {
            // A model with no place on the Earth: WGS84 positions are not its own
            const flat = open({ how: FLAT_NO_PLACE });
            await loaded(flat.m);
            expect(flat.view.tool.shapes).toEqual([]);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn.mock.calls[0][0]).toContain('1 saved measurement is in another coordinate system than this model and cannot be converted to it');

            flat.view.tool.draw('point', CONTENT.slice(0, 1));
            await flat.m.save();
            expect(dataset.writeObj).not.toHaveBeenCalled();
            expect(dataset.deleteObj).not.toHaveBeenCalled();
            expect(stored[PATH]).toBe(before);
            expect(warn).toHaveBeenCalledTimes(2);
            expect(warn.mock.calls[1][0]).toContain('Saving is turned off so that the file keeps them');
        } finally {
            warn.mockRestore();
        }
    });

    it('turn Save off with the reason, which is also off until the model is placed and the file read; Delete saved turns it on again', async () => {
        const first = globeFile();
        await loaded(first.m);
        await first.m.save();
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        try {
            const flat = open({ how: FLAT_NO_PLACE });
            // Not placed yet: the view does not show what the file holds
            expect(flat.m.saveRefusal.value).toBe('The saved measurements are still loading. Save again when they are shown.');
            await loaded(flat.m);
            expect(flat.m.saveRefusal.value).toBe('1 saved measurement is in another coordinate system than this model '
                + 'and cannot be converted to it, so they are not shown. Saving is turned off so that the file keeps them.');
            await flat.m.onDeleteDialogClose('confirm');
            expect(flat.m.saveRefusal.value).toBe('');
        } finally {
            warn.mockRestore();
        }
    });

    it('can still be deleted by a user who may delete', async () => {
        const first = globeFile();
        await loaded(first.m);
        await first.m.save();
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        try {
            const flat = open({ how: FLAT_NO_PLACE });
            await loaded(flat.m);
            await flat.m.onDeleteDialogClose('confirm');
            expect(stored[PATH]).toBeUndefined();
            expect(flat.m.hasSavedMeasurements.value).toBe(false);
        } finally {
            warn.mockRestore();
        }
    });
});

describe('the file of the entry', () => {
    it('with no measurement of this view shows nothing and offers no Delete saved', async () => {
        stored[PATH] = JSON.stringify({ type: 'FeatureCollection', features: [mapFeature('m1'), cloudFeature('c1')] });
        const { m, view } = open();
        await loaded(m);
        expect(view.tool.shapes).toEqual([]);
        expect(m.hasSavedMeasurements.value).toBe(false);
        expect(flash).not.toHaveBeenCalled();
    });

    it('Save changes only the view\'s measurements: those of the map and of the point-cloud viewer stay as they were', async () => {
        const others = [mapFeature('m1'), cloudFeature('c1')];
        stored[PATH] = JSON.stringify({ type: 'FeatureCollection', features: others, metadata: { views: { map: { groups: [{ id: 'g1' }] }, pointCloud: { pointCloudFile: 'cloud.laz' } } } });
        const { m, view } = open();
        await loaded(m);
        view.tool.draw('distance', CONTENT.slice(0, 2));
        await m.save();
        const saved = file();
        // The first save numbers every feature of the file, the other views' too: that is all that changes in them
        const withoutRef = f => ({ ...f, properties: Object.fromEntries(Object.entries(f.properties).filter(([key]) => key !== 'ref')) });
        const inFile = id => withoutRef(saved.features.find(f => f.properties.id === id));
        expect(inFile('m1')).toEqual(others[0]);
        expect(inFile('c1')).toEqual(others[1]);
        expect(saved.features).toHaveLength(3);
        expect(saved.metadata.views.map).toEqual({ groups: [{ id: 'g1' }] });
        expect(saved.metadata.views.model).toEqual({ modelFile: 'odm/model.obj' });
    });

    it('Clear then Save takes the view\'s measurements out of the file (the file goes with its last measurement)', async () => {
        const first = open();
        await loaded(first.m);
        first.view.tool.draw('distance', CONTENT.slice(0, 2));
        await first.m.save();
        expect(stored[PATH]).toBeDefined();

        const second = open();
        await loaded(second.m);
        expect(second.m.isDirty.value).toBe(false);
        second.view.tool.clear();
        expect(second.m.isDirty.value).toBe(true);
        expect(second.m.hasMeasurements.value).toBe(false);
        await second.m.save();
        expect(stored[PATH]).toBeUndefined();
        expect(second.m.hasSavedMeasurements.value).toBe(false);
        expect(second.m.isDirty.value).toBe(false);
        expect(flash).toHaveBeenLastCalledWith('Removed "model_measurements.geojson": no measurements left');
    });

    it('Clear then Save keeps the other views\' measurements, and the file', async () => {
        stored[PATH] = JSON.stringify({ type: 'FeatureCollection', features: [mapFeature('m1')] });
        const first = open();
        await loaded(first.m);
        first.view.tool.draw('point', CONTENT.slice(0, 1));
        await first.m.save();
        const second = open();
        await loaded(second.m);
        second.view.tool.clear();
        await second.m.save();
        expect(file().features.map(f => f.properties.id)).toEqual(['m1']);
        expect(flash).toHaveBeenLastCalledWith('Removed the 3D model measurements from "model_measurements.geojson" (the 2D map ones stay)');
    });

    it('Delete saved removes them from the file and the view', async () => {
        const first = open();
        await loaded(first.m);
        first.view.tool.draw('distance', CONTENT.slice(0, 2));
        await first.m.save();
        first.m.requestDelete();
        expect(first.m.deleteDialogOpen.value).toBe(true);
        await first.m.onDeleteDialogClose('cancel');
        expect(first.m.deleteDialogOpen.value).toBe(false);
        expect(stored[PATH]).toBeDefined();

        await first.m.onDeleteDialogClose('confirm');
        expect(stored[PATH]).toBeUndefined();
        expect(first.view.tool.shapes).toEqual([]);
        expect(first.m.hasSavedMeasurements.value).toBe(false);
        expect(first.m.isDirty.value).toBe(false);
    });

    it('a save with no measurement and nothing saved says so and writes nothing', async () => {
        const { m, error } = open();
        await loaded(m);
        await m.save();
        expect(error.value).toBe('No measurements to save');
        expect(dataset.writeObj).not.toHaveBeenCalled();
    });
});

describe('a file that cannot be read', () => {
    it('is told, and a save is refused (with a Reload that reads it again) so that it is not replaced', async () => {
        stored[PATH] = 'not json';
        const error = ref('');
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        // The storage says why it could not read the file, in the console
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const { m, view } = open({ error });
            await loaded(m);
            expect(error.value).toContain('Could not load measurements');
            view.tool.draw('point', CONTENT.slice(0, 1));
            await m.save();
            expect(dataset.writeObj).not.toHaveBeenCalled();
            expect(warn.mock.calls[0][0]).toContain('could not be loaded');
            expect(warn.mock.calls[0][1].action.label).toBe('Reload');

            // The file is fixed: Reload reads it, shows what it holds, and the drawn point is still unsaved
            stored[PATH] = JSON.stringify({ type: 'FeatureCollection', features: [] });
            await warn.mock.calls[0][1].action.run();
            expect(error.value).toBe('');
            expect(m.isDirty.value).toBe(true);
            expect(logged).toHaveBeenCalled();
        } finally {
            warn.mockRestore();
            logged.mockRestore();
        }
    });
});

describe('what the user may do, by level', () => {
    it('a user who may write saves, and a user who may only read does not (the viewer offers no Save either)', async () => {
        const editor = open({ level: 1 });
        await loaded(editor.m);
        editor.view.tool.draw('point', CONTENT.slice(0, 1));
        expect(editor.m.isDirty.value).toBe(true);
        await editor.m.save();
        expect(stored[PATH]).toBeDefined();

        const reader = open({ level: 0 });
        await loaded(reader.m);
        // The saved measurements are shown to a reader
        expect(reader.view.tool.shapes).toHaveLength(1);
        reader.view.tool.draw('point', CONTENT.slice(1, 2));
        // What a reader draws is not something to ask about before leaving: it cannot be saved
        expect(reader.m.isDirty.value).toBe(false);
        const before = stored[PATH];
        await reader.m.save();
        expect(reader.error.value).toBe('You do not have permission to save measurements in this dataset');
        expect(stored[PATH]).toBe(before);
    });

    it('is asked about before leaving only with measurements the file does not hold', async () => {
        const { m, view } = open({ level: 1 });
        await loaded(m);
        expect(m.isDirty.value).toBe(false);
        view.tool.draw('point', CONTENT.slice(0, 1));
        expect(m.isDirty.value).toBe(true);
        await m.save();
        expect(m.isDirty.value).toBe(false);
        view.tool.clear();
        expect(m.isDirty.value).toBe(true);
    });
});

describe('a save before the model is placed', () => {
    it('waits: the viewer shows less than the file may hold', async () => {
        const error = ref('');
        const permissions = ref(permissionsOfLevel(1));
        const m = inTestScope(() => useModelMeasurements({ entry: ref({ path: 'odm/model.obj' }), dataset: ref(dataset), canWrite: ref(can('entry.edit', permissions.value)), error }));
        const view = fakeView(GLOBE(0));
        let place = () => {};
        m.attach({ ...view.scene, whenPlaced: run => { place = run; return () => {}; } }, view.tool);
        view.tool.draw('point', CONTENT.slice(0, 1));
        await m.save();
        expect(error.value).toContain('still loading');
        expect(dataset.writeObj).not.toHaveBeenCalled();
        place();
        await vi.waitFor(() => expect(m.settled.value).toBe(true));
        await m.save();
        expect(stored[PATH]).toBeDefined();
    });
});

describe('Save and Delete saved at the same time', () => {
    // Holds the next call of a dataset method until it is let go: `reached` resolves when the call is made
    function hold(method) {
        const run = dataset[method].getMockImplementation();
        let release;
        const released = new Promise(resolve => { release = resolve; });
        let arrive;
        const reached = new Promise(resolve => { arrive = resolve; });
        dataset[method].mockImplementationOnce(async (...args) => {
            arrive();
            await released;
            return run(...args);
        });
        return { reached, release };
    }
    const savedShapes = () => (file() ? file().features.length : 0);

    it('a Delete saved confirmed while a save writes the file does not start: the file and the view keep what the save wrote', async () => {
        const { m, view } = open();
        await loaded(m);
        view.tool.draw('distance', CONTENT.slice(0, 2));
        await m.save();
        view.tool.draw('point', CONTENT.slice(0, 1));

        const write = hold('writeObj');
        const saving = m.save();
        await write.reached;
        expect(m.savingMeasurements.value).toBe(true);
        // The menu does not open the question now, and an answer given to one asked before does nothing
        m.requestDelete();
        expect(m.deleteDialogOpen.value).toBe(false);
        await m.onDeleteDialogClose('confirm');
        write.release();
        await saving;

        expect(savedShapes()).toBe(2);
        expect(view.tool.shapes).toHaveLength(2);
        expect(m.isDirty.value).toBe(false);
        expect(m.savingMeasurements.value).toBe(false);
        expect(dataset.deleteObj).not.toHaveBeenCalled();
    });

    it('a Save while Delete saved removes the file does not start: the file and the view are both empty', async () => {
        const { m, view } = open();
        await loaded(m);
        view.tool.draw('distance', CONTENT.slice(0, 2));
        await m.save();

        const removal = hold('deleteObj');
        const write = hold('writeObj');
        const deleting = m.onDeleteDialogClose('confirm');
        await removal.reached;
        expect(m.savingMeasurements.value).toBe(true);
        const saving = m.save();
        removal.release();
        await deleting;
        write.release();
        await saving;

        expect(stored[PATH]).toBeUndefined();
        expect(view.tool.shapes).toEqual([]);
        expect(m.hasSavedMeasurements.value).toBe(false);
        expect(m.isDirty.value).toBe(false);
        expect(m.savingMeasurements.value).toBe(false);
    });
});
