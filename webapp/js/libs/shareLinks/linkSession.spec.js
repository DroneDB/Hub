/**
 * The tokens this browser remembers, and what the answer of a root entry does with them: a refused page goes to its link
 * once, a signed-in user who reads without a link forgets it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createMemoryHistory, createRouter, createWebHistory } from 'vue-router';
import { MAX_REMEMBERED_LINKS, datasetOfToken, rememberToken, tokenFor } from './tokenMemory';
import { bindLinkRouter, markOpened, readPageRoot } from './linkSession';

let router;
let seq = 0;
/** A dataset of its own for each test: the mark of an opened link lives as long as the page */
function datasetOf({ loggedIn = false, ds = `d${++seq}` } = {}) {
    return {
        org: 'o', ds, baseApi: `/orgs/o/ds/${ds}`,
        registry: { isLoggedIn: () => loggedIn, invalidateCache: vi.fn() },
        info: vi.fn(async () => [{ path: '', properties: {} }])
    };
}
const refusal = (status, extra = {}) => Object.assign(new Error(String(status)), { status }, extra);
const onPage = (dataset, rest = '') => window.history.replaceState(null, '', `/r/o/${dataset.ds}${rest}`);

beforeEach(() => {
    localStorage.clear();
    router = { currentRoute: { value: { name: 'ViewDataset' } }, replace: vi.fn(async () => undefined), afterEach: () => () => {} };
    bindLinkRouter(router);
});

describe('the remembered tokens', () => {
    it('are found whatever the letter case of the address, the latest one of each dataset', () => {
        rememberToken({ org: 'Acme', ds: 'Site' }, 'one');
        rememberToken({ org: 'acme', ds: 'site' }, 'two');
        expect(tokenFor({ org: 'ACME', ds: 'SITE' })).toBe('two');
        expect(datasetOfToken('one')).toBeNull();
    });

    it('keep the old name of a renamed dataset, and lead a token to the latest name', () => {
        rememberToken({ org: 'o', ds: 'old' }, 't');
        rememberToken({ org: 'o', ds: 'new' }, 't');
        expect(tokenFor({ org: 'o', ds: 'old' })).toBe('t');
        expect(datasetOfToken('t')).toEqual({ org: 'o', ds: 'new' });
    });

    it('are the latest 50', () => {
        for (let i = 0; i <= MAX_REMEMBERED_LINKS; i++) rememberToken({ org: 'o', ds: `d${i}` }, `t${i}`);
        expect([tokenFor({ org: 'o', ds: 'd0' }), tokenFor({ org: 'o', ds: 'd1' })]).toEqual([null, 't1']);
    });
});

describe('a refused root entry', () => {
    it.each([401, 403, 404])('with %i and a remembered token goes to the link, keeping the page, and drops the cached answers', async status => {
        const dataset = datasetOf();
        rememberToken(dataset, 'tok');
        onPage(dataset, '/files/a?x=1#h');
        dataset.info.mockRejectedValue(refusal(status));
        expect(await readPageRoot(dataset)).toBeNull();
        expect(router.replace).toHaveBeenCalledWith('/s/tok/files/a?x=1#h');
        expect(dataset.registry.invalidateCache).toHaveBeenCalledWith(dataset.baseApi);
    });

    it('goes to the link with the query and the hash as the address bar has them', async () => {
        const dataset = datasetOf();
        rememberToken(dataset, 'tok');
        const real = createRouter({ history: createWebHistory(), routes: [{ path: '/:all(.*)*', component: {} }] });
        bindLinkRouter(real);
        const rest = '/view/YS50aWY%3D/map?x=a%26b&x=%2B#path=ortho%2Bdtm.tif&formula=NDVI';
        await real.push(`/r/o/${dataset.ds}${rest}`);
        dataset.info.mockRejectedValue(refusal(401));
        expect(await readPageRoot(dataset)).toBeNull();
        expect(window.location.href).toBe(`${window.location.origin}/s/tok${rest}`);
        // The next page is reached from that address, too
        expect(window.history.state.current).toBe(`/s/tok${rest}`);
    });

    it.each([
        ['a busy dataset', refusal(409, { datasetBusy: 'import' })],
        ['a server error', refusal(500)],
        ['no answer', refusal(0)],
        ['a session the server ended', refusal(403, { sessionEnded: true })]
    ])('stays on the page for %s', async (_, error) => {
        const dataset = datasetOf();
        rememberToken(dataset, 'tok');
        onPage(dataset);
        dataset.info.mockRejectedValue(error);
        await expect(readPageRoot(dataset)).rejects.toBe(error);
        expect(router.replace).not.toHaveBeenCalled();
    });

    it('stays on the page without a remembered token', async () => {
        const dataset = datasetOf();
        onPage(dataset);
        dataset.info.mockRejectedValue(refusal(401));
        await expect(readPageRoot(dataset)).rejects.toThrow('401');
        expect(router.replace).not.toHaveBeenCalled();
    });

    it('goes to the link once: just opened, it shows its usual state, until a root entry answered', async () => {
        const dataset = datasetOf();
        rememberToken(dataset, 'tok');
        markOpened(dataset);
        onPage(dataset);
        dataset.info.mockRejectedValueOnce(refusal(401));
        await expect(readPageRoot(dataset)).rejects.toThrow('401');
        expect(router.replace).not.toHaveBeenCalled();

        await readPageRoot(dataset);
        dataset.info.mockRejectedValueOnce(refusal(401));
        expect(await readPageRoot(dataset)).toBeNull();
        expect(router.replace).toHaveBeenCalledOnce();
    });

    it('moves once for the refusals that come together, and stays when the page keeps its changes', async () => {
        const dataset = datasetOf();
        rememberToken(dataset, 'tok');
        onPage(dataset);
        dataset.info.mockRejectedValue(refusal(401));
        // A real router whose guard refuses, as the question about unsaved changes does on Cancel
        const real = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:all(.*)*', component: {} }] });
        await real.push('/a');
        real.beforeEach(() => false);
        router.replace.mockImplementation(path => real.replace(path));

        const answers = await Promise.allSettled([readPageRoot(dataset), readPageRoot(dataset)]);

        expect(answers.map(a => a.status)).toEqual(['rejected', 'rejected']);
        expect(router.replace).toHaveBeenCalledOnce();
    });
});

describe('a root entry that answers', () => {
    it.each([
        ['a signed-in user without a link forgets it', true, {}, null],
        ['a signed-in user on a link keeps it', true, { sharedLink: { hideDownloads: false, expiresAt: null } }, 'tok'],
        ['a visitor keeps it', false, {}, 'tok']
    ])('%s', async (_, loggedIn, properties, token) => {
        const dataset = datasetOf({ loggedIn });
        rememberToken(dataset, 'tok');
        dataset.info.mockResolvedValue([{ path: '', properties }]);
        await readPageRoot(dataset);
        expect(tokenFor(dataset)).toBe(token);
    });
});
