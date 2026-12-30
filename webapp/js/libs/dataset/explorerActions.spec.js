/**
 * The action registry of the file explorer: one definition per action, so for
 * one selection an action that two surfaces show has the same label and the same enabled state,
 * the menu leaves out what does not apply, and every accelerator a menu shows works.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import ddb from 'ddb';
import {
    EXPLORER_ACTIONS, resolveAction, actionMenuItem, runShortcut, matchesAccelerator, acceleratorLabel,
    ariaKeyShortcuts, openPresentation, ACTION_GROUPS
} from './explorerActions';
import { explorerTools } from './explorerTools';
import { buildStandardContextMenu } from '@/libs/contextMenuItems';
import { Features } from '@/libs/features';
import { can, permissionsOfLevel } from '@/libs/datasetPermissions';
import { useDatasetSessionStore } from '@/stores/datasetSession';

vi.mock('@/libs/build/buildManager', () => ({ default: { getBuildState: () => null }, BUILD_STATES: {} }));
vi.mock('@/libs/tasks/taskMonitor', () => ({ default: {}, RESCAN_ENTRIES_TOOL_ID: 'rescan-entries' }));
const flags = vi.hoisted(() => new Set());
vi.mock('@/libs/api/sharedRegistry', () => ({ default: { isLoggedIn: () => true, features: { get: name => flags.has(name), value: () => null } } }));
vi.mock('@/libs/build/buildHelpers', () => ({
    isBuildableFile: () => false, hasActiveBuild: () => false, canBuildFile: () => false, buildFile: vi.fn(), isFileBuilt: vi.fn(), isBuildComplete: () => false
}));

const T = ddb.entry.type;
const file = (type, path) => ({ path: `ddb://h/o/d/${path}`, entry: { type, path, size: 10 } });

// `level` is the organization level of the user (0 Read Only, 1 Read/Write, 2 Read/Write/Delete, 3 Admin)
function context(selected, { level = 2, files = selected, clipboardEmpty = false } = {}) {
    return {
        getSelectedEntries: () => selected, getFiles: () => files, permissions: permissionsOfLevel(level), dataset: { org: 'o', ds: 'd' },
        viewMode: 'table', expandedGrid: false, selectAll: vi.fn(), emit: vi.fn(), clipboardEmpty: () => clipboardEmpty
    };
}

/** The shown items of the menu (submenus flattened), as ContextMenu.vue filters them. */
function menu(ctx) {
    const shown = i => i.isVisible === undefined || i.isVisible();
    return buildStandardContextMenu(ctx)
        .flatMap(i => (i.items ? [i, ...i.items] : [i]))
        .filter(i => i.type !== 'separator' && shown(i));
}

const key = (k, mods = {}) => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, preventDefault: vi.fn(), ...mods });

const SELECTIONS = {
    none: [],
    image: [file(T.IMAGE, 'a.jpg')],
    raster: [file(T.GEORASTER, 'ortho.tif')],
    cloud: [file(T.POINTCLOUD, 'cloud.laz')],
    pdf: [file(T.GENERIC, 'report.pdf')],
    tiles: [file(T.TILES3D, 'the-limes-test.3tz')],
    folder: [file(T.DIRECTORY, 'images')],
    several: [file(T.IMAGE, 'a.jpg'), file(T.GEOIMAGE, 'b.jpg')],
    dataset: [file(T.DRONEDB, '')]
};

describe('the action registry', () => {
    beforeEach(() => setActivePinia(createPinia()));

    it('defines each action once, with a known group', () => {
        const ids = EXPLORER_ACTIONS.map(a => a.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const a of EXPLORER_ACTIONS) expect(ACTION_GROUPS).toContain(a.group);
    });

    describe.each([2, 0])('at level %s', level => {
        it.each(Object.keys(SELECTIONS))('an action on the toolbar and in the menu has the same label and enabled state (%s)', name => {
            const ctx = context(SELECTIONS[name], { level, files: [...SELECTIONS[name], file(T.IMAGE, 'other.jpg')] });
            const tools = explorerTools(ctx).filter(t => t.title);
            const items = menu(ctx).filter(i => i.id);
            let shared = 0;
            for (const item of items) {
                const tool = tools.find(t => t.id === item.id);
                if (!tool) continue;
                shared++;
                expect(item.label).toBe(tool.title);
                expect(item.isEnabled()).toBe(!tool.disabled);
            }
            if (name !== 'dataset' && name !== 'none') expect(shared).toBeGreaterThan(0);
        });
    });

    it('every accelerator it names is bound: a keydown runs the action, Ctrl/Cmd+V is the paste event', () => {
        const withKeys = EXPLORER_ACTIONS.filter(a => a.accelerator);
        expect(withKeys.map(a => [a.id, a.accelerator])).toEqual([
            ['rename', 'F2'], ['copy', 'CmdOrCtrl+C'], ['cut', 'CmdOrCtrl+X'], ['paste', 'CmdOrCtrl+V'], ['select-all', 'CmdOrCtrl+A'], ['delete', 'Delete']
        ]);
        const sel = [file(T.IMAGE, 'a.jpg')];
        const events = { rename: 'moveSelectedItems', copy: 'copySelectedItems', cut: 'cutSelectedItems', delete: 'deleteSelecteditems' };
        // Select all has something to select: another file is on show
        const more = { files: [...sel, file(T.IMAGE, 'b.jpg')] };
        for (const action of withKeys.filter(a => !a.pasteEvent)) {
            const ctx = context(sel, more);
            const [k, ...mods] = action.accelerator.split('+').reverse();
            const e = key(k.toLowerCase(), mods.length ? { ctrlKey: true } : {});
            expect(runShortcut(e, ctx)).toBe(true);
            expect(e.preventDefault).toHaveBeenCalled();
            if (action.id === 'select-all') expect(ctx.selectAll).toHaveBeenCalledWith(true);
            else expect(ctx.emit).toHaveBeenCalledWith(events[action.id]);
            // Cmd on a Mac
            if (mods.length) {
                const mac = context(sel, more);
                expect(runShortcut(key(k.toLowerCase(), { metaKey: true }), mac)).toBe(true);
            }
        }
        // The paste accelerator is the browser's paste event (useDatasetShortcuts), never a keydown
        expect(runShortcut(key('v', { ctrlKey: true }), context(sel))).toBe(false);
    });

    it('a shortcut follows the rules of the menu: no Delete or Cut for a reader, nothing on the dataset itself', () => {
        const reader = context([file(T.IMAGE, 'a.jpg')], { level: 0 });
        expect(runShortcut(key('Delete'), reader)).toBe(false);
        expect(runShortcut(key('x', { ctrlKey: true }), reader)).toBe(false);
        expect(runShortcut(key('c', { ctrlKey: true }), reader)).toBe(true);

        const root = context(SELECTIONS.dataset);
        expect(runShortcut(key('Delete'), root)).toBe(false);
        expect(runShortcut(key('c', { ctrlKey: true }), root)).toBe(false);
        expect(root.emit).not.toHaveBeenCalled();
        expect(runShortcut(key('Delete'), context([]))).toBe(false);
    });

    // Each guarded action is on every surface exactly when the permission matrix allows its row at the user's level
    describe('the guarded actions at each level of the user', () => {
        const LEVELS = [[0, 'Read Only'], [1, 'Read/Write'], [2, 'Read/Write/Delete'], [3, 'Admin']];
        const ROWS = {
            rename: 'entry.move', cut: 'entry.move', paste: 'entry.upload', upload: 'entry.upload', 'new-folder': 'entry.createFolder', delete: 'entry.delete'
        };
        const image = () => [file(T.IMAGE, 'a.jpg')];

        describe.each(LEVELS)('%s (%s)', (level, name) => {
            it.each(Object.entries(ROWS))('%s is shown exactly when %s allows it, on each of its surfaces', (id, row) => {
                const ctx = context(image(), { level });
                const definition = EXPLORER_ACTIONS.find(a => a.id === id);
                for (const surface of definition.surfaces) {
                    expect(resolveAction(id, ctx, surface).visible, `${name}: ${id} on ${surface}`).toBe(can(row, permissionsOfLevel(level)));
                }
            });

            it('runs the Delete key only from a level that may delete', () => {
                const ctx = context(image(), { level });
                expect(runShortcut(key('Delete'), ctx)).toBe(level >= 2);
                expect(ctx.emit).toHaveBeenCalledTimes(level >= 2 ? 1 : 0);
            });

            it('has Delete in the menu and in the panel of a selection only from a level that may delete', () => {
                const ctx = context([file(T.IMAGE, 'a.jpg'), file(T.IMAGE, 'b.jpg')], { level });
                expect(menu(ctx).some(i => i.id === 'delete')).toBe(level >= 2);
                expect(resolveAction('delete', ctx, 'panel').visible).toBe(level >= 2);
                const tool = explorerTools(ctx).find(t => t.id === 'delete');
                expect(!!tool).toBe(level >= 2);
            });
        });

        it('shows none of them for a context without permissions', () => {
            const ctx = { ...context(image()), permissions: undefined };
            for (const id of Object.keys(ROWS)) expect(resolveAction(id, ctx, 'menu').visible, id).toBe(false);
            expect(runShortcut(key('Delete'), ctx)).toBe(false);
        });
    });

    it('on a Mac, Delete is the delete key (Backspace) or fn+delete, shown as ⌫', () => {
        const sel = [file(T.IMAGE, 'a.jpg')];
        const mac = context(sel);
        expect(runShortcut(key('Backspace'), mac, true)).toBe(true);
        expect(mac.emit).toHaveBeenCalledWith('deleteSelecteditems');
        expect(runShortcut(key('Delete'), context(sel), true)).toBe(true);
        // Elsewhere Backspace is not Delete
        const pc = context(sel);
        expect(runShortcut(key('Backspace'), pc, false)).toBe(false);
        expect(pc.emit).not.toHaveBeenCalled();
        expect(matchesAccelerator('Delete', key('Backspace', { metaKey: true }), true)).toBe(false);
        expect(acceleratorLabel('Delete', true)).toBe('⌫');
        expect(ariaKeyShortcuts('Delete', true)).toBe('Backspace Delete');
        expect(ariaKeyShortcuts('Delete', false)).toBe('Delete');
    });

    it('matches accelerators exactly and writes them for the platform', () => {
        expect(matchesAccelerator('CmdOrCtrl+C', key('C', { ctrlKey: true }))).toBe(true);
        expect(matchesAccelerator('CmdOrCtrl+C', key('c', { ctrlKey: true, shiftKey: true }))).toBe(false);
        expect(matchesAccelerator('CmdOrCtrl+C', key('c'))).toBe(false);
        expect(matchesAccelerator('Delete', key('Delete', { ctrlKey: true }))).toBe(false);
        expect(acceleratorLabel('CmdOrCtrl+C', false)).toBe('Ctrl+C');
        expect(acceleratorLabel('CmdOrCtrl+C', true)).toBe('⌘C');
        expect(acceleratorLabel('Delete', false)).toBe('Delete');
        expect(ariaKeyShortcuts('CmdOrCtrl+X', false)).toBe('Control+X');
        expect(ariaKeyShortcuts('CmdOrCtrl+X', true)).toBe('Meta+X');
    });

    it('resolves a disabled action with its reason, and its run does nothing', () => {
        const ctx = context([]);
        const del = resolveAction('delete', ctx, 'toolbar');
        expect(del).toMatchObject({ visible: true, enabled: false, disabledReason: 'Select the files to delete', danger: true });
        del.run();
        expect(ctx.emit).not.toHaveBeenCalled();
        expect(resolveAction('delete', ctx, 'menu').visible).toBe(false);
        expect(() => resolveAction('nope', ctx, 'menu')).toThrow('Unknown explorer action: nope');
    });

    it('the menu item of an action reads the selection when the menu opens', () => {
        const selected = [];
        const ctx = context(selected);
        const rename = actionMenuItem('rename', ctx);
        expect(rename.isVisible()).toBe(false);
        selected.push(file(T.IMAGE, 'a.jpg'));
        expect(rename.isVisible()).toBe(true);
        rename.click();
        expect(ctx.emit).toHaveBeenCalledWith('moveSelectedItems');
    });

    it('gives the detail panel the Open of the viewer table', () => {
        expect(openPresentation(file(T.GEORASTER, 'o.tif'))).toEqual({ label: 'Open Map', icon: 'fa-solid fa-map' });
        expect(openPresentation(file(T.GENERIC, 'r.pdf'))).toEqual({ label: 'Open', icon: 'fa-regular fa-file-pdf' });
        expect(openPresentation(file(T.IMAGE, 'a.jpg'))).toEqual({ label: 'Open', icon: 'fa-regular fa-folder-open' });
        expect(openPresentation(null).label).toBe('Open');
    });
});

describe('the dataset actions of the header', () => {
    beforeEach(() => { setActivePinia(createPinia()); flags.clear(); });
    const header = (id, ctx) => resolveAction(id, ctx, 'header');
    const HEADER_IDS = ['download', 'share-embed', 'settings'];

    it('are actions of the registry, offered on the header surface', () => {
        expect(EXPLORER_ACTIONS.filter(a => a.surfaces.includes('header')).map(a => a.id).sort()).toEqual([...HEADER_IDS].sort());
    });

    describe.each([2, 0])('at level %s', level => {
        it.each(Object.keys(SELECTIONS).filter(n => n !== 'none'))('an action the header and another surface show has the same label and enabled state (%s)', name => {
            const ctx = context(SELECTIONS[name], { level });
            const tools = explorerTools(ctx);
            for (const id of HEADER_IDS) {
                const a = header(id, ctx);
                const item = actionMenuItem(id, ctx);
                if (EXPLORER_ACTIONS.find(d => d.id === id).surfaces.includes('menu')) {
                    expect(item.isVisible()).toBe(a.visible);
                    if (a.visible) {
                        expect(item.label).toBe(a.label);
                        expect(item.isEnabled()).toBe(a.enabled);
                    }
                }
                const tool = tools.find(t => t.id === id);
                if (tool && a.visible) {
                    expect(tool.title).toBe(a.label);
                    expect(tool.disabled).toBe(!a.enabled);
                }
            }
        });
    });

    it('the header downloads the whole dataset when nothing is selected; the menu of an empty selection has no Download', () => {
        const ctx = context([]);
        const download = header('download', ctx);
        expect(download).toMatchObject({ visible: true, enabled: true, label: 'Download entire dataset' });
        download.run();
        expect(ctx.emit).toHaveBeenCalledWith('downloadItems', []);
        expect(actionMenuItem('download', ctx).isVisible()).toBe(false);
        expect(header('share-embed', ctx).visible).toBe(false);
    });

    it('offers nothing on a dataset that did not load', () => {
        const ctx = { ...context(SELECTIONS.image), unavailable: true, signedIn: true };
        for (const id of HEADER_IDS) expect(header(id, ctx).visible).toBe(false);
    });

    it('Settings is for a signed-in user who may change the settings, not for a reader', () => {
        expect(header('settings', { ...context([], { level: 0 }), signedIn: true }).visible).toBe(false);
        expect(header('settings', { ...context([], { level: 1 }), signedIn: true }).visible).toBe(true);
        expect(header('settings', { ...context([]), signedIn: false }).visible).toBe(false);
        const ctx = { ...context([]), signedIn: true };
        header('settings', ctx).run();
        expect(ctx.emit).toHaveBeenCalledWith('settings');
    });

    it('Download is disabled with its reason while an archive is prepared, or for an anonymous archive the server refuses', () => {
        useDatasetSessionStore().setActiveBulkDownload(true);
        const busy = context(SELECTIONS.image);
        expect(header('download', busy)).toMatchObject({ enabled: false, disabledReason: 'A download archive is being prepared. Please wait for it to complete.' });
        expect(actionMenuItem('download', busy).isEnabled()).toBe(false);
        useDatasetSessionStore().setActiveBulkDownload(false);

        flags.add(Features.DISABLE_ANONYMOUS_BULK_DOWNLOADS);
        const anonymous = sel => ({ ...context(sel), signedIn: false });
        expect(header('download', anonymous([]))).toMatchObject({ enabled: false, disabledReason: 'Login required to download multiple files or the entire dataset' });
        expect(header('download', anonymous(SELECTIONS.folder)).enabled).toBe(false);
        expect(header('download', anonymous(SELECTIONS.several)).enabled).toBe(false);
        expect(header('download', anonymous(SELECTIONS.image)).enabled).toBe(true);
        expect(header('download', { ...context([]), signedIn: true }).enabled).toBe(true);
        const blocked = anonymous(SELECTIONS.folder);
        header('download', blocked).run();
        expect(blocked.emit).not.toHaveBeenCalled();
    });

    // A DroneDB entry with a plain path is a nested dataset: a folder of this dataset with a .ddb of its own. The Registry
    // refuses to rename, move or copy it, and an archive that holds its row fails
    describe('a nested dataset', () => {
        const nested = [file(T.DRONEDB, 'test')];
        const header = (id, ctx) => resolveAction(id, ctx, 'header');

        it('is not renamed: the toolbar disables Rename with the reason, and F2 does nothing', () => {
            const ctx = context(nested);
            const rename = explorerTools(ctx).find(t => t.id === 'rename');
            expect(rename.disabled).toBe(true);
            expect(rename.disabledReason).toMatch(/nested dataset cannot be renamed/);
            expect(actionMenuItem('rename', ctx).isEnabled()).toBe(false);
            expect(runShortcut(key('F2'), ctx)).toBe(false);
            expect(ctx.emit).not.toHaveBeenCalled();
        });

        it('stays a dataset rename for the dataset itself, and an entry rename for a folder', () => {
            for (const sel of [SELECTIONS.dataset, SELECTIONS.folder]) expect(explorerTools(context(sel)).find(t => t.id === 'rename').disabled).toBe(false);
        });

        it('is not copied or cut, and a selection with one is not either', () => {
            for (const sel of [nested, [...nested, file(T.IMAGE, 'a.jpg')]]) {
                const ctx = context(sel);
                expect(actionMenuItem('copy', ctx).isEnabled()).toBe(false);
                expect(actionMenuItem('cut', ctx).isEnabled()).toBe(false);
                expect(runShortcut(key('c', { ctrlKey: true }), ctx)).toBe(false);
                expect(runShortcut(key('x', { ctrlKey: true }), ctx)).toBe(false);
                expect(ctx.emit).not.toHaveBeenCalled();
            }
        });

        it('is not downloaded as a folder: Download is disabled with the reason, the dataset itself downloads whole', () => {
            const ctx = context(nested);
            expect(header('download', ctx)).toMatchObject({ enabled: false });
            expect(header('download', ctx).disabledReason).toMatch(/nested dataset cannot be downloaded/);
            expect(actionMenuItem('download', ctx).isEnabled()).toBe(false);
            expect(header('download', context(SELECTIONS.dataset)).enabled).toBe(true);
            expect(header('download', context(SELECTIONS.folder)).enabled).toBe(true);
        });

        it('is deleted like an entry', () => {
            const ctx = context(nested);
            expect(explorerTools(ctx).find(t => t.id === 'delete').disabled).toBe(false);
            expect(runShortcut(key('Delete'), ctx)).toBe(true);
            expect(ctx.emit).toHaveBeenCalledWith('deleteSelecteditems');
        });
    });
});

const through = sharedLink => useDatasetSessionStore().setRootEntry({ path: 'ddb://h/o/d', properties: { sharedLink } });

// The controls are built before the root entry that says how the dataset is read arrives: they follow it
describe('the visitor of a share link', () => {
    beforeEach(() => { setActivePinia(createPinia()); flags.clear(); });

    it.each([
        ['hides the download buttons', true],
        ['shows them', false]
    ])('has no Share/Embed, and Download unless the link %s', (_name, hideDownloads) => {
        const ctx = context(SELECTIONS.image);
        const shown = (id, surface) => resolveAction(id, ctx, surface).visible;
        const inMenu = () => menu(ctx).map(i => i.id);
        expect(inMenu()).toEqual(expect.arrayContaining(['share-embed', 'download']));

        through({ hideDownloads, expiresAt: null });
        for (const surface of ['header', 'toolbar', 'menu']) expect(shown('share-embed', surface)).toBe(false);
        for (const surface of ['header', 'panel', 'menu']) expect(shown('download', surface)).toBe(!hideDownloads);
        expect(inMenu()).not.toContain('share-embed');
        expect(inMenu().includes('download')).toBe(!hideDownloads);
    });
});
