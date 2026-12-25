/**
 * The system jobs list: it grows from the position the server gives, without repeating a job, and from then on changes
 * only with Refresh; a read that holds no system job offers to go on.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';

const reg = vi.hoisted(() => ({ admin: {}, features: { value: () => [] } }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));
vi.mock('vue-router', async original => ({ ...await original(), useRouter: () => ({ push: vi.fn() }) }));

const { default: SystemJobsList } = await import('./SystemJobsList.vue');

const job = id => ({ jobId: id, state: 'Failed', type: 'email', name: `Send ${id}`, actions: ['requeue', 'delete'] });
const page = (ids, next) => ({ items: ids.map(job), next, scanned: 500, retention: {} });

let wrapper;
beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => {
    wrapper?.unmount();
    vi.useRealTimers();
    window.history.replaceState(null, '', '/');
});

async function render(jobsSystem) {
    reg.admin = { jobsSystem };
    wrapper = mount(SystemJobsList, { global: { plugins: [PrimeVue], stubs: { DialogHost: true } } });
    await flushPromises();
}
const names = () => wrapper.findAll('tbody .row-open').map(b => b.text());
const loadMore = async () => {
    await wrapper.find('[data-testid="load-more"]').trigger('click');
    await flushPromises();
};

describe('SystemJobsList', () => {
    it('continues from the position given, once per job, and then reads again only at a Refresh', async () => {
        window.history.replaceState(null, '', '/admin/jobs/tasks?kind=system&type=email');
        const jobsSystem = vi.fn(({ from }) => Promise.resolve(from ? page(['2', '3'], null) : page(['1', '2'], 500)));
        await render(jobsSystem);
        expect(jobsSystem).toHaveBeenLastCalledWith({ state: 'Failed', type: 'email', queue: undefined, from: undefined });

        await loadMore();
        expect(jobsSystem).toHaveBeenLastCalledWith(expect.objectContaining({ from: 500 }));
        expect(names()).toEqual(['Send 1', 'Send 2', 'Send 3']);

        await vi.advanceTimersByTimeAsync(60000);
        expect(jobsSystem).toHaveBeenCalledTimes(2);
        await wrapper.setProps({ refreshSignal: 1 });
        await flushPromises();
        expect(names()).toEqual(['Send 1', 'Send 2']);
    });

    it('requeues and deletes only the jobs that offer it, one row or the selection, after the question', async () => {
        const jobsSystem = vi.fn(() => Promise.resolve({
            ...page([], null), items: [job('1'), { ...job('2'), actions: ['delete'] }, { ...job('3'), actions: [] }]
        }));
        await render(jobsSystem);
        reg.admin.jobsActions = vi.fn((action, ids) => Promise.resolve({ results: ids.map(id => ({ id, result: 'done' })) }));
        const answer = async () => {
            wrapper.vm.dialogs.stack.value[0].finish('confirm');
            await flushPromises();
        };
        const rows = () => wrapper.findAll('tbody tr');
        expect(rows().map(row => row.findAll('[data-row-action]').map(b => b.attributes('data-row-action'))))
            .toEqual([['requeue', 'delete'], ['delete'], []]);

        await rows()[0].find('[data-row-action="requeue"]').trigger('click');
        expect(reg.admin.jobsActions).not.toHaveBeenCalled();
        await answer();
        expect(reg.admin.jobsActions).toHaveBeenLastCalledWith('requeue', ['1']);

        // The job left the state: the next page of the server no longer has it
        jobsSystem.mockImplementation(() => Promise.resolve({
            ...page([], null), items: [{ ...job('2'), actions: ['delete'] }, job('4')]
        }));
        await wrapper.setProps({ refreshSignal: 1 });
        await flushPromises();
        for (const box of wrapper.findAll('tbody input[type="checkbox"]')) await box.trigger('change');
        await wrapper.find('[data-bulk="requeue"]').trigger('click');
        await answer();
        expect(reg.admin.jobsActions).toHaveBeenLastCalledWith('requeue', ['4']);
        expect(wrapper.find('.bulk-result').text()).toContain('1 of 1 system job requeued');
    });

    it('says that a read found no system job and offers to continue', async () => {
        const jobsSystem = vi.fn(({ from }) => Promise.resolve(from ? page(['9'], null) : page([], 500)));
        await render(jobsSystem);
        expect(wrapper.find('.empty-scan').text()).toContain('No system job in the 500 jobs');
        expect(wrapper.find('[data-testid="load-more"]').text()).toBe('Continue');

        await loadMore();
        expect(names()).toEqual(['Send 9']);
        expect(wrapper.find('[data-testid="load-more"]').exists()).toBe(false);
    });
});
