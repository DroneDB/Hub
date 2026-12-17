/**
 * Which DroneDB entry is the dataset itself and which one is a nested dataset (a folder with a .ddb of its own).
 */
import { describe, it, expect } from 'vitest';
import ddb from 'ddb';

const T = ddb.entry.type;
const { entry } = ddb;

describe('isDatasetRoot', () => {
    it('is the DroneDB entry the server lists as the root (its ddb:// address), or the one a drop names (no path)', () => {
        expect(entry.isDatasetRoot({ type: T.DRONEDB, path: 'ddb://hub.test/org/ds' })).toBe(true);
        expect(entry.isDatasetRoot({ type: T.DRONEDB, path: 'ddb+unsafe://localhost:5180/org/ds' })).toBe(true);
        expect(entry.isDatasetRoot({ type: T.DRONEDB, path: '' })).toBe(true);
        expect(entry.isDatasetRoot({ type: T.DRONEDB })).toBe(true);
    });

    it('is not a DroneDB entry with a plain path, nor any other type, nor nothing', () => {
        expect(entry.isDatasetRoot({ type: T.DRONEDB, path: 'test' })).toBe(false);
        expect(entry.isDatasetRoot({ type: T.DRONEDB, path: 'a/test' })).toBe(false);
        expect(entry.isDatasetRoot({ type: T.DIRECTORY, path: '' })).toBe(false);
        expect(entry.isDatasetRoot(null)).toBe(false);
    });
});

describe('isNestedDataset', () => {
    it('is a DroneDB entry with a plain path, at any depth', () => {
        expect(entry.isNestedDataset({ type: T.DRONEDB, path: 'test' })).toBe(true);
        expect(entry.isNestedDataset({ type: T.DRONEDB, path: 'a/b/test' })).toBe(true);
    });

    it('is never the dataset itself, a folder, a file or nothing', () => {
        expect(entry.isNestedDataset({ type: T.DRONEDB, path: 'ddb://hub.test/org/ds' })).toBe(false);
        expect(entry.isNestedDataset({ type: T.DRONEDB, path: '' })).toBe(false);
        expect(entry.isNestedDataset({ type: T.DIRECTORY, path: 'test' })).toBe(false);
        expect(entry.isNestedDataset({ type: T.GENERIC, path: 'test/a.txt' })).toBe(false);
        expect(entry.isNestedDataset(undefined)).toBe(false);
    });

    // A nested dataset is browsed as a folder: its files are listed under its path (test/a.txt), however deep
    it('is a folder to browse', () => {
        expect(entry.isDirectory({ type: T.DRONEDB, path: 'test' })).toBe(true);
    });
});
