import { describe, it, expect, vi } from 'vitest';
import {
    transferModeOf, TRANSFER_MODES, SOURCE_GONE_NOTICE, CUT_NEEDS_DELETE_NOTICE, canDeleteSource, sourcePermissionsOf, sourceEntryIsGone
} from './transferMode';
import { permissionsOfLevel } from '@/libs/datasetPermissions';

describe('the transfer of files to another dataset', () => {
    it('copies them and keeps the source: the server is told to keep it', () => {
        const mode = transferModeOf(true);
        expect(mode).toBe(TRANSFER_MODES.copy);
        expect(mode.keepSource).toBe(true);
        expect(mode.menuLabel).toBe('Copy to another dataset...');
        expect(mode.confirmLabel).toBe('Copy to dataset');
        expect(mode.done).toBe('copied');
        expect(mode.note).toMatch(/stay in this dataset too/);
    });

    it('copies them and deletes the source when asked, and its texts say so', () => {
        const mode = transferModeOf(false);
        expect(mode).toBe(TRANSFER_MODES.copyAndDelete);
        expect(mode.keepSource).toBe(false);
        expect(mode.note).toBe('The files are removed from this dataset after the copy.');
        expect(mode.done).toBe('copied, source deleted');
        expect(mode.summary).toBe('Copy Complete, Source Deleted');
        expect(mode.failed).toBe('Copy and delete source failed');
        // One action: the menu, the title and the button do not change with the choice
        for (const key of ['menuLabel', 'title', 'confirmLabel', 'confirmIcon']) expect(mode[key]).toBe(TRANSFER_MODES.copy[key]);
    });

    it('has no word of a transfer or a move in what the user reads', () => {
        const texts = [...Object.values(TRANSFER_MODES).flatMap(m => Object.values(m)), SOURCE_GONE_NOTICE];
        for (const text of texts) expect(String(text)).not.toMatch(/transfer|\bmove to dataset\b/i);
    });
});

describe('Delete source', () => {
    it('is offered to a user who may delete in the source dataset, at each level', () => {
        expect([0, 1, 2, 3].map(level => canDeleteSource(permissionsOfLevel(level)))).toEqual([false, false, true, true]);
        expect(canDeleteSource(null)).toBe(false);
    });

    it('is read from the root entry of the dataset', async () => {
        const dataset = { info: vi.fn(async () => [{ properties: { permissions: permissionsOfLevel(2) } }]) };
        expect(canDeleteSource(await sourcePermissionsOf(dataset))).toBe(true);
        expect(canDeleteSource(await sourcePermissionsOf({ info: async () => [] }))).toBe(false);
    });
});

describe('a source entry that is gone', () => {
    it('is told by the folder it was in: absent from it', async () => {
        const dataset = { list: vi.fn(async () => [{ path: 'a/other.jpg' }]) };
        expect(await sourceEntryIsGone(dataset, 'a/one.jpg')).toBe(true);
        expect(dataset.list).toHaveBeenCalledWith('a');
    });

    it('is not gone while the folder still lists it, and the root folder is read as the whole dataset', async () => {
        const dataset = { list: vi.fn(async () => [{ path: 'two.jpg' }]) };
        expect(await sourceEntryIsGone(dataset, 'two.jpg')).toBe(false);
        expect(dataset.list).toHaveBeenCalledWith(undefined);
    });

    it('is not told when the folder cannot be read', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        expect(await sourceEntryIsGone({ list: async () => { throw new Error('down'); } }, 'a/one.jpg')).toBe(false);
    });

    it('has a notice in plain words', () => {
        expect(SOURCE_GONE_NOTICE).toBe('These files were moved or deleted after the list loaded: they are no longer in this folder. The list was refreshed.');
        expect(CUT_NEEDS_DELETE_NOTICE).toMatch(/delete access/);
    });
});
