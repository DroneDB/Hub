/**
 * The window that starts a photogrammetry run: what it lists as the source and sends for it, the values a file gives to
 * an option, the validation of its fields, the profile, the node check and the submit. The node picker:
 * PhotogrammetryDialog.nodes.spec.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import Select from 'primevue/select';
import PhotogrammetryDialog from './PhotogrammetryDialog.vue';

vi.mock('@/libs/tasks/taskMonitor', () => ({ default: { forceRefresh: vi.fn(() => Promise.resolve()) } }));
beforeEach(() => setActivePinia(createPinia()));

let wrapper;
afterEach(() => {
    wrapper?.unmount();
    vi.useRealTimers();
});

const item = (path, type, more = {}) => ({
    path, name: path.split('/').pop(), type, files: 1, images: 0, size: 100, state: 'included', hasChildren: false, reason: null, ...more
});
const TOP = [
    item('photogrammetry_output', 'folder', { files: 168, images: 160, hasChildren: true, state: 'excluded', reason: { code: 'earlier-results', text: 'Results of an earlier run' } }),
    item('images', 'folder', { files: 240, images: 240, hasChildren: true }),
    item('area.geojson', 'file'),
    item('site', 'dataset', { state: 'not-sent', reason: { code: 'nested-dataset', text: 'A nested dataset is not sent' } })
];
const answerOf = ({ exclude, folder }, more = {}) => ({
    paths: [''], exclude: exclude ?? ['odm/odm_texturing', 'photogrammetry_output'], folder, moreItems: 0, maxImages: null, warnings: [],
    items: folder === 'images' ? [item('images/a.jpg', 'file'), item('images/b.jpg', 'file')] : TOP,
    totals: { files: 241, images: 240, size: 2048 },
    ...more
});

function datasetOf(preview = request => Promise.resolve(answerOf(request))) {
    return {
        org: 'acme', ds: 'ds', getTaskTools: vi.fn(() => Promise.resolve([])),
        previewPhotogrammetry: vi.fn(preview),
        getFileContents: vi.fn(() => Promise.resolve('{ "type": "FeatureCollection", "features": [] }')),
        submitTask: vi.fn(() => Promise.resolve({ taskId: 't1' })),
        registry: {
            sys: {
                processingNodes: vi.fn(() => Promise.resolve([{ id: 'default', title: 'Node' }])),
                processingNodeOptions: vi.fn(() => Promise.resolve([{ name: 'boundary', type: 'string', value: '', domain: 'json', help: '' }])),
                processingNodeStatus: vi.fn(() => Promise.resolve({ reachable: true }))
            }
        }
    };
}

async function render(dataset, paths = ['']) {
    wrapper = mount(PhotogrammetryDialog, {
        props: { dataset, paths },
        global: {
            plugins: [PrimeVue],
            stubs: { DialogHost: true, FolderPicker: true, OdxOptionsEditor: true, Window: { template: '<div><slot /><slot name="footer" /></div>' } }
        }
    });
    await flushPromises();
}

const row = path => wrapper.find(`[data-test="source-row"][data-path="${path}"]`);
const box = path => row(path).find('input[type="checkbox"]');
const start = () => wrapper.findAll('button').find(b => b.text().includes('Start'));
const submitted = async dataset => {
    await start().trigger('click');
    await flushPromises();
    return dataset.submitTask.mock.calls.at(-1)[1].params;
};

describe('the source of the run', () => {
    it('sends back what the first list left out, also in folders that were never opened', async () => {
        const dataset = datasetOf();
        await render(dataset);

        expect(dataset.previewPhotogrammetry.mock.calls[0][0]).toEqual({ paths: [''], exclude: null, folder: null, nodeId: 'default' });
        expect(wrapper.findAll('[data-test="source-row"]').map(r => r.attributes('data-path'))).toEqual(TOP.map(i => i.path));
        expect(box('photogrammetry_output').element.checked).toBe(false);
        expect(box('images').element.checked).toBe(true);
        expect(box('site').element.disabled).toBe(true);

        const params = await submitted(dataset);

        expect(params.paths).toEqual(['']);
        expect(params.exclude).toEqual(['odm/odm_texturing', 'photogrammetry_output']);
        expect(params).not.toHaveProperty('folder');
    });

    it('opens a folder, and asks again for what a tick changes', async () => {
        const dataset = datasetOf();
        await render(dataset);
        await row('images').find('button[aria-expanded]').trigger('click');
        await flushPromises();

        await box('images/a.jpg').setValue(false);
        await flushPromises();

        expect(box('images').element.indeterminate).toBe(true);
        expect(dataset.previewPhotogrammetry.mock.calls.at(-1)[0]).toMatchObject({ exclude: ['images/a.jpg', 'odm/odm_texturing', 'photogrammetry_output'], folder: null });
    });

    it('starts after a warning about images: a warning stops nothing', async () => {
        const warnings = [{ code: 'no-images', text: 'No images found in the source. The run will probably fail.' }];
        await render(datasetOf(request => Promise.resolve(answerOf(request, { warnings }))));

        expect(wrapper.find('[data-test="source-warning"]').text()).toContain('No images found');
        expect(start().attributes('disabled')).toBeUndefined();
    });

    it('does not start with nothing ticked', async () => {
        await render(datasetOf(request => Promise.resolve(answerOf(request, { exclude: [], items: [item('a.jpg', 'file')] }))), ['a.jpg']);

        await box('a.jpg').setValue(false);
        await flushPromises();

        expect(wrapper.find('[data-test="source-empty"]').exists()).toBe(true);
        expect(start().attributes('disabled')).toBeDefined();
    });

    it('does not start when what is ticked holds no file, and says so in place of the warning about images', async () => {
        const totals = { files: 0, images: 0, size: 0 };
        const warnings = [{ code: 'no-images', text: 'No images found in the source. The run will probably fail.' }];
        await render(datasetOf(request => Promise.resolve(answerOf(request, request.exclude?.length === 0 ? {} : { totals, warnings }))));

        expect(wrapper.find('[data-test="source-empty"]').exists()).toBe(true);
        expect(wrapper.find('[data-test="source-warning"]').exists()).toBe(false);
        expect(start().attributes('disabled')).toBeDefined();

        await wrapper.find('[data-test="source-all"]').setValue(true);
        await flushPromises();

        expect(wrapper.find('[data-test="source-empty"]').exists()).toBe(false);
        expect(start().attributes('disabled')).toBeUndefined();
    });

    it('sends only the file ticked in the output folder, which the first list did not leave out', async () => {
        const dataset = datasetOf(request => Promise.resolve(answerOf(request, {
            exclude: request.exclude ?? [],
            ...(request.folder ? { items: [item('photogrammetry_output/gcp.txt', 'file'), item('photogrammetry_output/log.json', 'file')] } : {})
        })));
        await render(dataset);
        await row('photogrammetry_output').find('button[aria-expanded]').trigger('click');
        await flushPromises();

        await box('photogrammetry_output/gcp.txt').setValue(true);
        await flushPromises();

        expect(box('photogrammetry_output/log.json').element.checked).toBe(false);
        expect(await submitted(dataset)).toMatchObject({ paths: ['', 'photogrammetry_output/gcp.txt'], exclude: ['photogrammetry_output'] });
    });

    it.each([
        ['a folder', [''], TOP],
        ['a selection of items', ['a.jpg', 'b.jpg', 'c.jpg'], [item('a.jpg', 'file'), item('b.jpg', 'file')]]
    ])('unticks everything in %s at once, and says what happens to the items that are not listed', async (name, sources, items) => {
        const dataset = datasetOf(request => Promise.resolve(answerOf(request, { exclude: request.exclude ?? [], items, moreItems: 1 })));
        await render(dataset, sources);
        const all = wrapper.find('[data-test="source-all"]');
        expect(wrapper.text()).toContain('1 more item not listed here: sent.');

        await all.setValue(true);
        await all.setValue(false);
        await box(items[1].path).setValue(true);
        await flushPromises();

        expect(all.element.indeterminate).toBe(true);
        expect(wrapper.text()).toContain('1 more item not listed here: not sent.');
        expect(await submitted(dataset)).toMatchObject({ paths: [items[1].path], exclude: [] });
    });

    it.each([
        ['on when the output folder is not in the dataset', TOP.slice(1), false],
        ['partial when it is', TOP, true]
    ])('shows Everything %s', async (name, items, partial) => {
        await render(datasetOf(request => Promise.resolve(answerOf(request, { exclude: request.exclude ?? [], items }))));

        const { checked, indeterminate } = wrapper.find('[data-test="source-all"]').element;
        expect({ checked, indeterminate }).toEqual({ checked: !partial, indeterminate: partial });
    });

    describe('while the list is read again', () => {
        let answers;
        const disabled = () => start().attributes('disabled') !== undefined;
        const settle = async act => {
            act(answers.at(-1));
            await flushPromises();
        };
        // Every request after the first list waits for the test
        const renderWaiting = async () => {
            answers = [];
            await render(datasetOf(request => (request.exclude === null
                ? Promise.resolve(answerOf(request))
                : new Promise((resolve, reject) => answers.push({ reject, resolve: more => resolve(answerOf(request, more)) })))));
            expect(disabled()).toBe(false);
        };

        it.each([
            ['stays disabled when no file is left', a => a.resolve({ totals: { files: 0, images: 0, size: 0 } }), true],
            ['is enabled when files are left', a => a.resolve(), false],
            ['is enabled when the request fails', a => a.reject(new Error('Server error')), false]
        ])('Start waits, then %s', async (name, act, expected) => {
            await renderWaiting();

            await box('images').setValue(false);
            expect(disabled()).toBe(true);

            await settle(act);
            expect(disabled()).toBe(expected);
        });

        it('waits for another output folder from its first letter, and shows what the folder leaves out', async () => {
            await renderWaiting();
            vi.useFakeTimers();

            await wrapper.find('#photogrammetry-output-folder').setValue('images/out');
            expect(disabled()).toBe(true);
            expect(box('images').element.indeterminate).toBe(false);

            await vi.advanceTimersByTimeAsync(300);
            await settle(a => a.resolve({ items: [item('images', 'folder', { state: 'partial' })] }));

            expect(disabled()).toBe(false);
            expect(box('images').element.indeterminate).toBe(true);
        });
    });

    it('ignores the answer of an earlier request that arrives late', async () => {
        const pending = [];
        const dataset = datasetOf(request => (request.exclude === null
            ? Promise.resolve(answerOf(request))
            : new Promise(resolve => pending.push(files => resolve(answerOf(request, { totals: { files, images: 0, size: 1 } }))))));
        await render(dataset);

        await box('images').setValue(false);
        await box('images').setValue(true);
        pending.at(-1)(7);
        await flushPromises();
        pending[0](999);
        await flushPromises();

        expect(wrapper.find('[data-test="source-totals"]').text()).toContain('7 files');
    });

    it('does not start until the list is read, and can try again', async () => {
        const dataset = datasetOf();
        dataset.previewPhotogrammetry.mockRejectedValueOnce(new Error('Server error'));
        await render(dataset);
        expect(wrapper.find('[data-test="source-error"]').text()).toContain('Server error');
        expect(start().attributes('disabled')).toBeDefined();

        await wrapper.find('[data-test="source-retry"]').trigger('click');
        await flushPromises();

        expect(start().attributes('disabled')).toBeUndefined();
    });
});

describe('a file as the value of an option', () => {
    const useAs = () => row('area.geojson').findComponent(Select);

    it('reads the file and sends its content as the option, listed with the customized ones', async () => {
        const dataset = datasetOf();
        await render(dataset);
        expect(useAs().props('options')).toEqual(['boundary']);

        useAs().vm.$emit('update:modelValue', 'boundary');
        await flushPromises();

        expect(wrapper.find('.pg-preset-tags').text()).toContain('boundary:');
        const params = await submitted(dataset);
        expect(params.options).toContainEqual({ name: 'boundary', value: '{"type":"FeatureCollection","features":[]}' });
    });

    it('says under the file why it cannot be used', async () => {
        const dataset = datasetOf();
        dataset.getFileContents.mockResolvedValue('not json');
        await render(dataset);

        useAs().vm.$emit('update:modelValue', 'boundary');
        await flushPromises();

        expect(row('area.geojson').find('[role="alert"]').text()).toBe('The file is not valid JSON.');
        expect(wrapper.find('.pg-preset-tags').exists()).toBe(false);
    });
});

describe('photogrammetry new dataset name', () => {
    // The slug rule of the Registry (SlugRules, libs/slug.js), not a local kebab-case check
    const build = newDatasetName => {
        const vm = {
            optionsError: '',
            newDatasetNameError: '',
            _focusField: vi.fn(),
            source: { paths: [''], exclude: [] },
            selectedPreset: { label: 'Custom (JSON array)' },
            customOptions: [],
            form: { preset: 'custom', optionsText: '', createNewDataset: true, newDatasetName, newDatasetVisibility: 0 }
        };
        return { params: PhotogrammetryDialog.methods._buildSubmitParams.call(vm), error: vm.newDatasetNameError, options: vm.optionsError, vm };
    };
    const RULE = "Dataset slug is invalid: it has 2 to 128 characters (lowercase letters, digits, '_' and '-'), starts with a letter or digit and has no '--'";

    // The error of the name is under the name input, which takes the focus; the options error is not used for it
    it('refuses what the Registry refuses, with its rule, under the name field', () => {
        for (const name of ['a', 'a--b', 'Survey 2026', '-survey']) {
            const { params, error, options, vm } = build(name);
            expect({ params, error, options }).toEqual({ params: null, error: RULE, options: '' });
            expect(vm._focusField).toHaveBeenCalledWith('photogrammetry-new-dataset-name');
        }
    });

    it('asks for a name under the name field, not with the options', () => {
        const { params, error, options, vm } = build('  ');
        expect({ params, error, options }).toEqual({ params: null, error: 'A new dataset name is required.', options: '' });
        expect(vm._focusField).toHaveBeenCalledWith('photogrammetry-new-dataset-name');
    });

    it('accepts what the Registry accepts: an underscore, a trailing dash, two characters', () => {
        for (const name of ['survey_2026', 'survey-', 'ab', 'survey-2026']) {
            expect(build(name).params).toMatchObject({ createNewDataset: true, newDatasetName: name });
            expect(build(name).error).toBe('');
        }
    });
});

// A path error is shown once, inline, with the focus on its field: no window with Close and OK
describe('photogrammetry path errors', () => {
    const submit = async form => {
        const vm = {
            optionsError: '', destPathError: '', newDatasetNameError: '',
            form: { preset: 'custom', optionsText: '', createNewDataset: false, destPath: 'out', ...form },
            validateDatasetPath: PhotogrammetryDialog.methods.validateDatasetPath,
            _buildSubmitParams: vi.fn(() => null),
            _focusField: vi.fn(),
            confirm: vi.fn()
        };
        await PhotogrammetryDialog.methods.submitPhotogrammetry.call(vm);
        return vm;
    };

    it('shows an output folder that is absolute only inline, with the focus on the field', async () => {
        const vm = await submit({ destPath: 'C:\\out' });
        expect(vm.destPathError).toBe('Output folder must not be an absolute path.');
        expect(vm.confirm).not.toHaveBeenCalled();
        expect(vm._focusField).toHaveBeenCalledExactlyOnceWith('photogrammetry-output-folder');
    });
});

// The profile names the run in the task lists (the label the server gives the task)
describe('photogrammetry profile', () => {
    const build = (preset, customOptions = []) => PhotogrammetryDialog.methods._buildSubmitParams.call({
        optionsError: '', destPathError: '', customOptions, source: { paths: [''], exclude: [] },
        selectedPreset: { label: 'Fast Orthophoto', options: [{ name: 'fast-orthophoto', value: true }] },
        form: { preset, optionsText: '', createNewDataset: false, destPath: 'out' }
    });

    it('sends the profile of the options', () => {
        expect(build('fast').profile).toBe('Fast Orthophoto');
    });

    it('says when the options of the profile were changed', () => {
        expect(build('fast', [{ name: 'dsm', value: true }]).profile).toBe('Fast Orthophoto, customized');
    });
});

// Check Node says what the node runs and what waits; the submit's own check adds no toast
describe('Check Node', () => {
    const status = { reachable: true, taskQueueCount: 1, maxParallelTasks: 1, engine: 'odx', engineVersion: '3.8.4' };
    function vmWith(info) {
        return {
            form: { nodeId: 'local' }, nodes: [], nodeStatus: null, checkingNode: false,
            dataset: { registry: { sys: { processingNodeStatus: vi.fn(() => Promise.resolve(info)) } } },
            notify: { success: vi.fn(), error: vi.fn(), warn: vi.fn(), info: vi.fn() }
        };
    }

    it('says "1 running, 0 waiting" for one task on a node that runs one', async () => {
        const vm = vmWith(status);

        await PhotogrammetryDialog.methods.checkNode.call(vm);

        expect(vm.notify.success).toHaveBeenCalledOnce();
        expect(vm.notify.success).toHaveBeenCalledWith('1 running, 0 waiting, max 1 parallel.', { summary: 'Node reachable' });
        expect(vm.nodeStatus).toEqual(status);
    });

    it('shows no toast for the check the submit makes first', async () => {
        const vm = vmWith(status);

        const result = await PhotogrammetryDialog.methods.checkNode.call(vm, { silent: true });

        expect(result).toEqual(status);
        expect(vm.notify.success).not.toHaveBeenCalled();
        expect(vm.notify.error).not.toHaveBeenCalled();
    });

    it('a submit shows one toast: Photogrammetry started, and closes with the task', async () => {
        const vm = {
            ...vmWith(status),
            submitting: false, photogrammetry: { tool: null }, $emit: vi.fn(),
            dataset: { submitTask: vi.fn(() => Promise.resolve({ taskId: 't1' })) }
        };
        const params = { paths: [''], exclude: [] };

        await PhotogrammetryDialog.methods._doSubmit.call(vm, params);

        expect(vm.notify.info).toHaveBeenCalledOnce();
        expect(vm.notify.info).toHaveBeenCalledWith('The task is now queued on the processing node.', { summary: 'Photogrammetry started' });
        expect(vm.notify.success).not.toHaveBeenCalled();
        expect(vm.$emit).toHaveBeenCalledWith('close', { taskId: 't1', params });
    });
});

// The photogrammetry window is sized for the list of the node's options only when it shows that list
describe('the options of the processing node', () => {
    const shown = (preset, options) => PhotogrammetryDialog.computed.optionsListShown.call({ form: { preset }, availableOdmOptions: options });

    it('shows the list for a profile when the node gave its options', () => {
        expect(shown('default', [{ name: 'dsm' }])).toBe(true);
    });

    it('shows no list for the Custom profile or a node that gave none', () => {
        expect(shown('custom', [{ name: 'dsm' }])).toBe(false);
        expect(shown('default', [])).toBe(false);
    });

    it('says so when the node did not answer, and forgets it when another node answers', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const options = vi.fn(() => Promise.reject(new Error('Internal server error')));
        const vm = { form: { nodeId: 'n1' }, availableOdmOptions: [{ name: 'old' }], optionsLoadFailed: false,
            dataset: { registry: { sys: { processingNodeOptions: options } } } };

        await PhotogrammetryDialog.methods.loadOdmOptions.call(vm);
        expect(vm.availableOdmOptions).toEqual([]);
        expect(vm.optionsLoadFailed).toBe(true);

        options.mockImplementation(() => Promise.resolve([{ name: 'dsm' }]));
        await PhotogrammetryDialog.methods.loadOdmOptions.call(vm);
        expect(vm.availableOdmOptions).toEqual([{ name: 'dsm' }]);
        expect(vm.optionsLoadFailed).toBe(false);
        warn.mockRestore();
    });
});
