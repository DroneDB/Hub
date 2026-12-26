/**
 * useDatasetListing keeps the build fields of its items current: an entry is the snapshot of the
 * listing that gave it, and a build that ends afterwards (artifacts, build status) is not in it.
 */
import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest';
import { effectScope } from 'vue';

const handlers = vi.hoisted(() => ({ buildStateChanged: [] }));
// The build jobs the page follows, by path (none by default)
const jobs = vi.hoisted(() => new Map());
vi.mock('@/libs/build/buildManager', () => ({
    default: {
        on: vi.fn((event, fn) => handlers[event].push(fn)),
        off: vi.fn((event, fn) => { handlers[event] = handlers[event].filter(f => f !== fn); }),
        onFilesAdded: vi.fn(),
        getBuildState: vi.fn((ds, path) => jobs.get(path) ?? null),
        hasActiveBuild: vi.fn((ds, path) => ['Created', 'Waiting', 'Enqueued', 'Scheduled', 'Processing'].includes(jobs.get(path)?.currentState))
    }
}));
vi.mock('@/libs/eventBus', () => ({ default: { emit: vi.fn() } }));

const { useDatasetListing } = await import('./useDatasetListing');
const { itemFor } = await import('@/libs/dataset/explorerItems');
const { ApiError } = await import('@/libs/ddb/apiError');
const { markListed, nextReadMark } = await import('@/libs/ddb/readOrder');
const { buildWord } = await import('@/libs/build/entryBuild');

const COG = { role: 'raster.cog', url: '/orgs/o/ds/d/build/h/cog/cog.tif' };
const entry = { path: 'ortho.tif', hash: 'h', type: 4, buildStatus: 'queued' };

function setup(listed, options) {
    const dataset = { org: 'o', ds: 'd', remoteUri: p => `ddb://x/o/d/${p}`, listOne: vi.fn(async () => listed) };
    const scope = effectScope();
    const listing = scope.run(() => useDatasetListing(dataset, options));
    listing.put([itemFor(dataset, { ...entry })]);
    return { dataset, listing, scope };
}
const emit = data => handlers.buildStateChanged.forEach(fn => fn(data));
const flush = () => new Promise(r => setTimeout(r, 0));

beforeEach(() => { handlers.buildStateChanged.length = 0; jobs.clear(); });

describe('build refresh', () => {
    it('reads the entry again when its build job ends and copies the build fields onto the item', async () => {
        const { dataset, listing } = setup({ ...entry, buildStatus: undefined, artifacts: [COG] });
        emit({ dataset, filePath: 'ortho.tif', newState: 'Succeeded' });
        await flush();
        const held = listing.files.value[0].entry;
        expect(held.artifacts).toEqual([COG]);
        expect('buildStatus' in held).toBe(false);
        expect(dataset.listOne).toHaveBeenCalledWith('ortho.tif');
    });

    // The task monitor tells of builds with the dataset object that acquired it last (the header's background archive)
    it('follows the builds of its dataset whichever object of it the event carries', async () => {
        const { listing, dataset } = setup({ ...entry, buildStatus: undefined, artifacts: [COG] });
        emit({ dataset: { org: 'o', ds: 'd' }, filePath: 'ortho.tif', newState: 'Succeeded' });
        await flush();
        expect(dataset.listOne).toHaveBeenCalledWith('ortho.tif');
        expect(listing.files.value[0].entry.artifacts).toEqual([COG]);
    });

    it('also follows a failed build (the entry says failed)', async () => {
        const { dataset, listing } = setup({ ...entry, buildStatus: 'failed' });
        emit({ dataset, filePath: 'ortho.tif', newState: 'Failed' });
        await flush();
        expect(listing.files.value[0].entry.buildStatus).toBe('failed');
    });

    it('does nothing for a job that is still running, or a build of another dataset', async () => {
        const { dataset, listing } = setup({ ...entry });
        emit({ dataset, filePath: 'ortho.tif', newState: 'Processing' });
        emit({ dataset: { org: 'o', ds: 'another' }, filePath: 'ortho.tif', newState: 'Succeeded' });
        await flush();
        expect(dataset.listOne).not.toHaveBeenCalled();
        expect(listing.files.value[0].entry.buildStatus).toBe('queued');
    });

    it('does not read a file not on show whose build ended, nor a file on show that is built', async () => {
        const { dataset, listing } = setup({ ...entry });
        listing.files.value[0].entry.buildStatus = undefined;
        listing.files.value[0].entry.artifacts = [COG];
        emit({ dataset, filePath: 'other/x.tif', newState: 'Succeeded' });
        await flush();
        expect(dataset.listOne).not.toHaveBeenCalled();
    });

    it('asks once for a state change that arrives twice', async () => {
        const { dataset } = setup({ ...entry, artifacts: [COG] });
        emit({ dataset, filePath: 'ortho.tif', newState: 'Succeeded' });
        emit({ dataset, filePath: 'ortho.tif', newState: 'Succeeded' });
        await flush();
        expect(dataset.listOne).toHaveBeenCalledTimes(1);
    });

    it('keeps the item when the entry cannot be read, and says so', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { dataset, listing } = setup({});
        dataset.listOne.mockRejectedValue(new Error('offline'));
        emit({ dataset, filePath: 'ortho.tif', newState: 'Succeeded' });
        await flush();
        expect(listing.files.value[0].entry.buildStatus).toBe('queued');
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    // The latest word wins: the file was listed while it built, the page then saw its build fail, and the read after that
    // end failed. The listing that says it builds is older than the failure, so the file shows Failed, not Building…
    it('shows a build seen to fail after the listing that says it builds as Failed, when the read after it fails', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { dataset, listing } = setup({});
        const [listed] = markListed([{ path: 'c.tif', hash: 'c', type: 4, buildStatus: 'building' }], nextReadMark());
        listing.put([itemFor(dataset, listed)]);
        const held = () => listing.files.value.find(f => f.entry.path === 'c.tif').entry;
        jobs.set('c.tif', { path: 'c.tif', currentState: 'Processing' });
        expect(buildWord(jobs.get('c.tif'), held())).toBe('Building\u2026');

        jobs.set('c.tif', { path: 'c.tif', currentState: 'Failed', endedMark: nextReadMark() });
        dataset.listOne.mockRejectedValue(new Error('offline'));
        emit({ dataset, filePath: 'c.tif', newState: 'Failed' });
        await flush();

        expect(dataset.listOne).toHaveBeenCalledWith('c.tif');
        expect(held().buildStatus).toBe('building');
        expect(buildWord(jobs.get('c.tif'), held())).toBe('Failed');
        warn.mockRestore();
    });

    // A read asked for after the end is newer: a build of the file queued again since (a companion file's) stands
    it('takes the queued of a read made after the build was seen to fail', async () => {
        const { dataset, listing } = setup({});
        const [listed] = markListed([{ path: 'c.tif', hash: 'c', type: 4, buildStatus: 'building' }], nextReadMark());
        listing.put([itemFor(dataset, listed)]);
        const held = () => listing.files.value.find(f => f.entry.path === 'c.tif').entry;
        jobs.set('c.tif', { path: 'c.tif', currentState: 'Failed', endedMark: nextReadMark() });
        dataset.listOne.mockImplementation(async path => markListed([{ path, hash: 'c', type: 4, buildStatus: 'queued' }], nextReadMark())[0]);
        emit({ dataset, filePath: 'c.tif', newState: 'Failed' });
        await flush();

        expect(buildWord(jobs.get('c.tif'), held())).toBe('Queued');
    });

    // Two files of the same content share one build: the task of one finds the build of the other running and ends
    // without building (the file read then is not built yet); the build that makes it built ends under the other path
    it('reads again a file shown as not built when the build of another file ends', async () => {
        const { dataset, listing } = setup({});
        listing.put([itemFor(dataset, { path: 'b.laz', hash: 'h', type: 5, buildStatus: 'notBuilt' })]);
        const listed = { 'ortho.tif': { ...entry, buildStatus: undefined, artifacts: [COG] }, 'b.laz': { path: 'b.laz', hash: 'h', type: 5, artifacts: [COG] } };
        dataset.listOne.mockImplementation(async path => listed[path]);
        listing.files.value.find(f => f.entry.path === 'ortho.tif').entry.artifacts = [COG];
        delete listing.files.value.find(f => f.entry.path === 'ortho.tif').entry.buildStatus;

        emit({ dataset, filePath: 'a.laz', newState: 'Succeeded' });
        await flush();

        expect(dataset.listOne.mock.calls.map(([p]) => p)).toEqual(['b.laz']);
        const b = listing.files.value.find(f => f.entry.path === 'b.laz').entry;
        expect(b.artifacts).toEqual([COG]);
        expect('buildStatus' in b).toBe(false);
    });

    it('reads again the files shown as queued or building without a job of their own, whatever build of the dataset ends', async () => {
        const { dataset, listing } = setup({});
        listing.put([
            itemFor(dataset, { path: 'a.shp', hash: 'a', type: 14, buildStatus: 'building' }),
            itemFor(dataset, { path: 'c.laz', hash: 'c', type: 5, buildStatus: 'queued' }),
            itemFor(dataset, { path: 'own.laz', hash: 'o', type: 5, buildStatus: 'queued' }),
            itemFor(dataset, { path: 'done.laz', hash: 'd', type: 5, artifacts: [COG] }),
            itemFor(dataset, { path: 'photo.jpg', hash: 'p', type: 3 })
        ]);
        // own.laz has a build job that waits: it is read when that job ends
        jobs.set('own.laz', { path: 'own.laz', currentState: 'Enqueued' });
        dataset.listOne.mockImplementation(async path => ({ path, hash: 'x', type: 5, artifacts: [COG] }));

        emit({ dataset, filePath: 'a.dbf', newState: 'Succeeded' });
        await flush();

        expect(dataset.listOne.mock.calls.map(([p]) => p).sort()).toEqual(['a.shp', 'c.laz', 'ortho.tif']);
        expect(listing.files.value.find(f => f.entry.path === 'a.shp').entry.artifacts).toEqual([COG]);
        expect(listing.files.value.find(f => f.entry.path === 'own.laz').entry.buildStatus).toBe('queued');
    });

    it('reads many unsettled files with one listing of the folder on show, not one request each', async () => {
        const { dataset, listing } = setup({});
        const paths = ['a.laz', 'b.laz', 'c.laz', 'd.laz', 'e.laz', 'f.laz'];
        listing.put(paths.map(path => itemFor(dataset, { path, hash: path, type: 5, buildStatus: 'notBuilt' })));
        dataset.list = vi.fn(async () => [...paths, 'ortho.tif'].map(path => ({ path, hash: path, type: 5, artifacts: [COG] })));

        emit({ dataset, filePath: 'a.laz', newState: 'Succeeded' });
        emit({ dataset, filePath: 'z.laz', newState: 'Succeeded' });
        await flush();

        expect(dataset.list).toHaveBeenCalledTimes(1);
        expect(dataset.listOne).not.toHaveBeenCalled();
        for (const f of listing.files.value) expect(f.entry.artifacts, f.entry.path).toEqual([COG]);
    });

    // A read that left before the other build published can answer after it: a build end told while it runs reads the
    // file once more after it, so the last answer applied is one asked for after that end
    it('reads a file once more when a build ends while its read runs, and applies the later answer', async () => {
        const { dataset, listing } = setup({});
        listing.files.value[0].entry.buildStatus = 'notBuilt';
        const answers = [];
        dataset.listOne.mockImplementation(() => new Promise(resolve => answers.push(resolve)));

        emit({ dataset, filePath: 'ortho.tif', newState: 'Succeeded' });
        await flush();
        expect(answers).toHaveLength(1);
        // The other file's build ends while the first read runs
        emit({ dataset, filePath: 'copy.tif', newState: 'Succeeded' });
        await flush();
        expect(answers).toHaveLength(1);
        answers[0]({ ...entry, buildStatus: 'notBuilt' });
        await flush();
        expect(answers).toHaveLength(2);
        answers[1]({ ...entry, buildStatus: undefined, artifacts: [COG] });
        await flush();

        expect(listing.files.value[0].entry.artifacts).toEqual([COG]);
        expect('buildStatus' in listing.files.value[0].entry).toBe(false);
        expect(dataset.listOne).toHaveBeenCalledTimes(2);
    });

    it('stops listening with its scope', () => {
        const { scope } = setup({});
        expect(handlers.buildStateChanged).toHaveLength(1);
        scope.stop();
        expect(handlers.buildStateChanged).toHaveLength(0);
    });
});

describe('addEntry', () => {
    it('shows a new file of the folder and tells the tree', async () => {
        const emitter = (await import('@/libs/eventBus')).default;
        emitter.emit.mockClear();
        const { listing } = setup({ path: 'measurements.geojson', type: 2, size: 10 });
        await listing.addEntry('measurements.geojson');
        expect(listing.files.value.map(f => f.entry.path)).toEqual(['measurements.geojson', 'ortho.tif']);
        expect(emitter.emit).toHaveBeenCalledWith('addItems', [expect.objectContaining({ label: 'measurements.geojson' })]);
    });

    it('replaces the item of a rewritten file, which stays selected', async () => {
        const { listing } = setup({ ...entry, size: 99 });
        listing.files.value[0].selected = true;
        await listing.addEntry('ortho.tif');
        expect(listing.files.value).toHaveLength(1);
        expect(listing.files.value[0].entry.size).toBe(99);
        expect(listing.files.value[0].selected).toBe(true);
    });

    // The first photo of an annotation creates `annotations/` beside the measurement file
    it('a file written into a folder the list does not have shows that folder in the list and the tree, as an upload does', async () => {
        const emitter = (await import('@/libs/eventBus')).default;
        const { listing } = setup({ path: 'site/annotations/m1-1.jpg', type: 3, size: 5 });
        listing.currentPath.value = 'site';
        listing.files.value = [];
        emitter.emit.mockClear();
        await listing.addEntry('site/annotations/m1-1.jpg');
        expect(listing.files.value.map(f => f.entry.path)).toEqual(['site/annotations']);
        expect(listing.files.value[0].entry.type).toBe(1);
        const sent = emitter.emit.mock.calls.filter(c => c[0] === 'addItems').map(c => c[1].map(i => i.entry.path));
        expect(sent).toEqual([['site/annotations'], ['site/annotations/m1-1.jpg']]);
    });

    it('a file written into a folder the list has leaves that folder as it is (once, not replaced)', async () => {
        const emitter = (await import('@/libs/eventBus')).default;
        const { dataset, listing } = setup({ path: 'annotations/m1-2.jpg', type: 3, size: 5 });
        listing.put([itemFor(dataset, { path: 'annotations', type: 1, size: 7, mtime: 1 })]);
        const folder = listing.files.value[0];
        folder.selected = true;
        emitter.emit.mockClear();
        await listing.addEntry('annotations/m1-2.jpg');
        expect(listing.files.value.map(f => f.entry.path)).toEqual(['annotations', 'ortho.tif']);
        expect(listing.files.value[0]).toBe(folder);
        expect(folder.entry).toMatchObject({ size: 7, mtime: 1 });
        expect(folder.selected).toBe(true);
        const sent = emitter.emit.mock.calls.filter(c => c[0] === 'addItems').map(c => c[1].map(i => i.entry.path));
        expect(sent).toEqual([['annotations/m1-2.jpg']]);
    });
});

describe('the tree hears of entries outside the folder on show', () => {
    const readme = { path: 'README.md', type: 8, size: 1 };

    it('addEntry of a root path while a subfolder is on show emits addItems and leaves the list alone', async () => {
        const emitter = (await import('@/libs/eventBus')).default;
        emitter.emit.mockClear();
        const { listing } = setup(readme);
        listing.currentPath.value = 'sub';
        await listing.addEntry('README.md');
        expect(emitter.emit).toHaveBeenCalledTimes(1);
        expect(emitter.emit).toHaveBeenCalledWith('addItems', [expect.objectContaining({ label: 'README.md' })]);
        expect(listing.files.value.map(f => f.entry.path)).toEqual(['ortho.tif']);
    });

    it('uploaded gives the tree the entries of other folders, grouped by folder, and the list its own', async () => {
        const emitter = (await import('@/libs/eventBus')).default;
        emitter.emit.mockClear();
        const { listing } = setup(readme);
        listing.currentPath.value = 'sub';
        listing.uploaded([readme, { path: 'sub/a.jpg', type: 3 }, { path: 'other/b.jpg', type: 3 }, { path: 'other/c.jpg', type: 3 }]);
        const sent = emitter.emit.mock.calls.filter(c => c[0] === 'addItems').map(c => c[1].map(i => i.entry.path));
        expect(sent).toEqual([['sub/a.jpg'], ['README.md'], ['other/b.jpg', 'other/c.jpg']]);
        expect(listing.files.value.map(f => f.entry.path).sort()).toEqual(['ortho.tif', 'sub/a.jpg']);
    });

    it('uploaded to the root, with the root on show, tells the tree once', async () => {
        const emitter = (await import('@/libs/eventBus')).default;
        emitter.emit.mockClear();
        const { listing } = setup(readme);
        listing.uploaded([readme]);
        expect(emitter.emit).toHaveBeenCalledTimes(1);
    });

    it('reads the folder again once after an upload with companion files: the entries of their main files changed', async () => {
        const { dataset, listing } = setup(readme);
        const video = { path: 'DJI_0316.MP4', hash: 'v', type: 10, size: 1 };
        dataset.list = vi.fn(async () => [video]);
        listing.uploaded([{ path: 'a.jpg', type: 3 }]);
        expect(dataset.list).not.toHaveBeenCalled();

        listing.uploaded([{ path: 'DJI_0316.SRT', type: 2 }, { path: 'DJI_0317.srt', type: 2 }]);
        await flush();
        expect(dataset.list).toHaveBeenCalledTimes(1);
        expect(listing.files.value.map(f => f.entry)).toEqual([video]);
    });

    it('uploads with nested paths at the root: the tree hears of each entry by its own folder, the list of the top folder', async () => {
        const emitter = (await import('@/libs/eventBus')).default;
        emitter.emit.mockClear();
        const { listing } = setup(readme);
        listing.uploaded([{ path: 'a/b/c.jpg', type: 3 }, { path: 'a/b/d.jpg', type: 3 }, { path: 'a/e.jpg', type: 3 }, { path: 'top.jpg', type: 3 }]);
        const sent = emitter.emit.mock.calls.filter(c => c[0] === 'addItems').map(c => c[1].map(i => i.entry.path));
        expect(sent).toEqual([['a', 'top.jpg'], ['a/b/c.jpg', 'a/b/d.jpg'], ['a/e.jpg']]);
        expect(listing.files.value.map(f => f.entry.path).sort()).toEqual(['a', 'ortho.tif', 'top.jpg']);
    });

    it('uploads into a folder that the list already has still reach the tree, and the list keeps that folder once', async () => {
        const emitter = (await import('@/libs/eventBus')).default;
        const { dataset, listing } = setup(readme);
        listing.put([itemFor(dataset, { path: 'a', type: 1, size: 0 })]);
        emitter.emit.mockClear();
        listing.uploaded([{ path: 'a/b/c.jpg', type: 3 }]);
        const sent = emitter.emit.mock.calls.filter(c => c[0] === 'addItems').map(c => c[1].map(i => i.entry.path));
        expect(sent).toEqual([['a/b/c.jpg']]);
        expect(listing.files.value.map(f => f.entry.path).sort()).toEqual(['a', 'ortho.tif']);
    });
});

describe('the folder on show leaves the dataset path it had (deleted, renamed or moved from the tree)', () => {
    const opened = emitter => emitter.emit.mock.calls.filter(c => c[0] === 'folderOpened').map(c => c[1]);

    async function showing(folder) {
        const emitter = (await import('@/libs/eventBus')).default;
        const { listing } = setup(entry);
        listing.currentPath.value = folder;
        emitter.emit.mockClear();
        return { emitter, listing };
    }

    it('opens the folder that held it, after the tree heard of the removal', async () => {
        const { emitter, listing } = await showing('a/b');
        listing.removed(['a/b']);
        expect(emitter.emit.mock.calls).toEqual([['deleteEntries', { dataset: { org: 'o', ds: 'd' }, paths: ['a/b'] }], ['folderOpened', ['a']]]);
    });

    it('tells the page which folder opens in its place, before it opens: an address that is replaced, not added to', async () => {
        const emitter = (await import('@/libs/eventBus')).default;
        const order = [];
        const onFolderLeft = vi.fn(folder => order.push(['left', folder]));
        emitter.emit.mockImplementation(name => { if (name === 'folderOpened') order.push(['opened']); });
        onTestFinished(() => emitter.emit.mockReset());
        const { listing } = setup(entry, { onFolderLeft });
        listing.currentPath.value = 'a/b/c';

        listing.removed(['a/b/c', 'a/b']);

        expect(order).toEqual([['left', 'a'], ['opened']]);
    });

    it('tells the page the root when a folder of the root left', async () => {
        const onFolderLeft = vi.fn();
        const { listing } = setup(entry, { onFolderLeft });
        listing.currentPath.value = 'out';
        listing.removed(['out']);
        expect(onFolderLeft).toHaveBeenCalledExactlyOnceWith('');
    });

    it('does not tell the page when the folder on show stays (a file of it, or a folder next to it, left)', async () => {
        const onFolderLeft = vi.fn();
        const { listing } = setup(entry, { onFolderLeft });
        listing.currentPath.value = 'a/b';
        listing.removed(['a/b/photo.jpg', 'a/c']);
        expect(onFolderLeft).not.toHaveBeenCalled();
    });

    it('opens the root for a folder of the root, as the root crumb of the path does', async () => {
        const { default: pathutils } = await import('@/libs/ddb/pathutils');
        const { emitter, listing } = await showing('out');
        listing.removed(['out']);
        expect(opened(emitter)).toEqual([pathutils.getTree('/')]);
        expect(opened(emitter)[0].at(-1)).toBe('/');
    });

    it('opens the folder that held the outermost removed folder when the one on show was inside it', async () => {
        const { emitter, listing } = await showing('a/b/c');
        listing.removed(['a/b/c', 'a/b', 'x.jpg']);
        expect(opened(emitter)).toEqual([['a']]);
    });

    it('stays where it is when what was removed is in the folder, next to it, or a folder whose name only starts the same', async () => {
        const { emitter, listing } = await showing('a/b');
        listing.removed(['a/b/photo.jpg', 'a/c', 'a/bc', 'a/b2']);
        expect(opened(emitter)).toEqual([]);
        expect(emitter.emit).toHaveBeenCalledWith('deleteEntries', { dataset: { org: 'o', ds: 'd' }, paths: ['a/b/photo.jpg', 'a/c', 'a/bc', 'a/b2'] });
    });

    it('stays at the root, which nothing removes', async () => {
        for (const root of [null, '']) {
            const { emitter, listing } = await showing(root);
            listing.removed(['a', 'b.jpg']);
            expect(opened(emitter)).toEqual([]);
            expect(listing.files.value.map(f => f.entry.path)).toEqual(['ortho.tif']);
        }
    });

    it('says nothing when nothing was removed', async () => {
        const { emitter, listing } = await showing('a');
        listing.removed([]);
        expect(emitter.emit).not.toHaveBeenCalled();
    });
});

describe('the list showed only what was removed (items picked in the tree are listed without the rest of their folder)', () => {
    const opened = emitter => emitter.emit.mock.calls.filter(c => c[0] === 'folderOpened').map(c => c[1]);

    // A file of `folder` picked in the tree: the list shows it alone
    async function picked(folder, path) {
        const emitter = (await import('@/libs/eventBus')).default;
        const { dataset, listing } = setup(entry);
        listing.currentPath.value = folder;
        listing.files.value = [itemFor(dataset, { ...entry, path })];
        emitter.emit.mockClear();
        return { emitter, listing, dataset };
    }

    it('opens the folder on show, which may hold other files, after the tree heard of the removal', async () => {
        const { emitter, listing } = await picked('out', 'out/ortho.tif');
        listing.removed(['out/ortho.tif']);
        expect(listing.files.value).toEqual([]);
        expect(emitter.emit.mock.calls).toEqual([['deleteEntries', { dataset: { org: 'o', ds: 'd' }, paths: ['out/ortho.tif'] }], ['folderOpened', ['out']]]);
    });

    it('opens the root for a file of the root', async () => {
        const { default: pathutils } = await import('@/libs/ddb/pathutils');
        for (const root of [null, '']) {
            const { emitter, listing } = await picked(root, 'ortho.tif');
            listing.removed(['ortho.tif']);
            expect(opened(emitter)).toEqual([pathutils.getTree('/')]);
        }
    });

    it('keeps showing a picked file that is renamed: it comes to its new path before it leaves the old one', async () => {
        const { emitter, listing, dataset } = await picked('out', 'out/ortho.tif');
        listing.added([itemFor(dataset, { ...entry, path: 'out/ortho-2026.tif' })]);
        listing.removed(['out/ortho.tif']);
        expect(listing.files.value.map(f => f.entry.path)).toEqual(['out/ortho-2026.tif']);
        expect(opened(emitter)).toEqual([]);
    });

    it('opens nothing while the list still shows something, or showed nothing', async () => {
        const { emitter, listing, dataset } = await picked('out', 'out/ortho.tif');
        listing.put([itemFor(dataset, { ...entry, path: 'out/dsm.tif' })]);
        emitter.emit.mockClear();
        listing.removed(['out/ortho.tif']);
        expect(opened(emitter)).toEqual([]);

        // An empty list that loses nothing: a file of another folder
        listing.removed(['out/dsm.tif']);
        emitter.emit.mockClear();
        listing.removed(['elsewhere/x.tif']);
        expect(opened(emitter)).toEqual([]);
    });
});

describe('a file uploaded again under the name of a file on show', () => {
    it('replaces the item: the new size, date and hash show, and the selection stays', async () => {
        const { listing } = setup({});
        listing.files.value[0].selected = true;
        listing.uploaded([{ ...entry, size: 99, hash: 'h2', buildStatus: undefined }]);

        expect(listing.files.value).toHaveLength(1);
        expect(listing.files.value[0].entry).toMatchObject({ size: 99, hash: 'h2' });
        expect(listing.files.value[0].selected).toBe(true);
    });

    it('has its build followed again, though no item is new', async () => {
        const { default: BuildManager } = await import('@/libs/build/buildManager');
        BuildManager.onFilesAdded.mockClear();
        const { listing } = setup({});
        const again = { ...entry, hash: 'h2' };
        listing.uploaded([again]);

        expect(BuildManager.onFilesAdded).toHaveBeenCalledWith(expect.anything(), [again]);
    });

    it('tells the tree of the new entry, not the old one', async () => {
        const emitter = (await import('@/libs/eventBus')).default;
        emitter.emit.mockClear();
        const { listing } = setup({});
        listing.uploaded([{ ...entry, hash: 'h2' }]);

        const sent = emitter.emit.mock.calls.filter(c => c[0] === 'addItems').flatMap(c => c[1]);
        expect(sent.map(i => i.entry.hash)).toEqual(['h2']);
    });
});

describe('reload answers late', () => {
    const deferred = () => {
        let resolve;
        const promise = new Promise(r => { resolve = r; });
        return { promise, resolve };
    };
    const listed = (...paths) => paths.map(path => ({ path, type: 3, size: 1 }));

    it('puts nothing of the old folder under the folder opened since', async () => {
        const { dataset, listing } = setup({});
        const slow = deferred();
        dataset.list = vi.fn(() => slow.promise);
        listing.currentPath.value = 'old';
        const pending = listing.reload();
        listing.currentPath.value = 'new';
        listing.files.value = [];
        slow.resolve(listed('old/a.jpg'));
        await pending;

        expect(listing.files.value).toEqual([]);
    });

    it('lets the newest reload give the list, whichever answers first', async () => {
        const { dataset, listing } = setup({});
        const first = deferred();
        const second = deferred();
        dataset.list = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        const a = listing.reload();
        const b = listing.reload();
        second.resolve(listed('new.jpg'));
        await b;
        first.resolve(listed('stale.jpg'));
        await a;

        expect(listing.files.value.map(f => f.entry.path)).toEqual(['new.jpg']);
    });
});

describe('a folder whose listing the server refuses', () => {
    const listed = (...paths) => paths.map(path => ({ path, type: 3, size: 1 }));
    const refused = () => new ApiError('Forbidden', 403);

    beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));

    it('is unreadable and empty, not a folder with nothing in it', async () => {
        const { dataset, listing } = setup({});
        expect(listing.unreadable.value).toBe(false);
        dataset.list = vi.fn().mockRejectedValue(refused());
        await listing.reload();

        expect(listing.unreadable.value).toBe(true);
        expect(listing.files.value).toEqual([]);
    });

    it('is readable again when a later listing succeeds', async () => {
        const { dataset, listing } = setup({});
        dataset.list = vi.fn().mockRejectedValueOnce(refused()).mockResolvedValueOnce(listed('a.jpg'));
        await listing.reload();
        expect(listing.unreadable.value).toBe(true);
        await listing.reload();

        expect(listing.unreadable.value).toBe(false);
        expect(listing.files.value.map(f => f.entry.path)).toEqual(['a.jpg']);
    });

    it.each([
        ['a network failure', () => new ApiError('Network error', 0)],
        ['a missing folder', () => new ApiError('Not found', 404)],
        ['a server error', () => new ApiError('Server error', 500)],
        ['a refusal that ends the session', () => new ApiError('The session has ended', 403, { sessionEnded: true })]
    ])('is not unreadable for %s: the list stays as it was', async (_, error) => {
        const { dataset, listing } = setup({});
        dataset.list = vi.fn().mockRejectedValue(error());
        await listing.reload();

        expect(listing.unreadable.value).toBe(false);
        expect(listing.files.value.map(f => f.entry.path)).toEqual(['ortho.tif']);
    });

    it('says nothing of a refusal that comes after the folder on show changed', async () => {
        const { dataset, listing } = setup({});
        let reject;
        dataset.list = vi.fn(() => new Promise((_, r) => { reject = r; }));
        listing.currentPath.value = 'old';
        const pending = listing.reload();
        listing.currentPath.value = 'new';
        reject(refused());
        await pending;

        expect(listing.unreadable.value).toBe(false);
    });
});
