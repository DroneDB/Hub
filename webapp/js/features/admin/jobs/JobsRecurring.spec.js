/** The Recurring tab: what it says of each last run and status, and Run now, which asks first. */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { JOBS_CONSOLE } from '@/libs/jobs/context';
import { jobsSnapshot } from '@/libs/jobs/snapshot.fixtures';
import { setToastService } from '@/libs/notify';

const reg = vi.hoisted(() => ({ admin: {} }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));
const dialog = vi.hoisted(() => ({ answer: false, asked: null }));
vi.mock('@/composables/useConfirm', () => ({
    useConfirm: () => options => {
        dialog.asked = options;
        return Promise.resolve(dialog.answer);
    }
}));

const { default: JobsRecurring } = await import('./JobsRecurring.vue');

const job = (id, over = {}) =>
    ({ id, name: id, description: '', cron: '0 3 * * *', status: 'enabled', outcome: 'done', lastJobId: `run-${id}`, ...over });

let wrapper;
const openJob = vi.fn();

async function render(jobs, snapshot = jobsSnapshot()) {
    reg.admin.jobsRecurring = vi.fn(() => Promise.resolve(jobs));
    wrapper = mount(JobsRecurring, {
        props: { snapshot },
        global: { plugins: [PrimeVue], provide: { [JOBS_CONSOLE]: { openJob } } }
    });
    await flushPromises();
}
const row = id => wrapper.find(`[data-recurring="${id}"]`);

beforeEach(() => {
    dialog.answer = false;
    dialog.asked = null;
    setToastService({ add: () => { } });
    reg.admin.triggerRecurringJob = vi.fn(() => Promise.resolve({ jobId: '1' }));
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    openJob.mockClear();
    setToastService(null);
});

describe('JobsRecurring', () => {
    it.each([
        [{ outcome: 'never', lastJobId: null }, 'Never run', false, true],
        [{ outcome: 'queued' }, 'Queued', true, true],
        [{ outcome: 'running' }, 'Running', true, true],
        [{ outcome: 'done' }, 'Done', true, true],
        [{ outcome: 'failed', error: 'DdbException: malformed' }, 'DdbException: malformed', true, true],
        [{ outcome: 'retry-scheduled' }, 'Retry scheduled', true, true],
        [{ outcome: 'skipped' }, 'Skipped or deleted', true, true],
        // Hangfire has removed the run: there is no drawer to open
        [{ outcome: 'expired' }, 'Details expired', false, true],
        [{ status: 'disabled', outcome: 'never', lastJobId: null }, 'Disabled', false, false],
        [{ status: 'not-scheduled', scheduleError: 'Invalid cron' }, 'Invalid cron', true, true],
        [{ nextRun: new Date().toISOString() }, 'due now', true, true]
    ])('shows %o as "%s"', async (over, text, opensLastRun, canRun) => {
        await render([job('j', over)]);
        expect(row('j').text()).toContain(text);
        expect(row('j').find('.last-run').exists()).toBe(opensLastRun);
        expect(row('j').find('.run-now').exists()).toBe(canRun);
    });

    it('says which job is running now, from the snapshot, and opens it', async () => {
        await render([job('a'), job('b')], jobsSnapshot({ running: [{ jobId: '7', kind: 'system', recurringJobId: 'b' }] }));
        expect(row('a').find('.running-now').exists()).toBe(false);
        await row('b').find('.running-now').trigger('click');
        expect(openJob).toHaveBeenCalledWith('7');
    });

    it('starts a job only after the question is answered yes', async () => {
        await render([job('a')]);
        await row('a').find('.run-now').trigger('click');
        await flushPromises();
        expect(dialog.asked.message).toContain('a');
        expect(reg.admin.triggerRecurringJob).not.toHaveBeenCalled();

        dialog.answer = true;
        await row('a').find('.run-now').trigger('click');
        await flushPromises();
        expect(reg.admin.triggerRecurringJob).toHaveBeenCalledWith('a');
        // The list is read again, to show the new run
        expect(reg.admin.jobsRecurring).toHaveBeenCalledTimes(2);
    });
});
