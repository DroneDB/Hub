/** Drag-and-drop composables. */
import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { h, reactive } from 'vue';
import { useDragDrop } from './useDragDrop';
import { dragDropProps, permissionsOfLevel } from '@/libs/datasetPermissions';

function harness(props, datasetDrop, selected = []) {
    let api;
    mount({ setup() { api = useDragDrop(props, { selectedFiles: () => selected }); return () => h('div'); } },
        { global: { provide: { datasetDrop } } });
    return api;
}

const internalDrop = item => ({
    preventDefault: vi.fn(), stopPropagation: vi.fn(),
    dataTransfer: { types: ['item'], getData: () => JSON.stringify(item) }
});

describe('useDragDrop', () => {
    it('moves an internal drag dropped on the background into the folder on screen, with the selection', async () => {
        const datasetDrop = { move: vi.fn(), upload: vi.fn() };
        const props = reactive({ canWrite: true, currentPath: 'photos' });
        const other = { entry: { path: 'b.jpg' } };
        const api = harness(props, datasetDrop, [{ entry: { path: 'a.jpg' } }, other]);
        await api.explorerDropHandler(internalDrop({ entry: { path: 'a.jpg' } }));
        expect(datasetDrop.move).toHaveBeenCalledTimes(2);
        expect(datasetDrop.move.mock.calls.map(c => c[0].entry.path)).toEqual(['a.jpg', 'b.jpg']);
        expect(datasetDrop.move.mock.calls[0][1].entry.path).toBe('photos');
        expect(api.dropping.value).toBe(false);
    });

    it('moves only the dragged item when it is not one of the selected', async () => {
        const datasetDrop = { move: vi.fn(), upload: vi.fn() };
        const props = reactive({ canWrite: true, currentPath: 'photos' });
        const api = harness(props, datasetDrop, [{ entry: { path: 'b.jpg' } }, { entry: { path: 'c.jpg' } }]);
        await api.explorerDropHandler(internalDrop({ entry: { path: 'a.jpg' } }));
        expect(datasetDrop.move).toHaveBeenCalledTimes(1);
        expect(datasetDrop.move.mock.calls[0][0].entry.path).toBe('a.jpg');
    });

    it('does nothing without write access and skips drops an item already handled', async () => {
        const datasetDrop = { move: vi.fn(), upload: vi.fn() };
        const api = harness(reactive({ canWrite: false, currentPath: '' }), datasetDrop);
        await api.explorerDropHandler(internalDrop({ entry: { path: 'a.jpg' } }));
        const handled = { ...internalDrop({ entry: { path: 'a.jpg' } }), _ddbHandled: true };
        const api2 = harness(reactive({ canWrite: true, currentPath: '' }), datasetDrop);
        await api2.explorerDropHandler(handled);
        expect(datasetDrop.move).not.toHaveBeenCalled();
    });

    it('uploads OS files dropped on a file of the view once, to the folder on screen', async () => {
        const datasetDrop = { move: vi.fn(), upload: vi.fn() };
        const api = harness(reactive({ canWrite: true, currentPath: 'photos' }), datasetDrop);
        const file = new File(['v'], 'cube.obj');
        const osDrop = {
            preventDefault: vi.fn(), stopPropagation: vi.fn(),
            dataTransfer: { types: ['Files'], getData: () => '', items: [{ kind: 'file', getAsFile: () => file }] }
        };
        // The item's handler, then the view's, which the same event reaches as it bubbles
        api.onDrop(osDrop, { entry: { path: 'photos/a.jpg' } });
        await api.explorerDropHandler(osDrop);
        await vi.waitFor(() => expect(datasetDrop.upload).toHaveBeenCalled());
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(datasetDrop.upload).toHaveBeenCalledTimes(1);
        expect(datasetDrop.upload).toHaveBeenCalledWith([file], 'photos');
        expect(api.dropping.value).toBe(false);
    });

    it('tracks the overlay with nested enter/leave events', () => {
        const api = harness(reactive({ canWrite: true, currentPath: '' }), null);
        api.explorerDragEnter();
        api.explorerDragEnter();
        api.explorerDragLeave();
        expect(api.dropping.value).toBe(true);
        api.explorerDragLeave();
        expect(api.dropping.value).toBe(false);
    });
});

// Moving the view's own items is `entry.move`, dropping files from the computer is `entry.upload`: each flag is its own
describe('useDragDrop moves and uploads, each by its own right', () => {
    const osDrop = file => ({
        preventDefault: vi.fn(), stopPropagation: vi.fn(),
        dataTransfer: { types: ['Files'], getData: () => '', items: [{ kind: 'file', getAsFile: () => file }] }
    });

    it('moves when the view may move, and uploads when it may upload, whatever the other flag says', async () => {
        const datasetDrop = { move: vi.fn(), upload: vi.fn() };
        const onlyMove = harness(reactive({ canMove: true, canUpload: false, currentPath: 'p' }), datasetDrop);
        await onlyMove.explorerDropHandler(internalDrop({ entry: { path: 'a.jpg' } }));
        await onlyMove.explorerDropHandler(osDrop(new File(['v'], 'cube.obj')));
        expect(datasetDrop.move).toHaveBeenCalledTimes(1);
        expect(datasetDrop.upload).not.toHaveBeenCalled();

        datasetDrop.move.mockClear();
        const onlyUpload = harness(reactive({ canMove: false, canUpload: true, currentPath: 'p' }), datasetDrop);
        await onlyUpload.explorerDropHandler(internalDrop({ entry: { path: 'a.jpg' } }));
        await onlyUpload.explorerDropHandler(osDrop(new File(['v'], 'cube.obj')));
        expect(datasetDrop.move).not.toHaveBeenCalled();
        expect(datasetDrop.upload).toHaveBeenCalledTimes(1);
    });

    it('starts a drag only when the view may move, and shows the drop overlay when it may move or upload', () => {
        const startDrag = props => {
            const evt = { preventDefault: vi.fn(), dataTransfer: { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '' } };
            harness(reactive(props), null).startDrag(evt, { entry: { path: 'a.jpg' } });
            return evt.preventDefault.mock.calls.length === 0;
        };
        expect(startDrag({ canMove: false, canUpload: true })).toBe(false);
        expect(startDrag({ canMove: true, canUpload: false })).toBe(true);
        for (const [props, shown] of [[{ canMove: false, canUpload: false }, false], [{ canMove: false, canUpload: true }, true], [{ canMove: true, canUpload: false }, true]]) {
            const api = harness(reactive(props), null);
            api.explorerDragEnter();
            expect(api.dropping.value).toBe(shown);
        }
    });

    it('is given its two flags by dragDropProps from the permissions, at each level', () => {
        for (const level of [0, 1, 2, 3]) {
            const props = dragDropProps({ permissions: permissionsOfLevel(level), currentPath: 'x' });
            expect(props.canMove, `move at level ${level}`).toBe(level > 0);
            expect(props.canUpload, `upload at level ${level}`).toBe(level > 0);
            expect(props.currentPath).toBe('x');
        }
    });
});
