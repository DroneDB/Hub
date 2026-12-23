import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { permissionsOfLevel } from '@/libs/datasetPermissions';

const source = vi.hoisted(() => ({ entry: null, error: '', level: 1, listed: null }));
vi.mock('@/composables/useViewerEntry', async () => {
    const { ref, shallowRef } = await import('vue');
    return {
        useViewerEntry: () => ({
            entry: shallowRef(source.entry),
            dataset: shallowRef({ name: 'dataset', listOne: async () => source.listed }),
            permissions: ref(permissionsOfLevel(source.level)),
            loading: ref(!source.entry && !source.error),
            error: ref(source.error),
            loadError: ref(null),
            entryLoaded: Promise.resolve(!!source.entry)
        })
    };
});
vi.mock('@/libs/tasks/taskMonitor', () => ({
    default: {
        on: vi.fn(), off: vi.fn(), getTasks: vi.fn(() => []), isLoaded: vi.fn(() => true),
        acquire: vi.fn(), release: vi.fn(), forceRefresh: vi.fn(), onFilesAdded: vi.fn()
    }
}));
// What the availability check finds for the entry (its own spec covers how)
const checker = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock('@/libs/build/fileAvailabilityChecker', () => ({ __esModule: true, default: checker }));
// The viewers are tested on their own: here they only say which one was opened
const bm3dViewer = vi.hoisted(() => ({ __esModule: true, default: { name: 'Bm3dViewer', props: ['entry', 'dataset'], template: '<div class="bm3d" />' } }));
vi.mock('./Bm3dViewer.vue', () => bm3dViewer);
vi.mock('./LegacyNexusViewer.vue', () => ({ __esModule: true, default: { name: 'LegacyNexusViewer', props: ['entry', 'dataset'], template: '<div class="legacy" />' } }));

const { default: ModelViewer } = await import('./ModelViewer.vue');
const { default: BuildManager } = await import('@/libs/build/buildManager');

const BM3D = { role: 'model.bm3d', url: '/orgs/o/ds/d/build/h/bm3d/model.bm3d' };
const NXZ = { role: 'model.nexus', url: '/orgs/o/ds/d/build/h/nxs/model.nxz' };
const entry = (artifacts, extra = {}) => ({ path: 'house.obj', hash: 'h', type: 2, artifacts, ...extra });
const READY = { available: true, status: 'ready', message: '', title: '', buildState: null, actions: [] };

const ViewerShell = {
    props: ['error', 'loading', 'build'],
    emits: ['build'],
    template: '<div class="shell">{{ error }}<div v-if="build" class="build"><b>{{ build.title }}</b> <span>{{ build.text }}</span>' +
        '<button v-if="build.canBuild" class="rebuild" @click="$emit(\'build\')">{{ build.actionLabel }}</button></div><slot /></div>'
};
let wrapper;
async function open(e, error = '') {
    source.entry = e;
    source.error = error;
    wrapper = mount(ModelViewer, { global: { stubs: { ViewerShell } } });
    await flushPromises();
    return wrapper;
}
beforeEach(() => {
    source.entry = null;
    source.error = '';
    source.level = 1;
    source.listed = null;
    checker.check.mockReset().mockResolvedValue(READY);
});
afterEach(() => wrapper?.unmount());

describe('ModelViewer: the viewer follows the format the build made', () => {
    it('opens the bm3d viewer for an entry that lists the bm3d model', async () => {
        await open(entry([BM3D]));
        expect(wrapper.find('.bm3d').exists()).toBe(true);
        expect(wrapper.find('.legacy').exists()).toBe(false);
    });

    it('opens the Nexus viewer for an entry that lists only the Nexus model', async () => {
        await open(entry([NXZ]));
        expect(wrapper.find('.legacy').exists()).toBe(true);
        expect(wrapper.find('.bm3d').exists()).toBe(false);
    });

    it('hands the entry and the dataset to the viewer', async () => {
        const e = entry([BM3D]);
        await open(e);
        const viewer = wrapper.findComponent({ name: 'Bm3dViewer' });
        expect(viewer.props('entry')).toStrictEqual(e);
        expect(viewer.props('dataset')).toMatchObject({ name: 'dataset' });
    });

    it('checks the entry as the model viewer, as just listed', async () => {
        const e = entry([BM3D]);
        await open(e);
        expect(checker.check).toHaveBeenCalledWith({ name: 'dataset', listOne: expect.any(Function) }, e, 'model', { current: true });
    });

    it('opens no viewer while the entry loads, and shows the error of an entry that does not load', async () => {
        await open(null, 'house.obj cannot be opened as a 3D model');
        expect(wrapper.find('.bm3d').exists()).toBe(false);
        expect(wrapper.find('.legacy').exists()).toBe(false);
        expect(wrapper.find('.shell').text()).toContain('cannot be opened as a 3D model');
    });
});

describe('ModelViewer: a model whose build did not make it', () => {
    const failed = (extra = {}) => ({ available: false, status: 'failed', title: 'Processing Error', message: 'Processing of file failed.', buildState: null, actions: [], ...extra });

    it('says that the build failed and why, and offers Rebuild to a writer, instead of "may still be processing"', async () => {
        checker.check.mockResolvedValue(failed({ reason: 'The input holds no triangles' }));
        const start = vi.spyOn(BuildManager, 'startBuild').mockResolvedValue(true);
        await open(entry(undefined, { buildStatus: 'failed' }));
        expect(wrapper.find('.bm3d').exists()).toBe(false);
        expect(wrapper.find('.build b').text()).toBe('The build failed');
        expect(wrapper.find('.build span').text()).toBe('The build of this file failed: The input holds no triangles. Rebuild it to try again.');
        expect(wrapper.text()).not.toContain('may still be processing');
        await wrapper.find('.rebuild').trigger('click');
        expect(start).toHaveBeenCalledWith(expect.objectContaining({ name: 'dataset' }), 'house.obj', true);
        start.mockRestore();
    });

    it('offers no Rebuild to a reader, and says who can', async () => {
        source.level = 0;
        checker.check.mockResolvedValue(failed());
        await open(entry(undefined, { buildStatus: 'failed' }));
        expect(wrapper.find('.build span').text()).toBe('The build of this file failed. Somebody who can write to the dataset can rebuild it.');
        expect(wrapper.find('.rebuild').exists()).toBe(false);
    });

    it('shows a build that runs, and an error the check reports', async () => {
        checker.check.mockResolvedValue({ available: false, status: 'building', title: '', message: '', buildState: null, actions: [] });
        await open(entry(undefined));
        expect(wrapper.find('.build b').text()).toContain('Building');
        wrapper.unmount();
        checker.check.mockResolvedValue({ available: false, status: 'error', title: 'Error', message: 'An error occurred while checking file availability: 500', buildState: null, actions: [] });
        await open(entry(undefined));
        expect(wrapper.find('.shell').text()).toContain('An error occurred while checking file availability');
        expect(wrapper.find('.bm3d').exists()).toBe(false);
    });
});

describe('ModelViewer: while the code of the viewer loads', () => {
    const shell = () => wrapper.findComponent(ViewerShell);
    // The page and its viewer from fresh modules: the import of the viewer waits for `loaded`
    async function openWith(loaded) {
        vi.resetModules();
        vi.doMock('./Bm3dViewer.vue', async () => {
            await loaded;
            return bm3dViewer;
        });
        source.entry = entry([BM3D]);
        const { default: Page } = await import('./ModelViewer.vue');
        wrapper = mount(Page, { global: { stubs: { ViewerShell } } });
        await vi.waitFor(() => expect(checker.check).toHaveBeenCalled());
        await flushPromises();
    }
    afterEach(() => { vi.doMock('./Bm3dViewer.vue', () => bm3dViewer); vi.resetModules(); });

    it('keeps the shell, with its way back, loading until the viewer is there', async () => {
        let arrive;
        await openWith(new Promise(resolve => { arrive = resolve; }));
        expect(shell().props('loading')).toBe(true);
        arrive();
        await vi.waitFor(() => expect(wrapper.find('.bm3d').exists()).toBe(true));
        expect(shell().exists()).toBe(false);
    });

    it('says in the shell that the viewer did not load', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        const lost = Promise.reject(new Error('Loading chunk model-bm3d failed'));
        lost.catch(() => {});
        await openWith(lost);
        await vi.waitFor(() => expect(shell().props('error')).toContain('The model viewer could not be loaded'));
        expect(shell().props('loading')).toBe(false);
        log.mockRestore();
    });
});
