/**
 * The details panel and the Build button: a buildable file gets it, except while a build of it runs or while it waits
 * for files the dataset lacks. The build of a file that waits starts by itself when the files are added, and one
 * started before then builds nothing (the server defers it again and adds a task for it), so the panel says what to
 * upload and offers no build.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import ddb from 'ddb';
import { can, permissionsOfLevel } from '@/libs/datasetPermissions';
import { markListed, nextReadMark } from '@/libs/ddb/readOrder';

const buildManager = vi.hoisted(() => ({ getBuildState: vi.fn(() => null), hasActiveBuild: vi.fn(() => false), on: vi.fn(), off: vi.fn() }));
vi.mock('@/libs/build/buildManager', () => ({ default: buildManager, BUILD_STATES: {} }));
const taskToolOffered = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/libs/tasks/taskTools', () => ({ taskToolOffered }));

const DetailPanel = (await import('./DetailPanel.vue')).default;

const dataset = { org: 'org', ds: 'ds' };
const model = build => ({
    path: 'ddb://h/org/ds/site/model.obj',
    entry: { path: 'site/model.obj', type: ddb.entry.type.MODEL, size: 1, mtime: 1, hash: 'h', meta: {}, properties: {}, ...build }
});
const WAITING = { buildStatus: 'pending', buildMissingDependencies: ['site/model.jpg'], buildAwaitingFiles: true };
// A raster: its preview box carries the badge of the build
const ortho = build => ({
    path: 'ddb://h/org/ds/ortho.tif',
    entry: { path: 'ortho.tif', type: ddb.entry.type.GEORASTER, size: 1, mtime: 1, hash: 'h', meta: {}, properties: { projection: 'EPSG:32632' }, ...build }
});

// `level` is the organization level of the user: 0 Read Only, 1 Read/Write, 2 Read/Write/Delete, 3 Admin
async function panel(file, level = 1) {
    const w = mount(DetailPanel, { props: { dataset, file, permissions: permissionsOfLevel(level) }, global: { plugins: [PrimeVue] } });
    await flushPromises();
    return w;
}
const hasButton = (w, label) => w.findAll('button').some(b => b.text() === label);

// The controls read the session of the dataset (a share link leaves some of them out)
beforeEach(() => setActivePinia(createPinia()));

describe('the Build button of the details panel', () => {
    beforeEach(() => {
        buildManager.hasActiveBuild.mockReturnValue(false);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    it('is offered for a buildable file that was never built, that is built, or whose build failed', async () => {
        for (const build of [{}, { artifacts: [{ role: 'model.bm3d', url: '/orgs/org/ds/ds/build/h/bm3d/model.bm3d' }] }, { buildStatus: 'failed' }]) {
            expect(hasButton(await panel(model(build)), 'Build')).toBe(true);
        }
    });

    it.each([[0, 'Read Only'], [1, 'Read/Write'], [2, 'Read/Write/Delete'], [3, 'Admin']])('is offered at level %s (%s) exactly when the user may build', async (level) => {
        const w = await panel(model({}), level);
        expect(hasButton(w, 'Build')).toBe(can('entry.build', permissionsOfLevel(level)));
        expect(hasButton(w, 'Build')).toBe(level >= 1);
    });

    // A visitor of a public dataset the owner did not list has no permissions on it
    it('is not offered to a user without permissions, a built file or not', async () => {
        for (const build of [{}, { artifacts: [{ role: 'model.bm3d', url: '/orgs/org/ds/ds/build/h/bm3d/model.bm3d' }] }, { buildStatus: 'failed' }]) {
            const w = mount(DetailPanel, { props: { dataset, file: model(build) }, global: { plugins: [PrimeVue] } });
            await flushPromises();
            expect(hasButton(w, 'Build')).toBe(false);
        }
    });

    it('is not offered while the file waits for files: the panel says which to upload', async () => {
        const w = await panel(model(WAITING));

        expect(hasButton(w, 'Build')).toBe(false);
        expect(w.find('.build-explanation-section').text())
            .toBe('Waiting for files: site/model.jpg. Upload the missing file to this dataset and processing starts by itself.');
        // The other actions stay
        expect(hasButton(w, 'Share/Embed')).toBe(true);
    });

    it('is offered for a build on hold for another reason, which the server retries', async () => {
        const w = await panel(model({ buildStatus: 'pending', buildMissingDependencies: [], buildAwaitingFiles: false }));

        expect(hasButton(w, 'Build')).toBe(true);
        expect(w.find('.build-explanation-section').text()).toBe('Processing is on hold and will be retried automatically.');
    });

    it('comes back when the files arrive and the entry no longer waits', async () => {
        const w = await panel(model(WAITING));
        expect(hasButton(w, 'Build')).toBe(false);

        await w.setProps({ file: model({ buildStatus: 'queued' }) });
        await flushPromises();

        expect(hasButton(w, 'Build')).toBe(true);
    });

    // The server says "notBuilt" when no task builds the file (its build was dropped, as after a deleted .dbf): the panel
    // says so and offers Build, never "queued for processing"
    it('is offered for a file that nothing builds, which the panel says is not built yet', async () => {
        const w = await panel(model({ buildStatus: 'notBuilt' }));

        expect(hasButton(w, 'Build')).toBe(true);
        expect(w.find('.build-explanation-section').text()).toBe('Not built yet: click Build to build it.');
        expect(w.text()).not.toContain('queued for processing');
    });

    it('puts the not built badge, not the clock of a queued build, on the preview of a file that nothing builds', async () => {
        const raster = status => ({
            path: 'ddb://h/org/ds/ortho.tif',
            entry: { path: 'ortho.tif', type: ddb.entry.type.GEORASTER, size: 1, mtime: 1, hash: 'h', meta: {}, properties: {}, buildStatus: status }
        });

        const idle = await panel(raster('notBuilt'));
        expect(idle.find('.build-status').text()).toBe('Not built');
        expect(idle.find('.build-status').classes()).toContain('not-built');
        expect(idle.find('.build-status i').classes()).toContain('fa-gear');

        const queued = await panel(raster('queued'));
        expect(queued.find('.build-status').text()).toBe('Queued');
        expect(queued.find('.build-status i').classes()).toContain('fa-clock');
    });

    it('says who can build a file that nothing builds to a reader', async () => {
        const w = await panel(model({ buildStatus: 'notBuilt' }), 0);

        expect(hasButton(w, 'Build')).toBe(false);
        expect(w.find('.build-explanation-section').text())
            .toBe('Not built yet: somebody who can write to the dataset can build it.');
    });

    it('says a file is queued only when the server says a build task of it waits', async () => {
        const w = await panel(model({ buildStatus: 'queued' }));

        expect(w.find('.build-explanation-section').text()).toBe('This file is queued for processing.');
    });

    // A build task that waits for a worker (the task list says Enqueued, Waiting or Scheduled) is Queued, as the docs say:
    // the clock and "queued for processing", not the spinner of a build that runs
    it.each(['Created', 'Waiting', 'Enqueued', 'Scheduled'])('says a build in %s is Queued, with the clock and no spinner', async state => {
        buildManager.getBuildState.mockReturnValue({ path: 'ortho.tif', currentState: state });
        buildManager.hasActiveBuild.mockReturnValue(true);
        try {
            const w = await panel(ortho({ buildStatus: 'queued' }));

            expect(w.find('.build-status').text()).toBe('Queued');
            expect(w.find('.build-status i').classes()).toContain('fa-clock');
            expect(w.find('.build-explanation-section').text()).toBe('This file is queued for processing.');
            expect(w.find('.fa-circle-notch.massive').exists()).toBe(false);
        } finally {
            buildManager.getBuildState.mockReturnValue(null);
        }
    });

    it('says a build that processes is Building…, with the spinner, by its job or by the server\'s word', async () => {
        buildManager.getBuildState.mockReturnValue({ path: 'ortho.tif', currentState: 'Processing' });
        buildManager.hasActiveBuild.mockReturnValue(true);
        try {
            const w = await panel(ortho({ buildStatus: 'queued' }));
            expect(w.find('.build-status').text()).toBe('Building…');
            expect(w.find('.fa-circle-notch.massive').exists()).toBe(true);
            expect(w.find('.build-explanation-section').exists()).toBe(false);
        } finally {
            buildManager.getBuildState.mockReturnValue(null);
        }
        buildManager.hasActiveBuild.mockReturnValue(false);
        // No job of the file: a build that runs under the path of a companion file, as the server lists it
        const byServer = await panel(ortho({ buildStatus: 'building' }));
        expect(byServer.find('.build-status').text()).toBe('Building…');
        expect(byServer.find('.fa-circle-notch.massive').exists()).toBe(true);
    });

    // The latest word wins: a listing that says the file builds, asked for before the page saw its build fail, is older
    // than that failure (the read after it may have failed): the panel says Failed, not Building…
    it('says Failed, with no spinner, for a build seen to fail after the listing that says it builds', async () => {
        const file = ortho({ buildStatus: 'building' });
        markListed([file.entry], nextReadMark());
        buildManager.getBuildState.mockReturnValue({ path: 'ortho.tif', currentState: 'Failed', endedMark: nextReadMark() });
        try {
            const w = await panel(file);
            expect(w.find('.build-status').text()).toBe('Failed');
            expect(w.find('.fa-circle-notch.massive').exists()).toBe(false);
        } finally {
            buildManager.getBuildState.mockReturnValue(null);
        }
    });

    it('is not offered while a build of the file runs', async () => {
        buildManager.hasActiveBuild.mockReturnValue(true);

        expect(hasButton(await panel(model({})), 'Build')).toBe(false);
    });

    it('is not offered for a file that is not buildable', async () => {
        const photo = { path: 'ddb://h/org/ds/a.jpg', entry: { path: 'a.jpg', type: ddb.entry.type.IMAGE, size: 1, mtime: 1, hash: 'h', meta: {}, properties: {} } };

        expect(hasButton(await panel(photo), 'Build')).toBe(false);
    });
});

describe('the details panel follows the builds of its dataset', () => {
    beforeEach(() => {
        buildManager.on.mockClear();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    const handler = event => buildManager.on.mock.calls.filter(([name]) => name === event).map(([, fn]) => fn).at(-1);

    // The task monitor tells of builds with the dataset object that acquired it last (the header's background archive),
    // which is another object for the same dataset
    it('takes a build that ends from another object of the same dataset, and ignores another dataset', async () => {
        const w = await panel(model({}));
        const ended = (ds, newState) => handler('buildStateChanged')({
            dataset: ds, filePath: 'site/model.obj', newState, buildInfo: { path: 'site/model.obj', currentState: newState }
        });

        ended({ org: 'org', ds: 'other' }, 'Failed');
        expect(w.vm.buildState).toBeFalsy();

        ended({ org: 'org', ds: 'ds' }, 'Failed');
        expect(w.vm.buildState).toEqual({ path: 'site/model.obj', currentState: 'Failed' });
    });
});

// A georaster with no coordinate system, or a local one, has no place on the map and a build of it fails: the panel says so
describe('the details panel of a georaster with no position on the map', () => {
    const LOCAL = 'LOCAL_CS["Arbitrary",UNIT["metre",1]]';
    const NOTE = 'This file has a local coordinate system or none, so it has no position on the map.';
    const build = { buildStatus: 'failed' };

    beforeEach(() => {
        buildManager.hasActiveBuild.mockReturnValue(false);
        taskToolOffered.mockReturnValue(true);
    });

    it.each([['no projection', {}], ['an empty one', { projection: '' }], ['a local one', { projection: LOCAL }]])(
        'with %s says the cause, and offers Set Coordinate System and no Build to a user who may edit', async (_, properties) => {
            const w = await panel(ortho({ ...build, properties }));
            expect(w.find('.build-explanation-section').text()).toBe(NOTE);
            expect(w.find('.build-explanation-section .p-message').classes()).toContain('p-message-warn');
            expect(hasButton(w, 'Set Coordinate System')).toBe(true);
            expect(hasButton(w, 'Build')).toBe(false);
            await w.findAll('button').find(b => b.text() === 'Set Coordinate System').trigger('click');
            expect(w.emitted('setCrs')).toHaveLength(1);
        });

    it('says the cause to a reader, with neither button', async () => {
        const w = await panel(ortho({ ...build, properties: {} }), 0);
        expect(w.find('.build-explanation-section').text()).toBe(NOTE);
        expect(hasButton(w, 'Set Coordinate System')).toBe(false);
        expect(hasButton(w, 'Build')).toBe(false);
    });

    it('offers no tool the server does not have, and keeps the plain build of a georaster that has a coordinate system', async () => {
        taskToolOffered.mockReturnValue(false);
        expect(hasButton(await panel(ortho({ ...build, properties: {} })), 'Set Coordinate System')).toBe(false);
        const placed = await panel(ortho(build));
        expect(placed.find('.build-explanation-section').exists()).toBe(false);
        expect(hasButton(placed, 'Build')).toBe(true);
        expect(hasButton(placed, 'Set Coordinate System')).toBe(false);
    });
});
