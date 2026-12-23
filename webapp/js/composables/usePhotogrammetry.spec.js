/**
 * The tool and the nodes of photogrammetry, shared by the Tasks tab, the context menu and the window: who asks for
 * them, when "Run photogrammetry" is offered, and what happens to a task the window starts.
 */
import { describe, it, expect, vi } from 'vitest';
import { nextTick, ref, effectScope } from 'vue';
import { flushPromises } from '@vue/test-utils';
import { openPhotogrammetry, photogrammetryOf, photogrammetryOffer, usePhotogrammetry } from './usePhotogrammetry';
import { permissionsOfLevel } from '@/libs/datasetPermissions';
import taskMonitor from '@/libs/tasks/taskMonitor';

vi.mock('@/libs/tasks/taskMonitor', () => ({ default: { forceRefresh: vi.fn(() => Promise.resolve()) } }));

const TOOL = { id: 'photogrammetry' };

function datasetOf({ tools = [TOOL], nodes = [{ id: 'n1', title: 'Node' }] } = {}) {
    return {
        org: 'o', ds: 'd', getTaskTools: vi.fn(() => Promise.resolve(tools)),
        registry: { sys: { processingNodes: vi.fn(() => Promise.resolve(nodes)) } }
    };
}

describe('usePhotogrammetry', () => {
    it('asks nothing for a reader, and once for who may build', async () => {
        const dataset = datasetOf();
        const permissions = ref(permissionsOfLevel(0));
        const scope = effectScope();
        scope.run(() => usePhotogrammetry(dataset, () => permissions.value));
        expect(dataset.getTaskTools).not.toHaveBeenCalled();
        expect(dataset.registry.sys.processingNodes).not.toHaveBeenCalled();

        permissions.value = permissionsOfLevel(1);
        await nextTick();
        scope.run(() => usePhotogrammetry(dataset, () => permissions.value));
        await flushPromises();

        expect(dataset.getTaskTools).toHaveBeenCalledOnce();
        expect(dataset.registry.sys.processingNodes).toHaveBeenCalledOnce();
        scope.stop();
    });

    it('asks again after a read that failed', async () => {
        const dataset = datasetOf();
        dataset.registry.sys.processingNodes.mockRejectedValueOnce(new Error('offline'));
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        await photogrammetryOf(dataset).load();
        await photogrammetryOf(dataset).load();

        expect(photogrammetryOf(dataset).nodes.map(n => n.id)).toEqual(['n1']);
        warn.mockRestore();
    });
});

describe('the offer of Run photogrammetry', () => {
    const HIDDEN = { visible: false, disabledReason: '' };

    it.each([
        ['a reader', {}, 0, HIDDEN],
        ['no node', { nodes: [] }, 1, HIDDEN],
        ['a server without the tool', { tools: [] }, 1, HIDDEN],
        ['a hidden tool', { tools: [{ ...TOOL, hidden: true }] }, 1, HIDDEN],
        ['a disabled tool', { tools: [{ ...TOOL, disabled: true, disabledMessage: 'Not in your plan.' }] }, 1, { visible: true, disabledReason: 'Not in your plan.' }],
        ['a writer', {}, 1, { visible: true, disabledReason: '' }]
    ])('for %s', async (name, server, level, expected) => {
        const dataset = datasetOf(server);
        expect(photogrammetryOffer(dataset, permissionsOfLevel(1))).toEqual(HIDDEN);
        await photogrammetryOf(dataset).load();

        expect(photogrammetryOffer(dataset, permissionsOfLevel(level))).toEqual(expected);
    });
});

describe('openPhotogrammetry', () => {
    const open = async result => {
        const dialogs = { open: vi.fn(() => Promise.resolve(result)) };
        const trackHeavyTask = vi.fn(() => Promise.resolve());
        const dataset = datasetOf();
        const started = await openPhotogrammetry({ dialogs: /** @type {any} */ (dialogs), dataset, paths: ['images'], trackHeavyTask });
        return { dialogs, trackHeavyTask, dataset, started };
    };

    it('follows the task the window started and reads the task list', async () => {
        const { dialogs, trackHeavyTask, dataset, started } = await open({ taskId: 't1', params: { paths: ['images'] } });

        expect(dialogs.open.mock.calls[0][1]).toEqual({ dataset, paths: ['images'] });
        expect(trackHeavyTask).toHaveBeenCalledWith(dataset, 't1', { params: { paths: ['images'] } });
        expect(taskMonitor.forceRefresh).toHaveBeenCalledWith(dataset);
        expect(started).toBe(true);
    });

    it('does nothing when the window was left', async () => {
        const { trackHeavyTask, started } = await open(undefined);

        expect(trackHeavyTask).not.toHaveBeenCalled();
        expect(started).toBe(false);
    });
});
