import { describe, it, expect } from 'vitest';
import { readTaskFilters, taskFilterKeys, hasTaskFilters, isPresetOn, lastPageSkip } from './taskFilters';

/** Every filter at its default */
const NONE = {
    toolId: '', state: '', userId: '', waiting: '', queue: '', orgSlug: '', dsSlug: '', nodeId: '', created: '', finished: '',
    slow: false, q: ''
};
/** The keys of an address with every filter at its default */
const NO_KEYS = Object.fromEntries(Object.keys(NONE).map(key => [key, null]));

describe('taskFilters', () => {
    it('reads the filters, the page and the order from the query', () => {
        expect(readTaskFilters({ toolId: 'zip', state: 'Failed', userId: 'u1', skip: '50', take: '25', sortField: 'state', sortOrder: 'asc' }))
            .toEqual({ ...NONE, toolId: 'zip', state: 'Failed', userId: 'u1', skip: 50, take: 25, sortField: 'state', sortOrder: 1 });
    });

    it.each([
        [{ waiting: 'node', queue: 'builds', orgSlug: 'o', dsSlug: 'd', nodeId: 'n1', q: 'a b' }, {}],
        [{ created: '1h', finished: '30d' }, {}],
        [{ created: '2026-10-01T00:00:00Z..2026-10-02T00:00:00Z' }, {}],
        [{ slow: '1' }, { slow: true }],
        [{ created: '2026-10-01..2026-10-02T10:30+02:00', finished: '2026-10-01T10:00:05.1234567-0330..2026-10-02T00:00' }, {}],
        // What the server would refuse is no filter
        [{ waiting: 'slot', slow: 'yes', created: '2h', finished: '2026-10-02..2026-10-01' }, { waiting: '', slow: false, created: '', finished: '' }],
        [{ created: 'Oct 1 2026..Oct 2 2026', finished: '2026..2027' }, { created: '', finished: '' }],
        [{ created: '2026-02-30..2026-10-02', finished: '2026-10-01 10:00..2026-10-02' }, { created: '', finished: '' }],
        [{ created: '2026-10-01T24:00..2026-10-03', finished: '2026-10-01T10:00+15:00..2026-10-03' }, { created: '', finished: '' }],
        [{ created: 'yesterday..today', finished: '2026-10-01..2026-10-02..2026-10-03' }, { created: '', finished: '' }]
    ])('reads the filters of %o', (query, changed) => {
        expect(readTaskFilters(query)).toMatchObject({ ...query, ...changed });
    });

    it('reads an offset inside a page as the start of that page', () => {
        expect(readTaskFilters({ skip: '7', take: '10' }).skip).toBe(0);
        expect(readTaskFilters({ skip: '27', take: '10' }).skip).toBe(20);
        expect(readTaskFilters({ skip: '20', take: '25' }).skip).toBe(0);
        expect(readTaskFilters({ skip: '1000', take: '50' }).skip).toBe(1000);
    });

    it('keeps the offset as written when no page size is in the address: the page rounds it to the size that fits', () => {
        expect(readTaskFilters({ skip: '27' })).toMatchObject({ skip: 27, take: null });
        // An invalid page size is none
        expect(readTaskFilters({ skip: '35', take: '7' })).toMatchObject({ skip: 35, take: null });
        expect(readTaskFilters({ skip: '35', take: '38' })).toMatchObject({ skip: 35, take: null });
    });

    it('has the start of the last page for a list that ends before the offset', () => {
        expect(lastPageSkip(45, 10)).toBe(40);
        expect(lastPageSkip(40, 10)).toBe(30);
        expect(lastPageSkip(1, 25)).toBe(0);
        expect(lastPageSkip(0, 10)).toBe(0);
    });

    it('has the defaults for an empty or an invalid query', () => {
        const defaults = { ...NONE, skip: 0, take: null, sortField: 'createdAt', sortOrder: -1 };
        expect(readTaskFilters({})).toEqual(defaults);
        expect(readTaskFilters({ skip: '-5', take: '7', sortField: 'path; drop', sortOrder: 'sideways' })).toEqual(defaults);
        expect(readTaskFilters({ toolId: ['a', 'b'] }).toolId).toBe('a');
    });

    it('writes only what is not the default, and a page size only when the user chose one', () => {
        expect(taskFilterKeys({ ...NONE, skip: 0, take: null, sortField: 'createdAt', sortOrder: -1 }))
            .toEqual({ ...NO_KEYS, skip: null, take: null, sortField: null, sortOrder: null });
        // The size that fits the height is not in the address; a chosen 10 is
        expect(taskFilterKeys({ ...NONE, skip: 38, take: null, sortField: 'createdAt', sortOrder: -1 }))
            .toMatchObject({ skip: '38', take: null });
        expect(taskFilterKeys({ ...NONE, skip: 0, take: 10, sortField: 'createdAt', sortOrder: -1 }).take).toBe('10');
        expect(taskFilterKeys({ ...NONE, toolId: 'zip', state: 'Failed', slow: true, skip: 10, take: 50, sortField: 'toolId', sortOrder: 1 }))
            .toEqual({ ...NO_KEYS, toolId: 'zip', state: 'Failed', slow: '1', skip: '10', take: '50', sortField: 'toolId', sortOrder: 'asc' });
    });

    it('says whether a filter hides tasks, not the page or the order', () => {
        expect(hasTaskFilters({ toolId: '', state: '', userId: '' })).toBe(false);
        expect(hasTaskFilters({ toolId: '', state: 'Failed', userId: '' })).toBe(true);
    });

    it('has a preset on only when the filters are exactly its own', () => {
        const failed = { state: 'Failed', finished: '24h' };
        expect(isPresetOn({ ...NONE, ...failed }, failed)).toBe(true);
        expect(isPresetOn({ ...NONE, state: 'Failed' }, failed)).toBe(false);
        expect(isPresetOn({ ...NONE, ...failed, toolId: 'zip' }, failed)).toBe(false);
    });
});
