/**
 * The cover of a dataset: a candidate file in the root, the first one the dataset has is shown. A new cover is written
 * under the first candidate of its image type, then the other cover files go (one of them would be shown in its place);
 * Remove deletes them all; a file of the dataset gives its thumbnail.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const h_ = vi.hoisted(() => ({ candidates: undefined }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: { features: { value: () => h_.candidates } } }));

const { coverCandidates, isCoverPath, coverNameFor, coverFiles, coverPlan, coverChangeRefusal, setCover, removeCover, applyCoverChange, COVER_SOURCE_SIZE } = await import('./datasetCover');
const { permissionsOfLevel } = await import('./datasetPermissions');

// Read/Write (1) cannot delete, Read/Write/Delete (2) can
const READ_WRITE = permissionsOfLevel(1);
const DELETE = permissionsOfLevel(2);

const image = (type, name = 'x') => new File(['x'], name, { type });
let calls;
function dataset(root = []) {
    calls = [];
    return {
        list: vi.fn(async () => root.map(path => ({ path }))),
        uploadObj: vi.fn(async (...args) => { calls.push(['upload', ...args]); }),
        deleteObjs: vi.fn(async paths => { calls.push(['delete', paths]); }),
        thumbUrl: vi.fn((path, size) => `/thumb?path=${path}&size=${size}`),
        registry: { fetchRaw: vi.fn(async () => ({ ok: true, blob: async () => new Blob(['w'], { type: 'image/webp' }) })) }
    };
}

beforeEach(() => { h_.candidates = undefined; });

describe('coverCandidates', () => {
    it("is the server's list, else its default", () => {
        expect(coverCandidates()).toEqual(['thumbnail.webp', 'thumbnail.jpg', 'thumbnail.png', 'cover.webp', 'cover.jpg', 'cover.png']);
        h_.candidates = ['logo.png'];
        expect(coverCandidates()).toEqual(['logo.png']);
    });
});

describe('isCoverPath', () => {
    it('is a candidate name in the root, any letter case', () => {
        expect(isCoverPath('Thumbnail.JPG')).toBe(true);
        expect(isCoverPath('cover.png')).toBe(true);
        expect(isCoverPath('photos/thumbnail.jpg')).toBe(false);
        expect(isCoverPath('thumbnail.tif')).toBe(false);
        expect(isCoverPath('')).toBe(false);
    });
});

describe('coverNameFor', () => {
    it('is the first candidate with an extension of the type', () => {
        expect(coverNameFor('image/webp')).toBe('thumbnail.webp');
        expect(coverNameFor('image/jpeg')).toBe('thumbnail.jpg');
        expect(coverNameFor('image/png')).toBe('thumbnail.png');
        h_.candidates = ['cover.jpeg', 'thumbnail.jpg'];
        expect(coverNameFor('image/jpeg')).toBe('cover.jpeg');
    });

    it('refuses a type a cover cannot be, or one the server takes no cover of', () => {
        expect(() => coverNameFor('image/gif')).toThrow('Choose a WebP, JPEG or PNG image');
        expect(() => coverNameFor('')).toThrow('Choose a WebP, JPEG or PNG image');
        h_.candidates = ['thumbnail.jpg'];
        expect(() => coverNameFor('image/png')).toThrow('This server takes no PNG cover');
    });
});

describe('coverFiles', () => {
    it('lists the cover files of the root', async () => {
        expect(await coverFiles(dataset(['a.jpg', 'thumbnail.webp', 'Cover.JPG', 'README.md']))).toEqual(['thumbnail.webp', 'Cover.JPG']);
    });
});

describe('setCover', () => {
    it('writes the image under its candidate, then deletes the other cover files', async () => {
        const ds = dataset(['thumbnail.webp', 'cover.png', 'thumbnail.jpg']);
        const file = image('image/jpeg', 'roof.jpg');

        expect(await setCover(ds, file, DELETE)).toEqual({ written: 'thumbnail.jpg', removed: ['thumbnail.webp', 'cover.png'] });
        // Written first: a failure of the delete leaves a cover
        expect(calls).toEqual([['upload', 'thumbnail.jpg', file, { overwrite: true }], ['delete', ['thumbnail.webp', 'cover.png']]]);
    });

    it('deletes nothing when the dataset had no other cover', async () => {
        const ds = dataset(['thumbnail.png']);
        expect(await setCover(ds, image('image/png'), DELETE)).toEqual({ written: 'thumbnail.png', removed: [] });
        expect(ds.deleteObjs).not.toHaveBeenCalled();
    });

    it('a failed write deletes nothing', async () => {
        const ds = dataset(['cover.jpg']);
        ds.uploadObj.mockRejectedValue(new Error('quota'));
        await expect(setCover(ds, image('image/webp'), DELETE)).rejects.toThrow('quota');
        expect(ds.deleteObjs).not.toHaveBeenCalled();
    });

    it('writes a blob as a file of the name', async () => {
        const ds = dataset();
        await setCover(ds, new Blob(['w'], { type: 'image/webp' }), DELETE);
        const sent = ds.uploadObj.mock.calls[0][1];
        expect(sent).toBeInstanceOf(File);
        expect(sent.name).toBe('thumbnail.webp');
    });
});

describe('removeCover', () => {
    it('deletes every cover file, and nothing when there is none', async () => {
        const ds = dataset(['thumbnail.webp', 'a.jpg', 'cover.jpg']);
        expect(await removeCover(ds, DELETE)).toEqual({ written: null, removed: ['thumbnail.webp', 'cover.jpg'] });
        expect(ds.deleteObjs).toHaveBeenCalledWith(['thumbnail.webp', 'cover.jpg']);

        const empty = dataset(['a.jpg']);
        expect(await removeCover(empty, DELETE)).toEqual({ written: null, removed: [] });
        expect(empty.deleteObjs).not.toHaveBeenCalled();
    });
});

describe('applyCoverChange', () => {
    it('makes the thumbnail of a file of the dataset the cover', async () => {
        const ds = dataset();
        expect(await applyCoverChange(ds, { entryPath: 'odm/ortho.tif' }, DELETE)).toEqual({ written: 'thumbnail.webp', removed: [] });
        expect(ds.thumbUrl).toHaveBeenCalledWith('odm/ortho.tif', COVER_SOURCE_SIZE);
        expect(ds.registry.fetchRaw).toHaveBeenCalledWith(`/thumb?path=odm/ortho.tif&size=${COVER_SOURCE_SIZE}`, { signal: undefined });
    });

    it('a thumbnail that cannot be read writes nothing', async () => {
        const ds = dataset();
        ds.registry.fetchRaw.mockResolvedValue({ ok: false, status: 404 });
        await expect(applyCoverChange(ds, { entryPath: 'a.tif' }, DELETE)).rejects.toThrow('The server answered 404');
        expect(ds.uploadObj).not.toHaveBeenCalled();
    });

    it('writes an image of the user, or removes the cover', async () => {
        const ds = dataset(['cover.webp']);
        expect((await applyCoverChange(ds, { file: image('image/png') }, DELETE)).written).toBe('thumbnail.png');
        expect(await applyCoverChange(dataset(['cover.webp']), { remove: true }, DELETE)).toEqual({ written: null, removed: ['cover.webp'] });
    });
});

// A user who may write but not delete: the server refuses every request that removes a file, so the cover is made without one
describe.each([[0, 'Read Only'], [1, 'Read/Write']])('a cover at level %i (%s)', level => {
    const permissions = permissionsOfLevel(level);

    it('is refused before any request when it would need a file deleted', async () => {
        const ds = dataset(['thumbnail.webp']);
        await expect(setCover(ds, image('image/jpeg'), permissions)).rejects.toThrow(/thumbnail\.webp.*another type.*delete access/);
        await expect(removeCover(ds, permissions)).rejects.toThrow(/needs delete access/);
        expect(ds.uploadObj).not.toHaveBeenCalled();
        expect(ds.deleteObjs).not.toHaveBeenCalled();
    });
});

describe('a cover at Read/Write (no delete access)', () => {
    it('replaces the cover of its own type in place, whatever its name, and deletes nothing', async () => {
        const ds = dataset(['cover.jpg', 'a.jpg']);
        const file = image('image/jpeg', 'roof.jpg');
        expect(await setCover(ds, file, READ_WRITE)).toEqual({ written: 'cover.jpg', removed: [] });
        expect(calls).toEqual([['upload', 'cover.jpg', file, { overwrite: true }]]);
        expect(ds.deleteObjs).not.toHaveBeenCalled();
    });

    it('replaces a cover of the same type written in another letter case over that name', async () => {
        const ds = dataset(['Thumbnail.PNG']);
        expect(await setCover(ds, image('image/png'), READ_WRITE)).toEqual({ written: 'Thumbnail.PNG', removed: [] });
    });

    it('makes the first cover of a dataset that has none, without deleting', async () => {
        const ds = dataset(['a.jpg']);
        expect(await setCover(ds, image('image/png'), READ_WRITE)).toEqual({ written: 'thumbnail.png', removed: [] });
        expect(ds.deleteObjs).not.toHaveBeenCalled();
    });

    it('refuses a cover of another type, which would leave the dataset with two competing cover files, and writes nothing', async () => {
        const ds = dataset(['thumbnail.webp']);
        await expect(setCover(ds, image('image/png'), READ_WRITE))
            .rejects.toThrow('The thumbnail is thumbnail.webp: an image of another type would need that file deleted, which needs delete access to the dataset. Choose a WEBP image instead.');
        expect(ds.uploadObj).not.toHaveBeenCalled();
        expect(ds.deleteObjs).not.toHaveBeenCalled();
    });

    it('refuses a dataset that has several cover files, which tidying up would need to delete', async () => {
        const ds = dataset(['thumbnail.webp', 'cover.png']);
        await expect(setCover(ds, image('image/webp'), READ_WRITE)).rejects.toThrow(/several thumbnail files \(thumbnail\.webp, cover\.png\).*delete access/);
        expect(ds.uploadObj).not.toHaveBeenCalled();
    });

    it('refuses to remove the cover without a request', async () => {
        const ds = dataset(['thumbnail.webp']);
        await expect(applyCoverChange(ds, { remove: true }, READ_WRITE)).rejects.toThrow('Removing the thumbnail deletes its file, which needs delete access to the dataset.');
        expect(ds.list).not.toHaveBeenCalled();
        expect(ds.deleteObjs).not.toHaveBeenCalled();
    });

    it('takes the thumbnail of a file of the dataset over the cover of its type, and refuses it for another type before writing', async () => {
        const ds = dataset(['thumbnail.webp']);
        // The thumbnail is a WebP: it replaces the WebP cover in place
        expect(await applyCoverChange(ds, { entryPath: 'odm/ortho.tif' }, READ_WRITE)).toEqual({ written: 'thumbnail.webp', removed: [] });
        const other = dataset(['cover.png']);
        await expect(applyCoverChange(other, { entryPath: 'odm/ortho.tif' }, READ_WRITE)).rejects.toThrow(/cover\.png: an image of another type/);
        expect(other.uploadObj).not.toHaveBeenCalled();
    });
});

describe('coverChangeRefusal', () => {
    it('says nothing to a user who may delete, and reads nothing', async () => {
        const ds = dataset(['thumbnail.webp']);
        expect(await coverChangeRefusal(ds, { file: image('image/png') }, DELETE)).toBeNull();
        expect(await coverChangeRefusal(ds, { remove: true }, DELETE)).toBeNull();
        expect(ds.list).not.toHaveBeenCalled();
    });

    it('says the reason of a change a writer cannot make, and nothing for one it can', async () => {
        const ds = dataset(['thumbnail.webp']);
        expect(await coverChangeRefusal(ds, { remove: true }, READ_WRITE)).toMatch(/needs delete access/);
        expect(await coverChangeRefusal(ds, { file: image('image/png') }, READ_WRITE)).toMatch(/another type/);
        expect(await coverChangeRefusal(ds, { file: image('image/webp') }, READ_WRITE)).toBeNull();
        expect(await coverChangeRefusal(dataset([]), { file: image('image/png') }, READ_WRITE)).toBeNull();
    });

    it('reads the type of the thumbnail of a file only when there is a cover to replace', async () => {
        const none = dataset([]);
        expect(await coverChangeRefusal(none, { entryPath: 'a.tif' }, READ_WRITE)).toBeNull();
        expect(none.registry.fetchRaw).not.toHaveBeenCalled();
        const some = dataset(['cover.jpg']);
        expect(await coverChangeRefusal(some, { entryPath: 'a.tif' }, READ_WRITE)).toMatch(/cover\.jpg: an image of another type/);
    });
});

describe('coverPlan', () => {
    it('removes the other cover files for a user who may delete, and none for one who may not', () => {
        expect(coverPlan(['cover.png', 'thumbnail.jpg'], 'image/jpeg', DELETE)).toEqual({ name: 'thumbnail.jpg', removes: ['cover.png'] });
        expect(coverPlan(['thumbnail.jpg'], 'image/jpeg', READ_WRITE)).toEqual({ name: 'thumbnail.jpg', removes: [] });
    });
});
