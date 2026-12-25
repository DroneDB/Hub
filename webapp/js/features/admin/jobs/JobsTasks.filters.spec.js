/**
 * The Tasks tab of the Jobs console, filters and order: every filter that is set is named in the toolbar and clears
 * the same way (its x there or in the panel, or Clear filters), the empty state offers Clear filters, the filters, the page and the order stay in the address and go to
 * the server, the presets set them, and a click on Created, State or Tool asks the server for that order.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import Select from 'primevue/select';
import { ApiError } from '@/libs/ddb/apiError';
import { formatDateTime } from '@/libs/format';

const reg = vi.hoisted(() => ({
    features: {
        value: key => ({
            taskTools: [{ id: 'build', title: 'Build' }, { id: 'zip', title: 'Download archive (ZIP)' }],
            taskStates: [{ value: 'Processing', terminal: false }, { value: 'Failed', terminal: true }]
        })[key] || []
    },
    admin: {},
    orgs: { getOrganizations: () => Promise.resolve([{ org: { slug: 'acme', name: 'Acme' } }]) }
}));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));

const { default: JobsTasks } = await import('./JobsTasks.vue');

const ROW = { taskId: 't1', toolId: 'build', version: '1', state: 'Failed', path: 'a.tif', orgSlug: 'o', dsSlug: 'd', createdAt: '2026-10-31T00:58:56Z' };
let wrapper;

async function render(search = '', items = [ROW], total = items.length) {
    window.history.replaceState(null, '', `/admin/jobs/tasks${search}`);
    reg.admin.usersDetailed = vi.fn(() => Promise.resolve([{ id: 'u1', userName: 'alice' }]));
    reg.admin.jobsServers = vi.fn(() => Promise.resolve({ nodes: [{ id: 'n1', title: 'Node one' }] }));
    // The server's page: nothing past the end of the list
    reg.admin.adminTasks = vi.fn(({ skip }) => Promise.resolve({ items: skip < total ? items : [], total }));
    wrapper = mount(JobsTasks, {
        global: { plugins: [PrimeVue], stubs: { RouterLink: RouterLinkStub, teleport: true, transition: false }, mocks: { $notify: { success: vi.fn(), error: vi.fn() }, $router: { push: vi.fn() } } }
    });
    await flushPromises();
    return wrapper;
}
/** The filters that have no place in the toolbar are in its panel */
async function openPanel() {
    await wrapper.find('.open-filters').trigger('click');
    await flushPromises();
}
const activeFilters = () => wrapper.findAll('.active-filter').map(f => f.text());
const lastCall = () => reg.admin.adminTasks.mock.calls.at(-1)[0];
const selectedPage = () => wrapper.find('.p-paginator-page-selected').text();

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.useRealTimers();
    window.history.replaceState(null, '', '/');
});

describe('JobsTasks filters', () => {
    it('opens with what the address says: filters, page and order', async () => {
        await render('?toolId=zip&state=Failed&userId=u1&skip=50&take=25&sortField=state&sortOrder=asc', [ROW], 120);
        expect(lastCall()).toEqual({ toolId: 'zip', state: 'Failed', userId: 'u1', skip: 50, take: 25, sortField: 'state', sortOrder: 'asc' });
    });

    it('shows the page of the address in the paginator, and Next goes on from it', async () => {
        await render('?skip=20', [ROW], 45);
        expect(selectedPage()).toBe('3');
        await wrapper.find('.p-paginator-next').trigger('click');
        await flushPromises();
        expect(lastCall()).toMatchObject({ skip: 30, take: 10 });
        expect(window.location.search).toBe('?skip=30');
        expect(selectedPage()).toBe('4');
    });

    it('opens an offset inside a page at the start of that page', async () => {
        await render('?skip=27', [ROW], 45);
        expect(reg.admin.adminTasks.mock.calls.map(c => c[0].skip)).toEqual([20]);
        expect(selectedPage()).toBe('3');
    });

    it('goes back to the last page when the address is past the end of the list', async () => {
        await render('?skip=1000', [ROW], 45);
        expect(reg.admin.adminTasks.mock.calls.map(c => c[0].skip)).toEqual([1000, 40]);
        expect(window.location.search).toBe('?skip=40');
        expect(selectedPage()).toBe('5');
        expect(wrapper.findAll('tbody tr').length).toBe(1);
        expect(wrapper.find('.empty-state').exists()).toBe(false);
    });

    it('asks for the newest first when the address has nothing', async () => {
        await render();
        expect(lastCall()).toEqual({ toolId: undefined, state: undefined, userId: undefined, skip: 0, take: 10, sortField: 'createdAt', sortOrder: 'desc' });
        expect(wrapper.find('.clear-filters').exists()).toBe(false);
    });

    it('opens the panel on its first list, closes it with Escape there, and gives the focus back to its button', async () => {
        await render();
        document.body.appendChild(wrapper.element);
        await openPanel();
        const list = wrapper.find('.filters [role="combobox"]');
        expect(document.activeElement).toBe(list.element);
        await list.trigger('keydown', { key: 'Escape', code: 'Escape' });
        // The panel is gone once its transition has ended
        await vi.waitFor(() => expect(wrapper.find('.filters').exists()).toBe(false));
        expect(document.activeElement).toBe(wrapper.find('.open-filters').element);
    });

    it('has the clear x on every list filter', async () => {
        await render('?state=Failed');
        await openPanel();
        const selects = wrapper.find('.filters').findAllComponents(Select);
        expect(selects).toHaveLength(10);
        expect(selects.every(c => c.props('showClear'))).toBe(true);
        // Only a filter that has a value shows its x
        expect(wrapper.findAll('.filters .p-select-clear-icon').length).toBe(1);
    });

    const window30 = '2026-10-01T00:00:00Z..2026-10-31T00:00:00Z';
    it.each([
        ['waiting=node', { waiting: 'node' }],
        ['queue=builds', { queue: 'builds' }],
        ['orgSlug=acme', { orgSlug: 'acme' }],
        ['dsSlug=site', { dsSlug: 'site' }],
        ['nodeId=n1', { nodeId: 'n1' }],
        ['created=7d', { created: '7d' }],
        [`finished=${window30}`, { finished: window30 }],
        ['slow=1', { slow: true }],
        ['q=a%26b%20c', { q: 'a&b c' }]
    ])('sends the filter of ?%s to the server', async (search, expected) => {
        await render(`?${search}`);
        expect(lastCall()).toMatchObject(expected);
        expect(wrapper.find('.clear-filters').exists()).toBe(true);
    });

    it('says a window without an offset by its instants, which are UTC', async () => {
        await render('?created=2026-10-01T00:00..2026-10-02T12:00');
        const time = iso => formatDateTime(iso, { seconds: true });
        expect(activeFilters()).toEqual([`Created: ${time('2026-10-01T00:00:00Z')} to ${time('2026-10-02T12:00:00Z')}`]);
    });

    it('names every filter that is set and clears one at a time, the slow runs that no list of the page shows too', async () => {
        await render('?state=Failed&slow=1&orgSlug=acme&dsSlug=site&q=a');
        expect(activeFilters()).toEqual(['State: Failed', 'Organization: Acme', 'Run time: Slow runs', 'Dataset: site']);
        expect(wrapper.find('.open-filters').text()).toContain('4');
        await wrapper.find('[data-filter="slow"]').trigger('click');
        await wrapper.find('[data-filter="dsSlug"]').trigger('click');
        await flushPromises();
        expect(window.location.search).toBe('?state=Failed&orgSlug=acme&q=a');
        expect(lastCall()).toMatchObject({ state: 'Failed', orgSlug: 'acme', q: 'a' });
        expect(lastCall().slow).toBeUndefined();
    });

    it('sets exactly the filters of a preset, and clears them when the preset is pressed again', async () => {
        await render('?toolId=zip&skip=20', [ROW], 45);
        const preset = () => wrapper.find('[data-preset="failed-24h"]');
        await preset().trigger('click');
        await flushPromises();
        expect(window.location.search).toBe('?state=Failed&finished=24h');
        expect(lastCall()).toMatchObject({ state: 'Failed', finished: '24h', skip: 0 });
        expect(lastCall().toolId).toBeUndefined();
        expect(preset().attributes('aria-pressed')).toBe('true');
        await preset().trigger('click');
        await flushPromises();
        expect(window.location.search).toBe('');
        expect(preset().attributes('aria-pressed')).toBe('false');
    });

    it('applies a typed search once the typing stops', async () => {
        await render();
        const calls = reg.admin.adminTasks.mock.calls.length;
        await wrapper.find('.filter-text input').setValue('orth');
        await wrapper.find('.filter-text input').setValue('ortho');
        expect(reg.admin.adminTasks.mock.calls.length).toBe(calls);
        await vi.advanceTimersByTimeAsync(400);
        expect(reg.admin.adminTasks.mock.calls.length).toBe(calls + 1);
        expect(lastCall().q).toBe('ortho');
        expect(window.location.search).toBe('?q=ortho');
    });

    it('keeps a filter in the address and loads from the first page', async () => {
        await render('?skip=20', [ROW], 45);
        expect(selectedPage()).toBe('3');
        wrapper.vm.filters.state = 'Failed';
        wrapper.vm.onFilterChange();
        await flushPromises();
        expect(window.location.search).toBe('?state=Failed');
        expect(lastCall()).toMatchObject({ state: 'Failed', skip: 0 });
        expect(selectedPage()).toBe('1');
    });

    it('clears every filter with Clear filters, in the list and in the address', async () => {
        await render('?toolId=zip&state=Failed&userId=u1&take=25');
        const clear = wrapper.find('.clear-filters');
        expect(clear.text()).toBe('Clear filters');
        await clear.trigger('click');
        await flushPromises();
        expect(lastCall()).toEqual({ skip: 0, take: 25, sortField: 'createdAt', sortOrder: 'desc' });
        expect(window.location.search).toBe('?take=25');
        expect(wrapper.find('.clear-filters').exists()).toBe(false);
    });

    it('keeps the rows of the last answer when a read fails, says why, and drops the error with the next answer', async () => {
        await render();
        const answer = reg.admin.adminTasks.getMockImplementation();
        reg.admin.adminTasks.mockImplementation(() => Promise.reject(new ApiError("'x' is not a state", 400)));
        const log = vi.spyOn(console, 'error').mockImplementation(() => { });
        await vi.advanceTimersByTimeAsync(15000);
        await flushPromises();
        log.mockRestore();
        expect(wrapper.find('.load-error').text()).toContain("'x' is not a state");
        expect(wrapper.findAll('tbody .row-open')).toHaveLength(1);

        reg.admin.adminTasks.mockImplementation(answer);
        await vi.advanceTimersByTimeAsync(15000);
        await flushPromises();
        expect(wrapper.find('.load-error').exists()).toBe(false);
    });

    it('shows placeholder rows in an empty list for a read the user asked for, not for a periodic one', async () => {
        await render('?state=Failed', []);
        reg.admin.adminTasks.mockImplementation(() => new Promise(() => { }));
        await vi.advanceTimersByTimeAsync(15000);
        await flushPromises();
        expect(wrapper.find('.p-skeleton').exists()).toBe(false);
        await wrapper.find('[data-preset="queued"]').trigger('click');
        expect(wrapper.find('.p-skeleton').exists()).toBe(true);
    });

    it('offers Clear filters in the empty state of a filtered list', async () => {
        await render('?state=Failed', []);
        const button = wrapper.find('.empty-state button');
        expect(button.text()).toBe('Clear filters');
        reg.admin.adminTasks.mockResolvedValue({ items: [ROW], total: 1 });
        await button.trigger('click');
        await flushPromises();
        expect(lastCall().state).toBeUndefined();
        expect(wrapper.find('.empty-state').exists()).toBe(false);
    });

    it('asks the server for the order of the header that was clicked, from the first page, and keeps it in the address', async () => {
        await render('?skip=10', [ROW], 45);
        await wrapper.findAll('thead th').find(th => th.text() === 'State').trigger('click');
        await flushPromises();
        expect(lastCall()).toMatchObject({ sortField: 'state', sortOrder: 'asc', skip: 0 });
        expect(window.location.search).toBe('?sortField=state&sortOrder=asc');
        await wrapper.findAll('thead th').find(th => th.text() === 'State').trigger('click');
        await flushPromises();
        expect(lastCall()).toMatchObject({ sortField: 'state', sortOrder: 'desc' });
        expect(window.location.search).toBe('?sortField=state');
    });
});
