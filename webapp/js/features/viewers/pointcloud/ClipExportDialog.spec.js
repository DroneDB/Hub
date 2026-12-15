/**
 * The dialog of the export of the clipped points: the choices it opens with, the name it proposes and the name it sends, the
 * question before a file is replaced, and what it does with a submit that the Registry refuses or accepts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import ddb from 'ddb';
import ClipExportDialog from './ClipExportDialog.vue';
import { ApiError } from '@/libs/ddb/apiError';

const confirmReplace = vi.fn();
vi.mock('@/composables/useConfirmReplace', async importOriginal => ({
    ...(await importOriginal()), useConfirmReplace: () => confirmReplace
}));

const WindowStub = {
    props: ['confirmLabel', 'confirmDisabled', 'busy'],
    emits: ['confirm', 'close'],
    template: '<div><slot /><button data-confirm :disabled="confirmDisabled || busy" @click="$emit(\'confirm\')">{{ confirmLabel }}</button></div>'
};
const FolderPickerStub = {
    props: ['initialPath', 'dataset', 'mode', 'title'],
    emits: ['close'],
    template: '<div data-testid="picker"><button data-testid="pick" @click="$emit(\'close\', { path: \'other\' })">Pick</button></div>'
};

const listing = {
    scans: [{ path: 'scans/site.copc.laz', type: ddb.entry.type.POINTCLOUD }, { path: 'scans/site_clip.laz', type: ddb.entry.type.POINTCLOUD }],
    other: [{ path: 'other/old.laz', type: ddb.entry.type.POINTCLOUD }, { path: 'other/site_clip.laz', type: ddb.entry.type.DIRECTORY }]
};

let dataset;
let exporter;

function open({ targets = ['download', 'dataset'], side = 'inside', source = 'scans/site.copc.laz', folders = listing } = {}) {
    dataset = { list: vi.fn(async folder => { if (!(folder in folders)) throw new ApiError('Not found', 404); return folders[folder]; }) };
    exporter = {
        dataset: () => dataset, sourcePath: () => source, targets: ref(targets), fileNote: ref('LAZ with every point at full resolution, in WGS 84 / UTM zone 15N.'),
        submit: vi.fn(async () => null)
    };
    return mount(ClipExportDialog, {
        props: { exporter, side },
        global: { plugins: [PrimeVue], stubs: { Window: WindowStub, FolderPicker: FolderPickerStub } }
    });
}

const name = w => w.find('[data-testid="clip-export-name"]');
const folder = w => w.find('[data-testid="clip-export-folder"]');
const exportButton = w => w.find('[data-confirm]');
const radio = (w, group, value) => w.find(`input[name="clip-export-${group}"][value="${value}"]`);
const type = async (input, text) => { await input.setValue(text); await flushPromises(); };
const send = async w => { await exportButton(w).trigger('click'); await flushPromises(); };

beforeEach(() => { confirmReplace.mockReset(); });
afterEach(() => vi.clearAllMocks());

describe('what the dialog opens with', () => {
    it('is a clear choice of the points and of the target, on the dataset, in the folder of the source with a name that is free', async () => {
        const w = open();
        await flushPromises();
        expect(w.findAll('legend').map(l => l.text())).toEqual(['Points to export', 'Save to']);
        expect(w.findAll('label').map(l => l.text())).toEqual([
            'Inside the clip volumes', 'Outside the clip volumes', 'My computer', 'This dataset, as a new file', 'Folder', 'File name']);
        expect(radio(w, 'keep', 'inside').element.checked).toBe(true);
        expect(radio(w, 'target', 'dataset').element.checked).toBe(true);
        expect(folder(w).element.value).toBe('scans');
        // The first proposal is taken
        expect(name(w).element.value).toBe('site_clip (2).laz');
        expect(w.find('[data-testid="clip-export-note"]').text()).toContain('in WGS 84 / UTM zone 15N');
    });

    it('is the outside when the view shows the outside, and the user can change the choice', async () => {
        const w = open({ side: 'outside' });
        await flushPromises();
        expect(radio(w, 'keep', 'outside').element.checked).toBe(true);
        await radio(w, 'keep', 'inside').setValue(true);
        await send(w);
        expect(exporter.submit.mock.calls[0][0].keep).toBe('inside');
    });

    it('has no Save to choice, and no folder, for the one target that a server or a user has', async () => {
        const w = open({ targets: ['download'] });
        await flushPromises();
        expect(w.findAll('legend').map(l => l.text())).toEqual(['Points to export']);
        expect(folder(w).exists()).toBe(false);
        expect(dataset.list).not.toHaveBeenCalled();
        expect(name(w).element.value).toBe('site_clip.laz');
    });

    it('is on the dataset alone when that is the one target: its folder, and no choice of it', async () => {
        const w = open({ targets: ['dataset'] });
        await flushPromises();
        expect(w.findAll('legend').map(l => l.text())).toEqual(['Points to export']);
        expect(folder(w).exists()).toBe(true);
    });
});

describe('the name', () => {
    it('follows the target and the folder until the user types one', async () => {
        const w = open();
        await flushPromises();
        await radio(w, 'target', 'download').setValue(true);
        expect(name(w).element.value).toBe('site_clip.laz');
        await radio(w, 'target', 'dataset').setValue(true);
        await flushPromises();
        expect(name(w).element.value).toBe('site_clip (2).laz');

        // Browse to a folder where that name is a folder: the free one is the next
        await w.find('[data-testid="clip-export-browse"]').trigger('click');
        await w.find('[data-testid="pick"]').trigger('click');
        await flushPromises();
        expect(folder(w).element.value).toBe('other');
        expect(name(w).element.value).toBe('site_clip (2).laz');

        await name(w).setValue('mine');
        await radio(w, 'target', 'download').setValue(true);
        await flushPromises();
        expect(name(w).element.value).toBe('mine');
    });

    it.each([
        ['download', 'a', 'a.laz'],
        ['download', 'a.laz', 'a.laz'],
        ['download', 'a.copc.laz', 'a.laz'],
        ['dataset', 'a', 'scans/a.laz'],
        ['dataset', 'a.laz', 'scans/a.laz'],
        ['dataset', 'a.copc.laz', 'scans/a.laz']
    ])('is sent for the %s as a file: typed "%s", sent "%s"', async (target, typed, sent) => {
        const w = open();
        await flushPromises();
        await radio(w, 'target', target).setValue(true);
        await type(name(w), typed);
        await send(w);
        expect(exporter.submit).toHaveBeenCalledOnce();
        const request = exporter.submit.mock.calls[0][0];
        expect(request).toMatchObject({ target, name: 'a.laz', overwrite: false });
        if (target === 'dataset') expect(request.output).toBe(sent);
    });

    it('is a problem at the field when it is the name of a folder or of the source, and the export is off', async () => {
        const w = open({ source: 'other/site.laz' });
        await flushPromises();
        await type(name(w), 'site_clip');
        expect(w.find('[data-testid="clip-export-name-error"]').text()).toContain("'site_clip.laz' already exists");
        expect(exportButton(w).element.disabled).toBe(true);

        await type(name(w), 'site');
        expect(w.find('[data-testid="clip-export-name-error"]').text()).toBe('The clip file cannot replace its source');
        expect(exportButton(w).element.disabled).toBe(true);

        await type(name(w), '');
        expect(exportButton(w).element.disabled).toBe(true);
        await type(name(w), 'fine');
        expect(w.find('[data-testid="clip-export-name-error"]').exists()).toBe(false);
        expect(exportButton(w).element.disabled).toBe(false);
    });

    it('is not a problem for a download that the dataset has a file or a source of that name', async () => {
        const w = open({ source: 'scans/site.laz' });
        await flushPromises();
        await radio(w, 'target', 'download').setValue(true);
        await type(name(w), 'site');
        expect(w.find('[data-testid="clip-export-name-error"]').exists()).toBe(false);
        expect(exportButton(w).element.disabled).toBe(false);
    });

    it('is refused at the field of the folder when the folder is not a path of the dataset', async () => {
        const w = open();
        await flushPromises();
        await type(folder(w), '../x');
        expect(w.find('[data-testid="clip-export-folder-error"]').exists()).toBe(true);
        expect(exportButton(w).element.disabled).toBe(true);
    });
});

describe('a file that is there', () => {
    it('is said to be replaced, and the export stays on', async () => {
        const w = open();
        await flushPromises();
        await type(name(w), 'site_clip');
        expect(w.find('[data-testid="clip-export-replace-note"]').text()).toBe('This file exists and will be replaced');
        expect(exportButton(w).element.disabled).toBe(false);
    });

    it('is replaced only after the question, with overwrite, under the path the folder has it by', async () => {
        confirmReplace.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
        const w = open();
        await flushPromises();
        await type(name(w), 'SITE_CLIP');
        await send(w);
        expect(confirmReplace).toHaveBeenCalledWith('scans/site_clip.laz');
        expect(exporter.submit).not.toHaveBeenCalled();
        await send(w);
        expect(exporter.submit).toHaveBeenCalledOnce();
        expect(exporter.submit.mock.calls[0][0]).toMatchObject({ output: 'scans/site_clip.laz', overwrite: true });
    });

    it('is asked about when the Registry finds it after the dialog read the folder: replaced after the answer, not before', async () => {
        confirmReplace.mockResolvedValue(true);
        const w = open();
        await flushPromises();
        await type(name(w), 'late');
        exporter.submit
            .mockResolvedValueOnce(new ApiError('exists', 409, { conflictPath: 'scans/late.laz' }))
            .mockResolvedValueOnce(null);
        await send(w);
        expect(confirmReplace).toHaveBeenCalledWith('scans/late.laz');
        expect(exporter.submit.mock.calls.map(([request]) => request.overwrite)).toEqual([false, true]);
        expect(w.emitted('close')).toHaveLength(1);
    });

    it('is left alone when the user does not confirm the question of the Registry', async () => {
        confirmReplace.mockResolvedValue(false);
        const w = open();
        await flushPromises();
        await type(name(w), 'late');
        exporter.submit.mockResolvedValueOnce(new ApiError('exists', 409, { conflictPath: 'scans/late.laz' }));
        await send(w);
        expect(exporter.submit).toHaveBeenCalledOnce();
        expect(w.emitted('close')).toBeUndefined();
    });

    it('is never replaced when the Registry says that a folder made after the dialog read it has the name: the clash is at the field, and the export is off', async () => {
        const scans = [...listing.scans];
        const w = open({ folders: { ...listing, scans } });
        await flushPromises();
        await type(name(w), 'late');
        scans.push({ path: 'scans/Late.laz', type: ddb.entry.type.DIRECTORY });
        exporter.submit.mockResolvedValueOnce(new ApiError('exists', 409, { conflictPath: 'scans/Late.laz' }));
        await send(w);
        expect(confirmReplace).not.toHaveBeenCalled();
        expect(exporter.submit).toHaveBeenCalledOnce();
        expect(w.find('[data-testid="clip-export-name-error"]').exists()).toBe(true);
        expect(w.find('[data-testid="clip-export-refusal"]').exists()).toBe(false);
        expect(exportButton(w).element.disabled).toBe(true);
    });
});

describe('the submit', () => {
    it('closes the dialog when the Registry accepts it', async () => {
        const w = open();
        await flushPromises();
        await send(w);
        expect(w.emitted('close')).toHaveLength(1);
    });

    it.each([
        ['a member that is no field of the dialog, in the message of the dialog', 'boxes[0].axes', 'clip-export-refusal'],
        ['the path of the file, under the file name', 'output', 'clip-export-name-error'],
        ['the name of a download, under the file name', 'fileName', 'clip-export-name-error']
    ])('keeps the dialog open, with what was typed and the reason, when the Registry refuses %s', async (_name, member, shown) => {
        const w = open();
        await flushPromises();
        await type(name(w), 'mine');
        exporter.submit.mockResolvedValueOnce(new ApiError('It is refused.', 400, { errors: { [member]: ['It is refused.'] } }));
        await send(w);
        expect(w.emitted('close')).toBeUndefined();
        expect(w.findAll('.clip-error, [data-testid="clip-export-refusal"]').map(e => e.attributes('data-testid'))).toEqual([shown]);
        expect(w.find(`[data-testid="${shown}"]`).text()).toBe('It is refused.');
        expect(name(w).element.value).toBe('mine');
        expect(radio(w, 'target', 'dataset').element.checked).toBe(true);
        // The reason was about what was typed then
        await type(name(w), 'mine2');
        expect(w.find(`[data-testid="${shown}"]`).exists()).toBe(false);
        expect(exportButton(w).element.disabled).toBe(false);
    });

    it('is sent once on a double click', async () => {
        const w = open();
        await flushPromises();
        let accept;
        exporter.submit.mockImplementation(() => new Promise(resolve => { accept = resolve; }));
        const window = w.findComponent(WindowStub);
        window.vm.$emit('confirm');
        window.vm.$emit('confirm');
        await flushPromises();
        expect(exporter.submit).toHaveBeenCalledOnce();
        accept(null);
    });
});
