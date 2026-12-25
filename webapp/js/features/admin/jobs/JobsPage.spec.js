/**
 * The Jobs console page: its tabs and their addresses over one stream, Back between them, what it says of the stream and
 * beside the tabs, the lists after an action in the drawer, and the refusal of a user who is no administrator.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createWebHistory } from 'vue-router';
import PrimeVue from 'primevue/config';
import { ApiError } from '@/libs/ddb/apiError';
import { deniedLocation } from '@/libs/authRoutes';

const reg = vi.hoisted(() => ({ url: '', authHeaders: () => ({}), admin: {}, orgs: {}, features: { value: () => [] } }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));
vi.mock('chart.js', () => import('@/libs/jobs/chart.fixtures'));
const sse = vi.hoisted(() => ({ streams: [] }));
vi.mock('@/libs/sse', () => ({ openEventStream: options => { sse.streams.push(options); return Promise.resolve(); } }));

const { default: JobsPage } = await import('./JobsPage.vue');
const { currentPath } = await import('@/libs/routeQuery');
const { jobsSnapshot, emptyJobsAnswers } = await import('@/libs/jobs/snapshot.fixtures');

const SNAPSHOT = () => jobsSnapshot({
    runningTotal: 3, running: [{ jobId: '9', kind: 'system', name: 'CleanupJob' }],
    problems: [{ rule: 'id-headroom', level: 'warning', subject: 'hangfireSet' }]
});
let wrapper;
let router;

async function settle() {
    await flushPromises();
    await vi.dynamicImportSettled();
    await flushPromises();
}

/** Back to an entry seen before, as a browser does it (happy-dom would load the document again) */
async function backTo({ url, state }) {
    window.history.replaceState(state, '', url);
    window.dispatchEvent(new PopStateEvent('popstate', { state }));
    await settle();
}
const entry = () => ({ url: currentPath(), state: window.history.state });
const address = () => window.location.pathname + window.location.search;

/** The real transition of the drawer is needed to see it go: the stub of the test tools never ends one */
async function render(path, stubs = {}) {
    window.history.replaceState(null, '', path);
    const Page = { render: () => null };
    router = createRouter({
        history: createWebHistory(),
        routes: [{ path: '/admin/jobs/:tab?', name: 'AdminJobs', component: Page }, { path: '/r/:org?/:ds?', name: 'Organizations', component: Page }]
    });
    await router.push(path);
    const push = vi.spyOn(router, 'push');
    wrapper = mount(JobsPage, { global: { plugins: [router, PrimeVue], stubs } });
    await settle();
    return { push };
}
const panel = () => wrapper.find('[role="tabpanel"]');
const tab = id => wrapper.find(`#jobs-tab-${id}`);
const inDrawer = selector => document.querySelector(`.job-drawer ${selector}`);

// The tabs load their code when they open: once here, so a test does not wait for the first compile
beforeAll(async () => {
    await Promise.all(['./JobsOverview.vue', './JobsQueues.vue', './JobsTasks.vue', './JobDrawer.vue'].map(m => import(/* @vite-ignore */ m)));
}, 60000);

beforeEach(() => {
    sse.streams = [];
    reg.admin.jobsOverview = vi.fn(() => Promise.resolve(SNAPSHOT()));
    reg.admin.adminTasks = vi.fn(() => Promise.resolve({ items: [], total: 0 }));
    reg.admin.usersDetailed = vi.fn(() => Promise.resolve([]));
    for (const [call, answer] of Object.entries(emptyJobsAnswers())) reg.admin[call] = vi.fn(() => Promise.resolve(answer));
    reg.orgs.getOrganizations = vi.fn(() => Promise.resolve([]));
});
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    router.options.history.destroy();
    window.history.replaceState(null, '', '/');
});

describe('JobsPage', () => {
    it('shows the tab of the address, and the overview for an unknown one', async () => {
        await render('/admin/jobs/queues');
        expect(panel().find('.jobs-queues').exists()).toBe(true);
        wrapper.unmount();
        await render('/admin/jobs/nothing');
        expect(panel().find('.jobs-overview').exists()).toBe(true);
        expect(tab('overview').attributes('aria-selected')).toBe('true');
    });

    it('gives each tab its address, without the filters of another, over the same stream', async () => {
        await render('/admin/jobs/tasks?state=Failed');
        expect(reg.admin.adminTasks).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'Failed' }));

        await tab('queues').trigger('click');
        await settle();
        expect(address()).toBe('/admin/jobs/queues');
        expect(panel().find('.jobs-queues').exists()).toBe(true);

        // Back to the tasks: the filter of the address the page opened with does not come back
        reg.admin.adminTasks.mockClear();
        await tab('tasks').trigger('click');
        await settle();
        expect(address()).toBe('/admin/jobs/tasks');
        expect(reg.admin.adminTasks.mock.calls.at(-1)[0].state).toBeUndefined();

        await tab('overview').trigger('click');
        await settle();
        expect(address()).toBe('/admin/jobs');
        expect(sse.streams).toHaveLength(1);
    });

    it('steps back between the tabs with the filters written since, over the same stream and pause', async () => {
        await render('/admin/jobs/tasks');
        await wrapper.find('[data-preset="queued"]').trigger('click');
        await settle();
        expect(address()).toBe('/admin/jobs/tasks?state=Enqueued');
        const tasks = entry();

        await wrapper.find('.jobs-pause').trigger('click');
        await tab('queues').trigger('click');
        await settle();

        reg.admin.adminTasks.mockClear();
        await backTo(tasks);
        expect(tab('tasks').attributes('aria-selected')).toBe('true');
        expect(reg.admin.adminTasks).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'Enqueued' }));
        expect(wrapper.find('.jobs-status').attributes('data-status')).toBe('paused');
        expect(sse.streams).toHaveLength(1);

        // The route the router has is the tasks without the filter: going there is a change all the same
        await tab('tasks').trigger('click');
        await router.push({ name: 'AdminJobs' });
        await settle();
        expect(panel().find('.jobs-overview').exists()).toBe(true);
    });

    it('counts the running tasks on their tab and warns on the storage one', async () => {
        await render('/admin/jobs');
        // The listed system job is no task
        expect(wrapper.find('[data-badge="tasks"]').text()).toBe('2 running');
        expect(wrapper.find('[data-badge="storage"]').classes()).toContain('p-tag-warn');
    });

    it('says why there is no data instead of a spinner, until the stream sends some', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => { });
        reg.admin.jobsOverview = vi.fn(() => Promise.reject(new ApiError('Database is locked', 500)));
        await render('/admin/jobs');
        log.mockRestore();
        expect(panel().find('.overview-error').text()).toContain('Database is locked');
        expect(panel().find('.jobs-overview').exists()).toBe(false);

        sse.streams[0].onEvent({ type: 'snapshot', data: JSON.stringify(SNAPSHOT()) });
        await settle();
        expect(panel().find('.overview-error').exists()).toBe(false);
        expect(panel().find('.tiles').exists()).toBe(true);
    });

    it('switches to the system jobs without reading the tasks', async () => {
        await render('/admin/jobs/tasks?kind=system');
        expect(panel().find('.system-jobs').exists()).toBe(true);
        expect(reg.admin.adminTasks).not.toHaveBeenCalled();
    });

    it('reads the open list again at once after an action in the drawer, during a pause too', async () => {
        const task = { taskId: '7', orgSlug: 'org', dsSlug: 'ds', toolId: 'build', version: '1', state: 'Failed', actions: ['retry'] };
        const retryTask = vi.fn(() => Promise.resolve());
        reg.Organization = () => ({ Dataset: () => ({ retryTask }) });
        reg.admin.adminTasks = vi.fn(() => Promise.resolve({ items: [{ ...task }], total: 1 }));
        reg.admin.jobDetail = vi.fn(() => Promise.resolve({
            jobId: '7', kind: 'task', state: 'Failed', name: 'build', task: { ...task },
            timeline: [], timelineSource: 'history', parameters: [], relations: [], run: {}, inHangfire: true
        }));
        await render('/admin/jobs/tasks', { transition: false });
        await wrapper.find('.jobs-pause').trigger('click');
        await wrapper.find('.row-open').trigger('click');
        await settle();

        reg.admin.adminTasks.mockClear();
        reg.admin.jobDetail.mockClear();
        inDrawer('[data-job-action="retry"]').click();
        await settle();
        expect(retryTask).toHaveBeenCalledWith('7');
        expect(reg.admin.adminTasks).toHaveBeenCalledTimes(1);
        // The drawer shows the job as it is now
        expect(reg.admin.jobDetail).toHaveBeenCalledTimes(1);
        expect(wrapper.find('.jobs-status').attributes('data-status')).toBe('paused');

        // Another tab closes the drawer, which is then removed and reads its job no more
        await tab('queues').trigger('click');
        await settle();
        await vi.waitFor(() => expect(wrapper.findComponent({ name: 'JobDrawer' }).exists()).toBe(false));
    });

    it('goes home with the notice of the guard when the server refuses the admin rights', async () => {
        reg.admin.jobsOverview = vi.fn(() => Promise.reject(new ApiError('Forbidden', 403)));
        const { push } = await render('/admin/jobs');
        expect(push).toHaveBeenCalledWith(deniedLocation('AdminJobs'));
    });
});
