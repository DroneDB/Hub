/**
 * The Tasks tab of the Jobs console runs the row actions of the dataset Tasks tab (useTaskActions) on the task's own
 * dataset: a cancel, a retry and the log go through the per-dataset endpoints of the row's organization and dataset, a
 * delete through the admin endpoint, and the list is read again after each. The behaviour of the actions themselves
 * is in useTaskActions.spec. The list is read again at its own rate, and its running rows follow the live snapshot.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { ApiError } from '@/libs/ddb/apiError';

const reg = vi.hoisted(() => ({ Organization: null, admin: {}, orgs: { getOrganizations: () => Promise.resolve([]) }, features: { value: () => [] } }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));

const { default: JobsTasks } = await import('./JobsTasks.vue');
const { default: TasksTable } = await import('@/features/tasks/TasksTable.vue');

const TASK = {
    taskId: 't1', orgSlug: 'org', dsSlug: 'ds', toolId: 'merge', version: '1', state: 'Failed',
    createdAt: '2026-11-09T10:00:00Z', targetLabel: '→ out.tif', actions: ['viewLog', 'retry', 'delete']
};

let wrapper;
afterEach(() => wrapper?.unmount());

async function mountPage(props = {}, items = [TASK]) {
    const dataset = { retryTask: vi.fn(() => Promise.resolve()), getTask: vi.fn(() => Promise.resolve({ logTail: [] })) };
    reg.Organization = vi.fn(() => ({ Dataset: vi.fn(() => dataset) }));
    reg.admin = {
        usersDetailed: vi.fn(() => Promise.resolve([])),
        jobsServers: vi.fn(() => Promise.resolve({ nodes: [] })),
        adminTasks: vi.fn(() => Promise.resolve({ items: items.map(task => ({ ...task })), total: items.length })),
        adminDeleteTask: vi.fn(() => Promise.resolve(true))
    };
    wrapper = mount(JobsTasks, {
        props,
        global: {
            plugins: [PrimeVue],
            stubs: { TasksTable: true, TaskLogDialog: true, DialogHost: true },
            mocks: { $router: { push: vi.fn(() => Promise.resolve()) }, $notify: { success: vi.fn(), info: vi.fn(), error: vi.fn() } }
        }
    });
    await flushPromises();
    return { dataset };
}

describe('JobsTasks row actions', () => {
    it('retries on the row\'s dataset and reads the list again', async () => {
        const { dataset } = await mountPage();
        const calls = reg.admin.adminTasks.mock.calls.length;

        expect(await wrapper.vm.taskActions.retry(wrapper.vm.items[0])).toBe(true);

        expect(reg.Organization).toHaveBeenCalledWith('org');
        expect(dataset.retryTask).toHaveBeenCalledWith('t1');
        expect(reg.admin.adminTasks.mock.calls.length).toBeGreaterThan(calls);
    });

    it('titles the log with the tool, the target and the dataset', async () => {
        await mountPage();
        expect(wrapper.vm.taskActions.logTitle(TASK)).toMatch(/^merge · → out\.tif · org\/ds · /);
    });
});

// The server refuses the admin rights the client believed in
describe('JobsTasks refused (403)', () => {
    it('goes home with the notice of the guard, not silently', async () => {
        const { deniedLocation } = await import('@/libs/authRoutes');
        reg.admin.adminTasks = vi.fn(() => Promise.reject(new ApiError('Forbidden', 403)));
        const vm = { $router: { push: vi.fn(() => Promise.resolve()) }, loading: false, items: [], total: 0, filters: {}, own: {} };
        const error = vi.spyOn(console, 'error').mockImplementation(() => { });
        await JobsTasks.methods.loadTasks.call(vm, () => true);
        error.mockRestore();
        expect(vm.$router.push).toHaveBeenCalledWith(deniedLocation('AdminJobs'));
        expect(vm.$router.push).toHaveBeenCalledWith({ name: 'Organizations', query: { notice: 'denied:AdminJobs' } });
    });
});

// The cancel question of the page is the one of every task cancel (useTaskActions, libs/tasks/cancelConfirmation)
describe('JobsTasks cancel question', () => {
    // The question the page opens for a cancel of `task`, answered "Don't Cancel"
    async function questionFor(task) {
        await mountPage();
        const asked = wrapper.vm.taskActions.cancel(task);
        await flushPromises();
        const [dialog] = wrapper.vm.dialogs.stack.value;
        dialog.finish('cancel');
        expect(await asked).toBeNull();
        return dialog.props;
    }

    it('tells an import that its files and the dataset it created are deleted', async () => {
        const props = await questionFor({ ...TASK, state: 'Processing', toolId: 'import-dataset', targetLabel: null });
        expect(props).toMatchObject({ title: 'Cancel Task', confirmText: 'Cancel Task', cancelText: "Don't Cancel", confirmButtonClass: 'danger' });
        expect(props.warningMessage).toBe('The files imported so far are deleted, and so is the dataset that this import created.');
    });

    it('asks the plain question for another task, naming its target', async () => {
        const props = await questionFor({ ...TASK, state: 'Processing', toolId: 'build', targetLabel: null, path: 'a.tif' });
        expect(props.warningMessage).toBeUndefined();
        expect(props.message).toContain('<strong>build</strong> (path: a.tif) will be stopped.');
    });
});

describe('JobsTasks live rows', () => {
    const RUNNING = { ...TASK, state: 'Processing', progressPercent: 10, actions: ['viewLog', 'cancel'] };
    let hidden;
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        hidden = false;
        vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    });
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });
    const reads = () => reg.admin.adminTasks.mock.calls.length;
    const pass = async ms => {
        await vi.advanceTimersByTimeAsync(ms);
        await flushPromises();
    };

    it.each([['Processing', 2500], ['Failed', 15000]])('reads a page with a %s task again after %i ms', async (state, rate) => {
        await mountPage({}, [{ ...TASK, state }]);
        const first = reads();
        await pass(rate - 100);
        expect(reads()).toBe(first);
        await pass(100);
        expect(reads()).toBe(first + 1);
    });

    it('does not read during a pause or while the browser tab is hidden, and reads at a Refresh', async () => {
        await mountPage({}, [RUNNING]);
        const first = reads();
        await wrapper.setProps({ paused: true });
        await pass(60000);
        expect(reads()).toBe(first);

        await wrapper.setProps({ refreshSignal: 1 });
        await pass(60000);
        expect(reads()).toBe(first + 1);

        hidden = true;
        document.dispatchEvent(new Event('visibilitychange'));
        await wrapper.setProps({ paused: false });
        await pass(60000);
        expect(reads()).toBe(first + 1);

        hidden = false;
        document.dispatchEvent(new Event('visibilitychange'));
        await pass(0);
        expect(reads()).toBe(first + 2);
    });

    it('starts no further read while one is still in progress', async () => {
        await mountPage({}, [RUNNING]);
        let answer;
        reg.admin.adminTasks.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
        await pass(2500);
        const asked = reads();
        await pass(60000);
        expect(reads()).toBe(asked);

        answer({ items: [{ ...RUNNING }], total: 1 });
        await pass(2500);
        expect(reads()).toBe(asked + 1);
    });

    it('updates the progress and the phase of a running row from the snapshot', async () => {
        await mountPage({}, [RUNNING]);
        await wrapper.setProps({ snapshot: { running: [{ jobId: 't1', progressPercent: 62, phaseMessage: 'Building overviews' }] } });
        expect(wrapper.vm.items[0]).toMatchObject({ progressPercent: 62, phaseMessage: 'Building overviews' });
    });
});

describe('JobsTasks bulk actions', () => {
    const ROWS = Array.from({ length: 45 }, (_, i) => ({ ...TASK, taskId: `t${i}` }));
    /** One id of each batch is refused */
    const answer = (action, ids) => ({
        results: ids.map((id, i) => (i === 0 ? { id, result: 'refused', reason: `no ${id}` } : { id, result: 'done' }))
    });

    async function selectAll(jobsActions) {
        await mountPage({}, ROWS);
        reg.admin.jobsActions = jobsActions;
        wrapper.findComponent(TasksTable).vm.$emit('update:selection', wrapper.vm.items);
        await flushPromises();
    }
    async function retryConfirmed() {
        await wrapper.find('[data-bulk="retry"]').trigger('click');
        const [dialog] = wrapper.vm.dialogs.stack.value;
        expect(dialog.props).toMatchObject({ title: 'Retry 45 tasks', confirmText: 'Retry 45 tasks' });
        expect(dialog.props.message).toContain('refuses user tasks above the limits');
        dialog.finish('confirm');
        await flushPromises();
    }

    it('sends 45 selected rows in 3 batches and lists the refused tasks of all of them', async () => {
        const jobsActions = vi.fn((action, ids) => Promise.resolve(answer(action, ids)));
        await selectAll(jobsActions);
        const reads = reg.admin.adminTasks.mock.calls.length;

        await retryConfirmed();

        expect(jobsActions.mock.calls.map(([action, ids]) => [action, ids.length])).toEqual([['retry', 20], ['retry', 20], ['retry', 5]]);
        expect(wrapper.find('.bulk-result').text()).toContain('42 of 45 tasks retried');
        expect(wrapper.findAll('.bulk-refused li').map(li => li.text().split(': ').at(-1))).toEqual(['no t0', 'no t20', 'no t40']);
        // The refused rows stay selected, and the list is read again
        expect(wrapper.find('.bulk-count').text()).toBe('3 selected');
        expect(reg.admin.adminTasks.mock.calls.length).toBeGreaterThan(reads);
    });

    it('sends the next batches after a request that failed, and lists its tasks as not done', async () => {
        const jobsActions = vi.fn((action, ids) => (ids[0] === 't20'
            ? Promise.reject(new ApiError('Bad gateway', 502))
            : Promise.resolve(answer(action, ids))));
        await selectAll(jobsActions);

        await retryConfirmed();

        expect(jobsActions).toHaveBeenCalledTimes(3);
        expect(wrapper.find('.bulk-result').text()).toContain('23 of 45 tasks retried');
        expect(wrapper.findAll('.bulk-refused li').filter(li => li.text().includes('Bad gateway'))).toHaveLength(20);
    });

    it('keeps the selection when the page is read again', async () => {
        await selectAll(vi.fn());
        await wrapper.setProps({ refreshSignal: 1 });
        await flushPromises();
        expect(wrapper.find('.bulk-count').text()).toBe('45 selected');
    });

    it('sends no further batch once the page is left', async () => {
        let release;
        const jobsActions = vi.fn((action, ids) => new Promise(resolve => { release = () => resolve(answer(action, ids)); }));
        await selectAll(jobsActions);
        await retryConfirmed();

        wrapper.unmount();
        release();
        await flushPromises();
        expect(jobsActions).toHaveBeenCalledTimes(1);
    });
});
