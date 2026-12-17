/**
 * A task that ran on a processing node says which one, in the words the server gave this reader (the title and the
 * host for a writer, the title for the others), and the action Retry is the server's to offer: a task on a node with
 * the token of another user lists no retry for the others.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import PrimeVue from 'primevue/config';

const reg = vi.hoisted(() => ({ features: { value: () => [] } }));
vi.mock('@/libs/api/sharedRegistry', () => ({ default: reg }));

const { default: TasksTable } = await import('./TasksTable.vue');

const task = (over = {}) => ({ taskId: 'p1', toolId: 'photogrammetry', version: '1', state: 'Succeeded', createdAt: '2026-12-11T10:00:00Z', actions: ['viewLog'], ...over });

let wrapper;
afterEach(() => wrapper?.unmount());

function row(shown) {
    wrapper = mount(TasksTable, {
        props: { tasks: [shown], tools: [{ id: 'photogrammetry', title: 'Photogrammetry' }], rows: 10 },
        global: { plugins: [PrimeVue] }
    });
    return wrapper.find('tbody tr');
}

describe('TasksTable, the node of a task', () => {
    it('shows the label of the node as the server gave it', () => {
        expect(row(task({ nodeLabel: 'Studio box @ 10.0.0.7:3000' })).find('[data-testid="node-label"]').text()).toBe('Node: Studio box @ 10.0.0.7:3000');
    });

    it('shows only the title when the server gave the title', () => {
        expect(row(task({ nodeLabel: 'WebODM Lightning' })).find('[data-testid="node-label"]').text()).toBe('Node: WebODM Lightning');
    });

    it.each([[null], [undefined], ['']])('shows nothing for a task without a label (%s)', label => {
        expect(row(task({ nodeLabel: label })).find('[data-testid="node-label"]').exists()).toBe(false);
    });

    it('offers Retry only when the server lists it for the reader', () => {
        expect(row(task({ state: 'Failed', actions: ['viewLog', 'retry'], nodeLabel: 'WebODM Lightning' })).find('button[aria-label="Retry"]').exists()).toBe(true);
        wrapper.unmount();
        expect(row(task({ state: 'Failed', actions: ['viewLog'], nodeLabel: 'WebODM Lightning' })).find('button[aria-label="Retry"]').exists()).toBe(false);
    });
});
