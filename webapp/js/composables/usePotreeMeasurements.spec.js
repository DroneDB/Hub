/**
 * The 3D viewer follows the same rules as the 2D map: Save makes the file match the viewer (also
 * with nothing left), Delete saved removes the viewer's measurements from the file and the viewer,
 * and the map's measurements in the same file are neither shown nor touched.
 */
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { ref, effectScope } from 'vue';
import { notify } from '@/libs/notify';
import { useTestScope } from '@/composables/testScope.fixtures';

// The composable's scope ends with each test: its timers never fire after the test environment is torn down
const inTestScope = useTestScope();

const flash = vi.fn();
vi.mock('@/composables/useMapAlerts', () => ({ flash: (...args) => flash(...args) }));
// The labels need Potree's sprites and a camera: what matters here is that a measure gets its label
const labels = vi.hoisted(() => ({ measureAt: null, itemLabelAt: null }));
// Some specs read the file with the real importer: the measures it makes are the ones that Potree's own class makes
const real = vi.hoisted(() => ({ import: false }));
vi.mock('@/libs/potree/measureLabels', () => ({
    measureAt: vi.fn((...args) => (labels.measureAt ? labels.measureAt(...args) : null)),
    itemLabelAt: vi.fn((...args) => (labels.itemLabelAt ? labels.itemLabelAt(...args) : null)),
    // An annotation of these specs has its element as `el`
    annotationElement: annotation => annotation?.el ?? null,
    updateItemLabel: vi.fn(),
    removeItemLabel: vi.fn(),
    updateAnnotationLabel: vi.fn(),
    updateAnnotationTooltip: vi.fn(),
    hideTooltips: vi.fn()
}));
// A phone (below sm) or a larger window: a larger one unless a spec says otherwise
const layout = vi.hoisted(() => ({ phone: null }));
vi.mock('@/composables/useStackedLayout', async () => {
    const { ref } = await import('vue');
    layout.phone = ref(false);
    return { useStackedLayout: () => layout.phone };
});
// The viewer's measures are plain objects here: the converter writes and reads them as features
vi.mock('@/libs/map/potreeMeasurementConverter', async importOriginal => {
    const original = await importOriginal();
    return {
        // The property bag helpers are the real ones: a measure made in the viewer gets its id and ref
        ...original,
        exportMeasurements: viewer => ({
            type: 'FeatureCollection',
            metadata: {},
            features: viewer.scene.measurements.map(m => ({ type: 'Feature', geometry: null,
                properties: { name: m.name, measurementType: 'distance', localCoordinates: [[0, 0, 0]], ...(m.ddbProperties ? { id: m.ddbProperties.id, ref: m.ddbProperties.ref } : {}) } }))
        }),
        // A feature marked `unplaced` stands for one in a CRS that cannot be converted to the cloud's: it is left out
        importMeasurements: (geojson, viewer, coordinateSystem) => {
            if (real.import) return original.importMeasurements(geojson, viewer, coordinateSystem);
            const placed = geojson.features.filter(f => !f.properties.unplaced);
            const imported = placed.map(f => {
                const measure = { name: f.properties.name, points: [{ position: { x: 0, y: 0, z: 0 } }] };
                viewer.scene.addMeasurement(measure);
                return measure;
            });
            return { imported, unplaced: geojson.features.filter(f => f.properties.unplaced).map(f => f.properties.id) };
        }
    };
});

// The organization's schema comes from the Registry: the default one here
vi.mock('@/libs/reports/reportSettings', async importOriginal => {
    const actual = await importOriginal();
    return { ...actual, datasetReportSettings: async () => ({ templates: [actual.DEFAULT_TEMPLATE], schema: actual.DEFAULT_SCHEMA }) };
});

const { usePotreeMeasurements } = await import('./usePotreeMeasurements');
const { updateItemLabel, removeItemLabel, updateAnnotationLabel, hideTooltips } = await import('@/libs/potree/measureLabels');
const { default: AnnotationPropertiesDialog } = await import('@/features/viewers/pointcloud/AnnotationPropertiesDialog.vue');

// Minimal stand-ins for the THREE / Potree globals the viewer loads: a restored measure is a new
// Potree.Measure, with Potree's defaults (maxMarkers has no limit)
class Color {
    constructor(hex = '#000000') { this.hex = String(hex).replace('#', ''); }
    getHexString() { return this.hex; }
    clone() { return new Color('#' + this.hex); }
}
class Vector3 { constructor(x, y, z) { Object.assign(this, { x, y, z }); } }
class Measure {
    constructor() {
        Object.assign(this, { restored: true, points: [], spheres: [], edges: [], children: [], maxMarkers: Number.MAX_SAFE_INTEGER });
        this.update = vi.fn();
    }
    addMarker({ position }) { this.points.push({ position }); this.spheres.push({ material: {} }); this.edges.push({ material: { linewidth: 2 } }); }
    traverse(fn) { fn(this); this.children.forEach(fn); }
}
beforeAll(() => {
    globalThis.THREE = { Color, Vector3 };
    globalThis.Potree = { Measure };
});
afterAll(() => {
    delete globalThis.THREE;
    delete globalThis.Potree;
});

const PATH = 'a/cloud_measurements.geojson';
const mapFeature = name => ({ type: 'Feature', geometry: null, properties: { name, measurementType: 'length' } });
const viewerFeature = name => ({ type: 'Feature', geometry: null, properties: { name, measurementType: 'distance', localCoordinates: [[0, 0, 0]] } });

let stored;
let dataset;
let viewer;

// Listeners go through the session, as in the viewer; the scene fires Potree's events. An element (an annotation's)
// hears its own events
const listeners = new Map();
const session = {
    track: (target, type, fn) => {
        listeners.set(`${target === viewer?.scene ? 'scene' : 'other'}:${type}`, fn);
        if (target instanceof HTMLElement) target.addEventListener(type, fn);
    },
    untrack: (target, type, fn) => { if (target instanceof HTMLElement) target.removeEventListener(type, fn); }
};
const fire = (type, event) => (listeners.get(`scene:${type}`) || (() => {}))(event);

function fakeViewer() {
    const scene = {
        measurements: [],
        annotations: { children: [], traverse(fn) { fn(this); this.children.forEach(fn); }, removeAllChildren() { this.children = []; }, remove(a) { this.children = this.children.filter(x => x !== a); } },
        addMeasurement(m) { this.measurements.push(m); fire('measurement_added', { measurement: m }); },
        // Potree only tells about a measure it had
        removeMeasurement(m) {
            if (!this.measurements.includes(m)) return;
            this.measurements = this.measurements.filter(x => x !== m);
            fire('measurement_removed', { measurement: m });
        }
    };
    const LengthUnits = { METER: { code: 'm', unitspermeter: 1 } };
    return { scene, renderer: { domElement: document.createElement('canvas') }, renderArea: document.createElement('div'), lengthUnit: LengthUnits.METER, lengthUnitDisplay: LengthUnits.METER };
}
const removeAll = () => [...viewer.scene.measurements].forEach(x => viewer.scene.removeMeasurement(x));

let dialogs;
function start(error = ref('')) {
    dialogs = { open: vi.fn(() => ({ close: vi.fn() })) };
    const m = inTestScope(() => usePotreeMeasurements({
        entry: ref({ path: 'a/cloud.laz' }), dataset: ref(dataset), canWrite: ref(true), error, dialogs
    }));
    viewer = fakeViewer();
    m.attach(viewer, session, {});
    return m;
}
/**
 * A double click as the document's capture hears it, on the view's canvas unless `target` says where; `handled`: an
 * earlier listener (the drawing gestures) already took it
 */
function doubleClick({ target = viewer.renderer.domElement, handled = false } = {}) {
    const event = new MouseEvent('dblclick', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'target', { value: target });
    if (handled) event.preventDefault();
    vi.spyOn(event, 'stopPropagation');
    listeners.get('other:dblclick')(event);
    return event;
}
const inFile = () => (PATH in stored ? JSON.parse(stored[PATH]).features.map(f => f.properties.name) : null);

beforeEach(() => {
    flash.mockClear();
    updateItemLabel.mockClear();
    updateAnnotationLabel.mockClear();
    labels.measureAt = null;
    labels.itemLabelAt = null;
    if (layout.phone) layout.phone.value = false;
    real.import = false;
    stored = { [PATH]: JSON.stringify({ type: 'FeatureCollection', features: [mapFeature('m1'), viewerFeature('v1')] }) };
    dataset = {
        // Read/Write/Delete: the user may remove the file when nothing is left in it
        info: vi.fn(async () => [{ properties: { permissions: { canRead: true, canWrite: true, canDelete: true } } }]),
        getFileContents: vi.fn(async path => {
            if (!(path in stored)) throw Object.assign(new Error('Not found'), { status: 404 });
            return stored[path];
        }),
        writeObj: vi.fn(async (path, blob) => { stored[path] = await blob.text(); }),
        deleteObj: vi.fn(async path => { delete stored[path]; })
    };
});

describe('saved measurements the viewer cannot place in the cloud\'s coordinate system', () => {
    const unplaced = name => ({ ...viewerFeature(name), properties: { ...viewerFeature(name).properties, unplaced: true } });

    it('are not shown, the user is told, and a save is refused so that the file keeps them as they are', async () => {
        stored[PATH] = JSON.stringify({ type: 'FeatureCollection', features: [mapFeature('m1'), viewerFeature('v1'), unplaced('old')] });
        const before = stored[PATH];
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        try {
            const m = start();
            await m.load();
            expect(viewer.scene.measurements.map(x => x.name)).toEqual(['v1']);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn.mock.calls[0][0]).toContain('1 saved measurement cannot be placed in this point cloud');
            expect(flash).toHaveBeenLastCalledWith('1 measurement loaded');
            await m.save();
            expect(dataset.writeObj).not.toHaveBeenCalled();
            expect(stored[PATH]).toBe(before);
            expect(warn).toHaveBeenCalledTimes(2);
            expect(warn.mock.calls[1][0]).toContain('Saving is turned off so that the file keeps it');
        } finally {
            warn.mockRestore();
        }
    });

    it('turn Save off with the reason, from the read on; Delete saved removes them and turns Save on again', async () => {
        stored[PATH] = JSON.stringify({ type: 'FeatureCollection', features: [mapFeature('m1'), viewerFeature('v1'), unplaced('old')] });
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        try {
            const m = start();
            expect(m.saveRefusal.value).toBe('');
            const loading = m.load();
            // The read is in flight: the view does not show what the file holds yet
            expect(m.saveRefusal.value).toBe('The saved measurements are still loading. Save again when they are shown.');
            await loading;
            expect(m.saveRefusal.value).toBe('1 saved measurement cannot be placed in this point cloud: '
                + 'the coordinate system cannot be converted, or the data is damaged. Saving is turned off so that the file keeps it.');
            // Delete saved has its own rule: it is how they go
            expect(m.hasSavedMeasurements.value).toBe(true);
            await m.onDeleteDialogClose('confirm');
            expect(m.saveRefusal.value).toBe('');
        } finally {
            warn.mockRestore();
        }
    });

    it('can be deleted alone, from the notice: the rest stays in the file and in the viewer, what is not saved too, and Save is on again', async () => {
        stored[PATH] = JSON.stringify({ type: 'FeatureCollection', features: [mapFeature('m1'), viewerFeature('v1'), unplaced('old')] });
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        try {
            const m = start();
            await m.load();
            viewer.scene.addMeasurement({ name: 'v2' });
            expect(m.unplacedCount.value).toBe(1);
            warn.mock.calls[0][1].action.run();
            expect(m.deleteUnplacedDialogOpen.value).toBe(true);
            await m.onDeleteUnplacedDialogClose('cancel');
            expect(inFile()).toEqual(['m1', 'v1', 'old']);

            await m.onDeleteUnplacedDialogClose('confirm');
            expect(inFile()).toEqual(['m1', 'v1']);
            expect(viewer.scene.measurements.map(x => x.name)).toEqual(['v1', 'v2']);
            expect(m.unplacedCount.value).toBe(0);
            expect(m.saveRefusal.value).toBe('');
            expect(m.hasSavedMeasurements.value).toBe(true);
            await m.save();
            expect(inFile().sort()).toEqual(['m1', 'v1', 'v2']);
        } finally {
            warn.mockRestore();
        }
    });

    it('a file the viewer can place in full is saved as before', async () => {
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        try {
            const m = start();
            await m.load();
            expect(m.saveRefusal.value).toBe('');
            await m.save();
            expect(warn).not.toHaveBeenCalled();
            expect(dataset.writeObj).toHaveBeenCalledTimes(1);
        } finally {
            warn.mockRestore();
        }
    });
});

describe('usePotreeMeasurements', () => {
    it('loads only its own measurements', async () => {
        const m = start();
        await m.load();
        expect(viewer.scene.measurements.map(x => x.name)).toEqual(['v1']);
        expect(m.hasSavedMeasurements.value).toBe(true);
    });

    it('a refused save says "Failed to save measurements:" once, then the reason of the server', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const error = ref('');
        const m = start(error);
        await m.load();
        viewer.scene.addMeasurement({ name: 'v2' });
        dataset.writeObj.mockRejectedValueOnce(new Error('Your permission level (Read Only) does not allow this'));
        await m.save();
        expect(error.value).toBe('Failed to save measurements: Your permission level (Read Only) does not allow this');
    });

    it('a refused Delete saved says "Failed to delete measurements:" once, then the reason of the server', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const error = ref('');
        const m = start(error);
        await m.load();
        dataset.writeObj.mockRejectedValueOnce(new Error('Your permission level (Read Only) does not allow this'));
        await m.onDeleteDialogClose('confirm');
        expect(error.value).toBe('Failed to delete measurements: Your permission level (Read Only) does not allow this');
    });

    it('a save with every measurement deleted removes them from the file and keeps the map\'s', async () => {
        const m = start();
        await m.load();
        removeAll();
        expect(m.hasMeasurements.value).toBe(false);
        await m.save();
        expect(inFile()).toEqual(['m1']);
        expect(m.hasSavedMeasurements.value).toBe(false);
        expect(flash).toHaveBeenLastCalledWith('Removed the 3D viewer measurements from "cloud_measurements.geojson" (the 2D map ones stay)');
    });

    it('a save with nothing left removes the file when it held only the viewer\'s', async () => {
        stored[PATH] = JSON.stringify({ type: 'FeatureCollection', features: [viewerFeature('v1')] });
        const m = start();
        await m.load();
        removeAll();
        expect(m.hasMeasurements.value).toBe(false);
        await m.save();
        expect(inFile()).toBeNull();
    });

    it('a save with nothing left leaves the file with no measurements for a user who may not delete, and sends no delete', async () => {
        dataset.info = vi.fn(async () => [{ properties: { permissions: { canRead: true, canWrite: true, canDelete: false } } }]);
        stored[PATH] = JSON.stringify({ type: 'FeatureCollection', features: [viewerFeature('v1')] });
        const m = start();
        await m.load();
        removeAll();
        await m.save();
        expect(dataset.deleteObj).not.toHaveBeenCalled();
        expect(JSON.parse(stored[PATH]).features).toEqual([]);
    });

    it('Delete saved takes the measurements out of the file and the viewer', async () => {
        const m = start();
        await m.load();
        await m.onDeleteDialogClose('confirm');
        expect(inFile()).toEqual(['m1']);
        expect(viewer.scene.measurements).toEqual([]);
        expect(m.hasMeasurements.value).toBe(false);
        expect(m.hasSavedMeasurements.value).toBe(false);
    });

    it('a save writes its measurements next to the map\'s', async () => {
        const m = start();
        await m.load();
        viewer.scene.addMeasurement({ name: 'v2' });
        await m.save();
        expect(inFile()).toEqual(['v1', 'v2', 'm1']);
        expect(flash).toHaveBeenLastCalledWith('Saved 2 measurements to "cloud_measurements.geojson"');
    });

    describe('Save and Delete saved at the same time', () => {
        // Holds the next write of the file until it is let go: `reached` resolves when it is made
        function holdWrite() {
            const run = dataset.writeObj.getMockImplementation();
            let release;
            const released = new Promise(resolve => { release = resolve; });
            let arrive;
            const reached = new Promise(resolve => { arrive = resolve; });
            dataset.writeObj.mockImplementationOnce(async (...args) => {
                arrive();
                await released;
                return run(...args);
            });
            return { reached, release };
        }

        it('a Delete saved confirmed while a save writes the file does not start: the file and the viewer keep what the save wrote', async () => {
            const m = start();
            await m.load();
            viewer.scene.addMeasurement({ name: 'v2' });
            const write = holdWrite();
            const saving = m.save();
            await write.reached;
            expect(m.savingMeasurements.value).toBe(true);
            // The menu does not ask now, and an answer given to a question asked before does nothing
            m.requestDelete();
            expect(m.deleteDialogOpen.value).toBe(false);
            await m.onDeleteDialogClose('confirm');
            write.release();
            await saving;
            expect(inFile()).toEqual(['v1', 'v2', 'm1']);
            expect(viewer.scene.measurements.map(x => x.name)).toEqual(['v1', 'v2']);
            expect(m.savingMeasurements.value).toBe(false);
        });

        it('a Save while Delete saved writes the file does not start: the viewer\'s measurements are out of both', async () => {
            const m = start();
            await m.load();
            const removal = holdWrite();
            const write = holdWrite();
            const deleting = m.onDeleteDialogClose('confirm');
            await removal.reached;
            expect(m.savingMeasurements.value).toBe(true);
            const saving = m.save();
            removal.release();
            await deleting;
            write.release();
            await saving;
            expect(inFile()).toEqual(['m1']);
            expect(viewer.scene.measurements).toEqual([]);
            expect(m.hasSavedMeasurements.value).toBe(false);
            expect(m.savingMeasurements.value).toBe(false);
        });
    });

    describe('after a read of the file that failed', () => {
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

        it('turns Save off and says so at once, with a Reload that reads the file again; a save asked all the same writes nothing', async () => {
            const error = ref('');
            const m = start(error);
            await m.load();
            expect(error.value).toMatch(/Could not load measurements/);
            // Save is off with the reason, and the notice of the failed read is where the file is read again
            expect(m.saveRefusal.value).toBe('The saved measurements could not be loaded, so saving now would replace them. Reload them first.');
            expect(refused).toHaveBeenCalledTimes(1);
            expect(refused.mock.calls[0][1]).toMatchObject({ summary: 'Measurements not loaded', action: { label: 'Reload' } });
            viewer.scene.addMeasurement({ name: 'v2' });

            // A save asked all the same (the leave question's Save)
            await m.save();

            expect(dataset.writeObj).not.toHaveBeenCalled();
            expect(inFile()).toEqual(['m1', 'v1']);
            expect(refused).toHaveBeenCalledTimes(2);
            expect(refused.mock.calls[1][1]).toMatchObject({ summary: 'Not saved', action: { label: 'Reload' } });
        });

        it('keeps the measurements of the file with the new ones after Reload, and saves both', async () => {
            const error = ref('');
            const m = start(error);
            await m.load();
            viewer.scene.addMeasurement({ name: 'v2' });

            await refused.mock.calls[0][1].action.run();
            expect(error.value).toBe('');
            expect(m.saveRefusal.value).toBe('');
            await m.save();

            expect(inFile().sort()).toEqual(['m1', 'v1', 'v2']);
            expect(refused).toHaveBeenCalledTimes(1);
        });

        it('reads the file again once when two notices are clicked, and not at all after the viewer is gone', async () => {
            const m = start();
            await m.load();
            await m.save();
            expect(refused).toHaveBeenCalledTimes(2);
            const [first, second] = refused.mock.calls.map(call => call[1].action.run);

            first();
            second();
            await vi.waitFor(() => expect(viewer.scene.measurements.map(x => x.name)).toEqual(['v1']));
            first();
            await Promise.resolve();

            expect(dataset.getFileContents).toHaveBeenCalledTimes(2);
            expect(viewer.scene.measurements).toHaveLength(1);
        });

        it('does nothing when the notice is clicked after the viewer was left', async () => {
            const scope = effectScope();
            let m;
            scope.run(() => { m = start(); });
            await m.load();
            await m.save();
            scope.stop();

            refused.mock.calls[0][1].action.run();
            await Promise.resolve();

            expect(dataset.getFileContents).toHaveBeenCalledTimes(1);
        });

        it('lets Delete saved through: the user chose to remove them', async () => {
            const m = start();
            await m.load();

            await m.onDeleteDialogClose('confirm');

            expect(inFile()).toEqual(['m1']);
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
        const loading = m.load();
        await vi.waitFor(() => expect(release).toBeTypeOf('function'));
        viewer.scene.addMeasurement({ name: 'v2' });

        await m.save();
        expect(dataset.writeObj).not.toHaveBeenCalled();
        expect(refused.mock.calls[0][1].action).toBeUndefined();

        release();
        await loading;
        await m.save();
        expect(inFile().sort()).toEqual(['m1', 'v1', 'v2']);
        vi.restoreAllMocks();
    });

    describe('a viewer that is left while the file is read', () => {
        it('gets nothing: no measure imported into it, no toast, no label, no flash', async () => {
            real.import = true;
            stored[PATH] = JSON.stringify({ type: 'FeatureCollection', features: [
                { type: 'Feature', geometry: null, properties: { name: 'Pole', measurementType: 'point', localCoordinates: [[3, 4, 5]] } }
            ] });
            const warn = vi.spyOn(notify, 'warn');
            const scope = effectScope();
            let m;
            scope.run(() => { m = start(); });
            let release;
            const gate = new Promise(resolve => { release = resolve; });
            const read = dataset.getFileContents.getMockImplementation();
            dataset.getFileContents.mockImplementation(async path => { await gate; return read(path); });
            const loading = m.load();
            scope.stop();
            release();
            await loading;

            expect(viewer.scene.measurements).toEqual([]);
            expect(m.hasSavedMeasurements.value).toBe(false);
            expect(flash).not.toHaveBeenCalled();
            expect(warn).not.toHaveBeenCalled();
            expect(updateItemLabel).not.toHaveBeenCalled();
            vi.restoreAllMocks();
        });

        it('shows no failure to read either', async () => {
            const error = ref('');
            const scope = effectScope();
            let m;
            scope.run(() => { m = start(error); });
            let fail;
            dataset.getFileContents.mockImplementation(() => new Promise((_, reject) => { fail = reject; }));
            vi.spyOn(console, 'error').mockImplementation(() => {});
            const loading = m.load();
            await vi.waitFor(() => expect(fail).toBeTypeOf('function'));
            scope.stop();
            fail(new Error('boom'));
            await loading;

            expect(error.value).toBe('');
            vi.restoreAllMocks();
        });
    });

    describe('undo and redo', () => {
        const pointsOf = (...xs) => xs.map(x => ({ position: { x, y: 0, z: 0 } }));
        // Potree adds the measure when the drawing starts, with one marker; the user clicks the others afterwards
        const startDrawing = name => {
            const measure = Object.assign(new Measure(), { name, restored: false, points: pointsOf(0), spheres: [{}], maxMarkers: 2 });
            viewer.scene.addMeasurement(measure);
            return measure;
        };
        const finishDrawing = (measure, ...xs) => { measure.points = pointsOf(0, ...xs); viewer.inputHandler = {}; };
        const keydown = (key, init = {}) => {
            const event = new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true, ...init });
            listeners.get('other:keydown')(event);
            return event;
        };

        it('undoes an addition by removing the measure with the points it has by then, and redoes it', () => {
            const m = start();
            const measure = startDrawing('d1');
            finishDrawing(measure, 5);
            expect(m.canUndo.value).toBe(true);

            m.undo();
            expect(viewer.scene.measurements).toEqual([]);
            expect(m.canRedo.value).toBe(true);

            m.redo();
            expect(viewer.scene.measurements).toHaveLength(1);
            expect(viewer.scene.measurements[0].points.map(p => p.position.x)).toEqual([0, 5]);
            expect(viewer.scene.measurements[0].restored).toBe(true);
            expect(m.measurementCount.value).toBe(1);
        });

        it('undoes a deletion by adding the measure back, and redoes it by removing the copy', () => {
            const m = start();
            const measure = startDrawing('d1');
            finishDrawing(measure, 5);
            viewer.scene.removeMeasurement(measure);
            expect(viewer.scene.measurements).toEqual([]);

            m.undo();
            expect(viewer.scene.measurements.map(x => x.name)).toEqual(['d1']);
            expect(viewer.scene.measurements[0].points.map(p => p.position.x)).toEqual([0, 5]);

            m.redo();
            expect(viewer.scene.measurements).toEqual([]);
        });

        it('undoes an addition after a deletion and its undo (the measure is a copy by then)', () => {
            const m = start();
            const measure = startDrawing('d1');
            finishDrawing(measure, 5);
            viewer.scene.removeMeasurement(measure);
            m.undo();
            m.undo();
            expect(viewer.scene.measurements).toEqual([]);
            m.redo();
            m.redo();
            expect(viewer.scene.measurements).toEqual([]);
            expect(m.canRedo.value).toBe(false);
        });

        it('does nothing while a measure is still being drawn', () => {
            const m = start();
            const done = startDrawing('done');
            finishDrawing(done, 5);
            const drawing = startDrawing('drawing');
            viewer.inputHandler = { drag: { object: drawing.spheres[0] } };

            m.undo();
            expect(viewer.scene.measurements).toHaveLength(2);
            expect(m.canUndo.value).toBe(true);

            drawing.points = pointsOf(0, 3);
            m.undo();
            expect(viewer.scene.measurements.map(x => x.name)).toEqual(['done']);
        });

        it('puts a removal made by Potree itself in the history', () => {
            const m = start();
            const measure = startDrawing('d1');
            finishDrawing(measure, 5);
            m.undo();
            m.redo();
            const copy = viewer.scene.measurements[0];
            // Potree's own remove button calls scene.removeMeasurement directly
            viewer.scene.removeMeasurement(copy);
            expect(viewer.scene.measurements).toEqual([]);
            m.undo();
            expect(viewer.scene.measurements).toHaveLength(1);
        });

        it('keeps a drawing Potree takes back, and the loaded and cleared measures, out of the history', async () => {
            const m = start();
            const cancelled = startDrawing('cancelled');
            viewer.scene.removeMeasurement(cancelled);
            m.undo();
            expect(viewer.scene.measurements).toEqual([]);

            const loaded = start();
            await loaded.load();
            expect(loaded.canUndo.value).toBe(false);
            await loaded.onDeleteDialogClose('confirm');
            expect(loaded.canUndo.value).toBe(false);
            expect(loaded.canRedo.value).toBe(false);
        });

        it('a drawing the user cancelled is removed, and Ctrl+Z does not bring it back', () => {
            const m = start();
            const real = startDrawing('real');
            finishDrawing(real, 5);
            const cancelled = startDrawing('cancelled');
            finishDrawing(cancelled, 7);
            m.discardMeasure(cancelled);
            expect(viewer.scene.measurements).toEqual([real]);
            expect(m.measurementCount.value).toBe(1);
            flash.mockClear();
            // The entry of the cancelled drawing is skipped: the undo takes the one before it
            m.undo();
            expect(viewer.scene.measurements).toEqual([]);
            expect(flash).toHaveBeenCalledWith('Measurement removed');
            expect(flash).not.toHaveBeenCalledWith('Measurement restored');
            // A measure that is not in the scene is left alone
            expect(() => m.discardMeasure(cancelled)).not.toThrow();
        });

        it('a new action drops what was undone', () => {
            const m = start();
            const first = startDrawing('first');
            finishDrawing(first, 1);
            m.undo();
            const second = startDrawing('second');
            finishDrawing(second, 2);
            expect(m.canRedo.value).toBe(false);
        });

        it('Ctrl+Z undoes and Ctrl+Y redoes, not while typing', () => {
            const m = start();
            const measure = startDrawing('d1');
            finishDrawing(measure, 5);

            const event = keydown('z');
            expect(event.defaultPrevented).toBe(true);
            expect(viewer.scene.measurements).toEqual([]);

            // Typing in a field keeps the browser's own undo
            const input = document.createElement('input');
            const typing = { ctrlKey: true, key: 'y', target: input, preventDefault: vi.fn() };
            listeners.get('other:keydown')(typing);
            expect(typing.preventDefault).not.toHaveBeenCalled();
            expect(viewer.scene.measurements).toEqual([]);

            keydown('y');
            expect(viewer.scene.measurements).toHaveLength(1);
            expect(m.canUndo.value).toBe(true);
        });

        // The properties dialog opens on a double click on the measure (measureAt finds it)
        const editWith = (measure, properties) => {
            labels.measureAt = () => measure;
            doubleClick();
            const { onSave, onClose } = dialogs.open.mock.calls.at(-1)[1];
            onSave(properties);
            // The dialog closes itself once it has saved
            onClose();
        };
        const style = { name: 'Fence', description: 'North side', stroke: '#00ff00', 'stroke-width': 4, 'stroke-opacity': 0.5, fill: '#0000ff', 'fill-opacity': 0.6 };
        const expectStyled = measure => {
            expect(measure.name).toBe('Fence');
            expect(measure.description).toBe('North side');
            expect(measure.color.getHexString()).toBe('00ff00');
            expect(measure.strokeWidth).toBe(4);
            expect(measure.strokeOpacity).toBe(0.5);
            expect(measure.fillColor.getHexString()).toBe('0000ff');
            expect(measure.fillOpacity).toBe(0.6);
        };

        it('keeps the description and the look of an edited measure through Ctrl+Z and Ctrl+Y', () => {
            start();
            const measure = startDrawing('d1');
            finishDrawing(measure, 5);
            editWith(measure, style);
            expectStyled(measure);

            keydown('z');
            expect(viewer.scene.measurements).toEqual([]);
            keydown('y');
            const copy = viewer.scene.measurements[0];
            expect(copy.restored).toBe(true);
            expectStyled(copy);
            // As a loaded measure: the viewer's units, its geometry, its look on every part and its label
            expect(copy.lengthUnit).toBe(viewer.lengthUnit);
            expect(copy.lengthUnitDisplay).toBe(viewer.lengthUnitDisplay);
            expect(copy.update).toHaveBeenCalled();
            expect(copy.edges[0].material.linewidth).toBe(4);
            expect(copy.spheres[0].material.color.getHexString()).toBe('00ff00');
            expect(updateItemLabel).toHaveBeenCalledWith(copy, expect.anything());
        });

        it('keeps the description and the look of a deleted measure brought back by undo', () => {
            const m = start();
            const measure = startDrawing('d1');
            finishDrawing(measure, 5);
            editWith(measure, style);
            viewer.scene.removeMeasurement(measure);
            m.undo();
            expectStyled(viewer.scene.measurements[0]);
        });

        it('a point measure deleted, brought back and deleted again can be undone again (its maxMarkers is kept)', () => {
            const m = start();
            const point = { name: 'p1', points: pointsOf(7), spheres: [{}], maxMarkers: 1 };
            viewer.scene.addMeasurement(point);
            viewer.scene.removeMeasurement(point);
            m.undo();
            const copy = viewer.scene.measurements[0];
            expect(copy.maxMarkers).toBe(1);

            viewer.scene.removeMeasurement(copy);
            expect(viewer.scene.measurements).toEqual([]);
            m.undo();
            expect(viewer.scene.measurements.map(x => x.points.map(p => p.position.x))).toEqual([[7]]);
        });

        it('a point that came from the saved file, once deleted, can be undone: it is a finished measure, not a drawing Potree takes back', async () => {
            real.import = true;
            stored[PATH] = JSON.stringify({ type: 'FeatureCollection', features: [
                { type: 'Feature', geometry: null, properties: { name: 'Pole', measurementType: 'point', localCoordinates: [[3, 4, 5]] } },
                { type: 'Feature', geometry: null, properties: { name: 'Fence', measurementType: 'height', localCoordinates: [[0, 0, 0], [0, 0, 9]] } }
            ] });
            const m = start();
            await m.load();
            const [pole, fence] = viewer.scene.measurements;
            expect([pole.name, pole.maxMarkers, fence.maxMarkers]).toEqual(['Pole', 1, 2]);
            expect(m.canUndo.value).toBe(false);

            viewer.scene.removeMeasurement(pole);
            viewer.scene.removeMeasurement(fence);
            expect(m.canUndo.value).toBe(true);
            m.undo();
            m.undo();

            expect(viewer.scene.measurements.map(x => x.name).sort()).toEqual(['Fence', 'Pole']);
        });

        it('a distance and an area that came from the file keep no limit of markers', async () => {
            real.import = true;
            stored[PATH] = JSON.stringify({ type: 'FeatureCollection', features: [
                { type: 'Feature', geometry: null, properties: { name: 'Run', measurementType: 'distance', localCoordinates: [[0, 0, 0], [1, 0, 0]] } }
            ] });
            const m = start();
            await m.load();
            expect(viewer.scene.measurements[0].maxMarkers).toBe(Number.MAX_SAFE_INTEGER);
        });

        describe('Ctrl+Shift+Z and the dialogs', () => {
            const drawn = () => {
                const measure = startDrawing('d1');
                finishDrawing(measure, 5);
                return measure;
            };

            it('Ctrl+Shift+Z, and Cmd+Shift+Z, redo what Ctrl+Z undid, and do not undo again', () => {
                const m = start();
                drawn();
                keydown('z');
                expect(viewer.scene.measurements).toHaveLength(0);

                const event = keydown('Z', { shiftKey: true });
                expect(event.defaultPrevented).toBe(true);
                expect(viewer.scene.measurements).toHaveLength(1);
                expect(m.canUndo.value).toBe(true);

                keydown('z');
                expect(viewer.scene.measurements).toHaveLength(0);
                keydown('z', { ctrlKey: false, metaKey: true, shiftKey: true });
                expect(viewer.scene.measurements).toHaveLength(1);
            });

            it('Ctrl+Z and Ctrl+Y do nothing while the properties dialog of a measure is open', () => {
                const m = start();
                const measure = drawn();
                labels.measureAt = () => measure;
                doubleClick();
                expect(dialogs.open).toHaveBeenCalledTimes(1);

                keydown('z');
                expect(viewer.scene.measurements).toHaveLength(1);
                expect(m.canUndo.value).toBe(true);
                // Closed, the keys are the viewer's again
                dialogs.open.mock.calls[0][1].onClose();
                keydown('z');
                expect(viewer.scene.measurements).toHaveLength(0);
            });

            it('Ctrl+Z does nothing while the Delete saved question is open, nor when the key comes from inside a dialog', () => {
                const m = start();
                drawn();
                m.requestDelete();
                keydown('z');
                expect(viewer.scene.measurements).toHaveLength(1);
                m.deleteDialogOpen.value = false;

                const dialog = document.createElement('div');
                dialog.setAttribute('role', 'dialog');
                dialog.setAttribute('aria-modal', 'true');
                const button = dialog.appendChild(document.createElement('button'));
                document.body.appendChild(dialog);
                const event = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true });
                Object.defineProperty(event, 'target', { value: button });
                listeners.get('other:keydown')(event);
                expect(viewer.scene.measurements).toHaveLength(1);
                dialog.remove();
            });
        });

        it('a measure that leaves the scene loses its label and tooltip, whichever way it goes', () => {
            start();
            const measure = startDrawing('d1');
            finishDrawing(measure, 5);
            removeItemLabel.mockClear();

            viewer.scene.removeMeasurement(measure);

            expect(removeItemLabel).toHaveBeenCalledTimes(1);
            expect(removeItemLabel.mock.calls[0][0]).toBe(measure);
        });

        it('a double click while a measure is drawn ends it: no properties dialog', () => {
            start();
            const drawing = startDrawing('drawing');
            viewer.inputHandler = { drag: { object: drawing.spheres[0] } };
            labels.measureAt = () => drawing;
            doubleClick();
            expect(dialogs.open).not.toHaveBeenCalled();

            finishDrawing(drawing, 3);
            doubleClick();
            expect(dialogs.open).toHaveBeenCalledTimes(1);
        });

        it('a double click on a measure opens its properties and goes no further: Potree does not fly the camera there', () => {
            const track = vi.spyOn(session, 'track');
            start();
            // Heard in the document's capture, before Potree's input handler on the canvas
            expect(track).toHaveBeenCalledWith(document, 'dblclick', expect.any(Function), true);
            track.mockRestore();
            const measure = startDrawing('d1');
            finishDrawing(measure, 5);
            labels.measureAt = () => measure;

            hideTooltips.mockClear();
            const event = doubleClick();
            expect(dialogs.open).toHaveBeenCalledTimes(1);
            // The card's tooltip under the pointer does not stay over the dialog
            expect(hideTooltips).toHaveBeenCalledWith(viewer);
            expect(event.defaultPrevented).toBe(true);
            expect(event.stopPropagation).toHaveBeenCalled();
        });

        it('a double click on no measure, outside the view or already handled is left alone', () => {
            start();
            const measure = startDrawing('d1');
            finishDrawing(measure, 5);

            // Nothing under the pointer: Potree's own double click (the flight to the point) happens
            const empty = doubleClick();
            expect(empty.defaultPrevented).toBe(false);
            expect(empty.stopPropagation).not.toHaveBeenCalled();

            labels.measureAt = () => measure;
            // An annotation's title or a panel over the view: their own double click
            const elsewhere = doubleClick({ target: document.createElement('div') });
            expect(elsewhere.defaultPrevented).toBe(false);
            // The drawing gestures ended a measure with it
            const handled = doubleClick({ handled: true });
            expect(handled.stopPropagation).not.toHaveBeenCalled();
            expect(dialogs.open).not.toHaveBeenCalled();
        });
    });
});

describe('the id and the ref of the measures of the viewer', () => {
    const pointsOf = (...xs) => xs.map(x => ({ position: { x, y: 0, z: 0 } }));
    const startDrawing = name => {
        const measure = Object.assign(new Measure(), { name, restored: false, points: pointsOf(0), spheres: [{}], maxMarkers: 2 });
        viewer.scene.addMeasurement(measure);
        return measure;
    };
    const finishDrawing = (measure, ...xs) => { measure.points = pointsOf(0, ...xs); viewer.inputHandler = {}; };

    it('a measure made in the viewer has an id and the next ref, which no other measure has', async () => {
        const m = start();
        await m.load();
        const first = startDrawing('d1');
        finishDrawing(first, 5);
        const second = startDrawing('d2');
        finishDrawing(second, 6);
        expect(first.ddbProperties).toMatchObject({ ref: '1' });
        expect(second.ddbProperties).toMatchObject({ ref: '2' });
        expect(first.ddbProperties.id).toBeTruthy();
        expect(first.ddbProperties.id).not.toBe(second.ddbProperties.id);
        expect(first.ddbProperties.createdAt).toBeTruthy();
    });

    it('a ref is issued after the ones the file has, the map\'s too, whatever counter an older file kept', async () => {
        stored[PATH] = JSON.stringify({ type: 'FeatureCollection', metadata: { lastRef: 7 }, features: [{ ...mapFeature('m1'), properties: { ...mapFeature('m1').properties, id: 'm1', ref: '3' } }] });
        const m = start();
        await m.load();
        const measure = startDrawing('d1');
        expect(measure.ddbProperties.ref).toBe('4');
    });

    it('the ref of a measure that is gone and was never saved is the next one again, a drawing taken back or a measure deleted', async () => {
        const m = start();
        await m.load();
        const drawing = startDrawing('d1');
        expect(drawing.ddbProperties.ref).toBe('1');
        viewer.scene.removeMeasurement(drawing);
        const kept = startDrawing('d2');
        expect(kept.ddbProperties.ref).toBe('1');
        finishDrawing(kept, 5);
        viewer.scene.removeMeasurement(kept);
        const next = startDrawing('d3');
        expect(next.ddbProperties.ref).toBe('1');
    });

    it('undo brings a deleted measure back with its id and its ref and its fields, not new ones', async () => {
        const m = start();
        await m.load();
        const measure = startDrawing('d1');
        finishDrawing(measure, 5);
        measure.ddbProperties.category = 'defect';
        measure.ddbProperties.extra = { customKey: 5 };
        const before = JSON.parse(JSON.stringify(measure.ddbProperties));
        viewer.scene.removeMeasurement(measure);
        m.undo();
        const copy = viewer.scene.measurements.find(x => x.name === 'd1');
        expect(copy).toBeTruthy();
        expect(copy).not.toBe(measure);
        expect(copy.ddbProperties).toEqual(before);
        // The ref of the copy is not issued again
        const other = startDrawing('d2');
        expect(other.ddbProperties.ref).toBe('2');
    });

    it('the properties dialog is given the schema, a check of the refs of the other measures, and sets the fields on save', async () => {
        const m = start();
        await m.load();
        const one = startDrawing('d1');
        finishDrawing(one, 5);
        const two = startDrawing('d2');
        finishDrawing(two, 6);
        labels.measureAt = () => one;
        doubleClick();
        const props = dialogs.open.mock.calls.at(-1)[1];
        expect(props.schema.categories.length).toBeGreaterThan(0);
        expect(props.isRefTaken('2')).toBe(true);
        expect(props.isRefTaken('1')).toBe(false);
        props.onSave({ name: 'First', category: 'defect', status: 'open', ref: '9' });
        expect(one.ddbProperties).toMatchObject({ category: 'defect', status: 'open', ref: '9' });
        // The ref the dialog frees is free again for the dialog to check
        expect(props.isRefTaken('9')).toBe(false);
    });

    it('a save takes the refs the file wrote, and says so when a new measure\'s ref was taken by another session', async () => {
        const m = start();
        await m.load();
        const measure = startDrawing('d1');
        finishDrawing(measure, 5);
        expect(measure.ddbProperties.ref).toBe('1');
        // Another session of the map saved an item with the same ref meanwhile
        stored[PATH] = JSON.stringify({ type: 'FeatureCollection', metadata: { lastRef: 1 }, features: [{ ...mapFeature('theirs'), properties: { ...mapFeature('theirs').properties, id: 'theirs', ref: '1' } }] });
        const warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
        try {
            await m.save();
            expect(measure.ddbProperties.ref).toBe('2');
            expect(warn).toHaveBeenCalledWith('Reference 1 was taken; the item is now 2', expect.anything());
            expect(JSON.parse(stored[PATH]).features.find(f => f.properties.id === measure.ddbProperties.id).properties.ref).toBe('2');
        } finally {
            warn.mockRestore();
        }
    });
});

// A phone shows the pins of the measures: a tap on a pin opens its card, one at a time, a tap elsewhere closes it, and
// a finger on the open card edits the measure. A larger window keeps the cards, and its taps do nothing to them
describe('the pins of the measures on a phone', () => {
    const pointsOf = (...xs) => xs.map(x => ({ position: { x, y: 0, z: 0 } }));
    const finished = name => {
        const measure = Object.assign(new Measure(), { name, restored: false, points: pointsOf(0), spheres: [{}], maxMarkers: 2 });
        viewer.scene.addMeasurement(measure);
        measure.points = pointsOf(0, 5);
        viewer.inputHandler = {};
        return measure;
    };
    /** A press and a release of one pointer on the view, `moved` px apart, as the document's capture hears them */
    const pointer = (type, { pointerType = 'touch', x = 100 } = {}) => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 100, button: 0 });
        Object.defineProperties(event, { target: { value: viewer.renderer.domElement }, pointerId: { value: 1 }, pointerType: { value: pointerType } });
        listeners.get(`other:${type}`)(event);
    };
    const tap = (on, { pointerType = 'touch', moved = 0 } = {}) => {
        labels.itemLabelAt = () => on;
        pointer('pointerdown', { pointerType });
        if (moved) pointer('pointermove', { pointerType, x: 100 + moved });
        pointer('pointerup', { pointerType, x: 100 + moved });
    };
    /** Whether `measure` is drawn as its pin, as the labels drawn last were told */
    const pinned = measure => updateItemLabel.mock.calls.at(-1)[1].pinned?.(measure) ?? false;
    /** The viewer on a phone or not, with the file read: its labels are drawn once the schema of the organization is in */
    const open = async phone => {
        layout.phone.value = phone;
        const m = start();
        await m.load();
        await vi.waitFor(() => expect(updateItemLabel).toHaveBeenCalled());
        return m;
    };

    it('draws every measure as its pin, and the labels again when the window becomes a phone or stops being one', async () => {
        await open(true);
        const [loaded] = viewer.scene.measurements;
        expect(updateItemLabel.mock.calls.map(([m]) => m)).toContain(loaded);
        expect(pinned(loaded)).toBe(true);
        const one = finished('one');

        updateItemLabel.mockClear();
        layout.phone.value = false;
        await vi.waitFor(() => expect(updateItemLabel.mock.calls.map(([m]) => m)).toEqual([loaded, one]));
        expect(pinned(loaded)).toBe(false);
        expect(pinned(one)).toBe(false);
    });

    it('opens the card of the pin tapped, one card at a time, and closes it with a tap elsewhere', async () => {
        await open(true);
        const one = finished('one');
        const two = finished('two');

        tap(one);
        expect(pinned(one)).toBe(false);
        expect(pinned(two)).toBe(true);

        tap(two);
        expect(pinned(one)).toBe(true);
        expect(pinned(two)).toBe(false);

        tap(null);
        expect(pinned(one)).toBe(true);
        expect(pinned(two)).toBe(true);
        expect(dialogs.open).not.toHaveBeenCalled();
    });

    it('edits the measure with a tap of a finger on its open card, and with a double click', async () => {
        await open(true);
        const one = finished('one');
        tap(one);
        // A mouse that clicks the open card again is on its way to a double click: the double click edits
        tap(one, { pointerType: 'mouse' });
        expect(dialogs.open).not.toHaveBeenCalled();
        labels.measureAt = () => one;
        doubleClick();
        expect(dialogs.open).toHaveBeenCalledTimes(1);

        tap(one);
        expect(dialogs.open).toHaveBeenCalledTimes(2);
        expect(pinned(one)).toBe(false);
    });

    it('opens no card with a drag of the view, nor with a tap while a measure is drawn', async () => {
        await open(true);
        const one = finished('one');
        tap(one, { moved: 30 });
        expect(pinned(one)).toBe(true);

        const drawing = Object.assign(new Measure(), { name: 'drawing', restored: false, points: pointsOf(0), spheres: [{}], maxMarkers: 2 });
        viewer.scene.addMeasurement(drawing);
        viewer.inputHandler = { drag: { object: drawing.spheres[0] } };
        tap(one);
        expect(pinned(one)).toBe(true);
    });

    // An annotation lies over the view, out of its canvas: Potree adds its element to the page, and the scene tells
    const annotation = name => {
        const added = { title: name, description: '', position: { x: 0, y: 0, z: 0 }, el: document.createElement('div') };
        viewer.scene.annotations.children.push(added);
        listeners.get('other:annotation_added')({ annotation: added });
        return added;
    };
    /** A click on the element of an annotation: a tap of a finger, or of the mouse */
    const tapAnnotation = (target, pointerType = 'touch') => {
        const event = new MouseEvent('click', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'pointerType', { value: pointerType });
        target.el.dispatchEvent(event);
    };
    const cardOpenClass = () => viewer.renderArea.classList.contains('ddb-measure-card-open');

    it('draws the annotations as pins too, among the same open card, and as Potree\'s titles on a larger window', async () => {
        await open(true);
        const one = finished('one');
        const gate = annotation('Gate');
        expect(updateAnnotationLabel).toHaveBeenCalledWith(gate, expect.anything());
        expect(pinned(gate)).toBe(true);

        tapAnnotation(gate);
        expect(updateAnnotationLabel.mock.calls.at(-1)[0]).toBe(gate);
        expect(pinned(gate)).toBe(false);
        expect(pinned(one)).toBe(true);

        // A pin of a measure opens its card, and the annotation is its pin again
        updateAnnotationLabel.mockClear();
        tap(one);
        expect(pinned(one)).toBe(false);
        expect(pinned(gate)).toBe(true);
        expect(updateAnnotationLabel.mock.calls.map(([a]) => a)).toEqual([gate]);

        tapAnnotation(gate);
        tap(null);
        expect(pinned(gate)).toBe(true);
        expect(dialogs.open).not.toHaveBeenCalled();

        updateAnnotationLabel.mockClear();
        layout.phone.value = false;
        await vi.waitFor(() => expect(updateAnnotationLabel.mock.calls.map(([a]) => a)).toEqual([gate]));
        expect(updateAnnotationLabel.mock.calls.at(-1)[1].pinned).toBeUndefined();
    });

    it('edits an annotation with a tap of a finger on its open card, and with a double click, not with a click of the mouse', async () => {
        await open(true);
        const gate = annotation('Gate');
        tapAnnotation(gate);
        tapAnnotation(gate, 'mouse');
        expect(dialogs.open).not.toHaveBeenCalled();
        gate.el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
        expect(dialogs.open).toHaveBeenCalledTimes(1);

        tapAnnotation(gate);
        expect(dialogs.open).toHaveBeenCalledTimes(2);
        expect(dialogs.open.mock.calls.at(-1)[0]).toBe(AnnotationPropertiesDialog);
        expect(dialogs.open.mock.calls.at(-1)[1].annotation).toBe(gate);
    });

    it('marks the view while the open card is a measure\'s, whose taps the pins of the annotations over it let through', async () => {
        await open(true);
        const one = finished('one');
        const gate = annotation('Gate');
        expect(cardOpenClass()).toBe(false);
        tap(one);
        expect(cardOpenClass()).toBe(true);
        tapAnnotation(gate);
        expect(cardOpenClass()).toBe(false);
        tap(one);
        tap(null);
        expect(cardOpenClass()).toBe(false);
        tap(one);
        viewer.scene.removeMeasurement(one);
        expect(cardOpenClass()).toBe(false);
    });

    it('closes the card of an annotation deleted from its dialog: the next tap on a pin opens that one alone', async () => {
        await open(true);
        const one = finished('one');
        const gate = annotation('Gate');
        tapAnnotation(gate);
        tapAnnotation(gate);
        dialogs.open.mock.calls.at(-1)[1].onDelete();
        expect(viewer.scene.annotations.children).not.toContain(gate);

        updateAnnotationLabel.mockClear();
        tap(one);
        expect(pinned(one)).toBe(false);
        // The deleted annotation is not drawn again
        expect(updateAnnotationLabel).not.toHaveBeenCalled();
    });

    it('keeps the cards on a larger window, where a tap opens and edits nothing', async () => {
        await open(false);
        const one = finished('one');
        expect(pinned(one)).toBe(false);
        updateItemLabel.mockClear();
        tap(one);
        tap(one);
        expect(updateItemLabel).not.toHaveBeenCalled();
        const gate = annotation('Gate');
        tapAnnotation(gate);
        tapAnnotation(gate);
        expect(updateAnnotationLabel.mock.calls.map(([a, ctx]) => [a, ctx.pinned])).toEqual([[gate, undefined]]);
        expect(dialogs.open).not.toHaveBeenCalled();
    });
});
