/**
 * A task accepted over the limit of tasks its user runs at once is in the Waiting state: the table shows it as an
 * active task that waits (a clock, not a bar), says what it waits for, and offers the actions the server lists for
 * it (Cancel), like any task that has not started.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';

const reg = vi.hoisted(() => ({ features: { value: () => [] } }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));

const { default: TasksTable } = await import('./TasksTable.vue');

const task = { taskId: 'w1', toolId: 'merge', version: '1', path: 'a.tif', state: 'Waiting', createdAt: '2026-11-09T10:00:00Z', actions: ['viewLog', 'cancel'] };

let wrapper;
afterEach(() => wrapper?.unmount());

function row(shown = task) {
    wrapper = mount(TasksTable, {
        props: { tasks: [shown], tools: [{ id: 'merge', title: 'Merge' }], rows: 10 },
        global: { plugins: [PrimeVue] }
    });
    return wrapper.find('tbody tr');
}

describe('TasksTable, a task that waits for another of its user to end', () => {
    it('shows the state as Waiting, with what it waits for', () => {
        const tag = row().findAll('td')[0].find('.p-tag');
        expect(tag.classes()).toContain('p-tag-info');
        expect(tag.attributes('aria-label')).toBe('Waiting');
        expect(tag.attributes('title')).toContain('waits for another task of the user to end');
    });

    it('shows a Waiting tag in the progress column, with no bar and no Done', () => {
        const progress = row().findAll('td')[2];
        expect(progress.find('.task-queued .p-tag').text()).toBe('Waiting');
        expect(progress.find('.p-progressbar').exists()).toBe(false);
        expect(progress.text()).not.toContain('Done');
    });

    it('says what it waits for in visible words under the tag, not only in a tooltip (a touch screen shows no tooltip)', () => {
        const progress = row().findAll('td')[2];
        const detail = progress.find('[data-testid="queued-reason"]');
        expect(detail.exists()).toBe(true);
        expect(detail.isVisible()).toBe(true);
        expect(detail.text()).toBe('waits for another task of the user to end');
        // The tooltip stays
        expect(progress.find('.task-queued').attributes('title')).toBe('Waiting: it waits for another task of the user to end');
    });

    it('says it in the words of the Hub only, also when the row carries a phase message', () => {
        const progress = row({ ...task, phaseMessage: 'Waiting for another task of the user to end' }).findAll('td')[2];
        expect(progress.findAll('[data-testid="queued-reason"]').map(d => d.text())).toEqual(['waits for another task of the user to end']);
    });

    it('keeps the phase message of the server under another queued state', () => {
        const progress = row({ ...task, toolId: 'build', state: 'Enqueued', phaseMessage: 'Waiting behind a.tif' }).findAll('td')[2];
        expect(progress.find('[data-testid="queued-reason"]').text()).toBe('Waiting behind a.tif');
    });

    it('offers Cancel, as the server lists it', () => {
        const buttons = row().findAll('td').at(-1).findAll('button').map(b => b.attributes('aria-label'));
        expect(buttons).toEqual(['View log', 'Cancel']);
    });
});
