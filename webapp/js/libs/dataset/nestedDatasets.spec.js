import { describe, it, expect } from 'vitest';
import ddb from 'ddb';
import { hasNestedDataset, NESTED_DATASET_MOVE_REASON, NESTED_DATASET_DOWNLOAD_REASON } from './nestedDatasets';

const T = ddb.entry.type;
const item = (path, type) => ({ entry: { path, type } });

describe('hasNestedDataset', () => {
    it('finds a nested dataset in a selection, whatever else is selected', () => {
        expect(hasNestedDataset([item('test', T.DRONEDB)])).toBe(true);
        expect(hasNestedDataset([item('a.jpg', T.IMAGE), item('x/test', T.DRONEDB)])).toBe(true);
    });

    it('does not take the dataset itself, a folder or a file for one', () => {
        expect(hasNestedDataset([item('ddb://h/o/d', T.DRONEDB), item('', T.DRONEDB), item('x', T.DIRECTORY), item('a.jpg', T.IMAGE)])).toBe(false);
        expect(hasNestedDataset([])).toBe(false);
        expect(hasNestedDataset([{}, null])).toBe(false);
    });
});

describe('the reasons', () => {
    // Routine UI text: plain sentences, no long dashes
    it('are sentences with no long dash', () => {
        for (const reason of [NESTED_DATASET_MOVE_REASON, NESTED_DATASET_DOWNLOAD_REASON]) {
            expect(reason).toMatch(/^[A-Z].*\.$/);
            expect(reason).not.toMatch(/[–—]/);
        }
    });

    // The archive of the whole dataset fails too while the dataset has a nested one
    it('do not offer the archive of the whole dataset in place of the one of the folder', () => {
        expect(NESTED_DATASET_DOWNLOAD_REASON).not.toMatch(/whole dataset/);
    });
});
