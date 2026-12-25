/**
 * The tabs of the Jobs console: what their numbers and rows link to, the drawer they open, and what they show without
 * the data of a MySQL storage or of a live host.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory } from 'vue-router';
import PrimeVue from 'primevue/config';
import { JOBS_CONSOLE } from '@/libs/jobs/context';
import { jobsSnapshot, emptyJobsAnswers } from '@/libs/jobs/snapshot.fixtures';

const reg = vi.hoisted(() => ({ admin: {}, features: { value: () => [] } }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));
vi.mock('chart.js', () => import('@/libs/jobs/chart.fixtures'));

const { default: JobsOverview } = await import('./JobsOverview.vue');
const { default: JobsQueues } = await import('./JobsQueues.vue');
const { default: JobsServers } = await import('./JobsServers.vue');
const { default: JobsStorage } = await import('./JobsStorage.vue');

let wrapper;
const openJob = vi.fn();

async function render(component, snapshot) {
    const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/admin/jobs/:tab?', name: 'AdminJobs', component: { render: () => null } }]
    });
    await router.push('/admin/jobs');
    wrapper = mount(component, {
        props: { snapshot },
        global: { plugins: [router, PrimeVue], provide: { [JOBS_CONSOLE]: { openJob } } }
    });
    await flushPromises();
}
const answers = over => {
    for (const [call, answer] of Object.entries({ ...emptyJobsAnswers(), ...over })) {
        reg.admin[call] = vi.fn(() => Promise.resolve(answer));
    }
};
const hrefs = selector => wrapper.findAll(selector).map(a => a.attributes('href'));

beforeEach(() => answers({}));
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    openJob.mockClear();
});

describe('the Overview', () => {
    it('links each tile to the list behind its number', async () => {
        await render(JobsOverview, jobsSnapshot());
        expect(Object.fromEntries(wrapper.findAll('[data-tile]').map(tile => [tile.attributes('data-tile'), tile.attributes('href')])))
            .toEqual({
                running: '/admin/jobs/servers',
                waiting: '/admin/jobs/queues',
                oldest: '/admin/jobs/queues',
                done: '/admin/jobs/tasks?state=Succeeded&finished=1h',
                failed: '/admin/jobs/tasks?state=Failed&finished=1h',
                build: '/admin/jobs/tasks?toolId=build'
            });
    });

    it.each([[5, '5 in'], [0, '2 in']])('says no fewer failures in the day (%i read) than in the hour', async (failedTasks, text) => {
        answers({ jobsTopMetrics: { ...emptyJobsAnswers().jobsTopMetrics, failedTasks } });
        const snapshot = jobsSnapshot();
        await render(JobsOverview, { ...snapshot, counts: { ...snapshot.counts, failedLastHour: 2 } });
        expect(wrapper.find('[data-tile="failed"] .kpi-detail').text()).toContain(text);
    });

    it('opens the drawer of a running job, and of the one a problem is about', async () => {
        await render(JobsOverview, jobsSnapshot({
            running: [{ jobId: 'a1', kind: 'task', name: 'Build', toolId: 'build', longRunning: true }], runningTotal: 1,
            problems: [{ rule: 'long-run', level: 'warning', subject: 'a1', jobId: 'a1', value: 7200, limit: 3600 }]
        }));
        await wrapper.find('[data-job="a1"]').trigger('click');
        await wrapper.find('.health-strip button').trigger('click');
        expect(openJob.mock.calls).toEqual([['a1'], ['a1']]);
    });
});

describe('the Queues tab', () => {
    it('links each queue, waiting line and waiting user to their jobs', async () => {
        answers({ jobsQueues: { queues: [], slots: [{ scope: 'user', id: 'u1', name: 'carla', used: 3, limit: 3, waiting: 2 }] } });
        await render(JobsQueues, jobsSnapshot());

        expect(hrefs('.queues tbody a')).toEqual([
            '/admin/jobs/tasks?queue=builds',
            '/admin/jobs/tasks?queue=rebuilds',
            '/admin/jobs/tasks?queue=tasks',
            '/admin/jobs/tasks?kind=system&state=Enqueued&queue=default'
        ]);
        expect(hrefs('.waiting-lines tbody a')).toEqual([
            '/admin/jobs/tasks?state=Waiting',
            '/admin/jobs/tasks?waiting=node',
            '/admin/jobs/tasks?state=Scheduled',
            '/admin/jobs/tasks?state=Indexing'
        ]);
        expect(hrefs('.slots tbody a')).toEqual(['/admin/jobs/tasks?state=Waiting&userId=u1']);
    });
});

describe('the Servers tab', () => {
    const beat = level => ({ rule: 'server-heartbeat', level, subject: 's2', value: 90 });
    it.each([
        ['alive', false, [], 'Alive', 'p-tag-success'],
        ['late', false, [beat('warning')], 'Heartbeat late', 'p-tag-warn'],
        ['silent', false, [beat('failure')], 'No heartbeat', 'p-tag-danger'],
        ['on another machine', false, [{ ...beat('failure'), subject: 'elsewhere' }], 'Alive', 'p-tag-success'],
        ['lost', true, [], 'Lost, last heartbeat', 'p-tag-warn']
    ])('has the state of a machine from its heartbeats: %s', async (_, lost, problems, text, colour) => {
        answers({
            jobsServers: { machine: 'other', nodes: [], hosts: [{ machine: 'web', role: 'Web', version: '1', updatedAt: '2026-01-01T00:00:00Z', lost, disks: [] }] }
        });
        const server = { machine: 'web', kind: 'builds', queues: ['builds'], workerCount: 1, running: [] };
        await render(JobsServers, jobsSnapshot({ servers: [{ ...server, id: 's1' }, { ...server, id: 's2' }], problems }));
        const tag = wrapper.find('[data-machine="web"] .host-health');
        expect(tag.text()).toContain(text);
        expect(tag.classes()).toContain(colour);
    });

    it('has a card for a lost host with no server, and opens the job of a busy worker', async () => {
        answers({
            jobsServers: {
                machine: 'web', budget: null, nodes: [],
                hosts: [{ machine: 'gone', role: 'ProcessingNode', version: '1', updatedAt: '2026-01-01T00:00:00Z', lost: true, disks: [] }]
            }
        });
        await render(JobsServers, jobsSnapshot({
            servers: [{ id: 's1', machine: 'web', kind: 'builds', queues: ['builds'], workerCount: 2, running: ['a1'] }]
        }));

        expect(wrapper.find('[data-machine="gone"]').text()).toContain('Lost');
        await wrapper.find('[data-machine="web"] [data-job="a1"]').trigger('click');
        expect(openJob).toHaveBeenCalledWith('a1');
    });
});

describe('the Storage tab', () => {
    it('colours the ids used by the level the server gives each table', async () => {
        const table = { rows: 10, dataBytes: 1, indexBytes: 1, autoIncrement: 5, maxId: 2147483647 };
        answers({
            jobsStorage: {
                available: true, stateCounts: [], retention: { taskDays: 60 }, cleanups: [],
                tables: [
                    { ...table, name: 'Job', usedFraction: 0.1 },
                    { ...table, name: 'State', usedFraction: 0.6, level: 'warning' },
                    { ...table, name: 'Set', usedFraction: 0.9, level: 'failure' }
                ]
            }
        });
        await render(JobsStorage, null);
        const tags = name => wrapper.findAll(`[data-table="${name}"] .p-tag`).map(t => [t.text(), t.classes('p-tag-danger'), t.classes('p-tag-warn')]);
        expect(['Job', 'State', 'Set'].map(tags)).toEqual([[], [['Warning', false, true]], [['Failure', true, false]]]);
        expect(wrapper.find('.state-counts').exists()).toBe(false);
    });

    it('shows the counts of the states where there are no table facts', async () => {
        answers({
            jobsStorage: {
                available: false, tables: [], stateCounts: [{ state: 'Succeeded', count: 4 }], retention: { taskDays: 60 }, cleanups: []
            }
        });
        await render(JobsStorage, null);
        expect(wrapper.find('.tables').exists()).toBe(false);
        expect(wrapper.find('.state-counts').text()).toContain('Succeeded');
    });
});
