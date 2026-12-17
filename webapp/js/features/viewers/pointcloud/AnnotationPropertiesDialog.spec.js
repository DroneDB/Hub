/**
 * The properties dialog of a 3D annotation: with a photo context it has a Photos tab, whose changes are saved with the
 * annotation; without one it is the plain form.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import AnnotationPropertiesDialog from './AnnotationPropertiesDialog.vue';

let wrapper;
const annotation = () => ({ title: 'Gate', description: '', position: { toArray: () => [1, 2, 3] } });
const context = (extra = {}) => ({
    dataset: {
        thumbUrl: path => `/thumb?path=${path}`,
        findCoverage: vi.fn(async () => []),
        list: vi.fn(async () => []),
        search: vi.fn(async () => []),
        writeObj: vi.fn(async () => ({}))
    },
    measurementPath: 'a/cloud_measurements.geojson', itemId: 'id-1', readOnly: false, geometry: null, photos: [], ...extra
});
async function show(props = {}) {
    wrapper = mount(AnnotationPropertiesDialog, { props: { annotation: annotation(), ...props }, attachTo: document.body, global: { plugins: [PrimeVue] } });
    await flushPromises();
}
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = '';
});
const dialog = () => document.querySelector('#annotation-properties');
const tab = name => [...dialog().querySelectorAll('[role="tab"]')].find(t => t.textContent.includes(name));
const buttonNamed = name => [...dialog().querySelectorAll('button')].find(b => b.textContent.trim() === name);

describe('the annotation dialog without a photo context', () => {
    it('has no tabs and saves no photos', async () => {
        await show();
        expect(dialog().querySelector('[role="tab"]')).toBeNull();
        buttonNamed('Save').click();
        expect(wrapper.emitted('save')[0][0]).not.toHaveProperty('photos');
    });
});

describe('the position of the annotation', () => {
    const inLocale = locale => Object.defineProperty(navigator, 'language', { value: locale, configurable: true });
    afterEach(() => { delete navigator.language; });
    const position = { toArray: () => [500123.4561, 4500000.1, 215.03] };

    it.each([
        ['it-IT', '500.123,456; 4.500.000,100; 215,030'],
        ['de-DE', '500.123,456; 4.500.000,100; 215,030'],
        ['en-US', '500,123.456, 4,500,000.100, 215.030']
    ])('%s: is shown in the locale of the browser, and copied as plain numbers', async (locale, shown) => {
        inLocale(locale);
        await show({ annotation: { ...annotation(), position } });
        expect(dialog().querySelector('.coords-text').textContent).toBe(shown);
        expect(wrapper.findComponent({ name: 'CopyableCoordinates' }).props('copyText')).toBe('500123.456, 4500000.100, 215.030');
    });
});

describe('the Photos tab of the annotation dialog', () => {
    it('is next to the details, and an item that is not georeferenced makes no coverage request', async () => {
        const ctx = context({ geometry: null });
        await show({ photoContext: ctx });
        expect([...dialog().querySelectorAll('[role="tab"]')].map(t => t.textContent.trim())).toEqual(['Details', 'Photos (0)']);
        tab('Photos').click();
        await flushPromises();
        expect(ctx.dataset.findCoverage).not.toHaveBeenCalled();
        expect(dialog().textContent).toContain('no position on the earth');
    });

    it('asks for the covering photos of a georeferenced annotation and saves the one pinned, with the name typed', async () => {
        const ctx = context({ geometry: { type: 'Point', coordinates: [11.2, 45.1] } });
        ctx.dataset.findCoverage = vi.fn(async () => [{ path: 'images/a.jpg', score: 0.1, overlap: 1, pixel: [1, 2] }]);
        await show({ photoContext: ctx });
        tab('Photos').click();
        await flushPromises();
        expect(ctx.dataset.findCoverage).toHaveBeenCalledTimes(1);
        [...dialog().querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Add a.jpg to this annotation').click();
        await flushPromises();
        expect(tab('Photos').textContent).toContain('(1)');
        buttonNamed('Save').click();
        expect(wrapper.emitted('save')[0][0]).toMatchObject({ name: 'Gate', photos: [{ path: 'images/a.jpg', source: 'coverage', pixel: [1, 2] }] });
    });

    it('saves no photos when none changed, and an empty list (to clear them) when all were removed', async () => {
        await show({ photoContext: context({ photos: [{ path: 'a.jpg', source: 'dataset' }] }) });
        buttonNamed('Save').click();
        expect(wrapper.emitted('save')[0][0]).not.toHaveProperty('photos');
        wrapper.unmount();
        await show({ photoContext: context({ photos: [{ path: 'a.jpg', source: 'dataset' }] }) });
        tab('Photos').click();
        await flushPromises();
        [...dialog().querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Remove a.jpg').click();
        await flushPromises();
        buttonNamed('Save').click();
        expect(wrapper.emitted('save')[0][0]).toHaveProperty('photos', undefined);
    });

    it('cannot be saved, closed or deleted while a photo uploads, and saves the photo once it is in the annotation', async () => {
        const ctx = context();
        let finish;
        ctx.dataset.writeObj = vi.fn(() => new Promise(resolve => { finish = () => resolve({}); }));
        await show({ photoContext: ctx });
        tab('Photos').click();
        await flushPromises();
        const input = dialog().querySelector('input[type="file"]');
        Object.defineProperty(input, 'files', { value: [new File(['x'], 'IMG_1.JPG', { type: 'image/jpeg' })], configurable: true });
        input.dispatchEvent(new Event('change'));
        await flushPromises();

        expect(buttonNamed('Save').disabled).toBe(true);
        expect(buttonNamed('Cancel').disabled).toBe(true);
        expect(buttonNamed('Delete').disabled).toBe(true);
        expect(dialog().querySelector('.p-dialog-close-button')).toBeNull();
        // Enter and a call of save do nothing either
        document.querySelector('#ap-name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        wrapper.vm.save();
        expect(wrapper.emitted('save')).toBeUndefined();

        finish();
        await flushPromises();
        expect(buttonNamed('Save').disabled).toBe(false);
        buttonNamed('Save').click();
        expect(wrapper.emitted('save')[0][0].photos).toEqual([{ path: 'a/annotations/id-1-1.jpg', source: 'upload' }]);
    });
});

describe('the Delete button of the annotation dialog', () => {
    const confirmDialog = () => document.querySelector('#confirmDialog');
    const confirmButton = name => [...confirmDialog().querySelectorAll('button')].find(b => b.textContent.trim() === name);

    it('asks first, naming the annotation, and deletes only on Delete', async () => {
        await show({ showDelete: true });
        buttonNamed('Delete').click();
        await flushPromises();
        expect(wrapper.emitted('delete')).toBeUndefined();
        expect(confirmDialog().querySelector('.p-dialog-title').textContent.trim()).toBe('Delete annotation “Gate”');

        confirmButton('Delete').click();
        await flushPromises();
        expect(wrapper.emitted('delete')).toHaveLength(1);
        expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('keeps the annotation and its dialog when the question is cancelled', async () => {
        await show({ showDelete: true });
        buttonNamed('Delete').click();
        await flushPromises();
        confirmButton('Cancel').click();
        await flushPromises();
        expect(confirmDialog()).toBeNull();
        expect(wrapper.emitted('delete')).toBeUndefined();
        expect(wrapper.emitted('close')).toBeUndefined();
    });
});
