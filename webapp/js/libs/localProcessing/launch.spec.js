/**
 * The launch record in localStorage and the tab opened on it: what the record holds, the old records removed first, and
 * what stops a launch (no session, storage that another tab cannot read, a blocked tab).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { safeStorage } from '@/libs/preferences';
import { LAUNCH_KEY_PREFIX, startLaunch } from './launch';

const dataset = (userId = 'user-1') => ({ org: 'acme', ds: 'quarry', registry: { getUserId: () => userId } });
const LAUNCH = {
    folder: 'flight-1', photos: [{ path: 'flight-1/DJI_0001.JPG', hash: 'abc', size: 8, width: 4, height: 3 }],
    gcpFile: 'flight-1/gcp_list.txt', project: null,
    limits: { memBudgetGb: 5, maxPhotos: 77, maxGigapixels: 0.087, detail: 'medium', meshQuality: 'low', maxDetail: 'medium' }
};
const records = () => Object.keys(localStorage).filter(k => k.startsWith(LAUNCH_KEY_PREFIX));

let open;
beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ now: new Date('2026-05-04T10:00:00Z') });
    open = vi.spyOn(window, 'open').mockReturnValue(/** @type {any} */ ({}));
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('a launch', () => {
    it('stores the record, with the scope of its memory budget and no token, and opens WebSfM on it', () => {
        expect(startLaunch({ dataset: dataset(), ...LAUNCH })).toBe(null);

        const [key] = records();
        expect(JSON.parse(localStorage.getItem(key))).toEqual({
            version: 1, createdAt: '2026-05-04T10:00:00.000Z', userId: 'user-1', org: 'acme', ds: 'quarry', ...LAUNCH, memBudgetScope: 'tab'
        });
        expect(open).toHaveBeenCalledWith(`/websfm/index.html?launch=${key.slice(LAUNCH_KEY_PREFIX.length)}`, '_blank');
    });

    it('first removes the records older than 10 minutes and the unreadable ones, and keeps the others', () => {
        const stored = age => JSON.stringify({ createdAt: new Date(Date.now() - age).toISOString() });
        localStorage.setItem(`${LAUNCH_KEY_PREFIX}old`, stored(10 * 60 * 1000 + 1));
        localStorage.setItem(`${LAUNCH_KEY_PREFIX}recent`, stored(9 * 60 * 1000));
        localStorage.setItem(`${LAUNCH_KEY_PREFIX}broken`, '{');
        localStorage.setItem('other', '{');

        startLaunch({ dataset: dataset(), ...LAUNCH });

        expect(records()).toHaveLength(2);
        expect(records()).toContain(`${LAUNCH_KEY_PREFIX}recent`);
        expect(localStorage.getItem('other')).toBe('{');
    });

    it('does not open a tab for a user who is signed out', () => {
        expect(startLaunch({ dataset: dataset(null), ...LAUNCH })).toBe('session');
        expect(open).not.toHaveBeenCalled();
    });

    it('does not open a tab when the record stays in the memory of this page', () => {
        vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError'); });

        expect(startLaunch({ dataset: dataset(), ...LAUNCH })).toBe('storage');
        expect(open).not.toHaveBeenCalled();
        vi.restoreAllMocks();
        expect(safeStorage.getItem(`${LAUNCH_KEY_PREFIX}any`)).toBe(null);
    });

    it('leaves no record behind when the browser blocks the tab', () => {
        open.mockReturnValue(null);
        expect(startLaunch({ dataset: dataset(), ...LAUNCH })).toBe('popup');
        expect(records()).toEqual([]);
    });
});
