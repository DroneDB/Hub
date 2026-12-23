/**
 * Unit tests for the TaskHistory.vue pagination/filter semantics:
 * - filter changes reset back to the first page (via onFilterChange)
 * - background store refreshes (applyFilters(false)) keep the current page
 * - a shrinking list clamps onto the last valid page
 * (the row actions, cancel, retry and delete, are useTaskActions': useTaskActions.spec)
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import TaskHistory from './TaskHistory.vue';
import { permissionsOfLevel } from '@/libs/datasetPermissions';
import fs from 'node:fs';
import path from 'node:path';

// The tab refreshes the shared task store: the store is not under test
vi.mock('@/libs/tasks/taskMonitor', () => ({
    default: {
        forceRefresh: vi.fn(() => Promise.resolve()), on: vi.fn(), off: vi.fn(),
        getTasks: vi.fn(() => [{ taskId: 't1', toolId: 'build', state: 'Succeeded', actions: [] }])
    },
    datasetKey: vi.fn()
}));

// applyFilters reports the bulk-download state to the dataset session store
beforeEach(() => setActivePinia(createPinia()));

const { applyFilters, onFilterChange } = TaskHistory.methods;

// Minimal fake component instance — just the state the methods under test touch.
function fakeVm(tasks, { page = 0, selectedState = '', selectedTool = '' } = {}) {
    const vm = {
        tasks,
        filteredTasks: [],
        selectedState,
        selectedTool,
        currentPageFirst: page,
        pageSize: 20,
        // Present on the real component (useTaskFormatting); unused unless
        // a task has toolId 'bulk-download', which these fixtures avoid.
        isActive: () => false,
    };
    // Delegate so composed methods (e.g. onFilterChange) resolve this.applyFilters.
    vm.applyFilters = (resetPage = true) => applyFilters.call(vm, resetPage);
    return vm;
}

function fixedTask(i, over = {}) {
    return { taskId: `t${i}`, toolId: 'extract', state: i % 2 ? 'Succeeded' : 'Processing', ...over };
}

const manyTasks = Array.from({ length: 25 }, (_, i) => fixedTask(i + 1));

describe('applyFilters — page handling', () => {
    it('resets to the first page by default (filter change)', () => {
        const vm = fakeVm(manyTasks, { page: 40 });
        applyFilters.call(vm);
        expect(vm.filteredTasks).toHaveLength(25);
        expect(vm.currentPageFirst).toBe(0);
    });

    it('keeps a valid current page when called with resetPage = false', () => {
        const vm = fakeVm(manyTasks, { page: 20 }); // second page of 25 rows
        applyFilters.call(vm, false);
        expect(vm.filteredTasks).toHaveLength(25);
        expect(vm.currentPageFirst).toBe(20);
    });

    it('clamps onto the last valid page when the list shrinks below the current page', () => {
        // 25 tasks, page 40 is out of range (only pages 0 and 20 exist)
        let vm = fakeVm(Array.from({ length: 25 }, (_, i) => fixedTask(i + 1)), { page: 40 });
        vm.tasks = vm.tasks.slice(0, 24);
        applyFilters.call(vm, false);
        expect(vm.currentPageFirst).toBe(20);

        // shrink to a single page
        vm = fakeVm(manyTasks, { page: 40 });
        vm.tasks = vm.tasks.slice(0, 15);
        applyFilters.call(vm, false);
        expect(vm.currentPageFirst).toBe(0);
    });

    it('keeps page 0 when the list becomes empty', () => {
        const vm = fakeVm([], { page: 20 });
        applyFilters.call(vm, false);
        expect(vm.filteredTasks).toHaveLength(0);
        expect(vm.currentPageFirst).toBe(0);
    });
});

describe('applyFilters — filtering', () => {
    it('filters by state and tool together', () => {
        const vm = fakeVm(
            [
                fixedTask(1, { state: 'Succeeded', toolId: 'extract' }),
                fixedTask(2, { state: 'Succeeded', toolId: 'build' }),
                fixedTask(3, { state: 'Failed', toolId: 'extract' }),
            ],
            { selectedState: 'Succeeded', selectedTool: 'build' },
        );
        applyFilters.call(vm);
        expect(vm.filteredTasks).toHaveLength(1);
        expect(vm.filteredTasks[0].taskId).toBe('t2');
    });

    it('lists a task queued on a processing node under Enqueued, not Processing', () => {
        const tasks = [
            fixedTask(1, { state: 'Processing', waitingForNode: true }),
            fixedTask(2, { state: 'Processing' }),
            fixedTask(3, { state: 'Enqueued' })
        ];
        const enqueued = fakeVm(tasks, { selectedState: 'Enqueued' });
        applyFilters.call(enqueued);
        expect(enqueued.filteredTasks.map(t => t.taskId)).toEqual(['t1', 't3']);
        const processing = fakeVm(tasks, { selectedState: 'Processing' });
        applyFilters.call(processing);
        expect(processing.filteredTasks.map(t => t.taskId)).toEqual(['t2']);
    });

    it('returns everything when no filter is set', () => {
        const vm = fakeVm(manyTasks);
        applyFilters.call(vm);
        expect(vm.filteredTasks).toHaveLength(25);
    });
});

describe('onFilterChange', () => {
    it('always resets the page, even when PrimeVue passes a falsy value (All States = empty string)', () => {
        const vm = fakeVm(manyTasks, { page: 40 });
        onFilterChange.call(vm, '');
        expect(vm.currentPageFirst).toBe(0);
    });

    it('resets the page for a concrete value too', () => {
        const vm = fakeVm(manyTasks, { page: 40, selectedState: 'Processing' });
        onFilterChange.call(vm, 'Processing');
        expect(vm.currentPageFirst).toBe(0);
    });
});

// A reader who cannot write to the dataset is not offered Clear Concluded, which the server refuses
describe('Clear Concluded', () => {
    let wrapper;
    afterEach(() => wrapper?.unmount());

    async function clearButton(level) {
        const dataset = { org: 'org', ds: 'ds', getTaskTools: vi.fn(() => Promise.resolve([])), registry: { sys: { processingNodes: vi.fn(() => Promise.resolve([])) } } };
        wrapper = mount(TaskHistory, {
            props: { dataset, permissions: permissionsOfLevel(level) },
            global: { plugins: [PrimeVue], stubs: { TasksTable: true, TaskLogDialog: true, DialogHost: true, Window: true } }
        });
        await flushPromises();
        return wrapper.findAll('button').filter(b => b.text().includes('Clear Concluded'));
    }

    it('is hidden for a reader without write access', async () => {
        expect(await clearButton(0)).toHaveLength(0);
    });

    it.each([[1, 'Read/Write'], [2, 'Read/Write/Delete'], [3, 'Admin']])('is offered at level %i (%s)', async level => {
        expect(await clearButton(level)).toHaveLength(1);
    });

    it('follows the right to build, which is what starting and clearing tasks asks of the server', () => {
        expect(TaskHistory.computed.canRunTasks.call({ permissions: permissionsOfLevel(1) })).toBe(true);
        expect(TaskHistory.computed.canRunTasks.call({ permissions: permissionsOfLevel(0) })).toBe(false);
        expect(TaskHistory.computed.canRunTasks.call({ permissions: null })).toBe(false);
    });
});

// The list is read again every 2.5 s while a task runs: a user on page 2 stays there
describe('a background refresh of the task list', () => {
    let wrapper;
    afterEach(() => wrapper?.unmount());

    it('keeps the page the user is on, with the real table showing the list', async () => {
        const many = n => Array.from({ length: n }, (_, i) => ({ taskId: `t${i}`, toolId: 'extract', state: 'Succeeded', actions: [], createdAt: '2026-11-01T10:00:00Z' }));
        const { default: taskMonitor } = await import('@/libs/tasks/taskMonitor');
        taskMonitor.getTasks.mockReturnValue(many(45));
        taskMonitor.on.mockClear();
        const dataset = { org: 'org', ds: 'ds', getTaskTools: vi.fn(() => Promise.resolve([])), registry: { sys: { processingNodes: vi.fn(() => Promise.resolve([])) } } };
        wrapper = mount(TaskHistory, {
            props: { dataset, permissions: permissionsOfLevel(0) },
            global: { plugins: [PrimeVue], stubs: { TaskLogDialog: true, DialogHost: true, Window: true } }
        });
        await flushPromises();
        wrapper.vm.currentPageFirst = 20;
        await flushPromises();

        // A poll brings a new array: one task more
        taskMonitor.getTasks.mockReturnValue(many(46));
        const [, onTasksUpdated] = taskMonitor.on.mock.calls.find(([event]) => event === 'tasksUpdated');
        onTasksUpdated({ dataset });
        await flushPromises();

        expect(wrapper.vm.filteredTasks).toHaveLength(46);
        expect(wrapper.vm.currentPageFirst).toBe(20);
    });
});

// A filter that matches nothing leaves an empty list: the user gets Clear filters, which shows every task again
describe('a filter that matches no task', () => {
    let wrapper;
    afterEach(() => wrapper?.unmount());

    async function mountWith(tasks) {
        const { default: taskMonitor } = await import('@/libs/tasks/taskMonitor');
        taskMonitor.getTasks.mockReturnValue(tasks);
        const dataset = { org: 'org', ds: 'ds', getTaskTools: vi.fn(() => Promise.resolve([])), registry: { sys: { processingNodes: vi.fn(() => Promise.resolve([])) } } };
        wrapper = mount(TaskHistory, {
            props: { dataset, permissions: permissionsOfLevel(0) },
            global: { plugins: [PrimeVue], stubs: { TaskLogDialog: true, DialogHost: true, Window: true } }
        });
        await flushPromises();
    }

    const four = ['a', 'b', 'c', 'd'].map(id => ({ taskId: id, toolId: 'extract', state: 'Succeeded', actions: [], createdAt: '2026-11-01T10:00:00Z' }));
    const clearButton = () => wrapper.findAll('button').find(b => b.text() === 'Clear filters');

    it('offers Clear filters, and the click shows the four tasks again', async () => {
        await mountWith(four);
        expect(clearButton()).toBeUndefined();

        wrapper.vm.selectedState = 'Processing';
        wrapper.vm.onFilterChange();
        await flushPromises();
        expect(wrapper.findAll('tbody tr')).toHaveLength(0);
        expect(clearButton()).toBeDefined();

        await clearButton().trigger('click');
        await flushPromises();
        expect(wrapper.vm.selectedState).toBe('');
        expect(wrapper.vm.selectedTool).toBe('');
        expect(wrapper.findAll('tbody tr')).toHaveLength(4);
    });

    // The filter bar of the admin Tasks page: an x on each filter, and Clear filters beside them while one is set
    it('has the x on both filters and Clear filters in the bar, which a filter that matches tasks shows too', async () => {
        await mountWith([...four, { taskId: 'e', toolId: 'build', state: 'Failed', actions: [], createdAt: '2026-11-01T10:00:00Z' }]);
        const Select = (await import('primevue/select')).default;
        const selects = wrapper.find('.filters').findAllComponents(Select);
        expect(selects.map(c => c.attributes('aria-label') ?? c.props('ariaLabel'))).toEqual(['Filter by state', 'Filter by tool']);
        expect(selects.map(c => c.props('showClear'))).toEqual([true, true]);
        expect(wrapper.find('.filters .clear-filters').exists()).toBe(false);

        selects[0].vm.$emit('update:modelValue', 'Failed');
        selects[0].vm.$emit('change', { value: 'Failed' });
        await flushPromises();
        expect(wrapper.findAll('tbody tr')).toHaveLength(1);
        expect(wrapper.findAll('.filters .p-select-clear-icon')).toHaveLength(1);
        const clear = wrapper.find('.filters .clear-filters');
        expect(clear.text()).toBe('Clear filters');

        await clear.trigger('click');
        await flushPromises();
        expect(wrapper.vm.selectedState).toBe('');
        expect(wrapper.findAll('tbody tr')).toHaveLength(5);
        expect(wrapper.find('.filters .clear-filters').exists()).toBe(false);
    });

    it('clears one filter with its x', async () => {
        await mountWith([...four, { taskId: 'e', toolId: 'build', state: 'Failed', actions: [], createdAt: '2026-11-01T10:00:00Z' }]);
        wrapper.vm.selectedTool = 'build';
        wrapper.vm.onFilterChange();
        await flushPromises();
        expect(wrapper.findAll('tbody tr')).toHaveLength(1);
        await wrapper.find('.filters .p-select-clear-icon').trigger('click');
        await flushPromises();
        expect(wrapper.vm.selectedTool).toBe('');
        expect(wrapper.findAll('tbody tr')).toHaveLength(5);
    });

    it('clears the tool filter too, and returns to the first page', async () => {
        await mountWith(four);
        wrapper.vm.selectedTool = 'build';
        wrapper.vm.onFilterChange();
        await flushPromises();
        expect(clearButton()).toBeDefined();

        wrapper.vm.clearFilters();
        await flushPromises();
        expect(wrapper.vm.selectedTool).toBe('');
        expect(wrapper.vm.currentPageFirst).toBe(0);
        expect(wrapper.vm.filteredTasks).toHaveLength(4);
    });

    it('does not offer it for a dataset that has no task at all', async () => {
        await mountWith([]);
        expect(clearButton()).toBeUndefined();
    });
});

// A row action (Retry, Cancel, Delete) on page 2 and the tab shown again leave the user on page 2
describe('the page after a row action and a tab switch', () => {
    let wrapper;
    afterEach(() => wrapper?.unmount());

    it('stays on the page of the row that was retried, and on the page left when the tab comes back', async () => {
        const many = n => Array.from({ length: n }, (_, i) => ({ taskId: `t${i}`, toolId: 'extract', state: 'Failed', actions: [], createdAt: '2026-11-01T10:00:00Z' }));
        const { default: taskMonitor } = await import('@/libs/tasks/taskMonitor');
        taskMonitor.getTasks.mockReturnValue(many(45));
        const dataset = {
            org: 'org', ds: 'ds', getTaskTools: vi.fn(() => Promise.resolve([])), retryTask: vi.fn(() => Promise.resolve()),
            registry: { sys: { processingNodes: vi.fn(() => Promise.resolve([])) } }
        };
        wrapper = mount(TaskHistory, {
            props: { dataset, permissions: permissionsOfLevel(1) },
            global: { plugins: [PrimeVue], stubs: { TaskLogDialog: true, DialogHost: true, Window: true } }
        });
        await flushPromises();
        wrapper.vm.onPageChange({ first: 20, rows: 20 });
        await flushPromises();

        await wrapper.vm.taskActions.retry(wrapper.vm.filteredTasks[25]);
        await flushPromises();
        expect(dataset.retryTask).toHaveBeenCalledWith('t25');
        expect(wrapper.vm.currentPageFirst).toBe(20);

        await wrapper.vm.onTabActivated();
        await flushPromises();
        expect(wrapper.vm.currentPageFirst).toBe(20);

        // A list that got shorter meanwhile: the last page that exists
        taskMonitor.getTasks.mockReturnValue(many(15));
        await wrapper.vm.onTabActivated();
        expect(wrapper.vm.currentPageFirst).toBe(0);
    });

    it('goes back to the first page when a filter changes', async () => {
        const { default: taskMonitor } = await import('@/libs/tasks/taskMonitor');
        taskMonitor.getTasks.mockReturnValue(Array.from({ length: 45 }, (_, i) => ({ taskId: `t${i}`, toolId: 'extract', state: 'Failed', actions: [] })));
        const dataset = { org: 'org', ds: 'ds', getTaskTools: vi.fn(() => Promise.resolve([])), registry: { sys: { processingNodes: vi.fn(() => Promise.resolve([])) } } };
        wrapper = mount(TaskHistory, {
            props: { dataset, permissions: permissionsOfLevel(0) },
            global: { plugins: [PrimeVue], stubs: { TaskLogDialog: true, DialogHost: true, Window: true } }
        });
        await flushPromises();
        wrapper.vm.onPageChange({ first: 20, rows: 20 });
        wrapper.vm.onFilterChange();
        expect(wrapper.vm.currentPageFirst).toBe(0);
    });
});

describe('showClearDialog', () => {
    const { showClearDialog } = TaskHistory.methods;

    it('asks with the shared delete wording, Delete / Cancel, and clears nothing on Cancel', async () => {
        const vm = { concludedCount: 3, confirm: vi.fn(() => Promise.resolve(false)), dataset: { clearTasks: vi.fn() } };
        await showClearDialog.call(vm);
        const question = vm.confirm.mock.calls[0][0];
        expect(question).toMatchObject({ title: 'Delete concluded tasks', confirmText: 'Delete', cancelText: 'Cancel', danger: true });
        expect(question.message).toContain('This deletes 3 concluded tasks.');
        expect(question.message).toContain('their logs');
        expect(vm.dataset.clearTasks).not.toHaveBeenCalled();
    });
});

// The builds of a photogrammetry run are folded under it
describe('applyFilters - the builds of a task', () => {
    const pg = { taskId: 'pg', toolId: 'photogrammetry', state: 'Succeeded' };
    const builds = Array.from({ length: 9 }, (_, i) => ({ taskId: `b${i}`, toolId: 'build', state: 'Succeeded', parentJobId: 'pg' }));

    it('lists the run with the count of its 9 builds, not 10 rows', () => {
        const vm = fakeVm([pg, ...builds]);

        applyFilters.call(vm);

        expect(vm.filteredTasks.map(t => t.taskId)).toEqual(['pg']);
        expect(vm.filteredTasks[0].childBuilds).toEqual({ total: 9, active: 0 });
    });

    it('lists the builds themselves when the tool filter is Build', () => {
        const vm = fakeVm([pg, ...builds], { selectedTool: 'build' });

        applyFilters.call(vm);

        expect(vm.filteredTasks).toHaveLength(9);
    });
});

describe('layout', () => {
    it('the task table has no padding around it', () => {
        const style = fs.readFileSync(path.join(__dirname, 'TaskHistory.vue'), 'utf8').split(/<style[^>]*>/)[1];
        const content = style.slice(style.indexOf('.content {')).split('}')[0];
        expect(content).toContain('overflow: auto;');
        expect(content).not.toContain('padding');
    });
});
