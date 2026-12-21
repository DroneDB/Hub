/**
 * The Set Coordinate System dialog of rasters: one request tells the current coordinate system of every file when it opens,
 * Preview is the only way to a preview and Apply is allowed only for a preview of the text in the field, an answer that a newer
 * request or a change of the text replaced is not used, the files that cannot be placed are left out, Auto-detect asks once for
 * all the files and never decides for the user, and what the Registry refuses shows in the dialog, which stays open.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import ddb from 'ddb';
import SetRasterCrsDialog from './SetRasterCrsDialog.vue';
import { ApiError } from '@/libs/ddb/apiError';

vi.mock('@/libs/build/buildManager', () => ({ default: {}, BUILD_STATES: {} }));
vi.mock('@/libs/tasks/taskMonitor', () => ({ default: {} }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: {} }));

const T = ddb.entry.type;
const WindowStub = {
    props: ['busy', 'confirmLabel', 'confirmDisabled'],
    emits: ['confirm', 'close'],
    template: '<div><slot /><button type="button" data-confirm :disabled="confirmDisabled || busy" @click="$emit(\'confirm\')">{{ confirmLabel }}</button></div>'
};
// The map draws with OpenLayers: here it only tells what it is given
const MapStub = {
    props: ['footprints', 'loading'],
    template: '<div class="map-stub" :data-loading="loading" :data-paths="footprints.map(f => f.path).join(\',\')" />'
};

const RING = [[175.1, -40.7], [175.2, -40.7], [175.2, -40.8], [175.1, -40.8], [175.1, -40.7]];
const NONE = { kind: 'none', name: null, epsg: null };
const NZTM = { kind: 'projected', name: 'NZGD2000 / New Zealand Transverse Mercator 2000', epsg: 2193 };
const LOCAL = { kind: 'local', name: null, epsg: null };
const item = (path, type = T.IMAGE) => ({ label: path.split('/').pop(), path: `ddb://h/o/d/${path}`, entry: { path, type } });
/** The answer of the preview for a file: placed by default */
const answer = (path, current, extra = {}) => ({
    path, current, placeable: true, reason: null, footprint: RING, center: [175.15, -40.75], warnings: [], ...extra
});
const unplaceable = (path, current = NONE) => answer(path, current, { placeable: false, reason: 'The file has no georeference.', footprint: null, center: null });

const dataset = { previewRasterCrs: vi.fn(), suggestRasterCrs: vi.fn() };
const submit = vi.fn();
let wrapper;

/** A request that the test answers when it chooses */
function pending() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
}

async function render(items, { opening } = {}) {
    // The first request is the opening one, without a coordinate system: it answers the current one of each file
    dataset.previewRasterCrs.mockImplementation(async (paths, crs) => {
        if (crs) return { requested: NZTM, files: paths.map(path => answer(path, NONE)) };
        return opening ? opening(paths) : { requested: null, files: paths.map(path => answer(path, NONE, { footprint: null, center: null })) };
    });
    wrapper = mount(SetRasterCrsDialog, {
        props: { items, dataset, submit },
        attachTo: document.body,
        global: { plugins: [PrimeVue], stubs: { Window: WindowStub, RasterCrsMap: MapStub } }
    });
    await flushPromises();
}

const input = () => wrapper.find('input[name="crs"]');
const type = async value => { await input().setValue(value); await flushPromises(); };
const button = label => wrapper.findAll('button').find(b => b.text() === label);
const click = async label => { await button(label).trigger('click'); await flushPromises(); };
const apply = () => click('Apply');
const applyDisabled = () => wrapper.find('[data-confirm]').attributes('disabled') !== undefined;
const error = () => wrapper.find('#set-crs-error');
const calls = () => dataset.previewRasterCrs.mock.calls;
const mapPaths = () => wrapper.find('.map-stub').attributes('data-paths');

afterEach(() => {
    wrapper?.unmount();
    document.body.innerHTML = '';
    dataset.previewRasterCrs.mockReset();
    dataset.suggestRasterCrs.mockReset();
    submit.mockReset();
});

describe('when it opens', () => {
    it('asks once, without a coordinate system, for all the files, and says what each has now and that the files change', async () => {
        await render([item('a.tif'), item('sub/b.tif', T.GEORASTER)]);
        expect(calls()).toHaveLength(1);
        expect(calls()[0].slice(0, 2)).toEqual([['a.tif', 'sub/b.tif'], undefined]);
        const files = wrapper.findAll('.raster-crs-file').map(f => f.text());
        expect(files[0]).toContain('a.tif');
        expect(files[0]).toContain('Now: None');
        expect(wrapper.text()).toContain('This changes the uploaded files themselves');
        expect(wrapper.text()).toContain('The pixels do not change');
        expect(wrapper.text()).toContain('built again');
        expect(applyDisabled()).toBe(true);
        expect(submit).not.toHaveBeenCalled();
        // Nothing asked for suggestions: the user starts that
        expect(dataset.suggestRasterCrs).not.toHaveBeenCalled();
    });

    it('says a local coordinate system with its words, and puts the code in the field when all the files share one', async () => {
        await render([item('a.tif'), item('b.tif')], { opening: paths => ({ requested: null, files: paths.map(path => answer(path, NZTM, { footprint: null })) }) });
        expect(input().element.value).toBe('EPSG:2193');
        expect(wrapper.find('.raster-crs-file').text()).toContain('Now: EPSG:2193 NZGD2000 / New Zealand Transverse Mercator 2000');
        expect(applyDisabled()).toBe(true);
    });

    it('leaves the field empty when the files have different systems, or one has none', async () => {
        await render([item('a.tif'), item('b.tif')], {
            opening: () => ({ requested: null, files: [answer('a.tif', NZTM), answer('b.tif', LOCAL)] })
        });
        expect(input().element.value).toBe('');
        expect(wrapper.findAll('.raster-crs-file')[1].text()).toContain('Now: Local');
    });

    it('does not replace what the user typed before the answer came', async () => {
        const opening = pending();
        await render([item('a.tif')], { opening: () => opening.promise });
        await type('27200');
        opening.resolve({ requested: null, files: [answer('a.tif', NZTM, { footprint: null })] });
        await flushPromises();
        expect(input().element.value).toBe('27200');
    });

    it('says why a file cannot be placed, from the opening answer, and goes on when the opening fails', async () => {
        await render([item('a.tif'), item('b.tif')], {
            opening: () => ({ requested: null, files: [answer('a.tif', NONE), unplaceable('b.tif')] })
        });
        expect(wrapper.findAll('.raster-crs-file')[1].text()).toContain('Left out: The file has no georeference.');

        wrapper.unmount();
        await render([item('a.tif')], { opening: () => { throw new ApiError('Dataset is busy', 409); } });
        expect(wrapper.find('.opening-error').text()).toContain('Dataset is busy');
        await type('2193');
        await click('Preview');
        expect(wrapper.find('.map-stub').attributes('data-paths')).toBe('a.tif');
    });
});

describe('the text and Preview', () => {
    it("sends '2193' as EPSG:2193", async () => {
        await render([item('a.tif')]);
        await type('2193');
        await click('Preview');
        expect(calls().at(-1).slice(0, 2)).toEqual([['a.tif'], 'EPSG:2193']);
    });

    it('sends nothing for an empty field, and says at the field what is wanted', async () => {
        await render([item('a.tif')]);
        await type('   ');
        await click('Preview');
        expect(calls()).toHaveLength(1);
        expect(error().text()).toBe('Enter a coordinate system.');
        expect(input().attributes('aria-invalid')).toBe('true');
        expect(input().attributes('aria-describedby')).toBe('set-crs-error');
        expect(applyDisabled()).toBe(true);
    });

    it("sends 'abc' and shows the message of the Registry at the field, which clears when the text changes", async () => {
        await render([item('a.tif')]);
        dataset.previewRasterCrs.mockRejectedValueOnce(new ApiError('Not a coordinate system: abc', 400));
        await type('abc');
        await click('Preview');
        expect(calls().at(-1).slice(0, 2)).toEqual([['a.tif'], 'abc']);
        expect(error().text()).toBe('Not a coordinate system: abc');
        expect(input().attributes('aria-invalid')).toBe('true');
        expect(wrapper.find('.preview-error').exists()).toBe(false);
        await type('2193');
        expect(error().exists()).toBe(false);
    });

    it('shows a refusal that is not about the text (the dataset is busy) in the dialog, with the text kept', async () => {
        await render([item('a.tif')]);
        dataset.previewRasterCrs.mockRejectedValueOnce(new ApiError('The dataset is busy: an import runs.', 409));
        await type('2193');
        await click('Preview');
        expect(wrapper.find('.preview-error').text()).toContain('The dataset is busy');
        expect(error().exists()).toBe(false);
        expect(input().element.value).toBe('2193');
        expect(applyDisabled()).toBe(true);
    });

    it('sends one request for all the files, draws the footprints, and allows Apply only for the text that was previewed', async () => {
        await render([item('a.tif'), item('b.tif'), item('c.tif')]);
        expect(applyDisabled()).toBe(true);
        await type('2193');
        expect(applyDisabled()).toBe(true);
        await click('Preview');
        expect(calls()).toHaveLength(2);
        expect(calls()[1].slice(0, 2)).toEqual([['a.tif', 'b.tif', 'c.tif'], 'EPSG:2193']);
        expect(mapPaths()).toBe('a.tif,b.tif,c.tif');
        expect(wrapper.findAll('.raster-crs-file')[0].text()).toContain('Will be placed with its center at -40.75000, 175.15000');
        expect(applyDisabled()).toBe(false);
        expect(submit).not.toHaveBeenCalled();

        // Any change of the text takes the preview, and Apply, away
        await type('2194');
        expect(applyDisabled()).toBe(true);
        expect(mapPaths()).toBe('');
        expect(wrapper.findAll('.raster-crs-file')[0].text()).toContain('Not previewed yet');
    });

    it('does not use the answer for an older text, or of a request that a newer one replaced', async () => {
        await render([item('a.tif')]);
        const first = pending();
        const second = pending();
        dataset.previewRasterCrs.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
        await type('2193');
        await click('Preview');
        // The text changes while the first is on its way, and the second is asked for the new text
        await type('2113');
        await click('Preview');
        first.resolve({ requested: NZTM, files: [answer('a.tif', NONE)] });
        await flushPromises();
        expect(applyDisabled()).toBe(true);
        expect(mapPaths()).toBe('');
        second.resolve({ requested: NZTM, files: [answer('a.tif', NONE, { warnings: [{ code: 'outside-area-of-use', message: 'Second answer' }] })] });
        await flushPromises();
        expect(applyDisabled()).toBe(false);
        expect(wrapper.text()).toContain('Second answer');

        // A text changed after the answer was asked for: the answer is for a text that is gone
        const third = pending();
        dataset.previewRasterCrs.mockReturnValueOnce(third.promise);
        await click('Preview');
        await type('2000');
        third.resolve({ requested: NZTM, files: [answer('a.tif', NONE, { warnings: [{ code: 'x', message: 'Third answer' }] })] });
        await flushPromises();
        expect(wrapper.text()).not.toContain('Third answer');
        expect(applyDisabled()).toBe(true);
    });

    it('shows the footprints on the map while the preview loads', async () => {
        await render([item('a.tif')]);
        const answerLater = pending();
        dataset.previewRasterCrs.mockReturnValueOnce(answerLater.promise);
        await type('2193');
        await click('Preview');
        expect(wrapper.find('.map-stub').attributes('data-loading')).toBe('true');
        expect(button('Preview').attributes('disabled')).toBeDefined();
        answerLater.resolve({ requested: NZTM, files: [answer('a.tif', NONE)] });
        await flushPromises();
        expect(wrapper.find('.map-stub').attributes('data-loading')).toBe('false');
    });

    it('shows each warning in a yellow box with the name of its file', async () => {
        await render([item('a.tif'), item('b.tif')]);
        dataset.previewRasterCrs.mockResolvedValueOnce({
            requested: NZTM,
            files: [answer('a.tif', NONE, { warnings: [{ code: 'outside-area-of-use', message: 'The file is outside the area of this coordinate system.' }] }), answer('b.tif', NONE)]
        });
        await type('2193');
        await click('Preview');
        const box = wrapper.find('.raster-crs-warnings');
        expect(box.find('.p-message').classes()).toContain('p-message-warn');
        expect(box.text()).toBe('a.tif: The file is outside the area of this coordinate system.');
        expect(applyDisabled()).toBe(false);
    });
});

describe('files that cannot be placed', () => {
    const withOneRefused = async () => {
        await render([item('a.tif'), item('b.tif')]);
        dataset.previewRasterCrs.mockResolvedValueOnce({ requested: NZTM, files: [answer('a.tif', NONE), unplaceable('b.tif')] });
        await type('2193');
        await click('Preview');
    };

    it('are left out with their reason, and Apply changes only the other files', async () => {
        await withOneRefused();
        expect(wrapper.findAll('.raster-crs-file')[1].text()).toContain('Left out: The file has no georeference.');
        expect(wrapper.find('.raster-crs-left-out').text()).toContain('1 file cannot be placed');
        expect(mapPaths()).toBe('a.tif');
        submit.mockResolvedValue();
        await apply();
        expect(submit).toHaveBeenCalledExactlyOnceWith(['a.tif'], 'EPSG:2193');
        expect(wrapper.emitted('close')).toEqual([['submitted']]);
    });

    it('leave nothing to apply when none can be placed: Apply does not submit', async () => {
        await render([item('a.tif'), item('b.tif')]);
        dataset.previewRasterCrs.mockResolvedValueOnce({ requested: NZTM, files: [unplaceable('a.tif'), unplaceable('b.tif')] });
        await type('2193');
        await click('Preview');
        expect(wrapper.find('.raster-crs-left-out').text()).toContain('No file can be placed');
        expect(applyDisabled()).toBe(true);
        await apply();
        expect(submit).not.toHaveBeenCalled();
    });
});

describe('Apply', () => {
    const previewed = async () => {
        await render([item('a.tif')]);
        await type('2193');
        await click('Preview');
    };

    it('shows the refusal of the Registry (409, 429) in the dialog, which stays open with its text, and can be tried again', async () => {
        await previewed();
        submit.mockRejectedValueOnce(new ApiError('Another task changes a.tif.', 409));
        await apply();
        expect(wrapper.find('.apply-error').text()).toContain('Another task changes a.tif.');
        expect(wrapper.emitted('close')).toBeUndefined();
        expect(input().element.value).toBe('2193');
        expect(applyDisabled()).toBe(false);

        submit.mockRejectedValueOnce(new ApiError('Too many tasks', 429));
        await apply();
        expect(wrapper.find('.apply-error').text()).toContain('Too many tasks');

        submit.mockResolvedValueOnce();
        await apply();
        expect(wrapper.find('.apply-error').exists()).toBe(false);
        expect(wrapper.emitted('close')).toEqual([['submitted']]);
    });
});

describe('Auto-detect', () => {
    const suggestion = (extra = {}) => ({
        crs: 'EPSG:2193', name: NZTM.name, epsg: 2193,
        evidence: [{ source: 'file-trace', text: NZTM.name }, { source: 'dataset', files: 150, nearestKm: 0.39, nearestPath: 'Kapiti/example.tif' }],
        ...extra
    });
    const found = (...perFile) => ({ files: perFile.map(([path, ...suggestions]) => ({ path, suggestions })) });
    const detect = async () => { await click('Auto-detect'); };

    it('sends one request for all the files, puts the single suggestion in the field marked as suggested, previews it, and submits nothing', async () => {
        await render([item('a.tif'), item('b.tif')]);
        dataset.suggestRasterCrs.mockResolvedValueOnce(found(['a.tif', suggestion()], ['b.tif', suggestion()]));
        await detect();
        expect(dataset.suggestRasterCrs).toHaveBeenCalledTimes(1);
        expect(dataset.suggestRasterCrs.mock.calls[0][0]).toEqual(['a.tif', 'b.tif']);
        expect(input().element.value).toBe('EPSG:2193');
        expect(wrapper.find('.raster-crs-suggested').text()).toBe('Suggested');
        expect(calls().at(-1).slice(0, 2)).toEqual([['a.tif', 'b.tif'], 'EPSG:2193']);
        expect(mapPaths()).toBe('a.tif,b.tif');
        // The reasons, in words
        const text = wrapper.find('.raster-crs-suggestions').text();
        expect(text).toContain('2 files');
        expect(text).toContain('The name "NZGD2000 / New Zealand Transverse Mercator 2000" is still in the file');
        expect(text).toContain('Used by 150 rasters in this dataset, the nearest 0.39 km away');
        // The user decides: nothing is submitted
        expect(submit).not.toHaveBeenCalled();
        expect(applyDisabled()).toBe(false);
    });

    it('works while the button shows it, and cannot be clicked again', async () => {
        await render([item('a.tif')]);
        const answerLater = pending();
        dataset.suggestRasterCrs.mockReturnValueOnce(answerLater.promise);
        await detect();
        expect(button('Auto-detect').attributes('disabled')).toBeDefined();
        expect(input().attributes('disabled')).toBeUndefined();
        answerLater.resolve(found(['a.tif', suggestion()]));
        await flushPromises();
        expect(button('Auto-detect').attributes('disabled')).toBeUndefined();
    });

    it('does not replace a text typed after the click, and lists the suggestion for the user to take', async () => {
        await render([item('a.tif')]);
        const answerLater = pending();
        dataset.suggestRasterCrs.mockReturnValueOnce(answerLater.promise);
        await detect();
        await type('27200');
        answerLater.resolve(found(['a.tif', suggestion()]));
        await flushPromises();
        expect(input().element.value).toBe('27200');
        expect(wrapper.find('.raster-crs-suggested').exists()).toBe(false);
        expect(wrapper.find('.raster-crs-suggestions').text()).toContain('1 file');
        await wrapper.find('[data-suggestion]').trigger('click');
        expect(input().element.value).toBe('EPSG:2193');
    });

    it('lists different suggestions with their number of files and chooses none; a click puts one in the field and names the files without it', async () => {
        await render([item('a.tif'), item('b.tif')]);
        dataset.suggestRasterCrs.mockResolvedValueOnce(found(
            ['a.tif', suggestion()],
            ['b.tif', suggestion({ crs: 'EPSG:2113', name: 'NAD83', epsg: 2113, evidence: [{ source: 'companion', path: 'maps/b.prj' }] })]
        ));
        await detect();
        expect(dataset.suggestRasterCrs).toHaveBeenCalledTimes(1);
        expect(input().element.value).toBe('');
        const listed = wrapper.findAll('.raster-crs-suggestion').map(s => s.text());
        expect(listed).toHaveLength(2);
        expect(listed[0]).toContain('EPSG:2193');
        expect(listed[0]).toContain('1 file');
        expect(listed[1]).toContain('EPSG:2113');
        expect(listed[1]).toContain('The file b.prj next to it gives it');

        await wrapper.findAll('[data-suggestion]')[0].trigger('click');
        await flushPromises();
        expect(input().element.value).toBe('EPSG:2193');
        const lacking = wrapper.find('.raster-crs-lacking');
        expect(lacking.text()).toContain('not suggested for 1 file: b.tif');
        await click('Preview');
        expect(applyDisabled()).toBe(true);

        // Confirmed, the file is set too
        await wrapper.find('#rasterCrsConfirmLacking').setValue(true);
        expect(applyDisabled()).toBe(false);
        await wrapper.find('#rasterCrsConfirmLacking').setValue(false);
        expect(applyDisabled()).toBe(true);

        // Or removed from the selection
        await wrapper.find('[data-remove-lacking]').trigger('click');
        await flushPromises();
        expect(wrapper.find('.raster-crs-lacking').exists()).toBe(false);
        expect(wrapper.findAll('.raster-crs-file').map(f => f.text())).toEqual([expect.stringContaining('a.tif')]);
        expect(applyDisabled()).toBe(false);
        submit.mockResolvedValue();
        await apply();
        expect(submit).toHaveBeenCalledExactlyOnceWith(['a.tif'], 'EPSG:2193');
    });

    it('names the file that has no evidence when the suggestion fills the field', async () => {
        await render([item('a.tif'), item('b.tif')]);
        dataset.suggestRasterCrs.mockResolvedValueOnce(found(['a.tif', suggestion()], ['b.tif']));
        await detect();
        expect(input().element.value).toBe('EPSG:2193');
        expect(wrapper.find('.raster-crs-lacking').text()).toContain('b.tif');
        expect(applyDisabled()).toBe(true);
    });

    it('says that it failed near the button, keeps the text, and can be clicked again', async () => {
        await render([item('a.tif')]);
        dataset.suggestRasterCrs.mockRejectedValueOnce(new ApiError('The server is busy', 429));
        await type('2193');
        await detect();
        expect(wrapper.find('.raster-crs-detect-error').text()).toBe('Auto-detect failed: The server is busy');
        expect(input().element.value).toBe('2193');
        expect(button('Auto-detect').attributes('disabled')).toBeUndefined();
        await type('2000');
        await click('Preview');
        expect(applyDisabled()).toBe(false);
    });

    it('says that nothing was found, keeps the text, and leaves the dialog usable', async () => {
        await render([item('a.tif')]);
        dataset.suggestRasterCrs.mockResolvedValueOnce(found(['a.tif']));
        await type('2193');
        await detect();
        expect(wrapper.find('.raster-crs-detect-note').text()).toContain('No coordinate system was found');
        expect(input().element.value).toBe('2193');
        await click('Preview');
        expect(applyDisabled()).toBe(false);
    });

    it('is disabled, with the reason, when every file has a coordinate system that places it', async () => {
        await render([item('a.tif'), item('b.tif')], {
            opening: () => ({ requested: null, files: [answer('a.tif', NZTM), answer('b.tif', { kind: 'geographic', name: 'WGS 84', epsg: 4326 })] })
        });
        expect(button('Auto-detect').attributes('disabled')).toBeDefined();
        expect(button('Auto-detect').attributes('aria-describedby')).toBe('raster-crs-detect-reason');
        expect(wrapper.find('#raster-crs-detect-reason').text()).toContain('nothing to detect');
        expect(dataset.suggestRasterCrs).not.toHaveBeenCalled();
    });
});
