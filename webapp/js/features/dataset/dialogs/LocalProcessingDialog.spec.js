/**
 * The window before photos open in WebSfM: what it shows for the selection and this computer, when Open is enabled, and
 * what Open starts. The limits themselves: capacity.spec. The photos of a selection: photos.spec.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import Checkbox from 'primevue/checkbox';
import Select from 'primevue/select';
import LocalProcessingDialog from './LocalProcessingDialog.vue';

const computer = vi.hoisted(() => ({ value: {}, missing: [] }));
vi.mock('@/libs/localProcessing/browserSupport', () => ({
    missingBrowserFeatures: () => computer.missing, probeComputer: async () => computer.value
}));
const selection = vi.hoisted(() => ({ value: {} }));
vi.mock('@/libs/localProcessing/photos', async importOriginal => ({
    ...await importOriginal(), collectPhotos: vi.fn(async () => selection.value)
}));
const startLaunch = vi.hoisted(() => vi.fn(() => null));
vi.mock('@/libs/localProcessing/launch', () => ({ startLaunch, LAUNCH_PROBLEMS: { popup: 'The tab was blocked.' } }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: { features: { value: () => ({ enabled: true, maxPhotos: null, maxPhotosWithoutGpu: 50 }) } } }));

const photos = (count, width = 5000, height = 4000) => Array.from({ length: count },
    (_, i) => ({ path: `flight/${i}.jpg`, hash: `h${i}`, size: 1e6, width, height }));

let wrapper;
async function render({ count = 60, gcpFiles = [], withoutHash = 0, offerNode = false, ...machine } = {}) {
    selection.value = { photos: Array.isArray(count) ? count : photos(count), gcpFiles, withoutHash };
    computer.value = { memoryGb: 32, webgpu: true, freeBytes: null, storageCapped: true, ...machine };
    wrapper = mount(LocalProcessingDialog, {
        props: { dataset: { org: 'acme', ds: 'quarry' }, files: [], offerNode },
        global: { plugins: [PrimeVue], stubs: { Window: { template: '<div><slot /><slot name="footer" /></div>' } } }
    });
    await flushPromises();
}

const find = name => wrapper.find(`[data-test="${name}"]`);
const openButton = () => wrapper.find('[data-confirm]');
const open = () => openButton().trigger('click');

beforeEach(() => {
    computer.missing = [];
    startLaunch.mockReset().mockReturnValue(null);
});
afterEach(() => wrapper?.unmount());

describe('the local processing window', () => {
    it('shows the photos and the result, and Open launches with the limits of this computer', async () => {
        await render({ count: 516, gcpFiles: ['flight/gcp_list.txt'] });

        expect(find('facts').text()).toContain('516 photos, 20 MP');
        expect(find('result').attributes('data-result')).toBe('fits');
        expect(find('maximum').text()).toContain('High');
        expect(find('low-memory').exists()).toBe(false);

        await open();

        expect(startLaunch).toHaveBeenCalledWith(expect.objectContaining({
            folder: 'flight', gcpFile: 'flight/gcp_list.txt', project: null, photos: selection.value.photos,
            limits: { memBudgetGb: 16, maxPhotos: 1859, maxGigapixels: 2.58, detail: 'medium', meshQuality: 'low', maxDetail: 'high' }
        }));
        expect(wrapper.emitted('close')).toEqual([[]]);
    });

    it('opens at the detail that fits when the selected one does not', async () => {
        await render({ count: 517 });
        wrapper.findComponent(Select).vm.$emit('update:modelValue', 'high');
        await flushPromises();

        expect(find('result').text()).toContain('Fits with lower detail. Limit: memory.');
        await open();

        expect(startLaunch.mock.calls[0][0].limits.detail).toBe('medium');
    });

    it.each([8, null])('asks for a confirmation when the memory is %s GB', async memoryGb => {
        await render({ memoryGb });

        expect(find('low-memory').exists()).toBe(true);
        expect(openButton().attributes('disabled')).toBeDefined();
        wrapper.findComponent(Checkbox).vm.$emit('update:modelValue', true);
        await flushPromises();
        expect(openButton().attributes('disabled')).toBeUndefined();
    });

    it.each([[true, true], [false, false]])('does not open a selection that is too large (a node: %s)', async (offerNode, offered) => {
        await render({ count: 2000, offerNode });

        expect(find('result').attributes('data-result')).toBe('too-large');
        expect(find('result').text()).toContain('Limit: number of photos.');
        expect(openButton().attributes('disabled')).toBeDefined();
        expect(find('run-on-node').exists()).toBe(offered);
        if (!offered) return;
        await find('run-on-node').trigger('click');
        expect(wrapper.emitted('close')).toEqual([['node']]);
    });

    it.each([
        ['the browser has no WebGPU', false, 'This browser has no WebGPU:'],
        ['WebGPU has no graphics processor', true, 'WebGPU finds no graphics processor on this computer:']
    ])('says that it is slow when %s', async (_, webgpuApi, text) => {
        await render({ count: 40, webgpu: false, webgpuApi });
        expect(find('no-webgpu').text()).toContain(text);
    });

    it('asks which of several ground control files to use, or none, and shows their names as text', async () => {
        const gcpFiles = ['<img src=x onerror=alert(1)>/gcp_list.txt', 'b/gcp_list.txt'];
        await render({ gcpFiles });
        const gcp = wrapper.findAllComponents(Select)[1];

        expect(gcp.props('options').map(o => o.value)).toEqual(['', ...gcpFiles]);
        expect(openButton().attributes('disabled')).toBeDefined();
        gcp.vm.$emit('update:modelValue', gcpFiles[0]);
        await flushPromises();
        expect(gcp.text()).toContain(gcpFiles[0]);
        expect(wrapper.find('img').exists()).toBe(false);

        gcp.vm.$emit('update:modelValue', '');
        await flushPromises();
        await open();
        expect(startLaunch.mock.calls[0][0].gcpFile).toBe(null);
    });

    it('stays open and says why when the launch does not start', async () => {
        startLaunch.mockReturnValue('popup');
        await render();
        await open();

        expect(find('problem').text()).toBe('The tab was blocked.');
        expect(wrapper.emitted('close')).toBeUndefined();
    });

    it.each([
        ['no HTTPS', { missing: ['HTTPS'] }, 'unsupported', 'needs HTTPS'],
        ['no WebAssembly', { missing: ['WebAssembly'] }, 'unsupported', 'WebAssembly is not available'],
        ['no photo', { count: [] }, 'no-photos', 'no photos'],
        ['no photo with a hash', { count: [], withoutHash: 3 }, 'no-hashes', '3 photos selected. The dataset has no checksum'],
        ['no photo with a size', { count: [{ path: 'a.jpg', size: 1, width: null, height: null }] }, 'no-sizes', 'no size'],
        ['no photo with both', { count: [{ path: 'a.jpg', size: 1, width: null, height: null }], withoutHash: 3 }, 'no-sizes', '3 photos with no checksum']
    ])('cannot open with %s', async (_, { missing = [], ...selected }, state, text) => {
        computer.missing = missing;
        await render(selected);

        expect(find(state).text()).toContain(text);
        expect(openButton().attributes('disabled')).toBeDefined();
    });

    it('says how many photos have no size, and how many are left out for want of a hash', async () => {
        await render({ count: [...photos(96), { path: 'flight/x.jpg', size: 1, width: null, height: null }], withoutHash: 3 });
        expect(find('facts').text()).toContain('97 photos');
        expect(find('unknown-sizes').text()).toContain('1 photo with no size');
        expect(find('without-hash').text()).toContain('3 photos with no checksum');
        expect(openButton().attributes('disabled')).toBeUndefined();

        wrapper.unmount();
        await render();
        expect(find('without-hash').exists()).toBe(false);
    });
});
