/**
 * The rules of the export of the clipped points: the targets, the names, what turns the button off and the request.
 */
import { describe, it, expect } from 'vitest';
import {
    ClipTarget, ClipKeep, availableClipTargets, defaultClipTarget, defaultClipKeep, proposedClipName, sourceFolderOf, completeClipName,
    clipOutputPath, clipNameProblem, clipExportRefusal, clipCrsOf, clipFileNote, clipRequest, clipDoneText
} from './clipExport';

const UTM_15N = 'PROJCS["WGS 84 / UTM zone 15N",GEOGCS["WGS 84"],AUTHORITY["EPSG","32615"]]';
const UNNAMED = 'PROJCS["unnamed",GEOGCS["WGS 84"]]';
const box = { center: [1, 2, 3], axes: [[4, 0, 0], [0, 5, 0], [0, 0, 6]] };

describe('the targets', () => {
    const offering = (...ids) => id => ids.includes(id);

    it.each([
        ['a server with both tools, for an editor', ['pointcloud-clip-export', 'pointcloud-clip'], true, ['download', 'dataset']],
        ['a reader', ['pointcloud-clip-export', 'pointcloud-clip'], false, ['download']],
        ['an editor, on a server without the download tool', ['pointcloud-clip'], true, ['dataset']],
        ['a reader, on a server without the download tool', ['pointcloud-clip'], false, []],
        ['an editor, on a server without the dataset tool', ['pointcloud-clip-export'], true, ['download']],
        ['an older server', [], true, []]
    ])('are offered to %s', (_name, tools, canUpload, expected) => {
        expect(availableClipTargets({ offered: offering(...tools), canUpload })).toEqual(expected);
    });

    it('open on the dataset when it is there, else on the one target', () => {
        expect(defaultClipTarget([ClipTarget.DOWNLOAD, ClipTarget.DATASET])).toBe(ClipTarget.DATASET);
        expect(defaultClipTarget([ClipTarget.DOWNLOAD])).toBe(ClipTarget.DOWNLOAD);
    });
});

describe('the points to export', () => {
    it.each([['SHOW_OUTSIDE', 'outside'], ['SHOW_INSIDE', 'inside'], ['HIGHLIGHT', 'inside'], ['NONE', 'inside']])(
        'open on the side the view shows: %s is %s', (task, keep) => expect(defaultClipKeep(task)).toBe(keep));
});

describe('the name of the file', () => {
    it.each([
        ['scans/site.copc.laz', 'site_clip.laz'],
        ['scans/site.laz', 'site_clip.laz'],
        ['site.COPC.LAZ', 'site_clip.laz'],
        ['a.b.laz', 'a.b_clip.laz'],
        ['cloud', 'cloud_clip.laz']
    ])('is proposed from the source %s: %s', (source, name) => expect(proposedClipName(source)).toBe(name));

    it.each([['scans/site.copc.laz', 'scans'], ['site.laz', '']])('is proposed in the folder of the source %s: "%s"', (source, folder) => {
        expect(sourceFolderOf(source)).toBe(folder);
    });

    it.each([
        ['a', 'a.laz'],
        ['a.laz', 'a.laz'],
        ['a.copc.laz', 'a.laz'],
        ['a.copc', 'a.laz'],
        ['a.COPC.LAZ', 'a.laz'],
        ['  a b  ', 'a b.laz'],
        ['a.copc.copc', 'a.laz'],
        ['', ''],
        ['  ', ''],
        ['.laz', '']
    ])('typed as "%s" is sent as "%s"', (typed, sent) => expect(completeClipName(typed)).toBe(sent));

    it.each([['', 'a.laz', 'a.laz'], ['clips', 'a.laz', 'clips/a.laz'], ['clips/', 'a.laz', 'clips/a.laz'], [' a/b ', 'x.laz', 'a/b/x.laz']])(
        'in the folder "%s" has the path of its folder and its name', (folder, name, path) => expect(clipOutputPath(folder, name)).toBe(path));

    describe('has a problem', () => {
        const base = { target: ClipTarget.DATASET, name: 'a.laz', path: 'clips/a.laz', sourcePath: 'clips/site.laz', existing: null };

        it.each([
            ['none when it is free', {}, ''],
            ['none when a file has it (it is replaced after the question)', { existing: { isFolder: false } }, ''],
            ['the source, which no export replaces', { path: 'clips/site.laz', name: 'site.laz' }, 'The clip file cannot replace its source'],
            ['the source with another letter case', { path: 'Clips/SITE.laz', name: 'SITE.laz' }, 'The clip file cannot replace its source'],
            ['a folder of that name', { existing: { isFolder: true } }, "A file or folder named 'a.laz' already exists in this folder"],
            ['no name', { name: '', path: 'clips' }, 'Enter a name'],
            ['a slash in the name', { name: 'x/a.laz', path: 'clips/x/a.laz' }, 'Names cannot contain /']
        ])('%s', (_name, change, problem) => expect(clipNameProblem({ ...base, ...change })).toBe(problem));

        it('for a download only when no entry could have the name: the source and the folder of the dataset do not matter', () => {
            const download = { ...base, target: ClipTarget.DOWNLOAD };
            expect(clipNameProblem({ ...download, path: 'clips/site.laz', name: 'site.laz' })).toBe('');
            expect(clipNameProblem({ ...download, existing: { isFolder: true } })).toBe('');
            expect(clipNameProblem({ ...download, name: '' })).toBe('Enter a name');
        });
    });
});

describe('the Export button', () => {
    it.each([
        ['is on with nothing in the way', { placing: false, running: false, polygons: 0 }, ''],
        ['is off while a box is placed', { placing: true, running: false, polygons: 0 }, 'Place the clip box first'],
        ['is off while an export runs', { placing: false, running: true, polygons: 0 }, 'An export is running'],
        ['is off with a clip polygon', { placing: false, running: false, polygons: 1 }, 'Polygon clip volumes cannot be exported. Remove them to export the boxes.'],
        ['says the box first when several apply', { placing: true, running: true, polygons: 2 }, 'Place the clip box first']
    ])('%s', (_name, state, reason) => expect(clipExportRefusal(state)).toBe(reason));
});

describe('the coordinate system of the file', () => {
    const entry = { builds: [] };

    it.each([
        ['the one the COPC header names', UTM_15N, 'WGS 84 / UTM zone 15N (EPSG:32615)'],
        ['the coordinate system of the cloud, when the header has one with no name', UNNAMED, 'the coordinate system of the cloud'],
        ['none when the cloud has none', null, null]
    ])('is %s', (_name, srs, label) => expect(clipCrsOf(entry, srs)).toBe(label));

    it('is said in the note of the file, or as the local coordinates of the cloud', () => {
        expect(clipFileNote('WGS 84 / UTM zone 15N')).toBe(
            'LAZ with every point at full resolution, in WGS 84 / UTM zone 15N. Points hidden by the Filters of the side menu are exported too.');
        expect(clipFileNote(null)).toContain(', in the local coordinates of the cloud. ');
    });
});

describe('the request', () => {
    const common = { sourcePath: 'scans/site.copc.laz', keep: ClipKeep.OUTSIDE, match: 'all', boxes: [box], name: 'a.laz' };

    it('of a download is the tool that makes a result, with the name of the file', () => {
        expect(clipRequest({ ...common, target: ClipTarget.DOWNLOAD })).toEqual({
            toolId: 'pointcloud-clip-export',
            path: 'scans/site.copc.laz',
            params: { path: 'scans/site.copc.laz', keep: 'outside', match: 'all', boxes: [box], fileName: 'a.laz' }
        });
    });

    it('of a file in the dataset is the tool that adds one, with its path and whether it replaces a file', () => {
        expect(clipRequest({ ...common, target: ClipTarget.DATASET, output: 'clips/a.laz', overwrite: true })).toEqual({
            toolId: 'pointcloud-clip',
            path: 'scans/site.copc.laz',
            params: { path: 'scans/site.copc.laz', keep: 'outside', match: 'all', boxes: [box], output: 'clips/a.laz', overwrite: true }
        });
        expect(clipRequest({ ...common, target: ClipTarget.DATASET }).params).toMatchObject({ output: 'a.laz', overwrite: false });
    });

    it.each([
        [ClipTarget.DOWNLOAD, 'a.laz', 'a.laz'],
        [ClipTarget.DATASET, 'Saved in the dataset: clips/a.laz', 'a.laz']
    ])('is confirmed for the %s as "%s"', (target, text, name) => expect(clipDoneText(target, { name, output: 'clips/a.laz' })).toBe(text));
});

