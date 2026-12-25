/**
 * The job drawer: the timeline of both sources, the log of a task read from where the last read ended while the task is
 * active, a job that was removed, and the focus.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import { ApiError } from '@/libs/ddb/apiError';

const reg = vi.hoisted(() => ({ Organization: null, admin: {}, features: { value: () => [] } }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));
vi.mock('vue-router', async original => ({ ...await original(), useRouter: () => ({ push: vi.fn() }) }));

const { default: JobDrawer } = await import('./JobDrawer.vue');

const TASK = { taskId: '7', orgSlug: 'org', dsSlug: 'ds', toolId: 'build', path: 'a.tif', userId: 'u1', actions: ['viewLog', 'cancel'] };
const detail = (over = {}) => ({
    jobId: '7', kind: 'task', state: 'Processing', name: 'build', task: { ...TASK, state: over.state ?? 'Processing' },
    timeline: [], timelineSource: 'history', parameters: [], relations: [], run: {}, inHangfire: true, ...over
});
const at = '2026-11-09T10:00:00Z';

let wrapper;
let getTaskLog;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    getTaskLog = vi.fn((id, since) => Promise.resolve({ cursor: since + 1, lines: [`line ${since + 1}`] }));
    reg.Organization = vi.fn(() => ({ Dataset: () => ({ getTaskLog }) }));
});
afterEach(() => {
    wrapper?.unmount();
    vi.useRealTimers();
});

async function open(jobDetail, options = {}) {
    reg.admin = { jobDetail };
    wrapper = mount(JobDrawer, {
        props: { jobId: '7', visible: true },
        ...options,
        global: { plugins: [PrimeVue], stubs: { teleport: true, RouterLink: true, DialogHost: true } }
    });
    await flushPromises();
}
const pass = async ms => {
    await vi.advanceTimersByTimeAsync(ms);
    await flushPromises();
};
const steps = () => wrapper.findAll('.job-timeline li')
    .map(li => [li.find('.step-state').text(), li.find('.step-duration').text()]);

describe('JobDrawer', () => {
    it('says only the message of the error, and the exception under the technical details', async () => {
        const error = { message: 'The raster has no band 4', type: 'System.InvalidOperationException', details: 'at Registry.Run()' };
        await open(vi.fn(() => Promise.resolve(detail({ state: 'Failed', error }))));
        expect(wrapper.find('.job-error .message-box').text()).toBe('The raster has no band 4');
        const technical = wrapper.find('.job-error details').text();
        expect(technical).toContain('System.InvalidOperationException');
        expect(technical).toContain('at Registry.Run()');
    });

    it.each([
        ['history', [{ state: 'Created', at, durationSeconds: 0 }, { state: 'Waiting', at, durationSeconds: 55 }, { state: 'Processing', at }],
            [['Created', '0s'], ['Waiting for a slot', '55s'], ['Processing', 'now']]],
        ['index', [{ state: 'Created', at, durationSeconds: 0 }, { state: 'Waited', at, durationSeconds: 95 }, { state: 'Processing', at }],
            [['Created', '0s'], ['Waited', '1m 35s'], ['Processing', 'now']]]
    ])('shows the timeline of the %s with its durations', async (timelineSource, timeline, expected) => {
        await open(vi.fn(() => Promise.resolve(detail({ timelineSource, timeline }))));
        expect(steps()).toEqual(expected);
    });

    it('tails the log from the cursor while the task is active, and stops once it has ended', async () => {
        let state = 'Processing';
        const jobDetail = vi.fn(() => Promise.resolve(detail({ state })));
        await open(jobDetail);
        await pass(2500);
        state = 'Succeeded';
        await pass(2500);
        expect(getTaskLog.mock.calls).toEqual([['7', 0], ['7', 1], ['7', 2]]);
        expect(wrapper.find('.job-log').text().split('\n')).toEqual(['line 1', 'line 2', 'line 3']);

        await pass(60000);
        expect(jobDetail).toHaveBeenCalledTimes(3);
    });

    it('says that a removed job is gone and asks for it no more', async () => {
        const jobDetail = vi.fn(() => Promise.reject(new ApiError('Not found', 404)));
        await open(jobDetail);
        await pass(60000);
        expect(wrapper.find('.job-gone').text()).toContain('This job was removed');
        expect(jobDetail).toHaveBeenCalledTimes(1);
    });

    it('offers a system job the actions the server names, never a retry, and sends the one confirmed', async () => {
        const system = { jobId: '7', state: 'Failed', type: 'email', name: 'Send mail', actions: ['requeue'] };
        await open(vi.fn(() => Promise.resolve(detail({ kind: 'system', state: 'Failed', name: 'Send mail', task: null, system }))));
        reg.admin.jobsActions = vi.fn(() => Promise.resolve({ results: [{ id: '7', result: 'done' }] }));
        expect(wrapper.findAll('[data-job-action]').map(b => b.attributes('data-job-action'))).toEqual(['requeue']);

        await wrapper.find('[data-job-action="requeue"]').trigger('click');
        wrapper.vm.dialogs.stack.value[0].finish('confirm');
        await flushPromises();
        expect(reg.admin.jobsActions).toHaveBeenCalledWith('requeue', ['7']);
    });

    it('puts the focus on its heading when a related job opens in it', async () => {
        const relations = [{ relation: 'child', jobId: '8', toolId: 'build', state: 'Succeeded', orgSlug: 'org', dsSlug: 'ds' }];
        await open(vi.fn(id => Promise.resolve(detail({ jobId: id, state: 'Succeeded', relations: id === '7' ? relations : [] }))),
            { attachTo: document.body });
        wrapper.find('.job-relations .row-open').element.focus();
        // What the page does with the click
        await wrapper.setProps({ jobId: '8' });
        await flushPromises();
        expect(document.activeElement).toBe(wrapper.find('h2').element);
    });

    describe('on the page', () => {
        // The drawer focuses its close button as its transition enters, and is gone once it has left
        const Host = {
            components: { JobDrawer },
            data: () => ({ jobId: '7', shown: true }),
            template: '<JobDrawer v-if="jobId" v-model:visible="shown" :job-id="jobId" @after-hide="jobId = null" />'
        };
        const mountHost = () => mount(Host, { attachTo: document.body, global: { plugins: [PrimeVue], stubs: { transition: false, RouterLink: true } } });
        const pressEscape = () => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

        beforeEach(() => { reg.admin = { jobDetail: () => Promise.resolve(detail({ state: 'Failed' })) }; });

        it('takes the focus, and gives it back to what opened it when Escape closes it', async () => {
            const opener = document.body.appendChild(document.createElement('button'));
            opener.focus();
            wrapper = mountHost();
            await flushPromises();
            expect(document.querySelector('[role="dialog"]').contains(document.activeElement)).toBe(true);

            pressEscape();
            await flushPromises();
            expect(wrapper.vm.shown).toBe(false);
            expect(document.activeElement).toBe(opener);
            opener.remove();
        });

        it('leaves no key listener on the document, closed or with the page that goes away', async () => {
            const listeners = [];
            const add = vi.spyOn(document, 'addEventListener').mockImplementation(function (type, listener, ...rest) {
                if (type === 'keydown') listeners.push(listener);
                return EventTarget.prototype.addEventListener.call(this, type, listener, ...rest);
            });
            const remove = vi.spyOn(document, 'removeEventListener').mockImplementation(function (type, listener, ...rest) {
                if (type === 'keydown') listeners.splice(listeners.indexOf(listener) >>> 0, 1);
                return EventTarget.prototype.removeEventListener.call(this, type, listener, ...rest);
            });
            wrapper = mountHost();
            await flushPromises();
            expect(listeners.length).toBeGreaterThan(0);
            pressEscape();
            await vi.waitFor(() => expect(wrapper.vm.jobId).toBeNull());
            expect(listeners).toEqual([]);

            await wrapper.setData({ jobId: '8', shown: true });
            await flushPromises();
            expect(listeners.length).toBeGreaterThan(0);
            wrapper.unmount();
            expect(listeners).toEqual([]);
            add.mockRestore();
            remove.mockRestore();
        });
    });
});
