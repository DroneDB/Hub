/**
 * The map viewer opened at the address of a point cloud with no place on the Earth says so, as Open Map of the dataset
 * page does, and offers the 3D viewer; a cloud with a location, and any other file, are drawn with no word.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { ref, computed, shallowRef } from 'vue';
import ddb from 'ddb';

const h = vi.hoisted(() => ({ entry: null, push: vi.fn(), warn: vi.fn() }));
vi.mock('vue-router', () => ({
    useRoute: () => ({ params: { org: 'acme', ds: 'site' }, fullPath: '/r/acme/site/view/x/map' }),
    useRouter: () => ({ push: h.push })
}));
vi.mock('@/libs/notify', () => ({ notify: { warn: (...args) => h.warn(...args), info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('@/composables/useSavedView', () => ({
    useSavedView: () => ({
        dataset: shallowRef(null), loading: ref(false), error: ref(''), loadError: ref(null), permissions: ref({}),
        state: ref(null), setState: vi.fn(), saved: ref(null), dirty: ref(false), shareNote: ref(false), name: ref(''),
        pageTitle: ref(null), identity: ref('id'), baseEntry: computed(() => h.entry), busy: ref(false), pickOnLoad: ref(false),
        itemOnLoad: ref(''), linkTarget: ref(null), save: vi.fn(), saveAsNew: vi.fn()
    })
}));
vi.mock('@/composables/useViewLayers', () => ({
    useViewLayers: () => ({ pending: ref(false), hashOf: vi.fn(), files: ref([]), changedPaths: ref([]), atLimit: ref(false), addTitle: ref('') })
}));
vi.mock('./MapCore.vue', () => ({ default: { name: 'MapCore', render: () => null } }));

const { default: MapViewerPage } = await import('./MapViewerPage.vue');

const cloud = extra => ({ path: 'clouds/K_Libusza_ext_28.laz', type: ddb.entry.type.POINTCLOUD, ...extra });
const render = () => mount(MapViewerPage, { global: { stubs: { ViewerShell: { template: '<div><slot /></div>' }, ViewBar: true, DialogHost: true } } });

afterEach(() => { h.warn.mockReset(); h.push.mockReset(); });

describe('the map viewer of a point cloud with no location', () => {
    it('says that it cannot be placed on the map, once, and Open in the 3D viewer opens the point cloud viewer', async () => {
        h.entry = cloud();
        const wrapper = render();
        await flushPromises();
        expect(h.warn).toHaveBeenCalledTimes(1);
        const [text, options] = h.warn.mock.calls[0];
        expect(text).toBe('K_Libusza_ext_28.laz cannot be placed on the map: the point cloud has no location.');
        expect(options).toMatchObject({ summary: 'Not on the map', action: { label: 'Open in the 3D viewer' } });
        options.action.run();
        expect(h.push).toHaveBeenCalledWith(expect.stringMatching(/^\/r\/acme\/site\/view\/.+\/pointcloud$/));
        wrapper.unmount();
    });

    it('says nothing for a cloud that has a location, or for a raster', async () => {
        for (const entry of [cloud({ polygon_geom: { type: 'Polygon', coordinates: [] } }), { path: 'o.tif', type: ddb.entry.type.GEORASTER }]) {
            h.entry = entry;
            render().unmount();
        }
        await flushPromises();
        expect(h.warn).not.toHaveBeenCalled();
    });
});
