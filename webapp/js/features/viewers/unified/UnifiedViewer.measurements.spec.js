/**
 * The saved measurements of the 3D viewer, as the user meets them: a model, a 3D Tiles set or the complete model of a model in
 * blocks (a folder: the folder's measurements.geojson) shows the measurements of its file
 * and offers Save to a user who may edit and Delete saved to one who may delete, as the point-cloud viewer does; a user who may
 * only read sees them and has neither; the other types keep theirs for the session; leaving with unsaved ones asks.
 * The scene, the measure tool and the build are stand-ins; the storage, the converter, the frame and the toolbar are the real ones.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import * as THREE from 'three';
import ddb from 'ddb';
import { permissionsOfLevel } from '@/libs/datasetPermissions';
import { createModelFrame } from './modelFrame';

const gate = vi.hoisted(() => ({ type: null, path: null, level: 2, dataset: null, scene: null, tool: null, guard: null, error: null }));

vi.mock('@/composables/useViewerEntry', async () => {
    const { ref } = await import('vue');
    const { permissionsOfLevel } = await import('@/libs/datasetPermissions');
    return {
        useViewerEntry: () => {
            gate.error = ref('');
            return {
                entry: ref({ path: gate.path, type: gate.type }), dataset: ref(gate.dataset), permissions: ref(permissionsOfLevel(gate.level)),
                loading: ref(false), error: gate.error, loadError: ref(null), entryLoaded: Promise.resolve(true)
            };
        }
    };
});
vi.mock('@/composables/useViewerBuild', async () => {
    const { ref } = await import('vue');
    return { useViewerBuild: () => ({ notice: ref(null), setAvailability() {}, build() {} }), isBuildWait: () => false };
});
vi.mock('@/composables/useViewerSettings', async () => {
    const { ref } = await import('vue');
    return { useViewerSettings: () => ({ settings: ref({}), resetSettings() {} }) };
});
vi.mock('@/composables/useNotify', () => ({ useNotify: () => ({}) }));
vi.mock('@/composables/useMapAlerts', () => ({ flash: vi.fn() }));
vi.mock('@/composables/useLeaveGuard', () => ({ useLeaveGuard: options => { gate.guard = options; return { confirmLeave: () => Promise.resolve(true) }; } }));
vi.mock('@/libs/build/fileAvailabilityChecker', () => ({ default: { check: () => Promise.resolve({ available: true }) } }));
vi.mock('./giro3dLibs', () => ({ loadGiro3dLibs: () => Promise.resolve({}) }));
vi.mock('./navKeys', async importOriginal => ({ ...(await importOriginal()), showNavHintOnce: () => {} }));
vi.mock('./unifiedScene', () => ({
    UnifiedScene: class {
        constructor() {
            this.lengthScale = [1, 1, 1];
            this.dispose = vi.fn();
            gate.scene = this;
        }
        whenPlaced(run) { run(); return () => {}; }
        modelFrame() { return createModelFrame({ THREE }, { world: new THREE.Matrix4(), rootTransform: undefined, mode: 'local' }); }
    }
}));
vi.mock('./measureTool', () => ({
    MeasureTool: class {
        constructor(scene, onCount) {
            this.shapes = [];
            this.onCount = onCount;
            gate.tool = this;
        }
        exportShapes() { return this.shapes.map(s => ({ kind: s.kind, points: s.points, holder: s.userData })); }
        restore(kind, points, userData) { this.shapes.push({ kind, points, userData: { ...userData, kind } }); this.onCount(this.shapes.length); }
        draw() { this.shapes.push({ kind: 'point', points: [{ x: 1, y: 2, z: 3 }], userData: { kind: 'point' } }); this.onCount(this.shapes.length); }
        clear() { this.shapes = []; this.onCount(0); }
        dispose() {}
    }
}));
vi.mock('./loaders', async () => {
    const { default: ddbLib } = await import('ddb');
    const load = () => Promise.resolve();
    const T = ddbLib.entry.type;
    return { LOADERS: { [T.MODEL]: load, [T.TILES3D]: load, [T.DIRECTORY]: load, [T.POINTCLOUD]: load }, viewableEntry: entry => entry };
});

const { default: UnifiedViewer } = await import('./UnifiedViewer.vue');
const { flash } = await import('@/composables/useMapAlerts');

const T = ddb.entry.type;
const PATH = 'odm/model_measurements.geojson';
let stored;
let wrapper;
const stubs = {
    ViewerShell: { template: '<div><slot name="tools" /><slot /></div>' },
    DeleteSavedMeasurementsDialog: { emits: ['close'], template: '<button data-testid="confirm-delete" @click="$emit(\'close\', \'confirm\')" />' }
};
const savedFeature = {
    type: 'Feature', geometry: { type: 'Point', coordinates: [1, 2, 3] },
    properties: { id: 'saved-1', ref: '1', measurementType: 'point', frame: 'local', createdAt: '2026-01-01T00:00:00.000Z' }
};

async function open({ type = T.MODEL, path = 'odm/model.obj', saved = PATH, level = 2, file = true, features = [savedFeature], readFails = false } = {}) {
    Object.assign(gate, { type, path, level, tool: null, scene: null, guard: null });
    stored = file ? { [saved]: JSON.stringify({ type: 'FeatureCollection', features }) } : {};
    gate.dataset = {
        info: vi.fn(async () => [{ properties: { permissions: permissionsOfLevel(2) } }]),
        list: vi.fn(async () => (saved in stored ? [{ path: saved }] : [])),
        getFileContents: vi.fn(async path => {
            if (!(path in stored)) throw Object.assign(new Error('Not found'), { status: 404 });
            return stored[path];
        }),
        writeObj: vi.fn(async (path, blob) => { stored[path] = await blob.text(); }),
        deleteObj: vi.fn(async path => { delete stored[path]; })
    };
    // The first read of the file fails (a 500), the next ones are the file
    if (readFails) gate.dataset.getFileContents.mockRejectedValueOnce(Object.assign(new Error('Server Error'), { status: 500 }));
    wrapper = mount(UnifiedViewer, { global: { stubs } });
    await flushPromises();
}
const save = () => wrapper.find('[data-testid="measure-save"]');
// Holds the next call of a method of the dataset until it is let go: `reached` resolves when the call is made
function hold(method) {
    const run = gate.dataset[method].getMockImplementation();
    let release;
    const released = new Promise(resolve => { release = resolve; });
    let arrive;
    const reached = new Promise(resolve => { arrive = resolve; });
    gate.dataset[method].mockImplementationOnce(async (...args) => {
        arrive();
        await released;
        return run(...args);
    });
    return { reached, release };
}
const menuButton = () => wrapper.find('[data-testid="overlay-menu-button"]');

beforeEach(() => { stored = {}; });
afterEach(() => { wrapper?.unmount(); wrapper = null; });

describe.each([
    ['a model', { type: T.MODEL }],
    ['a 3D Tiles set', { type: T.TILES3D }],
    ['the complete model of a model in blocks', { type: T.DIRECTORY, path: 'terra_obj', saved: 'terra_obj/measurements.geojson' }],
    ['the complete model of blocks in the dataset root', { type: T.DIRECTORY, path: '', saved: 'measurements.geojson' }]
])('%s with saved measurements', (_, entry) => {
    it('shows them to a user who may only read, with neither Save nor Delete saved', async () => {
        await open({ ...entry, level: 0 });
        expect(gate.tool.shapes).toHaveLength(1);
        expect(wrapper.find('[data-testid="measure-toolbar"]').exists()).toBe(true);
        expect(save().exists()).toBe(false);
        expect(menuButton().exists()).toBe(false);
    });

    it('offers Save to a user who may edit, and not Delete saved', async () => {
        await open({ ...entry, level: 1 });
        expect(gate.tool.shapes).toHaveLength(1);
        expect(save().exists()).toBe(true);
        expect(menuButton().exists()).toBe(false);
    });

    it('offers both to a user who may delete', async () => {
        await open({ ...entry, level: 2 });
        expect(save().exists()).toBe(true);
        expect(menuButton().exists()).toBe(true);
    });
});

describe('Save and Delete saved', () => {
    it('Save writes the measurements of the view, and the viewer then has nothing to ask about before it is left', async () => {
        await open({ file: false });
        // Nothing to save, nothing saved: no button
        expect(save().exists()).toBe(false);
        gate.tool.draw();
        await flushPromises();
        expect(save().exists()).toBe(true);
        expect(gate.guard.isDirty.value).toBe(true);

        await save().trigger('click');
        await flushPromises();
        const document = JSON.parse(stored[PATH]);
        expect(document.features).toHaveLength(1);
        expect(document.features[0].properties).toMatchObject({ measurementType: 'point', frame: 'local' });
        expect(gate.guard.isDirty.value).toBe(false);
    });

    it('Delete saved asks, and removes the file and the shapes', async () => {
        await open({ level: 2 });
        await menuButton().trigger('click');
        await wrapper.find('[data-testid="overlay-menu-delete-saved"]').trigger('click');
        await flushPromises();
        expect(stored[PATH]).toBeDefined();
        await wrapper.find('[data-testid="confirm-delete"]').trigger('click');
        await flushPromises();
        expect(stored[PATH]).toBeUndefined();
        expect(gate.tool.shapes).toEqual([]);
        expect(save().exists()).toBe(false);
    });

    it('Save and Delete saved are both off while either writes the file', async () => {
        await open({ level: 2 });
        const held = method => hold(method).release;
        const deleteItem = async () => {
            if (!wrapper.find('[data-testid="overlay-menu-delete-saved"]').exists()) await menuButton().trigger('click');
            return wrapper.find('[data-testid="overlay-menu-delete-saved"]');
        };
        expect(save().attributes('disabled')).toBeUndefined();
        expect((await deleteItem()).attributes('disabled')).toBeUndefined();

        // A save writes the file
        gate.tool.draw();
        const endWrite = held('writeObj');
        await save().trigger('click');
        await flushPromises();
        expect(save().attributes('disabled')).toBeDefined();
        expect((await deleteItem()).attributes('disabled')).toBeDefined();
        endWrite();
        await flushPromises();
        expect(save().attributes('disabled')).toBeUndefined();
        expect((await deleteItem()).attributes('disabled')).toBeUndefined();

        // Delete saved removes it
        const endRemoval = held('deleteObj');
        await (await deleteItem()).trigger('click');
        await flushPromises();
        await wrapper.find('[data-testid="confirm-delete"]').trigger('click');
        await flushPromises();
        expect(save().attributes('disabled')).toBeDefined();
        await save().trigger('click');
        endRemoval();
        await flushPromises();
        expect(stored[PATH]).toBeUndefined();
        expect(gate.tool.shapes).toEqual([]);
    });

    it('a user who may only read asks about nothing before leaving, whatever it draws', async () => {
        await open({ level: 0, file: false });
        gate.tool.draw();
        await flushPromises();
        expect(gate.guard.isDirty.value).toBe(false);
    });

    it('leaving with measurements that are not saved asks, and Save is what the question saves', async () => {
        await open({ level: 1, file: false });
        gate.tool.draw();
        await flushPromises();
        expect(gate.guard.isDirty.value).toBe(true);
        await gate.guard.save();
        expect(stored[PATH]).toBeDefined();
        expect(gate.guard.isDirty.value).toBe(false);
    });
});

// Save is off, with the reason as its tooltip, while a save would be refused, instead of a Save that refuses on click
describe('Save while a save would be refused', () => {
    const deleteItem = async () => {
        if (!wrapper.find('[data-testid="overlay-menu-delete-saved"]').exists()) await menuButton().trigger('click');
        return wrapper.find('[data-testid="overlay-menu-delete-saved"]');
    };
    // A measurement saved on the globe: this model has no place on the Earth, so it cannot be placed in it
    const onTheGlobe = { ...savedFeature, geometry: { type: 'Point', coordinates: [9.19, 45.46, 120] }, properties: { ...savedFeature.properties, frame: 'wgs84' } };
    let warn;
    beforeEach(async () => {
        const { notify } = await import('@/libs/notify');
        warn = vi.spyOn(notify, 'warn').mockImplementation(() => {});
    });
    afterEach(() => warn.mockRestore());

    it('is off while saved measurements cannot be placed, saying why; Delete saved stays on, and turns Save on again', async () => {
        await open({ level: 2, features: [onTheGlobe] });
        expect(gate.tool.shapes).toEqual([]);
        expect(save().attributes('disabled')).toBeDefined();
        expect(save().attributes('title')).toBe('1 saved measurement cannot be placed in this model: the coordinate system cannot be converted, '
            + 'or the data is damaged. Saving is turned off so that the file keeps it.');
        gate.tool.draw();
        await flushPromises();
        await save().trigger('click');
        expect(gate.dataset.writeObj).not.toHaveBeenCalled();

        expect((await deleteItem()).attributes('disabled')).toBeUndefined();
        await (await deleteItem()).trigger('click');
        await flushPromises();
        await wrapper.find('[data-testid="confirm-delete"]').trigger('click');
        await flushPromises();
        expect(stored[PATH]).toBeUndefined();
        gate.tool.draw();
        await flushPromises();
        expect(save().attributes('disabled')).toBeUndefined();
        expect(save().attributes('title')).toBe('Save the measurements in the dataset');
    });

    it('is on again after the ones that cannot be placed are deleted from the menu, which a user who may only write can do; the rest stays, the unsaved too', async () => {
        await open({ level: 1, features: [savedFeature, { ...onTheGlobe, properties: { ...onTheGlobe.properties, id: 'globe-1' } }] });
        gate.tool.draw();
        await flushPromises();
        expect(save().attributes('disabled')).toBeDefined();
        await menuButton().trigger('click');
        expect(wrapper.find('[data-testid="overlay-menu-delete-saved"]').exists()).toBe(false);
        await wrapper.find('[data-testid="overlay-menu-delete-unplaced"]').trigger('click');
        await flushPromises();
        await wrapper.find('[data-testid="confirm-delete"]').trigger('click');
        await flushPromises();
        expect(JSON.parse(stored[PATH]).features.map(f => f.properties.id)).toEqual(['saved-1']);
        expect(gate.tool.shapes).toHaveLength(2);
        expect(gate.guard.isDirty.value).toBe(true);
        expect(save().attributes('disabled')).toBeUndefined();
        expect(menuButton().exists()).toBe(false);
    });

    it('is off while the file could not be read, and the notice of the failed read reads it again', async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        await open({ level: 2, readFails: true });
        gate.tool.draw();
        await flushPromises();
        expect(save().attributes('disabled')).toBeDefined();
        expect(save().attributes('title')).toBe('The saved measurements could not be loaded, so saving now would replace them. Reload them first.');
        const notice = warn.mock.calls.find(call => call[1]?.summary === 'Measurements not loaded');
        expect(notice[1].action.label).toBe('Reload');
        await notice[1].action.run();
        await flushPromises();
        expect(save().attributes('disabled')).toBeUndefined();
        expect(gate.tool.shapes).toHaveLength(2);
        errors.mockRestore();
    });
});

describe('a viewer left while its file is written', () => {
    afterEach(() => vi.restoreAllMocks());

    it('a Save that ends after the viewer is left writes the file and changes nothing of the viewer: no error, no notice', async () => {
        await open({ file: false });
        gate.tool.draw();
        await flushPromises();
        const write = hold('writeObj');
        await save().trigger('click');
        await write.reached;
        const errors = vi.spyOn(console, 'error');
        wrapper.unmount();
        wrapper = null;
        flash.mockClear();
        write.release();
        await flushPromises();
        expect(JSON.parse(stored[PATH]).features).toHaveLength(1);
        expect(flash).not.toHaveBeenCalled();
        expect(errors).not.toHaveBeenCalled();
        expect(gate.error.value).toBe('');
    });

    it('a Delete saved that ends after the viewer is left removes the file and changes nothing of the viewer: no error', async () => {
        await open({ level: 2 });
        await menuButton().trigger('click');
        await wrapper.find('[data-testid="overlay-menu-delete-saved"]').trigger('click');
        await flushPromises();
        const removal = hold('deleteObj');
        await wrapper.find('[data-testid="confirm-delete"]').trigger('click');
        await removal.reached;
        const errors = vi.spyOn(console, 'error');
        wrapper.unmount();
        wrapper = null;
        flash.mockClear();
        removal.release();
        await flushPromises();
        expect(stored[PATH]).toBeUndefined();
        expect(flash).not.toHaveBeenCalled();
        expect(errors).not.toHaveBeenCalled();
        expect(gate.error.value).toBe('');
    });
});

describe('the other types', () => {
    it('keep their measurements for the session: no Save, no Delete saved, nothing read, nothing to ask', async () => {
        await open({ type: T.POINTCLOUD, level: 2 });
        gate.tool.draw();
        await flushPromises();
        expect(save().exists()).toBe(false);
        expect(menuButton().exists()).toBe(false);
        expect(gate.dataset.getFileContents).not.toHaveBeenCalled();
        expect(gate.guard.isDirty.value).toBe(false);
    });
});
