/**
 * The dialog about a file that cannot open: for a file the server cannot read (a DWG without its converter) it
 * says so in words for the user, offers no processing, and keeps the setup hint for the administrator behind Show Details.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';

vi.mock('@/libs/build/buildManager', () => ({ default: { on: vi.fn(), off: vi.fn() } }));

const { default: FileAvailabilityDialog } = await import('./FileAvailabilityDialog.vue');

const WindowStub = { template: '<div><slot /></div>' };
let wrapper;
const render = (props = {}) => {
    wrapper = mount(FileAvailabilityDialog, {
        props: {
            show: true, title: 'DWG Not Supported', status: 'unsupported', actions: ['close', 'details'], dataset: {}, entry: { path: 'plan.dwg' },
            message: 'DWG drawings cannot be read on this server; export the drawing as DXF and upload that.',
            hint: 'The server needs the dwg2dxf converter (LibreDWG): install dwg2dxf next to ddb, or set DDB_DWG2DXF_PATH.',
            ...props
        },
        global: { plugins: [PrimeVue], stubs: { Window: WindowStub } }
    });
    return flushPromises();
};
afterEach(() => { wrapper?.unmount(); document.body.innerHTML = ''; });

describe('FileAvailabilityDialog of a file the server cannot read', () => {
    it('says it for the user and offers no processing', async () => {
        await render();
        expect(wrapper.text()).toContain('DWG drawings cannot be read on this server; export the drawing as DXF and upload that.');
        const labels = wrapper.findAll('button').map(b => b.text());
        expect(labels).toEqual(['Close', 'Show Details']);
        expect(wrapper.text()).not.toContain('Retry Processing');
    });

    it('keeps the hint for the administrator until the details are asked for', async () => {
        await render();
        expect(wrapper.find('.admin-hint').exists()).toBe(false);
        await wrapper.findAll('button').find(b => b.text() === 'Show Details').trigger('click');
        expect(wrapper.find('.admin-hint').text()).toBe(
            'For the administrator: The server needs the dwg2dxf converter (LibreDWG): install dwg2dxf next to ddb, or set DDB_DWG2DXF_PATH.');
    });
});

describe('FileAvailabilityDialog of a model whose 3D Tiles could not be generated', () => {
    const alternative = { label: 'Open in the model viewer', icon: 'fa-solid fa-cube', view: 'model', to: '/r/o/d/view/aG91c2Uub2Jq/model' };
    const notGenerated = {
        title: '3D Tiles not available', status: 'not-generated', actions: ['close'], hint: '', entry: { path: 'house.obj' },
        message: "The 3D Tiles of 'house.obj' could not be generated: Index was out of range."
    };

    it('is a warning (yellow with dark text), as a file on hold is', async () => {
        await render(notGenerated);
        expect(wrapper.find('.p-message').classes()).toContain('p-message-warn');
    });

    it('offers the model viewer next to Close, and asks for it when it is chosen', async () => {
        await render({ ...notGenerated, alternative });
        const labels = wrapper.findAll('button').map(b => b.text());
        expect(labels).toEqual(['Close', 'Open in the model viewer']);
        expect(wrapper.text()).not.toContain('Retry Processing');
        await wrapper.findAll('button').find(b => b.text() === 'Open in the model viewer').trigger('click');
        expect(wrapper.emitted('open-alternative')).toEqual([[alternative]]);
    });
});

// A georaster with no coordinate system, or a local one, has no place on the map: the cause, and for who may edit, the tool
describe('FileAvailabilityDialog of a file with no position on the map', () => {
    const noCrs = {
        title: 'No Coordinate System', status: 'no-crs', actions: ['close', 'set-crs'], hint: '', entry: { path: 'ortho.tif' },
        message: "The file 'ortho.tif' has a local coordinate system or none, so it has no position on the map."
    };

    it('says the cause as a warning and offers Set Coordinate System, and no build, to a user who may set it', async () => {
        await render({ ...noCrs, canSetCrs: true });
        expect(wrapper.find('.p-message').classes()).toContain('p-message-warn');
        expect(wrapper.text()).toContain('has a local coordinate system or none, so it has no position on the map');
        expect(wrapper.findAll('button').map(b => b.text())).toEqual(['Close', 'Set Coordinate System']);
        await wrapper.findAll('button').find(b => b.text() === 'Set Coordinate System').trigger('click');
        expect(wrapper.emitted('set-crs')).toEqual([[{ path: 'ortho.tif' }]]);
    });

    it('says the cause without the button to a user who may not', async () => {
        await render(noCrs);
        expect(wrapper.text()).toContain('has no position on the map');
        expect(wrapper.findAll('button').map(b => b.text())).toEqual(['Close']);
    });
});

// A build that waits for its turn is a build under way: Wait and Open waits for it as for one that runs
describe('FileAvailabilityDialog of a file whose build waits for its turn', () => {
    const queued = {
        title: 'File Queued for Processing', status: 'queued', actions: ['cancel', 'wait-and-open'], hint: '', entry: { path: 'ortho.tif' },
        message: "The build of 'ortho.tif' waits for its turn and starts by itself.\n\nStatus: Queued"
    };

    it('says Queued, and shows the wait once Wait and Open is chosen', async () => {
        vi.useFakeTimers();
        try {
            await render(queued);
            expect(wrapper.text()).toContain('Status: Queued');
            expect(wrapper.find('.p-message').classes()).toContain('p-message-info');
            expect(wrapper.find('.build-progress').exists()).toBe(false);
            await wrapper.findAll('button').find(b => b.text() === 'Wait and Open').trigger('click');
            expect(wrapper.find('.build-progress').exists()).toBe(true);
        } finally {
            wrapper.unmount();
            wrapper = null;
            vi.useRealTimers();
        }
    });
});
