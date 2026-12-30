/**
 * The new check of an open page of a share link: what starts it, one at a time, and what the page does with the answer.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { useDatasetSessionStore } from '@/stores/datasetSession';
import { MAX_TIMER_DELAY_MS, RECHECK_MS, startLinkWatch, startsNewCheck } from './linkWatch';
import { rememberToken } from './tokenMemory';

const BASE = '/orgs/o/ds/d';
const LINK = { hideDownloads: false, expiresAt: null };
const rootWith = sharedLink => ({ path: '', properties: sharedLink ? { sharedLink } : {} });

let session;
let router;
let dataset;
let refuse;
let stop;

function start(entry = rootWith(LINK)) {
    if (entry) session.setRootEntry(entry);
    const registry = {
        Organization: () => ({ Dataset: () => dataset }),
        onRefused: listener => { refuse = listener; return () => { }; }
    };
    stop = startLinkWatch({ router, registry, session });
}

beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    session = useDatasetSessionStore();
    window.history.replaceState(null, '', '/r/o/d');
    router = { currentRoute: { value: { name: 'ViewDataset', params: { org: 'o', ds: 'd' } } }, replace: vi.fn(async () => undefined), afterEach: () => () => {} };
    dataset = { org: 'o', ds: 'd', baseApi: BASE, info: vi.fn(async () => [rootWith({ hideDownloads: true, expiresAt: null })]) };
});
afterEach(() => {
    stop?.();
    vi.useRealTimers();
});

describe('startsNewCheck', () => {
    it.each([
        [`${BASE}/list`, true],
        [`${BASE}/meta/get/views`, true],
        [`${BASE}/download/a.geojson?inline=1`, true],
        [`${BASE}/stockpile/detect`, true],
        // The root entry, whose refusal is the check itself
        [BASE, false],
        [`${BASE}/`, false],
        [`${BASE}?~silent`, false],
        // The management of the links, another dataset, the organization
        [`${BASE}/links`, false],
        [`${BASE}/links/1`, false],
        ['/orgs/o/ds/d2/list', false],
        ['/orgs/o/ds', false]
    ])('%s: %s', (endpoint, expected) => {
        expect(startsNewCheck(endpoint, BASE)).toBe(expected);
    });
});

describe('a refused request of the dataset', () => {
    it('reads the root entry past every cache, once at a time, and gives the page what the link says now', async () => {
        const entry = rootWith(LINK);
        start(entry);
        refuse(`${BASE}/list`);
        refuse(`${BASE}/meta/get/views`);
        await vi.waitFor(() => expect(session.hideDownloads).toBe(true));
        expect(dataset.info.mock.calls).toEqual([[{ cache: false, httpCache: 'no-store' }]]);
        // The same entry: the page that put it in the session still takes it out, and reads nothing again
        expect(session.rootEntry).toBe(entry);
    });

    it('takes the visibility of a dataset that became Unlisted, which has no link any more', async () => {
        const entry = { path: '', properties: { sharedLink: LINK, meta: { visibility: { id: 'v', data: 0 }, name: { data: 'Quarry' } } } };
        dataset.info.mockResolvedValue([{ path: '', properties: { meta: { visibility: { id: 'v', data: 1 } } } }]);
        start(entry);
        refuse(`${BASE}/list`);
        await vi.waitFor(() => expect(session.sharedLink).toBeNull());
        expect(session.rootEntry).toBe(entry);
        expect(entry.properties.meta).toEqual({ visibility: { id: 'v', data: 1 }, name: { data: 'Quarry' } });
    });

    it('goes to the link when the root entry is refused too', async () => {
        rememberToken(dataset, 'tok');
        dataset.info.mockRejectedValue(Object.assign(new Error('gone'), { status: 401 }));
        start();
        refuse(`${BASE}/list`);
        await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith('/s/tok'));
    });

    it('asks nothing on a page without a link', async () => {
        start(rootWith(null));
        refuse(`${BASE}/list`);
        await nextTick();
        expect(dataset.info).not.toHaveBeenCalled();
    });
});

describe('the end date of the link', () => {
    it('starts the check when it passes, also further away than a timer reaches', async () => {
        vi.useFakeTimers();
        const days = 40 * 24 * 3600 * 1000;
        expect(days).toBeGreaterThan(MAX_TIMER_DELAY_MS);
        start(rootWith({ hideDownloads: false, expiresAt: new Date(Date.now() + days).toISOString() }));
        await vi.advanceTimersByTimeAsync(days - 1000);
        expect(dataset.info).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(2000);
        expect(dataset.info).toHaveBeenCalledOnce();
    });

    describe('on a computer whose clock is ahead of the Registry', () => {
        const ended = () => ({ hideDownloads: false, expiresAt: new Date(Date.now() - 1000).toISOString() });
        beforeEach(() => {
            vi.useFakeTimers();
            const link = ended();
            dataset.info.mockImplementation(async () => [rootWith({ ...link })]);
            start(rootWith(link));
        });

        it('asks again after a while, one check at a time, until the Registry refuses', async () => {
            rememberToken(dataset, 'tok');
            await vi.advanceTimersByTimeAsync(RECHECK_MS - 1);
            expect(dataset.info).toHaveBeenCalledTimes(1);
            await vi.advanceTimersByTimeAsync(RECHECK_MS);
            expect(dataset.info).toHaveBeenCalledTimes(2);
            expect(router.replace).not.toHaveBeenCalled();

            dataset.info.mockRejectedValue(Object.assign(new Error('gone'), { status: 401 }));
            await vi.advanceTimersByTimeAsync(RECHECK_MS);
            expect(router.replace).toHaveBeenCalledWith('/s/tok');
            await vi.advanceTimersByTimeAsync(RECHECK_MS * 5);
            expect(dataset.info).toHaveBeenCalledTimes(3);
        });

        it('waits as long when the answer has another end date that has passed too', async () => {
            dataset.info.mockImplementation(async () => [rootWith(ended())]);
            await vi.advanceTimersByTimeAsync(RECHECK_MS * 3 - 1);
            expect(dataset.info).toHaveBeenCalledTimes(3);
        });

        it('asks again when nothing answered', async () => {
            dataset.info.mockRejectedValue(Object.assign(new Error('offline'), { status: 0 }));
            await vi.advanceTimersByTimeAsync(RECHECK_MS + 1);
            expect(dataset.info).toHaveBeenCalledTimes(2);
        });

        it.each([
            ['the page is left', () => session.setRootEntry(null)],
            ['the watch stops', () => stop()]
        ])('stops when %s, also during a check', async (_, leave) => {
            let answer;
            dataset.info.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
            await vi.advanceTimersByTimeAsync(0);
            leave();
            answer([rootWith(ended())]);
            await vi.advanceTimersByTimeAsync(RECHECK_MS * 3);
            expect(dataset.info).toHaveBeenCalledOnce();
            expect(vi.getTimerCount()).toBe(0);
        });
    });

    it('follows a new end date, and stops with the page', async () => {
        vi.useFakeTimers();
        const at = ms => ({ hideDownloads: false, expiresAt: new Date(Date.now() + ms).toISOString() });
        dataset.info.mockImplementation(async () => [rootWith(at(3600000))]);
        start(rootWith(at(1000)));
        await vi.advanceTimersByTimeAsync(1100);
        expect(dataset.info).toHaveBeenCalledOnce();
        session.setRootEntry(null);
        await vi.advanceTimersByTimeAsync(3600000 * 2);
        expect(dataset.info).toHaveBeenCalledOnce();
    });
});
