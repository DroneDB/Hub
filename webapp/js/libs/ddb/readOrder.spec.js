/**
 * readOrder: the page's one clock of what it learned of builds. A listing is marked with the moment it was asked for, so a
 * build the page sees end after that moment is known to be newer than what the listing says.
 */
import { describe, it, expect, vi } from 'vitest';
import { reactive, computed } from 'vue';
import Dataset from './dataset';
import { nextReadMark, markListed, listedMark, copyListedMark } from './readOrder';

describe('readOrder', () => {
    it('counts up', () => {
        const a = nextReadMark();
        const b = nextReadMark();
        expect(b).toBeGreaterThan(a);
    });

    it('marks the entries of a listing, and no field of them: a copy, a JSON text and an equality check do not see it', () => {
        const entries = [{ path: 'a.tif' }, { path: 'b.tif' }];
        const mark = nextReadMark();
        expect(markListed(entries, mark)).toBe(entries);
        expect(entries.map(listedMark)).toEqual([mark, mark]);
        expect(entries[0]).toEqual({ path: 'a.tif' });
        expect(JSON.stringify(entries[0])).toBe('{"path":"a.tif"}');
        expect(listedMark({ ...entries[0] })).toBeNull();
    });

    it('knows no moment for an entry the page made, and leaves an answer that is no list as it is', () => {
        expect(listedMark({ path: 'a.tif' })).toBeNull();
        expect(listedMark(null)).toBeNull();
        expect(markListed(null, nextReadMark())).toBeNull();
        const frozen = Object.freeze({ path: 'f.tif' });
        markListed([frozen], nextReadMark());
        expect(listedMark(frozen)).toBeNull();
    });

    it('gives the held entry the moment of the fresh one, or none when the fresh one has none', () => {
        const held = markListed([{ path: 'a.tif' }], nextReadMark())[0];
        const fresh = markListed([{ path: 'a.tif' }], nextReadMark())[0];
        copyListedMark(held, fresh);
        expect(listedMark(held)).toBe(listedMark(fresh));
        copyListedMark(held, { path: 'a.tif' });
        expect(listedMark(held)).toBeNull();
    });

    // A view decides by the mark of an entry it holds through a reactive proxy: a new mark decides again
    it('is read and written through a reactive entry, and a new mark tells the views that read it', () => {
        const held = reactive(markListed([{ path: 'a.tif' }], nextReadMark())[0]);
        const seen = computed(() => listedMark(held));
        const first = seen.value;
        expect(first).not.toBeNull();
        const fresh = markListed([{ path: 'a.tif' }], nextReadMark())[0];
        copyListedMark(held, fresh);
        expect(seen.value).toBe(listedMark(fresh));
        expect(seen.value).toBeGreaterThan(first);
    });

    it('marks a listing of the dataset with the moment it was asked for, before its answer came', async () => {
        let answer;
        const registry = { remote: 'hub.example.com', secure: true, postFormData: vi.fn(() => new Promise(resolve => { answer = resolve; })) };
        const listing = new Dataset(registry, 'o', 'd').list('a.tif');
        const meanwhile = nextReadMark();
        answer([{ path: 'a.tif' }]);
        const [entry] = await listing;
        expect(listedMark(entry)).toBeLessThan(meanwhile);
    });
});
