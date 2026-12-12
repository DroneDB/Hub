/**
 * A delete or a move changes other entries than those it names: deleting the .dbf of a shapefile drops the build of its
 * .shp. The page read nothing again, kept the .shp as built, and its Build opened "Rebuild File: This file is already
 * ready for visualization". After a delete or a move the folders it touched are read again (the list of the folder,
 * through the page's listing), and a selected item stays selected with its fresh entry.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { effectScope, ref } from 'vue';
import ddb from 'ddb';

vi.mock('@/libs/build/buildManager', () => ({ default: { on: vi.fn(), off: vi.fn(), onFilesAdded: vi.fn() } }));
vi.mock('@/libs/eventBus', () => ({ default: { emit: vi.fn(), on: vi.fn(), off: vi.fn() } }));
vi.mock('@/composables/useNotify', () => ({ useNotify: () => ({ success: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock('@/features/dataset/dialogs/SettingsDialog.vue', () => ({ default: {} }));
vi.mock('@/features/dataset/ShareEmbed.vue', () => ({ default: {} }));

const { useDatasetListing } = await import('./useDatasetListing');
const { useDatasetActions } = await import('./useDatasetActions');
const { useDialogs } = await import('./useDialogs');
const { itemFor } = await import('@/libs/dataset/explorerItems');
const { isBuilt } = await import('@/libs/build/entryBuild');

const T = ddb.entry.type;
const GPKG = { role: 'vector.gpkg', url: '/orgs/o/ds/d/build/h1/vec/A010101.gpkg' };
const SHP = 'shapes/A010101.shp';
const DBF = 'shapes/A010101.dbf';
const built = { path: SHP, hash: 'h1', type: T.VECTOR, size: 10, artifacts: [GPKG] };
// What the server lists for the .shp once its .dbf is gone: its build dropped, nothing built
const dropped = { path: SHP, hash: 'h1', type: T.VECTOR, size: 10, buildStatus: 'queued' };
const generic = path => ({ path, hash: `h-${path}`, type: T.GENERIC, size: 1 });

let server;
let dataset;
let listing;
let actions;
let dialogs;

beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    // The server's folders, as the list API answers them
    server = { shapes: [built, generic(DBF), generic('shapes/A010101.prj')], old: [], '': [{ path: 'shapes', type: T.DIRECTORY }] };
    dataset = {
        org: 'o', ds: 'd',
        remoteUri: path => `ddb://h/o/d/${path}`,
        list: vi.fn(async folder => server[folder || ''] ?? []),
        listOne: vi.fn(),
        deleteObjs: vi.fn(async paths => ({ deleted: paths })),
        moveObj: vi.fn(async (from, to) => ({ ...generic(to) }))
    };
    listing = effectScope().run(() => useDatasetListing(dataset));
    listing.currentPath.value = 'shapes';
    listing.put(server.shapes.map(e => itemFor(dataset, { ...e })));
    dialogs = useDialogs();
    actions = useDatasetActions({
        dataset, listing, dialogs, busy: ref(false), canWrite: ref(true), route: { org: 'o', ds: 'd' }, openItem: vi.fn(), refresh: vi.fn()
    });
});

/** Delete, as the page does: asked, then confirmed; resolves once the page is no longer busy with it */
async function deleteConfirmed(files) {
    const busy = actions.remove(files);
    dialogs.stack.value[0].finish('confirm');
    await busy;
    await vi.waitFor(() => expect(dataset.deleteObjs).toHaveBeenCalled());
    for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0));
}

const shp = () => listing.files.value.find(f => f.entry.path === SHP);
const itemAt = path => listing.files.value.find(f => f.entry.path === path);

describe('after a delete', () => {
    it('reads the folder again: the shapefile whose .dbf was deleted is no longer built, and stays selected', async () => {
        shp().selected = true;
        expect(isBuilt(shp().entry)).toBe(true);
        server.shapes = [dropped, generic('shapes/A010101.prj')];
        await deleteConfirmed([itemAt(DBF)]);

        expect(dataset.deleteObjs).toHaveBeenCalledWith([DBF]);
        expect(dataset.list).toHaveBeenCalledWith('shapes');
        expect(isBuilt(shp().entry)).toBe(false);
        expect(shp().entry.buildStatus).toBe('queued');
        expect(shp().selected).toBe(true);
        expect(listing.files.value.map(f => f.entry.path)).toEqual(['shapes/A010101.prj', SHP]);
    });

    it('reads nothing when nothing was deleted', async () => {
        dataset.deleteObjs.mockResolvedValue({ deleted: [], failed: { [DBF]: 'locked' } });
        await deleteConfirmed([itemAt(DBF)]);
        expect(dataset.list).not.toHaveBeenCalled();
    });

    it('does not read a folder on show that was deleted: the folder that opens in its place is read as it opens', async () => {
        await deleteConfirmed([itemFor(dataset, { path: 'shapes', type: T.DIRECTORY })]);
        expect(dataset.list).not.toHaveBeenCalled();
    });
});

describe('after a move', () => {
    it('reads the folder on show, and the folder the entry went to for the tree', async () => {
        server.shapes = [dropped, generic('shapes/A010101.prj')];
        server.old = [generic('old/A010101.dbf')];
        await actions.move(itemAt(DBF), itemFor(dataset, { path: 'old', type: T.DIRECTORY }));

        expect(dataset.moveObj).toHaveBeenCalledWith(DBF, 'old/A010101.dbf');
        expect(dataset.list.mock.calls.map(c => c[0])).toEqual(['shapes', 'old']);
        expect(isBuilt(shp().entry)).toBe(false);
    });

    it('reads the folders once for a file renamed with its sidecars', async () => {
        server.shapes = [{ ...built, path: 'shapes/B.shp' }, generic('shapes/B.dbf'), generic('shapes/A010101.prj')];
        actions.rename(shp());
        const { renameEntry } = dialogs.stack.value[0].props();
        await renameEntry('shapes/B.shp', { sidecars: [{ oldPath: DBF, newPath: 'shapes/B.dbf' }] });

        expect(dataset.moveObj.mock.calls).toEqual([[SHP, 'shapes/B.shp'], [DBF, 'shapes/B.dbf']]);
        expect(dataset.list).toHaveBeenCalledTimes(1);
        expect(dataset.list).toHaveBeenCalledWith('shapes');
        expect(listing.files.value.map(f => f.entry.path)).toEqual(['shapes/A010101.prj', 'shapes/B.dbf', 'shapes/B.shp']);
    });
});
