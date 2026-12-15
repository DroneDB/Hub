/**
 * The clip volume of a point cloud in the viewer's measuring toolbar: buttons that do what the icons of
 * the Potree menu do, and the hint while a clip box is placed.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { ref } from 'vue';
import PotreeClipTools from './PotreeClipTools.vue';

// The dialog of the export has its own spec: here it is what opens
vi.mock('./ClipExportDialog.vue', () => ({
    __esModule: true,
    default: {
        props: ['exporter', 'side'],
        emits: ['close'],
        template: '<div data-testid="export-dialog" :data-side="side"><button data-testid="export-dialog-close" @click="$emit(\'close\')">Close</button></div>'
    }
}));

class Dispatcher {
    constructor() { this.listeners = {}; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(f => f !== fn); }
    dispatchEvent(e) { [...(this.listeners[e.type] || [])].forEach(fn => fn(e)); }
}

let wrapper;
let viewer;
let scene;
let volume;
// The export of the viewer as the tools see it: where the file can go, and whether an export runs
const makeExporter = (targets = ['download', 'dataset']) => ({ targets: ref(targets), running: ref(false) });
const make = (props = {}) => {
    scene = Object.assign(new Dispatcher(), { volumes: [], polygonClipVolumes: [], removeAllClipVolumes: vi.fn(), removeVolume: vi.fn() });
    volume = new Dispatcher();
    // The clip task as Potree keeps it: the menu and the toolbar set it, and Potree tells it changed
    globalThis.Potree = { ClipTask: { NONE: 0, HIGHLIGHT: 1, SHOW_INSIDE: 2, SHOW_OUTSIDE: 3 } };
    viewer = Object.assign(new Dispatcher(), {
        scene,
        inputHandler: { startDragging: vi.fn() },
        volumeTool: { startInsertion: vi.fn(() => volume) },
        clipTask: 2,
        setClipTask: vi.fn(value => { viewer.clipTask = value; viewer.dispatchEvent({ type: 'cliptask_changed' }); })
    });
    wrapper = mount(PotreeClipTools, { props: { viewer, ...props } });
};
afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    delete globalThis.Potree;
    vi.restoreAllMocks();
});
const addClipBox = async () => {
    scene.volumes.push({ clip: true });
    scene.dispatchEvent({ type: 'volume_added' });
    await wrapper.vm.$nextTick();
};
const byId = id => wrapper.find(`[data-testid="${id}"]`);
const press = key => {
    const e = new KeyboardEvent('keydown', { key, cancelable: true });
    document.dispatchEvent(e);
    return e;
};
// A phone: the media query of useStackedLayout (below sm) matches
const phone = () => vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
    matches: query === '(max-width: 575.98px)', media: query, addEventListener: vi.fn(), removeEventListener: vi.fn()
}));

describe('PotreeClipTools', () => {
    it('is one group: Clip volume with its name, and the eraser that removes the clips beside it', () => {
        make();
        const group = wrapper.find('[role="group"]');
        expect(group.attributes('aria-label')).toBe('Clip volume');
        expect(group.classes()).toContain('tool-group');
        expect(group.findAll('button').map(b => b.attributes('aria-label'))).toEqual(['Clip volume', 'Remove the clip volumes']);
        expect(group.findAll('button').map(b => b.text())).toEqual(['Clip volume', '']);
    });

    it('Clip volume starts the clip insertion of the Potree icon, after telling that the measure drawn ends', async () => {
        make();
        const order = [];
        viewer.volumeTool.startInsertion.mockImplementation(args => { order.push(['start', args]); return volume; });
        wrapper.unmount();
        wrapper = mount(PotreeClipTools, { props: { viewer, onBeforeClip: () => order.push('before') } });
        await byId('clip-volume').trigger('click');
        expect(order).toEqual(['before', ['start', { clip: true }]]);
    });

    it('the eraser is off with no clip volume, and removes them when there are', async () => {
        make();
        expect(byId('clip-remove').attributes('disabled')).toBeDefined();
        await addClipBox();
        expect(byId('clip-remove').attributes('disabled')).toBeUndefined();
        await byId('clip-remove').trigger('click');
        expect(scene.removeAllClipVolumes).toHaveBeenCalledTimes(1);
    });

    it('what the clip volumes do is a choice of the group once there is one: show inside, show outside or highlight', async () => {
        make();
        expect(byId('clip-task').exists()).toBe(false);
        await addClipBox();
        const choice = byId('clip-task');
        expect(choice.element.closest('[role="group"]').getAttribute('aria-label')).toBe('Clip volume');
        expect(choice.findAll('option').map(o => [o.element.value, o.text()])).toEqual([
            ['SHOW_INSIDE', 'Show inside'], ['SHOW_OUTSIDE', 'Show outside'], ['HIGHLIGHT', 'Highlight']
        ]);
        expect(choice.element.value).toBe('SHOW_INSIDE');
        expect(choice.element.parentElement.getAttribute('title')).toBe('Show only the points inside the clip volumes');
        await choice.setValue('SHOW_OUTSIDE');
        expect(viewer.setClipTask).toHaveBeenCalledWith(3);
        expect(choice.element.parentElement.getAttribute('title')).toBe('Hide the points inside the clip volumes');
    });

    it('follows the clip task the menu sets, None included, without setting it back', async () => {
        make();
        await addClipBox();
        viewer.clipTask = 1;
        viewer.dispatchEvent({ type: 'cliptask_changed' });
        await wrapper.vm.$nextTick();
        expect(byId('clip-task').element.value).toBe('HIGHLIGHT');
        viewer.clipTask = 0;
        viewer.dispatchEvent({ type: 'cliptask_changed' });
        await wrapper.vm.$nextTick();
        expect(byId('clip-task').element.value).toBe('NONE');
        expect(byId('clip-task').findAll('option').at(-1).text()).toBe('None');
        expect(viewer.setClipTask).not.toHaveBeenCalled();
    });

    it('lets go of the scene and the viewer when it unmounts', () => {
        make();
        wrapper.unmount();
        expect(scene.listeners.volume_added).toEqual([]);
        expect(scene.listeners.volume_removed).toEqual([]);
        expect(viewer.listeners.cliptask_changed).toEqual([]);
        wrapper = null;
    });

    it('is an icon with its accessible name on a phone (below sm)', () => {
        phone();
        make();
        expect(wrapper.findAll('.tool-label')).toHaveLength(0);
        expect(byId('clip-volume').attributes('aria-label')).toBe('Clip volume');
        expect(byId('clip-remove').attributes('aria-label')).toBe('Remove the clip volumes');
    });
});

describe('PotreeClipTools Export', () => {
    const exportButton = () => byId('clip-export');
    const addPolygon = async () => {
        scene.polygonClipVolumes.push({});
        scene.dispatchEvent({ type: 'polygon_clip_volume_added' });
        await wrapper.vm.$nextTick();
    };

    it('is in the Clip volume group after the choice of what the volumes do, once there is a clip volume and a place for the file', async () => {
        make({ exporter: makeExporter() });
        expect(exportButton().exists()).toBe(false);
        await addClipBox();
        expect(wrapper.find('[role="group"]').findAll('button, select').map(e => e.attributes('data-testid'))).toEqual([
            'clip-volume', 'clip-remove', 'clip-task', 'clip-export']);
        expect(exportButton().text()).toBe('Export');
        expect(exportButton().attributes('aria-label')).toBe('Export clipped points');
        expect(exportButton().attributes('aria-disabled')).toBeUndefined();
    });

    it.each([
        ['there is no exporter', undefined],
        ['the server and the user have no place for the file', makeExporter([])]
    ])('is not there when %s', async (_name, exporter) => {
        make({ exporter });
        await addClipBox();
        expect(exportButton().exists()).toBe(false);
    });

    it('is off, still reachable by the keyboard, with its reason in its title, while a box is placed, an export runs or a polygon is there', async () => {
        const exporter = makeExporter();
        make({ exporter });
        await addClipBox();

        await byId('clip-volume').trigger('click');
        expect(exportButton().attributes('aria-disabled')).toBe('true');
        expect(exportButton().attributes('title')).toBe('Place the clip box first');
        expect(exportButton().attributes('disabled')).toBeUndefined();
        await exportButton().trigger('click');
        expect(byId('export-dialog').exists()).toBe(false);
        volume.dispatchEvent({ type: 'drop' });
        await wrapper.vm.$nextTick();
        expect(exportButton().attributes('aria-disabled')).toBeUndefined();

        exporter.running.value = true;
        await wrapper.vm.$nextTick();
        expect(exportButton().attributes('aria-disabled')).toBe('true');
        expect(exportButton().attributes('title')).toBe('An export is running');
        await exportButton().trigger('click');
        expect(byId('export-dialog').exists()).toBe(false);
        exporter.running.value = false;

        await addPolygon();
        expect(exportButton().attributes('aria-disabled')).toBe('true');
        expect(exportButton().attributes('title')).toBe('Polygon clip volumes cannot be exported. Remove them to export the boxes.');
        // The box that was there goes with the eraser: the polygon too, and there is nothing to export
        scene.polygonClipVolumes.length = 0;
        scene.dispatchEvent({ type: 'polygon_clip_volume_removed' });
        await wrapper.vm.$nextTick();
        expect(exportButton().attributes('aria-disabled')).toBeUndefined();
    });

    it.each([
        ['SHOW_OUTSIDE', 'outside'],
        ['SHOW_INSIDE', 'inside'],
        ['HIGHLIGHT', 'inside']
    ])('opens the dialog on the points the view shows: %s is %s', async (task, side) => {
        make({ exporter: makeExporter() });
        await addClipBox();
        await byId('clip-task').setValue(task);
        await exportButton().trigger('click');
        await flushPromises();
        expect(byId('export-dialog').attributes('data-side')).toBe(side);
        await byId('export-dialog-close').trigger('click');
        expect(byId('export-dialog').exists()).toBe(false);
    });

    it('is an icon with its accessible name on a phone', async () => {
        phone();
        make({ exporter: makeExporter() });
        await addClipBox();
        expect(exportButton().text()).toBe('');
        expect(exportButton().attributes('aria-label')).toBe('Export clipped points');
    });
});

describe('PotreeClipTools clip box placing', () => {
    it('shows how to place it and how to cancel while it follows the pointer', async () => {
        make();
        expect(byId('clip-hint').exists()).toBe(false);
        await byId('clip-volume').trigger('click');
        expect(byId('clip-hint').text()).toContain('Click to place the clip box. Esc cancels.');
        expect(byId('clip-volume').classes()).toContain('active');
        // A line of its own in the toolbar, with a text action: neither is drawn as a tool
        expect(byId('clip-hint').classes()).toContain('tool-hint');
        expect(byId('clip-cancel').classes()).toContain('hint-action');
    });

    it('Escape cancels it: the insertion ends, the box is removed, the pointer lets go and the hint goes', async () => {
        make();
        const cancelled = vi.fn();
        viewer.addEventListener('cancel_insertions', cancelled);
        await byId('clip-volume').trigger('click');
        expect(press('Escape').defaultPrevented).toBe(true);
        await wrapper.vm.$nextTick();
        expect(cancelled).toHaveBeenCalledTimes(1);
        expect(scene.removeVolume).toHaveBeenCalledWith(volume);
        expect(viewer.inputHandler.startDragging).toHaveBeenCalledWith(null);
        expect(byId('clip-hint').exists()).toBe(false);
        expect(press('Escape').defaultPrevented).toBe(false);
    });

    it('Cancel of the hint does the same (a screen with no Escape)', async () => {
        make();
        await byId('clip-volume').trigger('click');
        await byId('clip-cancel').trigger('click');
        expect(scene.removeVolume).toHaveBeenCalledWith(volume);
        expect(byId('clip-hint').exists()).toBe(false);
    });

    it('the choice stays Show inside while the box is drawn with the points highlighted to be placed, and the task comes back when it is dropped', async () => {
        make();
        await addClipBox();
        await byId('clip-volume').trigger('click');
        await addClipBox();
        expect(viewer.clipTask).toBe(1);
        expect(byId('clip-task').element.value).toBe('SHOW_INSIDE');
        volume.dispatchEvent({ type: 'drop' });
        await wrapper.vm.$nextTick();
        expect(viewer.clipTask).toBe(2);
        expect(byId('clip-task').element.value).toBe('SHOW_INSIDE');
        expect(viewer.setClipTask.mock.calls).toEqual([[1], [2]]);
    });

    it('a dropped box stays, the hint goes and Escape is no longer its', async () => {
        make();
        await byId('clip-volume').trigger('click');
        volume.dispatchEvent({ type: 'drop' });
        await wrapper.vm.$nextTick();
        expect(byId('clip-hint').exists()).toBe(false);
        expect(press('Escape').defaultPrevented).toBe(false);
        expect(scene.removeVolume).not.toHaveBeenCalled();
    });

    it('lets go of Escape when it unmounts while a box is placed', async () => {
        make();
        await byId('clip-volume').trigger('click');
        wrapper.unmount();
        wrapper = null;
        expect(press('Escape').defaultPrevented).toBe(false);
        expect(scene.removeVolume).not.toHaveBeenCalled();
        expect(volume.listeners.drop).toEqual([]);
    });
});
