import { describe, it, expect, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { reactive, nextTick } from 'vue';
import RasterLayerOpacityPanel from './RasterLayerOpacityPanel.vue';
import { PREF, getPref, setPref, removePref } from '@/libs/preferences';

const row = (path, extra = {}) => ({ path, name: path, opacity: 1, visible: true, plantHealthCapable: false, placeholder: null, ...extra });
const missing = path => row(path, { placeholder: { kind: 'missing', text: 'Missing: ' + path } });

let wrapper;
const render = (props, { embed = false } = {}) => {
    wrapper = mount(RasterLayerOpacityPanel, { props: { layers: [row('b.tif'), row('a.tif')], ...props }, global: { provide: { embed } } });
    return wrapper;
};
afterEach(() => {
    wrapper?.unmount();
    // The fold of a map that is not narrow is kept on the device: each test starts with none
    removePref(PREF.MAP_LAYERS_FOLDED);
});

const eye = path => wrapper.find(`button[aria-label="Visibility of ${path}"]`);
const removes = () => wrapper.findAll('button[aria-label^="Remove"]');
const repicks = () => wrapper.findAll('button[aria-label="Pick another raster"]');
const addButton = () => wrapper.findAll('button').find(b => b.text() === 'Add layer');

describe('RasterLayerOpacityPanel visibility', () => {
    it('has an eye toggle for each drawn row, pressed while the layer shows', () => {
        render({ layers: [row('b.tif', { visible: false }), row('a.tif')] });
        expect(eye('a.tif').attributes('aria-pressed')).toBe('true');
        expect(eye('a.tif').find('i').classes()).toContain('fa-eye');
        expect(eye('b.tif').attributes('aria-pressed')).toBe('false');
        expect(eye('b.tif').find('i').classes()).toContain('fa-eye-slash');
    });

    it('emits the path of the row when the eye is clicked', async () => {
        render();
        await eye('a.tif').trigger('click');
        expect(wrapper.emitted('toggle-visible')).toEqual([['a.tif']]);
    });

    it('has no eye on a placeholder row', () => {
        render({ layers: [missing('gone.tif'), row('a.tif')] });
        expect(eye('gone.tif').exists()).toBe(false);
        expect(wrapper.findAll('button[aria-pressed]')).toHaveLength(1);
    });

    it('does not change the slider of a hidden row', () => {
        render({ layers: [row('b.tif', { visible: false, opacity: 0.4 }), row('a.tif')] });
        expect(wrapper.find('input[aria-label="Opacity of b.tif"]').element.value).toBe('0.4');
        expect(wrapper.text()).toContain('40%');
    });
});

describe('RasterLayerOpacityPanel dates', () => {
    const dateInput = path => wrapper.find(`input[aria-label="Date of ${path}"]`);
    const removeDate = path => wrapper.find(`button[aria-label="Remove the date of ${path}"]`);
    // b.tif has a date the user set over the one in its name, a.tif only the one in its name
    const dates = { 'b.tif': { set: '2026-05-01', inPath: '2026-03-02' }, 'a.tif': { set: '', inPath: '2026-01-10' } };

    it('has no date field while the timeline is off', () => {
        render();
        expect(wrapper.findAll('input[type="date"]')).toHaveLength(0);
    });

    it('shows the date of each row: the one that was set, else the one in the path', () => {
        render({ dates });
        expect(dateInput('b.tif').element.value).toBe('2026-05-01');
        expect(dateInput('a.tif').element.value).toBe('2026-01-10');
    });

    it('sets the date picked, and takes away the date set, which brings back the date in the path', async () => {
        render({ dates });
        await dateInput('a.tif').setValue('2026-02-03');
        expect(wrapper.emitted('set-date')).toEqual([[{ path: 'a.tif', date: '2026-02-03' }]]);
        await removeDate('b.tif').trigger('click');
        expect(wrapper.emitted('set-date')[1]).toEqual([{ path: 'b.tif', date: null }]);
        // Only a date that was set can be taken away
        expect(removeDate('a.tif').exists()).toBe(false);
        // A field that is cleared takes it away too
        await dateInput('b.tif').setValue('');
        expect(wrapper.emitted('set-date')[2]).toEqual([{ path: 'b.tif', date: null }]);
        // and shows the date in the path again, also where no date was set and so nothing changes
        await dateInput('a.tif').setValue('');
        expect(dateInput('a.tif').element.value).toBe('2026-01-10');
    });

    it('is read-only in Viewer only: the date is shown and nothing edits it', () => {
        render({ dates }, { embed: true });
        expect(wrapper.findAll('input[type="date"]')).toHaveLength(0);
        expect(wrapper.findAll('button[aria-label^="Remove the date"]')).toHaveLength(0);
        expect(wrapper.text()).toContain('2026-05-01');
        expect(wrapper.text()).toContain('2026-01-10');
    });

    it('has no field on a row that is not a layer of the view', () => {
        render({ dates: { 'a.tif': dates['a.tif'] } });
        expect(dateInput('b.tif').exists()).toBe(false);
        expect(dateInput('a.tif').exists()).toBe(true);
    });
});

describe('RasterLayerOpacityPanel remove and repick', () => {
    it('has no remove control unless the panel or the row allows it', () => {
        render();
        expect(removes()).toHaveLength(0);
    });

    it('removes any row when removable, named after the layer', async () => {
        render({ removable: true });
        expect(removes().map(b => b.attributes('aria-label'))).toEqual(['Remove layer: b.tif', 'Remove layer: a.tif']);
        expect(removes()[0].attributes('title')).toBe('Remove layer');
        await removes()[1].trigger('click');
        expect(wrapper.emitted('remove')).toEqual([['a.tif']]);
    });

    it('lets a row decide for itself, placeholders too', () => {
        render({ layers: [{ ...missing('gone.tif'), removable: true }, row('a.tif', { removable: false }), row('m.tif')] });
        expect(removes().map(b => b.attributes('aria-label'))).toEqual(['Remove layer: gone.tif']);
    });

    it('lets a row be removable on a panel that is not', () => {
        render({ layers: [row('b.tif', { removable: true }), row('a.tif')] });
        expect(removes()).toHaveLength(1);
    });

    it('offers to pick another file for a missing row when removable, as before', async () => {
        render({ layers: [missing('gone.tif'), row('a.tif')], removable: true });
        expect(repicks()).toHaveLength(1);
        await repicks()[0].trigger('click');
        expect(wrapper.emitted('repick')).toEqual([['gone.tif']]);
    });

    it('offers it only where canRepick says so', () => {
        render({ layers: [missing('gone.tif'), row('a.tif')], removable: true, canRepick: false });
        expect(repicks()).toHaveLength(0);
        wrapper.unmount();
        render({ layers: [missing('gone.tif'), row('a.tif')], removable: false, canRepick: true });
        expect(repicks()).toHaveLength(1);
    });

    it('offers nothing to pick on a map where rows are removable one by one', () => {
        render({ layers: [{ ...missing('gone.tif'), removable: true }, row('a.tif')] });
        expect(repicks()).toHaveLength(0);
    });
});

describe('RasterLayerOpacityPanel removable paths', () => {
    it('removes only the rows of those paths, and picking another file stays off', async () => {
        render({ removablePaths: ['a.tif', 'gone.tif'], layers: [missing('gone.tif'), row('b.tif'), row('a.tif')] });
        expect(removes().map(b => b.attributes('aria-label'))).toEqual(['Remove layer: gone.tif', 'Remove layer: a.tif']);
        expect(repicks()).toHaveLength(0);
        await removes()[1].trigger('click');
        expect(wrapper.emitted('remove')).toEqual([['a.tif']]);
    });

    it('lets a flag on the row decide first', () => {
        render({ removablePaths: ['a.tif'], layers: [row('b.tif', { removable: true }), row('a.tif', { removable: false })] });
        expect(removes().map(b => b.attributes('aria-label'))).toEqual(['Remove layer: b.tif']);
    });
});

describe('RasterLayerOpacityPanel add layer', () => {
    it('is not shown unless asked for', () => {
        render();
        expect(addButton()).toBeUndefined();
    });

    it('emits add', async () => {
        render({ canAdd: true });
        expect(addButton().attributes('disabled')).toBeUndefined();
        expect(addButton().find('i').classes()).toContain('fa-plus');
        await addButton().trigger('click');
        expect(wrapper.emitted('add')).toHaveLength(1);
    });

    it('is disabled at the limit and the title says why', async () => {
        render({ canAdd: true, addDisabled: true, addTitle: 'At most 3 layers can be added' });
        expect(addButton().attributes('disabled')).toBeDefined();
        expect(addButton().attributes('title')).toBe('At most 3 layers can be added');
        await addButton().trigger('click');
        expect(wrapper.emitted('add')).toBeUndefined();
    });
});

describe('RasterLayerOpacityPanel', () => {
    it('keeps the visibility of the other rows when an opacity changes', async () => {
        render({ layers: [row('b.tif', { visible: false }), row('a.tif')] });
        await wrapper.find('input[aria-label="Opacity of a.tif"]').setValue('0.5');
        const [updated] = wrapper.emitted('update:layers')[0];
        expect(updated.map(l => [l.path, l.opacity, l.visible])).toEqual([['b.tif', 1, false], ['a.tif', 0.5, true]]);
    });
});

describe('RasterLayerOpacityPanel changed badge', () => {
    const badges = () => wrapper.findAll('.changed-badge');

    it('shows no badge unless the path is in changedPaths', () => {
        render();
        expect(badges()).toHaveLength(0);
        wrapper.unmount();
        render({ changedPaths: ['other.tif'] });
        expect(badges()).toHaveLength(0);
    });

    it('shows the badge, as text, on the rows of those paths only', () => {
        render({ changedPaths: ['a.tif'] });
        const rows = wrapper.findAll('.raster-opacity-row');
        expect(rows[0].find('.changed-badge').exists()).toBe(false);
        expect(rows[1].find('.changed-badge').text()).toBe('Changed since this view was saved');
    });

    it('follows changedPaths when it changes', async () => {
        render({ changedPaths: ['a.tif'] });
        await wrapper.setProps({ changedPaths: ['a.tif', 'b.tif'] });
        expect(badges()).toHaveLength(2);
        await wrapper.setProps({ changedPaths: [] });
        expect(badges()).toHaveLength(0);
    });
});

describe('RasterLayerOpacityPanel with one row', () => {
    const one = extra => render({ layers: [row('a.tif', extra)] });

    it('is shown, with its eye, slider and value', async () => {
        one({ opacity: 0.4 });
        expect(wrapper.find('.raster-opacity-panel').exists()).toBe(true);
        expect(wrapper.text()).toContain('40%');
        await eye('a.tif').trigger('click');
        expect(wrapper.emitted('toggle-visible')).toEqual([['a.tif']]);
        await wrapper.find('input[aria-label="Opacity of a.tif"]').setValue('0.5');
        expect(wrapper.emitted('update:layers')[0][0].map(l => [l.path, l.opacity])).toEqual([['a.tif', 0.5]]);
    });

    it('has no remove control, whatever the panel or the row allows', () => {
        render({ layers: [row('a.tif', { removable: true })], removable: true, removablePaths: ['a.tif'] });
        expect(removes()).toHaveLength(0);
    });

    it('has no arrows to reorder', () => {
        one();
        expect(wrapper.findAll('.order-btn')).toHaveLength(0);
        expect(wrapper.find('button[aria-label="Move layer up"]').exists()).toBe(false);
        expect(wrapper.find('button[aria-label="Move layer down"]').exists()).toBe(false);
    });

    it('keeps the plant health button, the badge and Add layer', async () => {
        render({ layers: [row('a.tif', { plantHealthCapable: true })], activePlantHealthPath: 'a.tif', canAdd: true, changedPaths: ['a.tif'] });
        const ph = wrapper.find('button[aria-label="Plant Health"]');
        expect(ph.classes()).toContain('active');
        await ph.trigger('click');
        expect(wrapper.emitted('plant-health')).toEqual([['a.tif']]);
        await addButton().trigger('click');
        expect(wrapper.emitted('add')).toHaveLength(1);
        expect(wrapper.find('.changed-badge').exists()).toBe(true);
    });

    it('shows the text of a missing row and offers to pick another file', async () => {
        render({ layers: [missing('gone.tif')], canRepick: true });
        expect(wrapper.find('.placeholder-text').text()).toBe('Missing: gone.tif');
        expect(eye('gone.tif').exists()).toBe(false);
        expect(removes()).toHaveLength(0);
        await repicks()[0].trigger('click');
        expect(wrapper.emitted('repick')).toEqual([['gone.tif']]);
    });

    it('is not shown for no rows', () => {
        render({ layers: [] });
        expect(wrapper.find('.raster-opacity-panel').exists()).toBe(false);
    });
});

describe('RasterLayerOpacityPanel with no rows', () => {
    it('shows Add layer alone when asked for (a view of a file that is not a georaster)', async () => {
        render({ layers: [], canAdd: true });
        expect(wrapper.find('.raster-opacity-panel').exists()).toBe(true);
        expect(wrapper.findAll('.raster-opacity-row')).toHaveLength(0);
        expect(wrapper.find('.layers-header').exists()).toBe(false);
        await addButton().trigger('click');
        expect(wrapper.emitted('add')).toHaveLength(1);
    });

    it('keeps Add layer disabled at the limit, with its reason', () => {
        render({ layers: [], canAdd: true, addDisabled: true, addTitle: 'A view shows at most 6 rasters' });
        expect(addButton().attributes('disabled')).toBeDefined();
        expect(addButton().attributes('title')).toBe('A view shows at most 6 rasters');
    });
});

describe('RasterLayerOpacityPanel fold', () => {
    const toggle = () => wrapper.find('.fold-toggle');
    const three = () => render({ layers: [row('c.tif'), row('b.tif', { opacity: 0.3 }), row('a.tif')], canAdd: true });

    it('opens unfolded, with a toggle that names the action', () => {
        three();
        expect(toggle().attributes('aria-expanded')).toBe('true');
        expect(toggle().attributes('aria-label')).toBe('Fold layers');
        expect(wrapper.find('.raster-opacity-panel').classes()).not.toContain('is-folded');
    });

    it('counts the layers in the title', () => {
        three();
        expect(wrapper.find('.layers-title').text()).toBe('Layers (3)');
        wrapper.unmount();
        render({ layers: [row('a.tif')] });
        expect(wrapper.find('.layers-title').text()).toBe('Layers (1)');
    });

    it('folds and unfolds, flipping aria-expanded and the name', async () => {
        three();
        await toggle().trigger('click');
        expect(toggle().attributes('aria-expanded')).toBe('false');
        expect(toggle().attributes('aria-label')).toBe('Unfold layers');
        expect(wrapper.find('.raster-opacity-panel').classes()).toContain('is-folded');
        await toggle().trigger('click');
        expect(toggle().attributes('aria-expanded')).toBe('true');
        expect(toggle().attributes('aria-label')).toBe('Fold layers');
        expect(wrapper.find('.raster-opacity-panel').classes()).not.toContain('is-folded');
    });

    it('keeps the rows mounted, with their settings, while folded', async () => {
        three();
        await toggle().trigger('click');
        expect(wrapper.findAll('.raster-opacity-row')).toHaveLength(3);
        expect(wrapper.find('input[aria-label="Opacity of b.tif"]').element.value).toBe('0.3');
        expect(addButton()).toBeDefined();
    });

    it('stays one element that is a bottom panel, so the rules for the sheets over the map still find it', () => {
        three();
        expect(wrapper.element.classList.contains('map-bottom-panel')).toBe(true);
    });
});

describe('RasterLayerOpacityPanel on a map narrower than sm', () => {
    const renderOn = (mapSize, props) => {
        wrapper = mount(RasterLayerOpacityPanel, { props: { layers: [row('b.tif'), row('a.tif')], ...props }, global: { provide: { mapSize } } });
        return wrapper;
    };
    const panel = () => wrapper.find('.raster-opacity-panel');
    const foldButton = () => wrapper.find('.fold-toggle');

    it('starts folded, so no panel covers the map on load', () => {
        renderOn(reactive({ narrow: true }));
        expect(panel().classes()).toContain('is-folded');
        expect(foldButton().attributes('aria-expanded')).toBe('false');
        expect(foldButton().attributes('aria-label')).toBe('Unfold layers');
    });

    /**
     * A phone turned to landscape (740 x 360, 844 x 390): the map is wide but low, and the open panel of layers took the
     * middle of it, where the popups of the points, which keep off it, had no room left: none showed on load.
     */
    it('starts folded on a map lower than its rail needs too (a phone turned to landscape), with its fold toggle', () => {
        renderOn(reactive({ narrow: false, short: true }));
        expect(panel().classes()).toContain('is-folded');
        expect(foldButton().attributes('aria-label')).toBe('Unfold layers');
    });

    it('starts folded whatever the device keeps for wider maps, and a press there is not kept', async () => {
        setPref(PREF.MAP_LAYERS_FOLDED, false);
        renderOn(reactive({ narrow: true }));
        expect(panel().classes()).toContain('is-folded');
        await foldButton().trigger('click');
        expect(panel().classes()).not.toContain('is-folded');
        expect(getPref(PREF.MAP_LAYERS_FOLDED, null)).toBe(false);
        wrapper.unmount();
        setPref(PREF.MAP_LAYERS_FOLDED, false);
        renderOn(reactive({ narrow: true }));
        expect(panel().classes()).toContain('is-folded');
    });

    it('starts unfolded on a map that is not narrow, and with no size class at all', () => {
        renderOn(reactive({ narrow: false }));
        expect(panel().classes()).not.toContain('is-folded');
        wrapper.unmount();
        render();
        expect(panel().classes()).not.toContain('is-folded');
    });

    it('unfolds on a press, and a map that changes size afterwards does not take the choice back', async () => {
        const size = reactive({ narrow: true });
        renderOn(size);
        await foldButton().trigger('click');
        expect(panel().classes()).not.toContain('is-folded');
        size.narrow = false;
        await nextTick();
        size.narrow = true;
        await nextTick();
        expect(panel().classes()).not.toContain('is-folded');
    });

    it('follows the map until it is used: folds when the map narrows, unfolds when it widens', async () => {
        const size = reactive({ narrow: false });
        renderOn(size);
        size.narrow = true;
        await nextTick();
        expect(panel().classes()).toContain('is-folded');
        size.narrow = false;
        await nextTick();
        expect(panel().classes()).not.toContain('is-folded');
    });

    it('keeps the rows when folded (they are hidden, not removed), so their settings stay', () => {
        renderOn(reactive({ narrow: true }), { layers: [row('b.tif', { opacity: 0.4 }), row('a.tif')] });
        expect(wrapper.find('input[aria-label="Opacity of b.tif"]').element.value).toBe('0.4');
    });
});

/**
 * A desktop map of a folder with a dozen georasters: the open panel covered half of the map, and only a phone could fold
 * it. Now every map has the fold, and a map that is not narrow keeps it on the device, so the next map opens as it was left.
 */
describe('RasterLayerOpacityPanel on a map that is not narrow', () => {
    const many = () => Array.from({ length: 12 }, (_, i) => row(`ortho_${i}.tif`));
    const renderWide = (size = reactive({ narrow: false })) => {
        wrapper = mount(RasterLayerOpacityPanel, { props: { layers: many() }, global: { provide: { mapSize: size } } });
        return wrapper;
    };
    const panel = () => wrapper.find('.raster-opacity-panel');
    const foldButton = () => wrapper.find('.fold-toggle');

    it('has the fold toggle and the count of the layers', () => {
        renderWide();
        expect(foldButton().exists()).toBe(true);
        expect(wrapper.find('.layers-title').text()).toBe('Layers (12)');
        expect(panel().classes()).not.toContain('is-folded');
    });

    it('keeps the fold on the device, so the next map opens folded, and unfolding is kept too', async () => {
        renderWide();
        await foldButton().trigger('click');
        expect(panel().classes()).toContain('is-folded');
        expect(getPref(PREF.MAP_LAYERS_FOLDED, null)).toBe(true);
        wrapper.unmount();

        renderWide();
        expect(panel().classes()).toContain('is-folded');
        expect(foldButton().attributes('aria-expanded')).toBe('false');
        expect(wrapper.findAll('.raster-opacity-row')).toHaveLength(12);
        await foldButton().trigger('click');
        expect(getPref(PREF.MAP_LAYERS_FOLDED, null)).toBe(false);
        wrapper.unmount();

        renderWide();
        expect(panel().classes()).not.toContain('is-folded');
    });

    it('follows a fold made in another panel or tab of the device', async () => {
        renderWide();
        setPref(PREF.MAP_LAYERS_FOLDED, true);
        await nextTick();
        expect(panel().classes()).toContain('is-folded');
    });

    it('folds on a map that turns narrow, and opens again as the device keeps it when the map widens', async () => {
        const size = reactive({ narrow: false });
        renderWide(size);
        size.narrow = true;
        await nextTick();
        expect(panel().classes()).toContain('is-folded');
        size.narrow = false;
        await nextTick();
        expect(panel().classes()).not.toContain('is-folded');
    });
});

describe('RasterLayerOpacityPanel layer names', () => {
    // The two mosaics of r3thermal/hat-creek, and the masked one
    const A = 'Hat_Creek_Fire_Thermal_08242018_16bit.tif';
    const B = 'Hat_Creek_Fire_Thermal_08252018_16bit.tif';
    const C = 'Hat_Creek_Fire_Thermal_08242018_16bit_masked.tif';
    const names = () => wrapper.findAll('.raster-label').map(label => label.text());

    it('shows the part of the name that differs: each of the two dates, and the masked variant with its date', () => {
        render({ layers: [row(A, { name: A }), row(B, { name: B }), row(C, { name: C })] });
        // The shared 'Hat_Creek_Fire_Thermal_' is dropped; the masked one (25 characters) is cut to 22: 11, the ellipsis, 10
        expect(names()).toEqual(['08242018_16bit.tif', '08252018_16bit.tif', '08242018_16\u2026masked.tif']);
    });

    it('keeps the whole name in the title of the label', () => {
        render({ layers: [row(A, { name: A }), row(B, { name: B })] });
        expect(wrapper.findAll('.raster-label').map(label => label.attributes('title'))).toEqual([A, B]);
    });

    it('cuts a label that is still longer than 22 characters in the middle, keeping its start (the date) and its end', () => {
        const long = 'Hat_Creek_Fire_Thermal_08242018_16bit_orthomosaic_masked.tif';
        render({ layers: [row(A, { name: A }), row(long, { name: long })] });
        // After the shared start up to '08242018_': '16bit.tif' and '16bit_orthomosaic_masked.tif' (27): 11, the ellipsis, 10
        expect(names()).toEqual(['16bit.tif', '16bit_ortho\u2026masked.tif']);
    });

    it('shows a single layer by its whole name', () => {
        render({ layers: [row('dsm.tif', { name: 'dsm.tif' })] });
        expect(names()).toEqual(['dsm.tif']);
    });
});

describe('RasterLayerOpacityPanel zoom to layer', () => {
    const zooms = () => wrapper.findAll('button[title="Zoom to layer"]');

    it('has a Zoom to layer button for each drawn row, named by the layer, and emits the path of its row', async () => {
        render();
        expect(zooms().map(b => b.attributes('aria-label'))).toEqual(['Zoom to layer: b.tif', 'Zoom to layer: a.tif']);
        await zooms()[1].trigger('click');
        expect(wrapper.emitted('zoom-to')).toEqual([['a.tif']]);
    });

    it('has none on a placeholder row, which has no layer to fit', () => {
        render({ layers: [missing('gone.tif'), row('a.tif')] });
        expect(zooms()).toHaveLength(1);
        expect(wrapper.find('button[aria-label="Zoom to layer: gone.tif"]').exists()).toBe(false);
    });
});

// A raster that is building is a row that says so, with how far the build is, and it can be zoomed to
describe('RasterLayerOpacityPanel a raster that is building', () => {
    let percent;
    const building = path => row(path, {
        placeholder: {
            kind: 'building', path, name: path, text: `Building: ${path}`, footprint: { type: 'Polygon', coordinates: [[[1, 2], [3, 2], [3, 4], [1, 2]]] },
            progress: () => percent, phase: () => 'building'
        }
    });
    const zoom = path => wrapper.find(`button[aria-label="Zoom to layer: ${path}"]`);

    it('shows the progress of the build in the row', () => {
        percent = 42;
        render({ layers: [building('new.tif')] });
        expect(wrapper.find('.placeholder-text').text()).toBe('Building 42 %: new.tif');
    });

    it('shows no number while the build reports none', () => {
        percent = null;
        render({ layers: [building('new.tif')] });
        expect(wrapper.find('.placeholder-text').text()).toBe('Building: new.tif');
    });

    // The row of a raster whose build waits for its turn says Queued, as its tile does, and Building once it runs
    it('says Queued while the build waits for its turn and Building once it runs', () => {
        let phase = 'queued';
        percent = 0;
        const waiting = path => row(path, {
            placeholder: { kind: 'building', path, text: `Queued: ${path}`, progress: () => percent, phase: () => phase }
        });
        render({ layers: [waiting('new.tif')] });
        expect(wrapper.find('.placeholder-text').text()).toBe('Queued: new.tif');

        phase = 'building';
        percent = 5;
        render({ layers: [waiting('new.tif')] });
        expect(wrapper.find('.placeholder-text').text()).toBe('Building 5 %: new.tif');

        // A layer resolved while it ran and that the BuildManager shows waiting again (a rebuild) says so
        phase = 'queued';
        render({ layers: [building('new.tif')].map(l => ({ ...l, placeholder: { ...l.placeholder, phase: () => phase } })) });
        expect(wrapper.find('.placeholder-text').text()).toBe('Queued: new.tif');
    });

    // The state is reactive (the BuildManager's): the row follows it without a new placeholder
    it('follows the build from Queued to Building to its end, and never says Queued again once it ended', async () => {
        const state = reactive({ phase: 'queued', percent: null });
        const waiting = row('w5.tif', {
            placeholder: { kind: 'building', path: 'w5.tif', name: 'w5.tif', text: 'Queued: w5.tif', progress: () => state.percent, phase: () => state.phase }
        });
        render({ layers: [waiting] });
        const text = () => wrapper.find('.placeholder-text').text();
        expect(text()).toBe('Queued: w5.tif');

        state.phase = 'building';
        state.percent = 40;
        await nextTick();
        expect(text()).toBe('Building 40 %: w5.tif');

        // It succeeded: the layer is read again and drawn; until then the row says no state it was resolved in
        state.phase = null;
        state.percent = null;
        await nextTick();
        expect(text()).toBe('w5.tif');
    });

    it('says Build failed once the build is seen to fail, not the progress it had', async () => {
        const state = reactive({ phase: 'building' });
        percent = 90;
        render({ layers: [row('w5.tif', { placeholder: { ...building('w5.tif').placeholder, phase: () => state.phase } })] });
        expect(wrapper.find('.placeholder-text').text()).toBe('Building 90 %: w5.tif');
        state.phase = 'failed';
        await nextTick();
        expect(wrapper.find('.placeholder-text').text()).toBe('Build failed: w5.tif');
    });

    // The text names the file: the name beside it took the width of the row and left the text none
    it('shows the text of a placeholder row in place of the name of the layer, and the name of a drawn row', () => {
        percent = 10;
        render({ layers: [building('new.tif'), missing('gone.tif'), row('a.tif')] });
        expect(wrapper.findAll('.raster-label').map(label => label.text())).toEqual(['a.tif']);
        expect(wrapper.findAll('.placeholder-text').map(t => t.text())).toEqual(['Building 10 %: new.tif', 'Missing: gone.tif']);
    });

    it('offers Zoom to layer, which asks for the footprint of the path', async () => {
        percent = 10;
        render({ layers: [building('new.tif'), row('a.tif')] });
        expect(zoom('new.tif').exists()).toBe(true);
        await zoom('new.tif').trigger('click');
        expect(wrapper.emitted('zoom-to')).toEqual([['new.tif']]);
    });

    it('has no Zoom to layer on a row that is missing, which has no footprint', () => {
        render({ layers: [missing('gone.tif')] });
        expect(zoom('gone.tif').exists()).toBe(false);
    });
});
