/**
 * The cover field of a dataset: it shows the cover (or the placeholder), and Upload, Choose from dataset and Remove only
 * say what the user chose (`update:modelValue`), with the preview of it; Undo drops it. An image that cannot be a cover
 * is refused at the field. The search of the dataset looks for the types whose thumbnail is drawn from the file.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { permissionsOfLevel } from '@/libs/datasetPermissions';

vi.mock('@/libs/api/sharedRegistry', () => ({ default: { features: { value: () => undefined } } }));
const { default: DatasetCoverField } = await import('./DatasetCoverField.vue');

const BUILT_RASTER = { path: 'odm/ortho.tif', type: 4, artifacts: [{ role: 'raster.cog', url: '/orgs/a/ds/b/build/ortho.tif' }] };
const UNBUILT_RASTER = { path: 'odm/new.tif', type: 4, buildStatus: 'queued' };

function makeDataset(covers = []) {
    return {
        list: vi.fn(async () => covers.map(path => ({ path }))),
        registry: { fetchRaw: vi.fn(async () => ({ ok: true, blob: async () => new Blob(['w'], { type: 'image/webp' }) })) },
        thumbUrl: vi.fn((path, size) => `/thumb?path=${path}&size=${size}`),
        // As the Registry lists them: a built raster, a raster whose build has not finished, the cover image
        search: vi.fn(async (_q, { type }) => (type === 4 ? [BUILT_RASTER, UNBUILT_RASTER] : type === 6 ? [{ path: 'cover.jpg', type: 6 }] : []))
    };
}

let wrapper;
// A user who may delete in the dataset, unless a test says otherwise
async function show({ covers = [], ...props } = {}) {
    const dataset = makeDataset(covers);
    wrapper = mount(DatasetCoverField, {
        props: { dataset, currentUrl: null, modelValue: null, permissions: permissionsOfLevel(2), ...props, 'onUpdate:modelValue': value => wrapper.setProps({ modelValue: value }) },
        attachTo: document.body,
        global: { plugins: [PrimeVue] }
    });
    await flushPromises();
    return dataset;
}
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
});

const button = label => wrapper.findAll('button').find(b => b.text() === label || b.attributes('aria-label') === label);
const preview = () => wrapper.find('img').attributes('src');
const lastChange = () => wrapper.emitted('update:modelValue').at(-1)[0];
async function chooseFile(file) {
    const input = wrapper.find('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
    await input.trigger('change');
    await flushPromises();
}

describe('DatasetCoverField', () => {
    it('shows the cover the dataset has, with Remove', async () => {
        await show({ currentUrl: '/orgs/a/ds/b/thumb?size=256' });
        expect(preview()).toBe('/orgs/a/ds/b/thumb?size=256');
        expect(button('Remove')).toBeDefined();
        expect(button('Undo')).toBeUndefined();
    });

    it('shows the placeholder and no Remove when there is none, or when the cover does not load', async () => {
        await show();
        expect(preview()).toBe('/images/dataset-placeholder.svg');
        expect(button('Remove')).toBeUndefined();
        wrapper.unmount();

        await show({ currentUrl: '/gone' });
        await wrapper.find('img').trigger('error');
        expect(preview()).toBe('/images/dataset-placeholder.svg');
    });

    it('Upload says the image chosen and previews it; Undo drops it', async () => {
        vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:roof'), revokeObjectURL: vi.fn() }));
        await show({ currentUrl: '/cover' });
        const file = new File(['x'], 'roof.png', { type: 'image/png' });

        await chooseFile(file);

        expect(lastChange()).toEqual({ file });
        expect(preview()).toBe('blob:roof');
        expect(wrapper.text()).toContain('roof.png will be the thumbnail.');

        await button('Undo').trigger('click');
        expect(lastChange()).toBeNull();
        expect(preview()).toBe('/cover');
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:roof');
    });

    it('refuses an image that cannot be a cover, at the field', async () => {
        await show();
        await chooseFile(new File(['x'], 'a.gif', { type: 'image/gif' }));
        expect(wrapper.emitted('update:modelValue')).toBeUndefined();
        expect(wrapper.find('.field-error').text()).toBe('Choose a WebP, JPEG or PNG image');
    });

    // The list opens at the end of a long window (the Settings of a dataset), under its footer: it is brought into view
    it('Choose from dataset brings the list into view, at the top of the content', async () => {
        const scrolled = vi.fn();
        const original = HTMLElement.prototype.scrollIntoView;
        HTMLElement.prototype.scrollIntoView = function (options) { scrolled(this.className, options); };
        try {
            await show();
            await button('Choose from dataset').trigger('click');
            await flushPromises();
            expect(scrolled).toHaveBeenCalledWith('cover-picker', { block: 'start', behavior: 'smooth' });
        } finally {
            HTMLElement.prototype.scrollIntoView = original;
        }
    });

    it('Choose from dataset finds the images and rasters but not the cover files, and Use previews the thumbnail of the file', async () => {
        const dataset = await show();

        await button('Choose from dataset').trigger('click');
        await flushPromises();

        const types = dataset.search.mock.calls.map(c => c[1].type).sort((a, b) => a - b);
        expect(types).toEqual([3, 4, 6, 12, 13]);
        expect(button('Use cover.jpg')).toBeUndefined();
        await button('Use odm/ortho.tif').trigger('click');
        await flushPromises();

        expect(lastChange()).toEqual({ entryPath: 'odm/ortho.tif' });
        expect(preview()).toBe('/thumb?path=odm/ortho.tif&size=256');
        expect(wrapper.text()).toContain('odm/ortho.tif will be the thumbnail.');
        // The search closes once a file is chosen
        expect(button('Use odm/ortho.tif')).toBeUndefined();
    });

    // The Registry draws the thumbnail of a raster from its build: it answers 404 until the build has finished
    it('Choose from dataset lists a raster that is not built without asking for its thumbnail, and it cannot be used yet', async () => {
        const dataset = await show();
        await button('Choose from dataset').trigger('click');
        await flushPromises();

        expect(dataset.thumbUrl.mock.calls.map(c => c[0])).toEqual(['odm/ortho.tif']);
        const row = wrapper.findAll('.picker-row').find(r => r.text().includes('odm/new.tif'));
        expect(row.find('img').exists()).toBe(false);
        expect(row.find('.picker-thumb-none').exists()).toBe(true);
        expect(button('Use odm/new.tif').attributes('aria-disabled')).toBe('true');
        await button('Use odm/new.tif').trigger('click');
        expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });

    it('Remove shows the placeholder; while busy the actions wait', async () => {
        await show({ currentUrl: '/cover' });
        await button('Remove').trigger('click');
        expect(lastChange()).toEqual({ remove: true });
        expect(preview()).toBe('/images/dataset-placeholder.svg');
        expect(wrapper.text()).toContain('The thumbnail will be removed.');

        await wrapper.setProps({ busy: true });
        expect(button('Upload').attributes('disabled')).toBeDefined();
        expect(button('Choose from dataset').attributes('disabled')).toBeDefined();
        expect(button('Undo')).toBeUndefined();
    });
});

describe('DatasetCoverField without delete access', () => {
    it.each([[0], [1]])('offers no Remove at level %i, and Remove at levels 2 and 3', async level => {
        await show({ currentUrl: '/cover', permissions: permissionsOfLevel(level) });
        expect(button('Remove')).toBeUndefined();
        expect(button('Upload')).toBeDefined();
        wrapper.unmount();
        for (const withDelete of [2, 3]) {
            await show({ currentUrl: '/cover', permissions: permissionsOfLevel(withDelete) });
            expect(button('Remove'), `level ${withDelete}`).toBeDefined();
            wrapper.unmount();
        }
    });

    it('takes an image of the type of the cover it has, and changes it', async () => {
        await show({ currentUrl: '/cover', covers: ['thumbnail.png'], permissions: permissionsOfLevel(1) });
        const file = new File(['x'], 'roof.png', { type: 'image/png' });
        await chooseFile(file);
        expect(lastChange()).toEqual({ file });
        expect(wrapper.find('.field-error').exists()).toBe(false);
    });

    it('refuses an image of another type at the field, with the reason, and chooses nothing', async () => {
        await show({ currentUrl: '/cover', covers: ['thumbnail.png'], permissions: permissionsOfLevel(1) });
        await chooseFile(new File(['x'], 'roof.jpg', { type: 'image/jpeg' }));
        expect(wrapper.emitted('update:modelValue')).toBeUndefined();
        expect(wrapper.find('.field-error').text()).toContain('The thumbnail is thumbnail.png: an image of another type would need that file deleted');
    });

    it('lets Read/Write/Delete choose an image of another type', async () => {
        await show({ currentUrl: '/cover', covers: ['thumbnail.png'], permissions: permissionsOfLevel(2) });
        const file = new File(['x'], 'roof.jpg', { type: 'image/jpeg' });
        await chooseFile(file);
        expect(lastChange()).toEqual({ file });
    });

    it('checks a file of the dataset by the type of its thumbnail before it is chosen', async () => {
        const dataset = await show({ currentUrl: '/cover', covers: ['cover.png'], permissions: permissionsOfLevel(1) });
        await button('Choose from dataset').trigger('click');
        await flushPromises();
        await button('Use odm/ortho.tif').trigger('click');
        await flushPromises();
        expect(dataset.registry.fetchRaw).toHaveBeenCalled();
        expect(wrapper.emitted('update:modelValue')).toBeUndefined();
        expect(wrapper.find('.field-error').text()).toContain('cover.png');
    });
});
