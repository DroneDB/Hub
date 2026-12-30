/**
 * useOpenItem: after a build job ends, the viewer opens only when the entry lists what the viewer
 * needs; a job that succeeded can leave the build on hold, and the dialog then says so.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import ddb from 'ddb';
import * as permissions from '@/libs/datasetPermissions';
import { permissionsOfLevel } from '@/libs/datasetPermissions';
import { useDatasetSessionStore } from '@/stores/datasetSession';

const actualCan = permissions.can;

const checker = vi.hoisted(() => ({ check: vi.fn() }));
const notify = vi.hoisted(() => ({ info: vi.fn(), success: vi.fn(), warn: vi.fn() }));
vi.mock('@/libs/build/fileAvailabilityChecker', () => ({ default: checker }));
vi.mock('@/composables/useNotify', () => ({ useNotify: () => notify }));
vi.mock('@/features/dataset/dialogs/FileAvailabilityDialog.vue', () => ({ default: {} }));
const taskToolOffered = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/libs/tasks/taskTools', () => ({ taskToolOffered }));

const { useOpenItem } = await import('./useOpenItem');

const entry = { path: 'ortho.tif', hash: 'h', type: ddb.entry.type.GEORASTER };
const node = { path: 'ddb://x/o/d/ortho.tif', entry };
const ready = { available: true, status: 'ready' };
const onHold = { available: false, status: 'blocked', title: 'Processing On Hold', message: 'Missing: ortho.tfw', actions: ['cancel', 'retry-build'], buildState: null };

function setup(level = 1) {
    const dialogs = { open: vi.fn(() => ({ close: vi.fn() })) };
    const actions = { showError: vi.fn(), extract: vi.fn(), editText: vi.fn(), viewPdf: vi.fn(), setCrs: vi.fn() };
    const { openItem } = useOpenItem({
        dataset: { name: 'ds' }, route: { org: 'o', ds: 'd' }, permissions: { value: permissionsOfLevel(level) }, dialogs, actions,
        showInLightbox: () => true, openPlantHealth: vi.fn()
    });
    return { openItem, dialogs, actions };
}

/** Opens the explanation dialog for an unbuilt file and returns the props the dialog got. */
async function openUnavailable(ctx) {
    checker.check.mockResolvedValueOnce({ available: false, status: 'queued', title: 't', message: 'm', actions: ['start-build'], buildState: null });
    await ctx.openItem(node, 'map');
    return ctx.dialogs.open.mock.calls.at(-1)[1];
}

beforeEach(() => {
    checker.check.mockReset();
    notify.success.mockReset();
    notify.warn.mockReset();
    vi.spyOn(window, 'open').mockReset().mockImplementation(() => null);
});

// The controls read the session of the dataset (a share link leaves some of them out)
beforeEach(() => setActivePinia(createPinia()));

describe('when the build job ends', () => {
    it('opens the viewer once the entry lists the build', async () => {
        const ctx = setup();
        const props = await openUnavailable(ctx);
        checker.check.mockResolvedValueOnce(ready);
        await props.onBuildCompleted(entry);
        expect(checker.check).toHaveBeenLastCalledWith({ name: 'ds' }, entry, 'map');
        expect(window.open).toHaveBeenCalledTimes(1);
        expect(window.open.mock.calls[0][0]).toMatch(/^\/r\/o\/d\/view\/.+\/map$/);
        expect(notify.success).toHaveBeenCalled();
    });

    it('explains what is missing instead of opening a viewer on a build the job did not produce', async () => {
        const ctx = setup();
        const props = await openUnavailable(ctx);
        checker.check.mockResolvedValueOnce(onHold);
        await props.onBuildCompleted(entry);
        expect(window.open).not.toHaveBeenCalled();
        expect(notify.success).not.toHaveBeenCalled();
        expect(ctx.dialogs.open).toHaveBeenCalledTimes(2);
        expect(ctx.dialogs.open.mock.calls[1][1]).toMatchObject({ title: 'Processing On Hold', status: 'blocked' });
    });

    it('shows an error when the entry cannot be checked', async () => {
        const ctx = setup();
        const props = await openUnavailable(ctx);
        checker.check.mockRejectedValueOnce(new Error('offline'));
        await props.onBuildCompleted(entry);
        expect(ctx.actions.showError).toHaveBeenCalledWith('offline', 'Error');
    });
});

// A georaster with no coordinate system, or a local one: the dialog says why it is not on the map, and who may edit can set it
describe('a georaster with no position on the map', () => {
    const noCrs = { available: false, status: 'no-crs', title: 'No Coordinate System', message: 'm', actions: ['close', 'set-crs'], buildState: null };
    const openIt = async level => {
        taskToolOffered.mockReturnValue(true);
        const ctx = setup(level);
        checker.check.mockResolvedValueOnce(noCrs);
        await ctx.openItem(node, 'map');
        return { ctx, props: ctx.dialogs.open.mock.calls.at(-1)[1] };
    };

    it('offers the tool to a user who may edit: it closes the dialog and sets the coordinate system of the file', async () => {
        const { ctx, props } = await openIt(1);
        expect(props).toMatchObject({ status: 'no-crs', canSetCrs: true });
        props.onSetCrs();
        expect(ctx.dialogs.open.mock.results[0].value.close).toHaveBeenCalled();
        expect(ctx.actions.setCrs).toHaveBeenCalledWith(node);
    });

    it('does not offer it to a reader, or when the server does not have the tool', async () => {
        expect((await openIt(0)).props.canSetCrs).toBe(false);
        taskToolOffered.mockReturnValue(false);
        const ctx = setup(1);
        checker.check.mockResolvedValueOnce(noCrs);
        await ctx.openItem(node, 'map');
        expect(ctx.dialogs.open.mock.calls.at(-1)[1].canSetCrs).toBe(false);
    });
});

describe('a model whose 3D Tiles could not be generated', () => {
    const model = { path: 'parts/house.obj', hash: 'm', type: ddb.entry.type.MODEL };
    const modelNode = { path: 'ddb://x/o/d/parts/house.obj', entry: model };
    const notGenerated = {
        available: false, status: 'not-generated', title: '3D Tiles not available', output: '3D Tiles', reason: 'Index was out of range.',
        message: "The 3D Tiles of 'house.obj' could not be generated: Index was out of range.", actions: ['close'], buildState: null
    };

    it('offers the model viewer in the dialog, and opens it in a tab of its own when it is chosen', async () => {
        const ctx = setup();
        checker.check.mockResolvedValueOnce(notGenerated);
        await ctx.openItem(modelNode, 'unified');
        const props = ctx.dialogs.open.mock.calls.at(-1)[1];
        expect(props.alternative).toMatchObject({ label: 'Open in the model viewer', view: 'model' });
        const dialog = ctx.dialogs.open.mock.results.at(-1).value;

        props.onOpenAlternative(props.alternative);

        expect(dialog.close).toHaveBeenCalled();
        expect(window.open).toHaveBeenCalledTimes(1);
        const [url, name] = window.open.mock.calls[0];
        expect(url).toBe(props.alternative.to);
        expect(url).toMatch(/^\/r\/o\/d\/view\/.+\/model$/);
        expect(name).toBe('parts/house.obj-model');
    });

    it('offers no other viewer for a file that is not built yet', async () => {
        const ctx = setup();
        const props = await openUnavailable(ctx);
        expect(props.alternative).toBeNull();
    });
});

describe('Open Map on a point cloud', () => {
    const footprint = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[-81.75, 41.3], [-81.74, 41.3], [-81.74, 41.31], [-81.75, 41.3]]] }, properties: {} };
    const cloudNode = polygon => ({
        path: 'ddb://x/o/d/clouds/K_Libusza_ext_28.laz',
        entry: { path: 'clouds/K_Libusza_ext_28.laz', hash: 'c', type: ddb.entry.type.POINTCLOUD, polygon_geom: polygon, point_geom: null }
    });

    it('says a cloud with no location cannot be placed on the map, opens nothing, and offers the 3D viewer', async () => {
        const ctx = setup();
        await ctx.openItem(cloudNode(null), 'map');
        expect(checker.check).not.toHaveBeenCalled();
        expect(ctx.dialogs.open).not.toHaveBeenCalled();
        expect(window.open).not.toHaveBeenCalled();
        expect(notify.warn).toHaveBeenCalledTimes(1);
        const [message, options] = notify.warn.mock.calls[0];
        expect(message).toBe('K_Libusza_ext_28.laz cannot be placed on the map: the point cloud has no location.');
        expect(options.action.label).toBe('Open in the 3D viewer');
    });

    it('opens the point cloud viewer from the action of the message', async () => {
        const ctx = setup();
        await ctx.openItem(cloudNode(null), 'map');
        checker.check.mockResolvedValueOnce(ready);
        await notify.warn.mock.calls[0][1].action.run();
        expect(checker.check).toHaveBeenCalledWith({ name: 'ds' }, expect.objectContaining({ type: ddb.entry.type.POINTCLOUD }), 'pointcloud');
        expect(window.open).toHaveBeenCalledTimes(1);
        expect(window.open.mock.calls[0][0]).toMatch(/^\/r\/o\/d\/view\/.+\/pointcloud$/);
    });

    it('opens the map as before for a cloud that has a footprint, and says nothing', async () => {
        const ctx = setup();
        checker.check.mockResolvedValueOnce(ready);
        await ctx.openItem(cloudNode(footprint), 'map');
        expect(notify.warn).not.toHaveBeenCalled();
        expect(window.open).toHaveBeenCalledTimes(1);
        expect(window.open.mock.calls[0][0]).toMatch(/\/map$/);
    });

    it('does not ask the map of another kind of file about a location', async () => {
        const ctx = setup();
        checker.check.mockResolvedValueOnce(ready);
        await ctx.openItem({ ...node, entry: { ...entry, polygon_geom: null } }, 'map');
        expect(notify.warn).not.toHaveBeenCalled();
        expect(window.open).toHaveBeenCalledTimes(1);
    });
});

describe('opening an archive extracts it, which needs the right to upload', () => {
    const archive = { path: 'photos.zip', hash: 'h', type: ddb.entry.type.GENERIC };
    const archiveNode = { path: 'ddb://x/o/d/photos.zip', entry: archive };

    it.each([[0, false], [1, true], [2, true], [3, true]])('at level %i extracting opens: %s', async (level, extracts) => {
        const { openItem, actions } = setup(level);
        await openItem(archiveNode);
        expect(actions.extract.mock.calls.length).toBe(extracts ? 1 : 0);
    });

    it('asks the matrix for entry.upload, not for a right to edit', async () => {
        const asked = [];
        const spy = vi.spyOn(permissions, 'can').mockImplementation((action, p) => { asked.push(action); return actualCan(action, p); });
        const { openItem } = setup(1);
        await openItem(archiveNode);
        spy.mockRestore();
        expect(asked).toEqual(['entry.upload']);
    });
});

// The Map tab shows a photo as a camera marker: Plant Health of a photo with a footprint opens on the map of the photo,
// which draws it as a raster, with the panel open; a raster still opens it on the Map tab
describe('Plant Health', () => {
    function withPanel() {
        const openPlantHealth = vi.fn();
        const { openItem } = useOpenItem({
            dataset: { name: 'ds' }, route: { org: 'o', ds: 'd' }, permissions: { value: permissionsOfLevel(1) },
            dialogs: { open: vi.fn() }, actions: { showError: vi.fn() }, showInLightbox: () => true, openPlantHealth
        });
        return { openItem, openPlantHealth };
    }
    const photo = {
        path: 'bands/IMG_0180_merged.tif', hash: 'p', type: ddb.entry.type.GEOIMAGE,
        polygon_geom: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }
    };

    it('opens the map of a photo with the panel of the photo, not the Map tab', async () => {
        const { openItem, openPlantHealth } = withPanel();
        checker.check.mockResolvedValueOnce(ready);
        await openItem({ path: 'ddb://x/o/d/bands/IMG_0180_merged.tif', entry: photo }, 'planthealth');
        expect(openPlantHealth).not.toHaveBeenCalled();
        expect(checker.check).toHaveBeenCalledWith({ name: 'ds' }, photo, 'map');
        const [url, name] = window.open.mock.calls.at(-1);
        expect(url).toMatch(/^\/r\/o\/d\/view\/.+\/map#path=bands%2FIMG_0180_merged\.tif$/);
        expect(name).toBe('bands/IMG_0180_merged.tif-map');
    });

    it('carries the style it is opened with', async () => {
        const { openItem } = withPanel();
        checker.check.mockResolvedValueOnce(ready);
        await openItem({ path: 'ddb://x/o/d/bands/IMG_0180_merged.tif', entry: photo }, 'planthealth', { formula: 'NDVI' });
        expect(window.open.mock.calls.at(-1)[0]).toMatch(/#path=bands%2FIMG_0180_merged\.tif&formula=NDVI$/);
    });

    it('opens on the Map tab for a raster', async () => {
        const { openItem, openPlantHealth } = withPanel();
        await openItem(node, 'planthealth');
        expect(openPlantHealth).toHaveBeenCalledWith(node, undefined);
        expect(window.open).not.toHaveBeenCalled();
    });
});

describe('a file named as a 3D model that is not one', () => {
    const generic = path => ({ path: `ddb://x/o/d/${path}`, entry: { path, hash: 'g', type: ddb.entry.type.GENERIC } });

    it('says it cannot be opened as a 3D model and opens no window (the tile of a splat set)', async () => {
        const ctx = setup();
        await ctx.openItem(generic('splats/0_0_0.glb'));
        expect(window.open).not.toHaveBeenCalled();
        expect(notify.warn).toHaveBeenCalledTimes(1);
        expect(notify.warn.mock.calls[0][0]).toBe('0_0_0.glb cannot be opened as a 3D model: DroneDB found no 3D model it can show in it.');
    });

    it('says so for every model name, in any case', async () => {
        for (const name of ['a.GLB', 'b.gltf', 'c.obj', 'd.ply', 'e.stl']) {
            notify.warn.mockReset();
            await setup().openItem(generic(name));
            expect(notify.warn).toHaveBeenCalledTimes(1);
        }
        expect(window.open).not.toHaveBeenCalled();
    });

    it('opens a model in its viewer and another generic file in the browser, as before', async () => {
        const ctx = setup();
        checker.check.mockResolvedValueOnce(ready);
        await ctx.openItem({ path: 'ddb://x/o/d/house.glb', entry: { path: 'house.glb', hash: 'm', type: ddb.entry.type.MODEL } });
        expect(window.open.mock.calls[0][0]).toMatch(/\/model$/);
        const { openItem } = useOpenItem({
            dataset: { name: 'ds' }, route: { org: 'o', ds: 'd' }, permissions: { value: permissionsOfLevel(1) },
            dialogs: { open: vi.fn() }, actions: { showError: vi.fn() }, showInLightbox: () => false, openPlantHealth: vi.fn()
        });
        await openItem(generic('notes.bin'));
        expect(window.open).toHaveBeenCalledTimes(2);
        expect(notify.warn).not.toHaveBeenCalled();
    });
});

describe('the metadata.xml of a model exported in blocks', () => {
    const metadata = built => ({
        path: 'ddb://x/o/d/terra_obj/metadata.xml', entry: { path: 'terra_obj/metadata.xml', type: ddb.entry.type.GENERIC },
        modelSet: { folder: 'terra_obj', blocks: [], built }
    });

    it('opens the whole model in the 3D viewer once every block is built, and is a text file before', async () => {
        const ctx = setup();
        await ctx.openItem(metadata(true));
        expect(window.open.mock.calls).toEqual([[expect.stringMatching(/^\/r\/o\/d\/view\/.+\/unified$/), 'terra_obj-unified']]);
        await ctx.openItem(metadata(false));
        expect(window.open).toHaveBeenCalledTimes(1);
        expect(ctx.actions.editText).toHaveBeenCalledWith(metadata(false).entry);
    });
});

describe('a file without a preview and a share link that hides the download buttons', () => {
    const archive = { path: 'ddb://x/o/d/raw.zip', entry: { path: 'raw.zip', hash: 'z', type: ddb.entry.type.GENERIC } };

    it.each([
        ['is said to have none, and its address is not opened', true, 0],
        ['opens in the browser where the link shows them', false, 1]
    ])('%s', async (_name, hideDownloads, windows) => {
        notify.info.mockReset();
        useDatasetSessionStore().setRootEntry({ path: 'ddb://x/o/d', properties: { sharedLink: { hideDownloads, expiresAt: null } } });
        const { openItem } = useOpenItem({
            dataset: { name: 'ds' }, route: { org: 'o', ds: 'd' }, permissions: { value: permissionsOfLevel(0) },
            dialogs: { open: vi.fn() }, actions: { showError: vi.fn(), extract: vi.fn() }, showInLightbox: () => false, openPlantHealth: vi.fn()
        });
        await openItem(archive);
        expect(window.open).toHaveBeenCalledTimes(windows);
        expect(notify.info.mock.calls).toEqual(windows ? [] : [['This file has no preview.']]);
    });
});
