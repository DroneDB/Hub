/**
 * Merging the raw band images of a multi-camera sensor (MicaSense): the window keeps libddb's
 * warnings (raw band images have no geotransform), says whether the approximate shift correction
 * applies, and sends the user to the Hub's own Run Photogrammetry for accurate results.
 * The submit starts one task per click and replaces an existing file only after the user confirmed it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import ddb from 'ddb';
import MergeMultispectralDialog from './MergeMultispectralDialog.vue';
import { ApiError } from '@/libs/ddb/apiError';
import { can, permissionsOfLevel } from '@/libs/datasetPermissions';

const runHeavyTask = vi.fn();
const heavyTasks = ref({});
vi.mock('@/composables/useHeavyTask', () => ({ useHeavyTask: () => ({ runHeavyTask, heavyTasks }) }));
const confirmReplace = vi.fn();
vi.mock('@/composables/useConfirmReplace', async importOriginal => ({
    ...(await importOriginal()), useConfirmReplace: () => confirmReplace
}));

// The cancel question and what it reaches: answered by the test, the poller not asked
const confirmCancel = vi.fn();
vi.mock('@/composables/useConfirm', () => ({ useConfirm: () => confirmCancel }));
vi.mock('@/libs/tasks/taskMonitor', () => import('@/specs/taskMonitorMock'));

const BANDS = ['IMG_0001_1.tif', 'IMG_0001_2.tif', 'IMG_0001_3.tif'];

const CAMERA_IMAGES = 'These are camera images without map coordinates: the result will not be placed on the map';

function validation(correctionApplied) {
    return {
        ok: true,
        errors: [],
        warnings: [
            CAMERA_IMAGES,
            'Band misalignment detected (~14 pixels). Bands from multi-camera sensors (e.g. MicaSense, DJI Multispectral) '
                + 'are captured from slightly different viewpoints. For accurate vegetation indices (NDVI, NDRE, etc.), '
                + 'process raw imagery with a photogrammetry tool (e.g. WebODM, Pix4D) before merging.'
        ],
        summary: { totalBands: 3, dataType: 'UInt16', width: 1261, height: 942, crs: '' },
        alignment: {
            detected: true, maxShiftPixels: 14.2, correctionApplied,
            bands: [{ index: 0, name: 'Blue' }, { index: 1, name: 'Green' }, { index: 2, name: 'Red' }]
        }
    };
}

async function mountDialog(correctionApplied = true, { result = validation(correctionApplied), names = BANDS } = {}) {
    const dataset = {
        validateMergeMultispectral: vi.fn().mockResolvedValue(result),
        previewMergeMultispectral: vi.fn().mockResolvedValue(null)
    };
    const w = mount(MergeMultispectralDialog, {
        props: { files: names.map(path => ({ label: path, entry: { path } })), dataset },
        global: { plugins: [PrimeVue], stubs: { Window: { template: '<div><slot /><slot name="footer" /></div>' } } }
    });
    await flushPromises();
    return w;
}

describe('MergeMultispectralDialog band misalignment', () => {
    it('points to Run Photogrammetry, not to another product', async () => {
        const banner = (await mountDialog()).find('.alignment-warning');
        expect(banner.text()).toContain('Run Photogrammetry');
        expect(banner.text()).not.toMatch(/WebODM/i);
        expect(banner.find('a').exists()).toBe(false);
    });

    it('shows the one plain warning about camera images, not one for each band', async () => {
        const w = await mountDialog();
        const warnings = w.findAll('.validation-warnings .validation-msg');
        expect(warnings.map(x => x.text())).toEqual([CAMERA_IMAGES]);
        expect(w.text()).not.toContain('Cannot read geotransform');
        expect(w.text()).not.toMatch(/WebODM/i);
    });

    it('says whether the approximate correction applies', async () => {
        expect((await mountDialog(true)).find('.alignment-warning').text()).toContain('Approximate correction will be applied.');
        const without = (await mountDialog(false)).find('.alignment-warning').text();
        expect(without).toContain('No approximate correction applies to these images.');
        expect(without).not.toContain('will be applied');
    });
});

// ---- The check says each thing once, names the files and the bands --------------------

describe('MergeMultispectralDialog check', () => {
    it('says an identical warning once, with how many there were', async () => {
        const result = { ...validation(true), alignment: null, warnings: Array(5).fill('Cannot read geotransform') };
        const rows = (await mountDialog(true, { result })).findAll('.validation-warnings .validation-msg');
        expect(rows.map(x => x.text())).toEqual(['Cannot read geotransform (×5)']);
    });

    it('keeps different warnings apart, in the order they came', async () => {
        const result = { ...validation(true), alignment: null, warnings: ['b one', 'a two', 'b one'] };
        const rows = (await mountDialog(true, { result })).findAll('.validation-warnings .validation-msg');
        expect(rows.map(x => x.text())).toEqual(['b one (×2)', 'a two']);
    });

    it('shows the band name from the camera next to each file', async () => {
        const w = await mountDialog();
        const names = w.findAll('.band-item').map(li => li.find('[data-testid="band-camera-name"]').text());
        expect(names).toEqual(['Blue', 'Green', 'Red']);
    });

    it('follows the band names when the order of the files changes', async () => {
        const w = await mountDialog();
        w.vm.dataset.validateMergeMultispectral.mockResolvedValue({
            ...validation(true),
            alignment: { ...validation(true).alignment, bands: [{ name: 'Green' }, { name: 'Blue' }, { name: 'Red' }] }
        });
        await w.findAll('.band-move button')[1].trigger('click'); // the first file down: it is second now
        await flushPromises();
        expect(w.findAll('.band-item').map(li => li.find('.band-name').attributes('title')))
            .toEqual(['IMG_0001_2.tif', 'IMG_0001_1.tif', 'IMG_0001_3.tif']);
        expect(w.findAll('[data-testid="band-camera-name"]').map(x => x.text())).toEqual(['Green', 'Blue', 'Red']);
    });

    it('shows the answer of the latest check when an older one comes back after it', async () => {
        const w = await mountDialog();
        /** @type {Array<(value: unknown) => void>} */
        const answer = [];
        w.vm.dataset.validateMergeMultispectral.mockImplementation(() => new Promise(resolve => answer.push(resolve)));
        const checked = (/** @type {string[]} */ names) => ({
            ...validation(true),
            alignment: { ...validation(true).alignment, bands: names.map(name => ({ name })) }
        });
        await w.findAll('.band-move button')[1].trigger('click'); // 2, 1, 3
        await w.findAll('.band-move button')[3].trigger('click'); // 2, 3, 1
        expect(answer).toHaveLength(2);

        answer[1](checked(['Green', 'Red', 'Blue']));
        await flushPromises();
        answer[0](checked(['Green', 'Blue', 'Red']));
        await flushPromises();

        expect(w.findAll('.band-item').map(li => li.find('.band-name').attributes('title')))
            .toEqual(['IMG_0001_2.tif', 'IMG_0001_3.tif', 'IMG_0001_1.tif']);
        expect(w.findAll('[data-testid="band-camera-name"]').map(x => x.text())).toEqual(['Green', 'Red', 'Blue']);
        expect(w.vm.dataset.previewMergeMultispectral).toHaveBeenLastCalledWith(
            ['IMG_0001_2.tif', 'IMG_0001_3.tif', 'IMG_0001_1.tif'], '1,2,3', 512);
        expect(w.vm.validating).toBe(false);
    });

    it('shows no band name when the check gives none', async () => {
        const result = { ...validation(true), alignment: null };
        expect((await mountDialog(true, { result })).find('[data-testid="band-camera-name"]').exists()).toBe(false);
    });

    // The row shares its width with the camera name, the data type and the arrows: a name cut at its end loses the band
    // number (IMG_0180_..., IMG_0180_..., ...), so the name is cut in the middle by the width of its box
    it('keeps the end of each name, with the suffix that tells the bands apart, whole in the row', async () => {
        const names = [1, 2, 3, 4, 5].map(n => `IMG_0180_${n}.tif`);
        const w = await mountDialog(true, { names, result: { ...validation(true), warnings: [] } });
        const ends = w.findAll('.band-name .truncated-name-end').map(x => x.text());
        expect(ends.map(end => end.slice(-6))).toEqual(['_1.tif', '_2.tif', '_3.tif', '_4.tif', '_5.tif']);
        expect(w.findAll('.band-name').map(x => x.text())).toEqual(names);
    });

    it('keeps the suffix and the extension of a long name, which only its start gives way to', async () => {
        const names = ['IMG_180822_135805_0467_GRE.TIF', 'IMG_180822_135805_0467_NIR.TIF'];
        const w = await mountDialog(true, { names });
        expect(w.findAll('.band-name .truncated-name-end').map(x => x.text().slice(-8))).toEqual(['_GRE.TIF', '_NIR.TIF']);
        // the whole path is the tooltip
        expect(w.find('.band-name').attributes('title')).toBe(names[0]);
    });

    it('shows a name that fits as it is', async () => {
        expect((await mountDialog()).find('.band-name').text()).toBe('IMG_0001_1.tif');
    });

    it('shows the size of the merged raster that the check reports', async () => {
        expect((await mountDialog()).find('.merge-summary').text()).toContain('1261×942');
    });
});

// ---- The preview is requested at the size it is shown ------------------------------

describe('MergeMultispectralDialog preview', () => {
    afterEach(() => vi.unstubAllGlobals());

    async function mountWithPreview(ratio) {
        vi.stubGlobal('devicePixelRatio', ratio);
        const dataset = {
            validateMergeMultispectral: vi.fn().mockResolvedValue(validation(true)),
            previewMergeMultispectral: vi.fn().mockResolvedValue('/preview.png')
        };
        const w = mount(MergeMultispectralDialog, {
            props: { files: BANDS.map(path => ({ label: path, entry: { path } })), dataset },
            global: { plugins: [PrimeVue], stubs: { Window: { template: '<div><slot /><slot name="footer" /></div>' } } }
        });
        await flushPromises();
        return { w, dataset };
    }

    it('asks for 512 px at ratio 1: the preview is drawn 28rem (448 px) at most, not 256 px upscaled', async () => {
        const { dataset } = await mountWithPreview(1);
        expect(dataset.previewMergeMultispectral).toHaveBeenCalledWith(BANDS, '1,2,3', 512);
    });

    it('asks for 1024 px at ratio 2, the most it asks for', async () => {
        const { dataset } = await mountWithPreview(2);
        expect(dataset.previewMergeMultispectral).toHaveBeenCalledWith(BANDS, '1,2,3', 1024);
        const size = dataset.previewMergeMultispectral.mock.calls[0][2];
        expect(size).toBeGreaterThanOrEqual(440);
    });

    it('grows with the dialog, up to 28rem', async () => {
        const css = fs.readFileSync(path.join(__dirname, 'MergeMultispectralDialog.vue'), 'utf8').split('<style')[1];
        expect(css).toMatch(/\.preview-thumb\s*\{[^}]*max-width:\s*min\(100%,\s*28rem\)/);
        expect(css).not.toMatch(/max-width:\s*220px/);
    });

    it('opens at full size on a click, and not before', async () => {
        const { w } = await mountWithPreview(1);
        expect(w.find('.preview-full').exists()).toBe(false);
        await w.find('.preview-open').trigger('click');
        expect(w.find('.preview-full').attributes('src')).toBe('/preview.png');
    });

    it('closes the full size when the bands are checked again', async () => {
        const { w } = await mountWithPreview(1);
        await w.find('.preview-open').trigger('click');
        await w.findAll('.band-move button')[1].trigger('click');
        await flushPromises();
        expect(w.find('.preview-full').exists()).toBe(false);
    });
});

// ---- Submit: one task per click, and no silent replace ------------------

const WindowStub = { props: ['busy'], template: '<div><slot /><slot name="footer" /></div>' };

// entries: what the listing in view shows; folder: what the Registry lists (dataset.list), read after a 409
async function openForSubmit({ entries = [], folder = [], level = 2 } = {}) {
    const dataset = {
        validateMergeMultispectral: vi.fn().mockResolvedValue({ ...validation(true), alignment: null }),
        previewMergeMultispectral: vi.fn().mockResolvedValue(null),
        list: vi.fn().mockResolvedValue(folder)
    };
    const files = BANDS.map(path => ({ label: path, entry: { path } }));
    const w = mount(MergeMultispectralDialog, {
        props: { files, dataset, allEntries: [...files, ...entries], permissions: permissionsOfLevel(level) },
        global: { plugins: [PrimeVue], stubs: { Window: WindowStub } }
    });
    await flushPromises();
    return w;
}

const mergeButton = w => w.findAll('button').find(b => b.text() === 'Merge');
const output = w => w.find('#merge-multispectral-dialog-output-path');
const submitted = call => runHeavyTask.mock.calls[call][2];
const conflict = path => new ApiError(`A file or folder named '${path}' already exists in this folder`, 409, { conflictPath: path });

describe('MergeMultispectralDialog submit', () => {
    beforeEach(() => {
        runHeavyTask.mockReset();
        confirmReplace.mockReset();
        heavyTasks.value = {};
    });

    it('starts one task on a double click, without force, and is busy while it runs', async () => {
        runHeavyTask.mockImplementation(() => new Promise(() => {}));
        const w = await openForSubmit();

        const button = mergeButton(w);
        button.trigger('click');
        button.trigger('click');
        await flushPromises();

        expect(runHeavyTask).toHaveBeenCalledOnce();
        expect(runHeavyTask.mock.calls[0][1]).toBe('merge-multispectral');
        expect(submitted(0).force).toBeUndefined();
        expect(submitted(0).params).toEqual({
            paths: BANDS, outputPath: 'IMG_0001_merged.tif', overwrite: false, deleteSources: false
        });
        expect(w.findComponent(WindowStub).props('busy')).toBe(true);
        expect(mergeButton(w).element.disabled).toBe(true);
    });

    it('sends the delete-sources flag to the task, and deletes nothing itself', async () => {
        runHeavyTask.mockResolvedValue({ state: 'Succeeded' });
        const w = await openForSubmit();
        await w.find('#deleteSrcCheckbox').setValue(true);

        await mergeButton(w).trigger('click');
        await flushPromises();

        expect(submitted(0).params.deleteSources).toBe(true);
        expect(w.emitted('close')[0]).toEqual(['merged', expect.objectContaining({ deleteSource: true, sourcePaths: BANDS })]);
    });

    it.each([
        [0, 'Read Only'],
        [1, 'Read/Write'],
        [2, 'Read/Write/Delete'],
        [3, 'Admin']
    ])('at level %i (%s) offers to delete the sources exactly when can() allows entry.delete, and sends the flag only then', async level => {
        runHeavyTask.mockResolvedValue({ state: 'Succeeded' });
        const w = await openForSubmit({ level });
        const allowed = can('entry.delete', permissionsOfLevel(level));
        expect(allowed).toBe(level >= 2);
        expect(w.find('#deleteSrcCheckbox').exists()).toBe(allowed);
        expect(w.text().includes('Delete source files after merge')).toBe(allowed);

        await mergeButton(w).trigger('click');
        await flushPromises();

        expect(submitted(0).params).toEqual({
            paths: BANDS, outputPath: 'IMG_0001_merged.tif', overwrite: false, ...(allowed ? { deleteSources: false } : {})
        });
        expect(Object.hasOwn(submitted(0).params, 'deleteSources')).toBe(allowed);
        expect(w.emitted('close')[0][1]).toMatchObject({ deleteSource: false });
    });

    it('offers no option to delete the sources when the dialog is given no permissions', async () => {
        const w = await openForSubmit({ level: -1 });
        expect(w.find('#deleteSrcCheckbox').exists()).toBe(false);
    });

    it('proposes a free name, and warns when the typed name exists', async () => {
        const w = await openForSubmit({ entries: [{ entry: { path: 'img_0001_MERGED.tif' } }] });

        expect(output(w).element.value).toBe('IMG_0001_merged (2).tif');
        expect(w.text()).not.toContain('This file exists and will be replaced');

        await output(w).setValue('IMG_0001_merged.tif');
        expect(w.text()).toContain('This file exists and will be replaced');
        expect(mergeButton(w).element.disabled).toBe(false);
    });

    it('marks a source band as output invalid, and does not submit it', async () => {
        const w = await openForSubmit();

        await output(w).setValue('img_0001_2.TIF');
        expect(w.find('.output-error').text()).toBe('The output cannot be one of the source bands');
        expect(output(w).classes()).toContain('p-invalid');
        expect(mergeButton(w).element.disabled).toBe(true);

        await w.vm.merge();
        expect(runHeavyTask).not.toHaveBeenCalled();
    });

    it('marks the name of a folder as output invalid', async () => {
        const w = await openForSubmit({ entries: [{ entry: { path: 'out.tif', type: ddb.entry.type.DIRECTORY } }] });

        await output(w).setValue('out.tif');
        expect(w.find('.output-error').text()).toBe("A file or folder named 'out.tif' already exists in this folder");
        expect(mergeButton(w).element.disabled).toBe(true);
    });

    it('replaces an existing file only after the user confirmed it', async () => {
        runHeavyTask.mockResolvedValue({ state: 'Succeeded' });
        confirmReplace.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        const w = await openForSubmit({ entries: [{ entry: { path: 'IMG_0001_merged.tif' } }] });
        await output(w).setValue('img_0001_merged.tif');

        await mergeButton(w).trigger('click');
        await flushPromises();
        expect(confirmReplace).toHaveBeenCalledWith('IMG_0001_merged.tif');
        expect(runHeavyTask).not.toHaveBeenCalled();
        expect(w.findComponent(WindowStub).props('busy')).toBe(false);

        await mergeButton(w).trigger('click');
        await flushPromises();
        expect(runHeavyTask).toHaveBeenCalledOnce();
        expect(submitted(0).params).toMatchObject({ outputPath: 'img_0001_merged.tif', overwrite: true });
        // The Registry wrote the existing entry: the page adds that path
        expect(w.emitted('close')[0][1].outputPath).toBe('IMG_0001_merged.tif');
    });

    it('does not offer to replace a folder the Registry found at the submit: it shows the clash', async () => {
        runHeavyTask.mockRejectedValue(conflict('IMG_0001_merged.tif'));
        const w = await openForSubmit({ folder: [{ path: 'img_0001_MERGED.tif', type: ddb.entry.type.DIRECTORY }] });

        await mergeButton(w).trigger('click');
        await flushPromises();

        expect(confirmReplace).not.toHaveBeenCalled();
        expect(runHeavyTask).toHaveBeenCalledOnce();
        expect(w.find('[data-testid="heavy-task-error"]').text()).toContain("A file or folder named 'IMG_0001_merged.tif' already exists in this folder");
    });

    it('asks once when the Registry finds the file at the submit (409 conflictPath), then resubmits with overwrite', async () => {
        runHeavyTask.mockRejectedValueOnce(conflict('Img_0001_Merged.tif')).mockResolvedValueOnce({ state: 'Succeeded' });
        confirmReplace.mockResolvedValue(true);
        const w = await openForSubmit({ folder: [{ path: 'Img_0001_Merged.tif', type: ddb.entry.type.GEORASTER }] });

        await mergeButton(w).trigger('click');
        await flushPromises();

        expect(confirmReplace).toHaveBeenCalledOnce();
        expect(confirmReplace).toHaveBeenCalledWith('Img_0001_Merged.tif');
        expect(runHeavyTask).toHaveBeenCalledTimes(2);
        expect(submitted(0).params.overwrite).toBe(false);
        expect(submitted(1).params.overwrite).toBe(true);
        expect(w.emitted('close')[0]).toEqual(['merged', expect.objectContaining({ outputPath: 'Img_0001_Merged.tif' })]);
    });

    it('resubmits only once, and shows a second refusal', async () => {
        runHeavyTask.mockRejectedValue(conflict('IMG_0001_merged.tif'));
        confirmReplace.mockResolvedValue(true);
        const w = await openForSubmit();

        await mergeButton(w).trigger('click');
        await flushPromises();

        expect(runHeavyTask).toHaveBeenCalledTimes(2);
        expect(w.find('[data-testid="heavy-task-error"]').text()).toContain("A file or folder named 'IMG_0001_merged.tif' already exists in this folder");
        expect(w.emitted('close')).toBeUndefined();
    });

    it('keeps the file when the user declines the replace after a 409', async () => {
        runHeavyTask.mockRejectedValueOnce(conflict('IMG_0001_merged.tif'));
        confirmReplace.mockResolvedValue(false);
        const w = await openForSubmit();

        await mergeButton(w).trigger('click');
        await flushPromises();

        expect(runHeavyTask).toHaveBeenCalledOnce();
        expect(w.emitted('close')).toBeUndefined();
        expect(mergeButton(w).element.disabled).toBe(false);
    });

    it('shows the message of another 409 or a 503 without asking', async () => {
        runHeavyTask.mockRejectedValueOnce(new ApiError('Another task writes this output', 409))
            .mockRejectedValueOnce(new ApiError('The dataset is busy: try again', 503));
        const w = await openForSubmit();

        await mergeButton(w).trigger('click');
        await flushPromises();
        expect(w.find('[data-testid="heavy-task-error"]').text()).toContain('Another task writes this output');

        await w.vm.validate();
        await mergeButton(w).trigger('click');
        await flushPromises();
        expect(w.find('[data-testid="heavy-task-error"]').text()).toContain('The dataset is busy: try again');
        expect(confirmReplace).not.toHaveBeenCalled();
        expect(runHeavyTask).toHaveBeenCalledTimes(2);
    });
});


// ---- The task state and the busy lock -----------------------------------

describe('MergeMultispectralDialog task status', () => {
    beforeEach(() => {
        runHeavyTask.mockReset();
        confirmReplace.mockReset();
        heavyTasks.value = {};
    });

    /** A submit that stays running: the entry is the one useHeavyTask keeps for the task */
    function running(entry) {
        runHeavyTask.mockImplementation((_dataset, _tool, options) => {
            heavyTasks.value = { t1: { taskId: 't1', percent: 0, phase: null, error: null, ...entry } };
            options.onSubmitted({ taskId: 't1' });
            return new Promise(() => {});
        });
    }
    const status = w => w.find('[data-testid="heavy-task-status"]');

    it('shows nothing before the first submit', async () => {
        expect(status(await openForSubmit()).exists()).toBe(false);
    });

    it('shows the task as queued, then merging with the percent, and disables the controls while it runs', async () => {
        running({ state: 'Enqueued' });
        const w = await openForSubmit();
        await mergeButton(w).trigger('click');
        await flushPromises();

        expect(status(w).text()).toContain('Merge');
        expect(status(w).text()).toContain('Queued…');
        expect(w.findComponent(WindowStub).props('busy')).toBe(true);
        expect(mergeButton(w).element.disabled).toBe(true);
        expect(w.findAll('button').find(b => b.text() === 'Cancel').element.disabled).toBe(true);
        expect(w.findAll('.band-move button').every(b => b.element.disabled)).toBe(true);
        expect(w.findAll('.band-item').every(li => li.attributes('draggable') === 'false')).toBe(true);
        expect(w.find('#deleteSrcCheckbox').element.disabled).toBe(true);
        expect(output(w).element.disabled).toBe(true);

        // The row follows the live entry, not a copy made at the submit
        heavyTasks.value = { t1: { ...heavyTasks.value.t1, state: 'Processing', phase: 'Merging bands', percent: 42 } };
        await flushPromises();
        expect(status(w).text()).toContain('Merging bands');
        expect(status(w).text()).toContain('42%');
        expect(status(w).find('[role="progressbar"]').exists()).toBe(true);
    });

    it('shows a task that a processing node holds as queued', async () => {
        running({ state: 'Processing', waitingForNode: true, percent: 0 });
        const w = await openForSubmit();
        await mergeButton(w).trigger('click');
        await flushPromises();

        expect(status(w).text()).toContain('Queued…');
        expect(status(w).attributes('title')).toContain('Queued on node');
    });

    it('shows the reason of a failed task in the status, not in the validation area, and frees the controls', async () => {
        runHeavyTask.mockImplementation((_dataset, _tool, options) => {
            const entry = { taskId: 't1', state: 'Failed', percent: 100, error: 'The output is one of the source bands' };
            heavyTasks.value = { t1: entry };
            options.onSubmitted({ taskId: 't1' });
            return Promise.reject(Object.assign(new Error(entry.error), { task: entry }));
        });
        const w = await openForSubmit();
        await mergeButton(w).trigger('click');
        await flushPromises();

        expect(status(w).text()).toContain('Failed');
        expect(status(w).text()).toContain('The output is one of the source bands');
        // A failed task shows no full progress bar
        expect(status(w).text()).not.toContain('100%');
        expect(status(w).find('[role="progressbar"]').exists()).toBe(false);
        expect(w.find('.validation-errors').exists()).toBe(false);
        expect(w.findComponent(WindowStub).props('busy')).toBe(false);
        expect(w.emitted('close')).toBeUndefined();
        expect(mergeButton(w).element.disabled).toBe(false);
        expect(w.findAll('.band-move button').some(b => b.element.disabled === false)).toBe(true);
    });

    it('clears the failure of the previous run when the user merges again', async () => {
        runHeavyTask.mockRejectedValueOnce(new ApiError('The dataset is busy: try again', 503));
        const w = await openForSubmit();
        await mergeButton(w).trigger('click');
        await flushPromises();
        expect(status(w).text()).toContain('The dataset is busy: try again');

        running({ state: 'Enqueued' });
        await mergeButton(w).trigger('click');
        await flushPromises();
        expect(status(w).text()).not.toContain('The dataset is busy');
        expect(status(w).text()).toContain('Queued…');
    });
});

// ---- Cancel of a task that waits for a node or runs --------------------------------

describe('MergeMultispectralDialog cancel', () => {
    beforeEach(() => {
        runHeavyTask.mockReset();
        confirmCancel.mockReset();
        heavyTasks.value = {};
    });

    /** A run that stays queued, and its end: what the poller does when the task is cancelled */
    function queued() {
        let end;
        runHeavyTask.mockImplementation((_dataset, _tool, options) => new Promise((_resolve, reject) => {
            heavyTasks.value = { t1: { taskId: 't1', toolId: 'merge-multispectral', state: 'Processing', waitingForNode: true, percent: 0 } };
            options.onSubmitted({ taskId: 't1' });
            end = () => {
                const entry = { taskId: 't1', state: 'Deleted', cancelledBy: 'ann', percent: 0 };
                heavyTasks.value = { t1: entry };
                reject(Object.assign(new Error('Task Deleted'), { task: entry }));
            };
        }));
        return () => end();
    }
    const cancelButton = w => w.find('[data-testid="heavy-task-cancel"]');

    async function startMerge() {
        const end = queued();
        const w = await openForSubmit();
        w.props('dataset').cancelTask = vi.fn().mockResolvedValue({ deleted: true });
        await mergeButton(w).trigger('click');
        await flushPromises();
        return { w, end };
    }

    it('offers Cancel on a busy dialog whose task waits for a node, asks, cancels the task and unlocks when it ends', async () => {
        confirmCancel.mockResolvedValue(true);
        const { w, end } = await startMerge();
        expect(w.findComponent(WindowStub).props('busy')).toBe(true);
        expect(w.find('[data-testid="heavy-task-status"]').text()).toContain('Queued…');

        await cancelButton(w).trigger('click');
        await flushPromises();

        expect(confirmCancel).toHaveBeenCalledOnce();
        expect(confirmCancel.mock.calls[0][0]).toMatchObject({ title: 'Cancel Task', danger: true });
        expect(confirmCancel.mock.calls[0][0].message).toContain('Merge multispectral');
        expect(w.props('dataset').cancelTask).toHaveBeenCalledWith('t1');

        end();
        await flushPromises();
        expect(w.findComponent(WindowStub).props('busy')).toBe(false);
        expect(mergeButton(w).element.disabled).toBe(false);
        expect(w.find('[data-testid="heavy-task-status"]').text()).toContain('Cancelled');
        expect(cancelButton(w).exists()).toBe(false);
    });

    it('cancels nothing when the user does not confirm, and the dialog stays busy', async () => {
        confirmCancel.mockResolvedValue(false);
        const { w } = await startMerge();
        await cancelButton(w).trigger('click');
        await flushPromises();
        expect(w.props('dataset').cancelTask).not.toHaveBeenCalled();
        expect(w.findComponent(WindowStub).props('busy')).toBe(true);
        expect(cancelButton(w).exists()).toBe(true);
    });

});

// The list is rebuilt by a move, and the browser drops the focus of a node that moves
describe('MergeMultispectralDialog moving a band with the arrows', () => {
    const arrow = (w, index, direction) => w.findAll('.band-item')[index].findAll('.band-move button')[direction === 'up' ? 0 : 1];

    it('keeps the focus on the arrow of the moved band and says its new position', async () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const dataset = { validateMergeMultispectral: vi.fn().mockResolvedValue(validation(true)), previewMergeMultispectral: vi.fn().mockResolvedValue(null) };
        const dialog = mount(MergeMultispectralDialog, {
            attachTo: host,
            props: { files: BANDS.map(path => ({ label: path, entry: { path } })), dataset },
            global: { plugins: [PrimeVue], stubs: { Window: { template: '<div><slot /><slot name="footer" /></div>' } } }
        });
        await flushPromises();

        arrow(dialog, 2, 'up').element.focus();
        await arrow(dialog, 2, 'up').trigger('click');
        await flushPromises();

        // The third band is second now, and its "up" arrow has the focus
        expect(dialog.findAll('.band-item')[1].find('.band-name').attributes('title')).toBe('IMG_0001_3.tif');
        expect(document.activeElement).toBe(arrow(dialog, 1, 'up').element);
        expect(dialog.find('[data-testid="band-move-announcement"]').text()).toBe('IMG_0001_3.tif moved to position 2');

        // At the top the arrow is disabled: the focus goes to the other arrow
        await arrow(dialog, 1, 'up').trigger('click');
        await flushPromises();
        expect(dialog.findAll('.band-item')[0].find('.band-name').attributes('title')).toBe('IMG_0001_3.tif');
        expect(document.activeElement).toBe(arrow(dialog, 0, 'down').element);
        expect(dialog.find('[data-testid="band-move-announcement"]').text()).toBe('IMG_0001_3.tif moved to position 1');
        dialog.unmount();
        host.remove();
    });
});
