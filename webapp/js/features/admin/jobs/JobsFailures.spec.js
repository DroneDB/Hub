/**
 * A failure group holds the newest ids only: a larger group says so, those ids are retried in batches, and an open group
 * reads its tasks by them, a page at a time.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';

const reg = vi.hoisted(() => ({ admin: {}, features: { value: () => [] } }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));
vi.mock('vue-router', async original => ({ ...await original(), useRouter: () => ({ push: vi.fn() }) }));

const { default: JobsFailures } = await import('./JobsFailures.vue');

let wrapper;
afterEach(() => wrapper?.unmount());

describe('JobsFailures', () => {
    it('reads the tasks of an open group by their ids, a page at a time', async () => {
        const taskIds = Array.from({ length: 12 }, (_, i) => `t${i}`);
        const group = { fingerprint: 'f', toolId: 'build', message: 'm', count: 12, trend: [1], organizations: [], organizationCount: 0, taskIds };
        reg.admin = {
            jobsFailures: vi.fn(() => Promise.resolve({ range: '24h', total: 12, groups: [group] })),
            adminTasks: vi.fn(({ ids }) => Promise.resolve({ items: ids.map(taskId => ({ taskId, state: 'Failed', toolId: 'build' })) }))
        };
        wrapper = mount(JobsFailures, { global: { plugins: [PrimeVue], stubs: { DialogHost: true } } });
        await flushPromises();
        expect(reg.admin.adminTasks).not.toHaveBeenCalled();

        await wrapper.find('[data-group-action="open"]').trigger('click');
        await flushPromises();
        expect(reg.admin.adminTasks).toHaveBeenLastCalledWith({ ids: taskIds.slice(0, 10), take: 10 });
        await wrapper.find('.failure-tasks .p-paginator-next').trigger('click');
        await flushPromises();
        expect(reg.admin.adminTasks).toHaveBeenLastCalledWith({ ids: ['t10', 't11'], take: 10 });
        expect(wrapper.findAll('.failure-tasks li')).toHaveLength(2);
    });

    it('retries the newest 500 of a larger group, and reads the report again', async () => {
        const group = {
            fingerprint: 'f', toolId: 'build', message: 'Cannot build #', count: 620, trend: [0, 2, 1], organizations: ['org'],
            organizationCount: 1, sampleTaskId: 't0', firstSeen: '2026-11-09T10:00:00Z', lastSeen: '2026-11-09T11:00:00Z',
            taskIds: Array.from({ length: 500 }, (_, i) => `t${i}`)
        };
        reg.admin = {
            jobsFailures: vi.fn(() => Promise.resolve({ range: '24h', total: 620, groups: [group] })),
            jobsActions: vi.fn((action, ids) => Promise.resolve({ results: ids.map(id => ({ id, result: 'done' })) }))
        };
        wrapper = mount(JobsFailures, { global: { plugins: [PrimeVue], stubs: { DialogHost: true } } });
        await flushPromises();
        const retry = wrapper.find('[data-group-action="retry"]');
        expect(retry.text()).toBe('Retry the newest 500');

        await retry.trigger('click');
        wrapper.vm.dialogs.stack.value[0].finish('confirm');
        await flushPromises();

        const sent = reg.admin.jobsActions.mock.calls.flatMap(([, ids]) => ids);
        expect(sent).toEqual(group.taskIds);
        expect(reg.admin.jobsFailures).toHaveBeenCalledTimes(2);
    });
});
