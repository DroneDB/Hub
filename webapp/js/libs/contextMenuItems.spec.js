/**
 * The file context menu: what a user who can only read the dataset gets (a copy to another
 * dataset, no Cut) against a writer (a move, Cut).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import ddb from 'ddb';
import { buildStandardContextMenu } from './contextMenuItems';
import { MAX_LAYERS } from './views/viewLimits';
import { RESCAN_ICON } from './glyphs';
import { can, permissionsOfLevel } from './datasetPermissions';
import { ArtifactRole } from './ddb/buildArtifacts';
import { useDatasetSessionStore } from '@/stores/datasetSession';

vi.mock('@/libs/build/buildManager', () => ({ default: { getBuildState: () => null }, BUILD_STATES: {} }));
vi.mock('@/libs/tasks/taskMonitor', () => ({ default: {}, RESCAN_ENTRIES_TOOL_ID: 'rescan-entries' }));
const taskToolOffered = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/libs/tasks/taskTools', () => ({ taskToolOffered }));
// Who is offered photogrammetry: usePhotogrammetry.spec
const photogrammetryOffer = vi.hoisted(() => vi.fn(() => ({ visible: true, disabledReason: '' })));
vi.mock('@/composables/usePhotogrammetry', () => ({ photogrammetryOffer }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: { isLoggedIn: () => true, features: { get: () => false, value: () => null } } }));
const canBuildFile = vi.hoisted(() => vi.fn(() => false));
const isBuildComplete = vi.hoisted(() => vi.fn(() => false));
vi.mock('@/libs/build/buildHelpers', () => ({
    isBuildableFile: () => false, hasActiveBuild: () => false, canBuildFile, buildFile: vi.fn(), isFileBuilt: vi.fn(), isBuildComplete
}));

const raster = path => ({ path: `ddb://h/org/ds/${path}`, entry: { path, type: ddb.entry.type.GEORASTER } });
const selection = [{ path: 'a.jpg', entry: { path: 'a.jpg', type: ddb.entry.type.IMAGE } }];

// `access` is a level of the user (0 Read Only, 1 Read/Write, 2 Read/Write/Delete, 3 Admin), true for a writer, false for a reader
function menu(access, selected = selection) {
    const emit = vi.fn();
    const level = typeof access === 'number' ? access : (access ? 2 : 0);
    const items = buildStandardContextMenu({ getSelectedEntries: () => selected, permissions: permissionsOfLevel(level), dataset: null, emit });
    const all = items.flatMap(i => (i.items ? [i, ...i.items] : [i]));
    const byLabel = label => all.find(i => i.label === label);
    return { emit, all, byLabel, tools: items.find(i => i.label === 'Tools') };
}

const visible = item => !!item && (item.isVisible === undefined || item.isVisible());

describe('Run photogrammetry', () => {
    beforeEach(() => setActivePinia(createPinia()));

    it('is in Tools for a selection, and gives it to the page', () => {
        const { byLabel, emit, tools } = menu(true);
        const item = byLabel('Run photogrammetry');
        expect(tools.items).toContain(item);
        expect(visible(item)).toBe(true);
        expect(item.isEnabled()).toBe(true);
        item.click();
        expect(emit).toHaveBeenCalledWith('runPhotogrammetry', selection);
        expect(visible(menu(true, []).byLabel('Run photogrammetry'))).toBe(false);
    });

    it('is disabled with the reason when the plan leaves the tool out', () => {
        const item = menu(true).byLabel('Run photogrammetry');
        photogrammetryOffer.mockReturnValue({ visible: true, disabledReason: 'Not in your plan.' });
        expect(item.isEnabled()).toBe(false);
        expect(item.disabledReason()).toBe('Not in your plan.');
        photogrammetryOffer.mockReturnValue({ visible: true, disabledReason: '' });
    });
});

describe('the context menu of a dataset the user can only read', () => {
    beforeEach(() => setActivePinia(createPinia()));

    it('offers the copy to another dataset, with no Transfer item, and the action opens the dialog', () => {
        const { byLabel, emit } = menu(false);
        expect(byLabel('Transfer')).toBeUndefined();
        const copy = byLabel('Copy to another dataset...');
        expect(visible(copy)).toBe(true);
        expect(copy.icon).toBe('fa-solid fa-copy');
        copy.click();
        expect(emit).toHaveBeenCalledWith('transferSelectedItems');
    });

    it('has no Cut, Paste or Delete', () => {
        const { byLabel } = menu(false);
        expect(visible(byLabel('Cut'))).toBe(false);
        expect(visible(byLabel('Paste'))).toBe(false);
        expect(visible(byLabel('Delete'))).toBe(false);
        expect(visible(byLabel('Copy'))).toBe(true);
    });
});

describe('the context menu of a dataset the user can write', () => {
    beforeEach(() => setActivePinia(createPinia()));

    // canBuildFile says no for a file that is being built, that is not buildable, or that waits for files
    it('offers Build for one file a build can be offered for, to a writer only', () => {
        canBuildFile.mockReturnValue(true);
        expect(visible(menu(true).byLabel('Build'))).toBe(true);
        expect(canBuildFile).toHaveBeenLastCalledWith(null, selection[0]);
        expect(visible(menu(false).byLabel('Build'))).toBe(false);

        canBuildFile.mockReturnValue(false);
        expect(visible(menu(true).byLabel('Build'))).toBe(false);
    });

    it('offers the same copy to another dataset (the dialog offers Delete source) and Cut, with no Transfer item', () => {
        const { byLabel } = menu(true);
        expect(byLabel('Transfer')).toBeUndefined();
        expect(visible(byLabel('Copy to another dataset...'))).toBe(true);
        expect(byLabel('Copy to another dataset...').icon).toBe('fa-solid fa-copy');
        expect(visible(byLabel('Cut'))).toBe(true);
    });
});

describe('the copy of a nested dataset to another dataset', () => {
    beforeEach(() => setActivePinia(createPinia()));
    const root = { path: 'ddb://h/org/ds', entry: { path: '', type: ddb.entry.type.DRONEDB } };
    const nested = { path: 'ddb://h/org/ds/test', entry: { path: 'test', type: ddb.entry.type.DRONEDB } };

    // The Registry refuses a DroneDB entry (the dataset or a nested one): the dataset has no item, a nested one has it off
    it('is not offered for the dataset itself and is off for a nested dataset, alone or in a selection', () => {
        expect(visible(menu(true, [root]).byLabel('Copy to another dataset...'))).toBe(false);
        const alone = menu(true, [nested]).byLabel('Copy to another dataset...');
        expect(visible(alone)).toBe(true);
        expect(alone.isEnabled()).toBe(false);
        expect(menu(true, [...selection, nested]).byLabel('Copy to another dataset...').isEnabled()).toBe(false);
        expect(menu(true, selection).byLabel('Copy to another dataset...').isEnabled()).toBe(true);
    });
});

describe('Rescan in the Tools menu', () => {
    const folder = { path: 'ddb://h/org/ds/photos', entry: { path: 'photos', type: ddb.entry.type.DIRECTORY } };
    const root = { path: 'ddb://h/org/ds', entry: { path: '', type: ddb.entry.type.DRONEDB } };
    const rescan = (...args) => menu(...args).tools.items.find(i => i.label === 'Rescan');

    beforeEach(() => {
        setActivePinia(createPinia());
        taskToolOffered.mockReturnValue(true);
    });

    it('is offered to a writer for a file, with the glyph of the dataset rescan, and is not a danger item', () => {
        const item = rescan(true);
        expect(visible(item)).toBe(true);
        expect(item.icon).toBe(RESCAN_ICON);
        expect(item.group).toBeUndefined();
        expect(taskToolOffered).toHaveBeenCalledWith('rescan-entries');
    });

    it('is not offered to a reader', () => {
        expect(visible(rescan(false))).toBe(false);
    });

    it('is offered for a folder and for a mixed selection, and emits the whole selection', () => {
        const mixed = [...selection, folder];
        const { tools, emit } = menu(true, mixed);
        const item = tools.items.find(i => i.label === 'Rescan');
        expect(visible(item)).toBe(true);
        item.click();
        expect(emit).toHaveBeenCalledWith('rescanEntries', mixed);
    });

    it('is not offered when the dataset itself is selected, alone or with others', () => {
        expect(visible(rescan(true, [root]))).toBe(false);
        expect(visible(rescan(true, [...selection, root]))).toBe(false);
    });

    it('is offered for a nested dataset: a folder of this dataset with a .ddb of its own', () => {
        const nested = { path: 'ddb://h/org/ds/test', entry: { path: 'test', type: ddb.entry.type.DRONEDB } };
        expect(visible(rescan(true, [nested]))).toBe(true);
    });

    it('is not offered for an empty selection', () => {
        expect(visible(rescan(true, []))).toBe(false);
    });

    it('is hidden when the server does not offer the tool', () => {
        taskToolOffered.mockReturnValue(false);
        expect(visible(rescan(true))).toBe(false);
    });
});

describe('Set Coordinate System in the Tools menu', () => {
    const T = ddb.entry.type;
    const item = (path, type) => ({ path: `ddb://h/org/ds/${path}`, entry: { path, type } });
    const tif = item('a.tif', T.IMAGE);
    const cog = item('Sub/b.COG', T.GEORASTER);
    const drawing = item('plan.dxf', T.VECTOR);
    const setCrs = (...args) => menu(...args).tools.items.find(i => i.label === 'Set Coordinate System');

    beforeEach(() => {
        setActivePinia(createPinia());
        taskToolOffered.mockReturnValue(true);
    });

    it('is offered to a writer for one TIFF that is no georaster yet, for a selection of rasters, and for one drawing', () => {
        expect(visible(setCrs(1, [tif]))).toBe(true);
        expect(visible(setCrs(1, [tif, cog]))).toBe(true);
        expect(visible(setCrs(1, [item('p.TIFF', T.PANORAMA)]))).toBe(true);
        expect(visible(setCrs(1, [drawing]))).toBe(true);
        expect(taskToolOffered).toHaveBeenCalledWith('set-raster-crs');
    });

    it('is not offered to a reader', () => {
        expect(visible(setCrs(0, [tif]))).toBe(false);
        expect(visible(setCrs(0, [drawing]))).toBe(false);
    });

    it('is not offered for a selection of drawings and rasters, of files the tool does not take, or of more than 100 files', () => {
        expect(visible(setCrs(1, [drawing, tif]))).toBe(false);
        expect(visible(setCrs(1, [drawing, drawing]))).toBe(false);
        expect(visible(setCrs(1, [item('a.jp2', T.GEORASTER)]))).toBe(false);
        expect(visible(setCrs(1, [item('a.tif', T.GEOIMAGE)]))).toBe(false);
        expect(visible(setCrs(1, [tif, item('a.jpg', T.IMAGE)]))).toBe(false);
        expect(visible(setCrs(1, []))).toBe(false);
        const files = n => Array.from({ length: n }, (_, i) => item(`f${i}.tif`, T.IMAGE));
        expect(visible(setCrs(1, files(100)))).toBe(true);
        expect(visible(setCrs(1, files(101)))).toBe(false);
    });

    it('is offered for a drawing without the tool of rasters, and not for rasters without it', () => {
        taskToolOffered.mockReturnValue(false);
        expect(visible(setCrs(1, [drawing]))).toBe(true);
        expect(visible(setCrs(1, [tif]))).toBe(false);
    });

    it('emits the drawing as it is, and the files of a selection of rasters', () => {
        const drawn = menu(1, [drawing]);
        drawn.tools.items.find(i => i.label === 'Set Coordinate System').click();
        expect(drawn.emit).toHaveBeenCalledWith('setCrs', drawing);
        const rasters = menu(1, [tif, cog]);
        rasters.tools.items.find(i => i.label === 'Set Coordinate System').click();
        expect(rasters.emit).toHaveBeenCalledWith('setCrs', [tif, cog]);
    });
});

describe('the shortcuts the menu names', () => {
    beforeEach(() => setActivePinia(createPinia()));

    it('are only the keys the dataset page binds: Ctrl/Cmd+C, +X, +V and +A, F2 and Delete', () => {
        const { all } = menu(true);
        const named = Object.fromEntries(all.filter(i => i.accelerator).map(i => [i.label, i.accelerator]));
        expect(named).toEqual({ Rename: 'F2', Copy: 'CmdOrCtrl+C', Cut: 'CmdOrCtrl+X', Paste: 'CmdOrCtrl+V', 'Select all': 'CmdOrCtrl+A', Delete: 'Delete' });
    });
});

describe('the map entries of the context menu', () => {
    const dataset = { org: 'org', ds: 'ds' };
    const b64 = text => Buffer.from(text).toString('base64');
    const b64url = text => b64(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    function mapMenu(paths, ds = dataset) {
        const selected = paths.map(raster);
        const items = buildStandardContextMenu({ getSelectedEntries: () => selected, permissions: permissionsOfLevel(2), dataset: ds, emit: vi.fn() });
        const byLabel = label => items.find(i => i.label === label);
        return { compareTo: byLabel('Compare to'), compareInMap: byLabel('Compare in Map') };
    }

    beforeEach(() => {
        setActivePinia(createPinia());
        vi.spyOn(window, 'open').mockReturnValue(null);
    });
    afterEach(() => vi.restoreAllMocks());

    it('"Compare to" opens the map of the georaster with the file picker, in a new tab', () => {
        const { compareTo, compareInMap } = mapMenu(['flights/ortho.tif']);
        expect(visible(compareTo)).toBe(true);
        expect(visible(compareInMap)).toBe(false);
        compareTo.click();
        expect(window.open).toHaveBeenCalledWith(`/r/org/ds/view/${encodeURIComponent(b64('flights/ortho.tif'))}/map?pick=1`, '_blank', 'noopener');
    });

    it('"Compare in Map" opens the first file with the others added in list order, in a new tab', () => {
        const { compareTo, compareInMap } = mapMenu(['b/second.tif', 'a/first.tif', 'c/third.tif']);
        expect(visible(compareTo)).toBe(false);
        expect(visible(compareInMap)).toBe(true);
        compareInMap.click();
        expect(window.open).toHaveBeenCalledWith(
            `/r/org/ds/view/${b64('b/second.tif')}/map?add=${b64url('a/first.tif')}&add=${b64url('c/third.tif')}`,
            '_blank', 'noopener');
    });

    it('"Compare in Map" is offered for 2 to the layer limit of georasters only', () => {
        const paths = n => Array.from({ length: n }, (_, i) => `r${i}.tif`);
        expect(visible(mapMenu(paths(2)).compareInMap)).toBe(true);
        expect(visible(mapMenu(paths(MAX_LAYERS)).compareInMap)).toBe(true);
        expect(visible(mapMenu(paths(MAX_LAYERS + 1)).compareInMap)).toBe(false);
    });

    it('offers neither without a dataset', () => {
        const { compareTo, compareInMap } = mapMenu(['a.tif', 'b.tif'], null);
        expect(visible(compareTo)).toBe(false);
        expect(visible(compareInMap)).toBe(false);
    });

    it('offers neither when a file of the selection is not a georaster', () => {
        const selected = [raster('a.tif'), { path: 'ddb://h/org/ds/b.jpg', entry: { path: 'b.jpg', type: ddb.entry.type.IMAGE } }];
        const items = buildStandardContextMenu({ getSelectedEntries: () => selected, permissions: permissionsOfLevel(2), dataset, emit: vi.fn() });
        expect(visible(items.find(i => i.label === 'Compare in Map'))).toBe(false);
    });
});

describe('the Edit entry of the context menu', () => {
    beforeEach(() => setActivePinia(createPinia()));

    function editOf(path) {
        const selected = [{ path: `ddb://h/org/ds/${path}`, entry: { path, type: ddb.entry.type.VECTOR, size: 1024 } }];
        const items = buildStandardContextMenu({ getSelectedEntries: () => selected, permissions: permissionsOfLevel(2), dataset: null, emit: vi.fn() });
        return items.flatMap(i => (i.items ? [i, ...i.items] : [i])).find(i => i.label === 'Edit');
    }

    it('is not offered for a binary vector file (KMZ)', () => {
        expect(visible(editOf('places.kmz'))).toBe(false);
    });

    it('is offered for a text vector file (KML)', () => {
        expect(visible(editOf('places.kml'))).toBe(true);
    });
});

describe('the Open items of the context menu (the viewer table)', () => {
    beforeEach(() => setActivePinia(createPinia()));

    const opens = (type, path) => {
        const selected = [{ path: `ddb://h/org/ds/${path}`, entry: { path, type } }];
        return buildStandardContextMenu({ getSelectedEntries: () => selected, permissions: permissionsOfLevel(2), dataset: null, emit: vi.fn() })
            .filter(i => visible(i) && /^Open\b/.test(i.label || ''));
    };

    it('a PDF has exactly one Open item, with a Font Awesome PDF icon', () => {
        const items = opens(ddb.entry.type.GENERIC, 'docs/report.pdf');
        expect(items.map(i => i.label)).toEqual(['Open']);
        expect(items[0].icon).toBe('fa-regular fa-file-pdf');
    });

    it('3D Tiles have an Open 3D Tiles item at the top level, which opens the 3D viewer', () => {
        const items = opens(ddb.entry.type.TILES3D, 'the-limes-test.3tz');
        expect(items.map(i => i.label)).toEqual(['Open 3D Tiles']);
    });

    it('offers Open Map for every map-viewable type, not for a drawing without geolocation', () => {
        for (const type of [ddb.entry.type.GEORASTER, ddb.entry.type.GEOIMAGE, ddb.entry.type.POINTCLOUD, ddb.entry.type.VECTOR, ddb.entry.type.GEOVIDEO]) {
            expect(opens(type, 'f.x').map(i => i.label)).toContain('Open Map');
        }
        const local = [{ path: 'ddb://h/org/ds/site.dxf', entry: { path: 'site.dxf', type: ddb.entry.type.VECTOR, properties: { georeferenced: false } } }];
        const items = buildStandardContextMenu({ getSelectedEntries: () => local, permissions: permissionsOfLevel(2), dataset: null, emit: vi.fn() });
        expect(items.filter(visible).map(i => i.label)).not.toContain('Open Map');
        expect(items.filter(visible).map(i => i.label)).toContain('Open Drawing');
    });

    it('a photo keeps its Open (the lightbox) next to Open Map', () => {
        expect(opens(ddb.entry.type.GEOIMAGE, 'a.jpg').map(i => i.label)).toEqual(['Open', 'Open Map']);
    });
});

describe('the background menu (nothing selected)', () => {
    beforeEach(() => setActivePinia(createPinia()));

    it('has the folder actions only: New folder, Upload, Select all, Refresh, and Paste with something to paste', () => {
        const emit = vi.fn();
        const items = buildStandardContextMenu({ getSelectedEntries: () => [], permissions: permissionsOfLevel(2), dataset: null, emit, clipboardEmpty: () => false })
            .filter(i => (i.items ? i.items.some(visible) : visible(i)));
        expect(items.map(i => i.label)).toEqual(['Paste', 'New folder', 'Upload', 'Select all', 'Refresh']);
        items.find(i => i.label === 'Select all').click();
        expect(emit).toHaveBeenCalledWith('selectAll');
    });

    it('offers a reader Select all and Refresh', () => {
        const items = buildStandardContextMenu({ getSelectedEntries: () => [], permissions: permissionsOfLevel(0), dataset: null, emit: vi.fn() })
            .filter(i => (i.items ? i.items.some(visible) : visible(i)));
        expect(items.map(i => i.label)).toEqual(['Select all', 'Refresh']);
    });
});

describe('the folder actions in the menu of a selection', () => {
    beforeEach(() => setActivePinia(createPinia()));

    it('offers New folder and Select all, which a full list leaves no empty area to reach', () => {
        const emit = vi.fn();
        const files = [...selection, { path: 'b.jpg', entry: { path: 'b.jpg', type: ddb.entry.type.IMAGE } }];
        const items = buildStandardContextMenu({ getSelectedEntries: () => selection, getFiles: () => files, permissions: permissionsOfLevel(2), dataset: null, emit });
        const labels = items.filter(visible).map(i => i.label);
        expect(labels).toContain('New folder');
        expect(labels).toContain('Select all');
        expect(labels).not.toContain('Upload');
        expect(labels).not.toContain('Refresh');
        items.find(i => i.label === 'New folder').click();
        expect(emit).toHaveBeenCalledWith('createFolder');
    });

    it('leaves New folder out for a reader', () => {
        const items = buildStandardContextMenu({ getSelectedEntries: () => selection, permissions: permissionsOfLevel(0), dataset: null, emit: vi.fn() });
        expect(items.filter(visible).map(i => i.label)).not.toContain('New folder');
    });
});

describe('the order of the context menu', () => {
    beforeEach(() => setActivePinia(createPinia()));

    it('goes Open, Edit, Share & download, Organize, the folder, Tools, and ends with Delete, marked as dangerous', () => {
        const { all } = menu(true);
        const top = buildStandardContextMenu({ getSelectedEntries: () => selection, permissions: permissionsOfLevel(2), dataset: null, emit: vi.fn() })
            .filter(i => (i.items ? i.items.some(visible) : visible(i)));
        const groups = top.map(i => i.group).filter((g, i, a) => a[i - 1] !== g);
        expect(groups).toEqual(['open', 'edit', 'share', 'organize', 'folder', 'tools', 'danger']);
        expect(top[top.length - 1]).toMatchObject({ label: 'Delete', danger: true });
        expect(all.filter(i => i.danger).map(i => i.label)).toEqual(['Delete']);
    });
});

// Each guarded item is in the menu exactly when the permission matrix allows its row at the user's level
describe('the items of the menu at each level of the user', () => {
    beforeEach(() => {
        setActivePinia(createPinia());
        canBuildFile.mockReturnValue(true);
        taskToolOffered.mockReturnValue(true);
    });
    const LEVELS = [[0, 'Read Only'], [1, 'Read/Write'], [2, 'Read/Write/Delete'], [3, 'Admin']];
    const textFile = path => [{ path: `ddb://h/org/ds/${path}`, entry: { path, type: ddb.entry.type.GENERIC } }];

    describe.each(LEVELS)('%s (%s)', (level, name) => {
        const allows = action => can(action, permissionsOfLevel(level));

        it.each(['track.gpx', 'area.geojson'])('shows Edit for %s exactly when the user may edit', path => {
            const edit = menu(level, textFile(path)).byLabel('Edit');
            expect(visible(edit), name).toBe(allows('entry.edit'));
        });

        it('shows Build exactly when the user may build', () => {
            expect(visible(menu(level).byLabel('Build')), name).toBe(allows('entry.build'));
        });

        it('shows Rename, Cut, Upload, New folder and Delete exactly when their rows allow them', () => {
            const { byLabel } = menu(level);
            expect(visible(byLabel('Rename'))).toBe(allows('entry.move'));
            expect(visible(byLabel('Cut'))).toBe(allows('entry.move'));
            expect(visible(byLabel('New folder'))).toBe(allows('entry.createFolder'));
            expect(visible(byLabel('Delete'))).toBe(allows('entry.delete'));
        });

        it('shows the one copy to another dataset to everyone who can read the dataset, and no Transfer item', () => {
            const { byLabel } = menu(level);
            expect(visible(byLabel('Copy to another dataset...'))).toBe(allows('entry.copyToDataset'));
            expect(visible(byLabel('Copy to another dataset...'))).toBe(true);
            expect(byLabel('Transfer')).toBeUndefined();
        });
    });

    it('offers no copy to another dataset to a context that has no right to read the dataset', () => {
        const emit = vi.fn();
        const items = buildStandardContextMenu({ getSelectedEntries: () => selection, dataset: null, emit });
        const all = items.flatMap(i => (i.items ? [i, ...i.items] : [i]));
        expect(visible(all.find(i => i.label === 'Copy to another dataset...'))).toBe(false);
    });

    it('shows nothing that is guarded to a context without permissions', () => {
        const emit = vi.fn();
        const items = buildStandardContextMenu({ getSelectedEntries: () => textFile('track.gpx'), dataset: null, emit });
        const all = items.flatMap(i => (i.items ? [i, ...i.items] : [i]));
        for (const label of ['Edit', 'Build', 'Rename', 'Cut', 'Delete', 'New folder']) {
            expect(visible(all.find(i => i.label === label)), label).toBe(false);
        }
    });
});

// The thumbnail of a raster is drawn from its build: the Registry answers 404 for it until the build has finished, so a
// raster that is not built cannot give the dataset its cover yet
describe('Set as Dataset Thumbnail', () => {
    beforeEach(() => setActivePinia(createPinia()));
    const COG = { role: 'raster.cog', url: '/orgs/org/ds/ds/build/ortho.tif' };
    const item = selected => menu(3, [selected]).byLabel('Set as Dataset Thumbnail');

    it('is offered for a photo and for a raster that is built', () => {
        expect(visible(item(selection[0]))).toBe(true);
        const built = raster('ortho.tif');
        built.entry.artifacts = [COG];
        expect(visible(item(built))).toBe(true);
    });

    it('is not offered for a video, with or without a cover picture', () => {
        const video = { path: 'a.mp4', entry: { path: 'a.mp4', type: ddb.entry.type.VIDEO, properties: { hasCover: true } } };
        expect(visible(item(video))).toBe(false);
    });

    it('is not offered for a raster that is not built yet, has a build on its way, or whose build failed', () => {
        expect(visible(item(raster('new.tif')))).toBe(false);
        for (const buildStatus of ['queued', 'building', 'pending', 'failed']) {
            const unbuilt = raster('ortho.tif');
            Object.assign(unbuilt.entry, { buildStatus, artifacts: [COG] });
            expect(visible(item(unbuilt)), buildStatus).toBe(false);
        }
    });
});

describe('the downloads and the copy to another dataset of the menu and a share link that hides the download buttons', () => {
    const T = ddb.entry.type;
    const cog = { role: ArtifactRole.RASTER_COG, downloadName: 'ortho.cog.tif' };

    beforeEach(() => {
        setActivePinia(createPinia());
        taskToolOffered.mockReturnValue(true);
        isBuildComplete.mockReturnValue(true);
    });
    afterEach(() => isBuildComplete.mockReturnValue(false));

    it.each([
        ['a built raster', { path: 'ortho.tif', type: T.GEORASTER, artifacts: [cog] }, ['Download', 'Copy to another dataset...', 'Download COG']],
        ['a splat', { path: 'site.ply', type: T.GAUSSIAN_SPLAT }, ['Download', 'Copy to another dataset...', 'Download original']],
        ['an ODM project folder', { path: 'odm', type: T.DIRECTORY }, ['Download', 'Copy to another dataset...', 'Export splat training data']]
    ])('leaves out those of %s once the root entry says so, with their separator', (_name, entry, downloads) => {
        const { all, tools } = menu(false, [{ path: `ddb://h/org/ds/${entry.path}`, entry }]);
        const shown = () => all.filter(i => /^(Download|Export splat|Copy to another)/.test(i.label ?? '') && visible(i)).map(i => i.label);
        expect(shown()).toEqual(downloads);

        useDatasetSessionStore().setRootEntry({ path: 'ddb://h/org/ds', properties: { sharedLink: { hideDownloads: true, expiresAt: null } } });
        expect(shown()).toEqual([]);
        expect(tools.items.filter(i => i.type === 'separator' && visible(i))).toEqual([]);
    });
});
