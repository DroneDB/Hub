/**
 * The drawing viewer's page: what it downloads and shows, and what it gives back when it goes.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { ref, shallowRef } from 'vue';
import ddb from 'ddb';

const MIB = 1024 * 1024;
let entryValue;
let fetchRaw;
let viewers;
let renderer;
let webgl;
let loadFails;

vi.mock('@/composables/useViewerEntry', () => ({
    useViewerEntry: () => ({
        entry: shallowRef(entryValue),
        dataset: shallowRef({ org: 'acme', ds: 'site', downloadUrl: (path, options) => `/download/${path}${options?.inline ? '?inline=1' : ''}`, registry: { fetchRaw: (...args) => fetchRaw(...args) } }),
        permissions: ref({}),
        loading: ref(false),
        error: ref(''),
        loadError: shallowRef(null),
        entryLoaded: Promise.resolve(true)
    })
}));
vi.mock('@/composables/useViewerBuild', () => ({
    useViewerBuild: () => ({ notice: ref(null), setAvailability: vi.fn(), build: vi.fn() }),
    isBuildWait: () => false
}));
vi.mock('@/libs/build/fileAvailabilityChecker', () => ({ default: { check: vi.fn(async () => ({ available: true, status: 'ready' })) } }));
vi.mock('dxf-viewer', () => ({
    DxfViewer: class {
        constructor(container, options) {
            this.options = options;
            this.canvas = document.createElement('canvas');
            container.appendChild(this.canvas);
            this.destroyed = false;
            this.load = null;
            this.fits = 0;
            this.views = [];
            viewers.push(this);
        }
        HasRenderer() { return webgl && !this.destroyed; }
        GetRenderer() { return renderer; }
        GetCanvas() { return this.canvas; }
        SetClearColor() { }
        Subscribe() { }
        Unsubscribe() { }
        async Load(params) {
            this.load = params;
            if (loadFails) throw loadFails;
            params.progressCbk?.('parse', 0, null);
        }
        GetBounds() { return { minX: 0, maxX: 10, minY: 0, maxY: 8 }; }
        GetOrigin() { return { x: 0, y: 0 }; }
        GetDxf() { return null; }
        FitView() { this.fits++; }
        GetCamera() { return { left: -50, right: 50, top: 40, bottom: -40, zoom: 1, position: { x: 0, y: 0 } }; }
        SetView(center, width) { this.views.push({ x: center.x, width }); }
        Render() { }
        GetLayers() { return [{ name: 'WALLS', displayName: 'WALLS', color: 0xffffff, visible: true }]; }
        Destroy() { this.destroyed = true; }
    }
}));

const { default: DrawingViewer } = await import('./DrawingViewer.vue');

const ShellStub = {
    props: ['error'],
    template: '<div class="shell"><p class="shell-error">{{ error }}</p><slot name="tools" /><slot /></div>'
};
const ButtonStub = { props: ['to', 'label'], template: '<a class="alternative" :href="to">{{ label }}</a>' };
// Attached to the page: the focus and the keys of the page need it
const mountViewer = () => mount(DrawingViewer, { attachTo: document.body, global: { stubs: { ViewerShell: ShellStub, Button: ButtonStub, SelectButton: true } } });
const press = (target, key) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
};
const dxfResponse = () => new Response('  0\nSECTION\n  0\nEOF\n', { headers: { 'Content-Length': '22' } });

beforeEach(() => {
    viewers = [];
    webgl = true;
    loadFails = null;
    renderer = { forceContextLoss: vi.fn() };
    entryValue = { type: ddb.entry.type.VECTOR, path: 'plans/floor.dxf', hash: 'h', size: 22, properties: { georeferenced: false, vector: { units: 'm' } } };
    fetchRaw = vi.fn(async () => dxfResponse());
    URL.createObjectURL = vi.fn(() => 'blob:drawing');
    URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
});

describe('DrawingViewer', () => {
    it('downloads the drawing with the session of the page, draws it with the bundled font in a worker, and lists its layers', async () => {
        const wrapper = mountViewer();
        await flushPromises();

        expect(fetchRaw).toHaveBeenCalledWith('/download/plans/floor.dxf?inline=1', expect.anything());
        expect(viewers).toHaveLength(1);
        expect(viewers[0].load.url).toBe('blob:drawing');
        expect(viewers[0].load.fonts).toHaveLength(1);
        expect(typeof viewers[0].load.workerFactory).toBe('function');
        expect(wrapper.find('.drawing-layers').text()).toContain('WALLS');
        expect(wrapper.find('.shell-error').text()).toBe('');
        wrapper.unmount();
    });

    it('keeps the parsed drawing for the snapping, and has the measuring tools once the drawing is there', async () => {
        const wrapper = mountViewer();
        expect(wrapper.find('[data-testid="measure-toolbar"]').exists()).toBe(false);
        await flushPromises();

        expect(viewers[0].options.retainParsedDxf).toBe(true);
        expect(wrapper.find('[data-testid="measure-distance"]').attributes('aria-label')).toBeTruthy();
        expect(wrapper.find('[data-testid="measure-area"]').exists()).toBe(true);
        expect(wrapper.find('[data-testid="drawing-snap"]').attributes('aria-pressed')).toBe('true');
        wrapper.unmount();
    });

    it.each([
        ['in metres, whose header says inches', { metresPerUnit: 1 }, { measures: true }],
        ['in longitude and latitude', { metresPerUnit: 111320 }, { measures: false }]
    ])('a georeferenced drawing %s: offers the measuring tools only where a coordinate is a length', async (_, crs, { measures }) => {
        entryValue = { ...entryValue, properties: { georeferenced: true, vector: { units: 'in', crs } } };
        const wrapper = mountViewer();
        await flushPromises();

        const distance = wrapper.find('[data-testid="measure-distance"]');
        expect(distance.attributes('aria-disabled')).toBe(measures ? undefined : 'true');
        expect(wrapper.find('[data-testid="measure-unavailable"]').exists()).toBe(!measures);
        await distance.trigger('click');
        expect(wrapper.find('[data-testid="measure-hint"]').exists()).toBe(measures);
        wrapper.unmount();
    });

    it('fits the drawing again once the page has laid out around the canvas, so the first view is the fitted one', async () => {
        const wrapper = mountViewer();
        await flushPromises();
        // The library fits as it loads (not counted here); the loading row goes after it and the canvas changes size
        await vi.waitFor(() => expect(viewers[0].fits).toBe(1));
        wrapper.unmount();
    });

    it('gives back the viewer, its WebGL context, the canvas and the blob when the page goes', async () => {
        const wrapper = mountViewer();
        await flushPromises();
        const [viewer] = viewers;
        wrapper.unmount();

        expect(viewer.destroyed).toBe(true);
        expect(renderer.forceContextLoss).toHaveBeenCalledOnce();
        expect(viewer.canvas.isConnected).toBe(false);
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:drawing');
    });

    describe('keys of the view', () => {
        it('belong to the drawing after a press on it that follows a click on a layer checkbox, which had the focus', async () => {
            const wrapper = mountViewer();
            await flushPromises();
            const checkbox = wrapper.find('.drawing-layers input').element;
            checkbox.focus();
            expect(document.activeElement).toBe(checkbox);
            // A checkbox is a control of a panel: the arrow is its, not the view's
            expect(press(checkbox, 'ArrowLeft').defaultPrevented).toBe(false);
            expect(viewers[0].views).toHaveLength(0);

            viewers[0].canvas.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
            expect(document.activeElement).toBe(wrapper.find('.drawing-canvas').element);
            expect(press(document.activeElement, 'ArrowLeft').defaultPrevented).toBe(true);
            expect(viewers[0].views).toHaveLength(1);
            wrapper.unmount();
        });

        it.each([
            ['a button of the layers panel', '.drawing-layers-toggle'],
            ['a button of the measure toolbar', '[data-testid="drawing-snap"]'],
            ['a layer checkbox', '.drawing-layers input']
        ])('do not pan the view when %s has the focus, and do when the page body has it', async (_, selector) => {
            const wrapper = mountViewer();
            await flushPromises();
            const control = wrapper.find(selector).element;
            control.focus();
            expect(document.activeElement).toBe(control);
            press(control, 'ArrowLeft');
            expect(viewers[0].views).toHaveLength(0);

            control.blur();
            press(document.body, 'ArrowLeft');
            expect(viewers[0].views).toHaveLength(1);
            wrapper.unmount();
        });
    });

    it('does not download a drawing over the size limit, and offers the other viewers', async () => {
        entryValue = { ...entryValue, size: 101 * MIB };
        const wrapper = mountViewer();
        await flushPromises();

        expect(fetchRaw).not.toHaveBeenCalled();
        expect(viewers).toHaveLength(0);
        expect(wrapper.find('.drawing-alternatives').text()).toContain('too large');
        expect(wrapper.findAll('.alternative').map(a => a.attributes('href'))).toEqual([expect.stringMatching(/\/unified$/)]);
        wrapper.unmount();
    });

    it('offers the other viewers too when the length is unknown and the bytes that come are over the limit', async () => {
        entryValue = { ...entryValue, size: null };
        fetchRaw = vi.fn(async () => new Response(new ReadableStream({
            pull(controller) { controller.enqueue(new Uint8Array(8 * MIB)); }
        })));
        const wrapper = mountViewer();
        await flushPromises();

        expect(wrapper.find('.drawing-alternatives').text()).toContain('too large');
        expect(wrapper.find('.shell-error').text()).toBe('');
        expect(viewers[0].load).toBeNull();
        wrapper.unmount();
    });

    it('asks the server how large the DXF of a DWG is, and does not download it over the limit', async () => {
        entryValue = { ...entryValue, path: 'plans/floor.dwg', size: 1 * MIB, artifacts: [{ role: 'vector.dxf', url: '/orgs/acme/ds/site/build/h/vec/drawing.dxf' }] };
        fetchRaw = vi.fn(async () => new Response(null, { headers: { 'Content-Length': String(101 * MIB) } }));
        const wrapper = mountViewer();
        await flushPromises();

        expect(fetchRaw).toHaveBeenCalledOnce();
        expect(fetchRaw.mock.calls[0]).toEqual(['/orgs/acme/ds/site/build/h/vec/drawing.dxf', expect.objectContaining({ method: 'HEAD' })]);
        expect(wrapper.find('.drawing-alternatives').text()).toContain('too large');
        wrapper.unmount();
    });

    it.each([
        ['the file is not there', () => { fetchRaw = vi.fn(async () => new Response('', { status: 404 })); }, /floor\.dxf cannot be shown as a drawing: the server answered 404/],
        // The library fails in its worker: its text comes as the rejection of Load
        ['the library cannot read it', () => { loadFails = 'Error: Cannot parse group code: <!DOCTYPE html>'; }, /floor\.dxf cannot be shown as a drawing: Cannot parse group code/],
        ['the browser has no WebGL', () => { webgl = false; }, /floor\.dxf cannot be shown as a drawing: this browser or device does not support WebGL/]
    ])('names the file and the reason, and offers the other viewers, when %s', async (_, arrange, message) => {
        arrange();
        const wrapper = mountViewer();
        await flushPromises();

        expect(wrapper.find('.shell-error').text()).toMatch(message);
        expect(wrapper.findAll('.alternative')).toHaveLength(1);
        wrapper.unmount();
    });
});
