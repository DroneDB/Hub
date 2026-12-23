import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import MapToolbar from './MapToolbar.vue';

const COMPARE = 'button[aria-label^="Compare"]';
let zones;
let wrapper;

beforeEach(() => {
    zones = { topRight: document.createElement('div'), topCenter: document.createElement('div') };
    document.body.append(zones.topRight, zones.topCenter);
});

afterEach(() => {
    wrapper?.unmount();
    zones.topRight.remove();
    zones.topCenter.remove();
});

const render = props => {
    wrapper = mount(MapToolbar, { props: { zones, ...props } });
    return zones.topCenter.querySelector(COMPARE);
};

describe('MapToolbar compare button', () => {
    it('is not shown when the map has no georaster', () => {
        expect(render({ rasterCount: 0, canCompare: false })).toBeNull();
    });

    it('with one georaster it asks for another to compare to', async () => {
        const button = render({ rasterCount: 1, canCompare: false });
        expect(button).not.toBeNull();
        expect(button.disabled).toBe(false);
        expect(button.getAttribute('aria-label')).toBe('Compare to another georaster');
        button.click();
        expect(wrapper.emitted('compare-to')).toHaveLength(1);
        expect(wrapper.emitted('toggle-split')).toBeUndefined();
    });

    it('with two georasters or more it splits the map between them', () => {
        const button = render({ rasterCount: 2, canCompare: true });
        expect(button.getAttribute('aria-label')).toBe('Compare georasters side by side');
        button.click();
        expect(wrapper.emitted('toggle-split')).toHaveLength(1);
        expect(wrapper.emitted('compare-to')).toBeUndefined();
    });

    it('without pickToCompare (a view) is only the split toggle: none with one georaster, the toggle from two', () => {
        expect(render({ rasterCount: 1, canCompare: false, pickToCompare: false })).toBeNull();
        wrapper.unmount();
        const button = render({ rasterCount: 2, canCompare: true, pickToCompare: false });
        expect(button.getAttribute('aria-label')).toBe('Compare georasters side by side');
        button.click();
        expect(wrapper.emitted('toggle-split')).toHaveLength(1);
        expect(wrapper.emitted('compare-to')).toBeUndefined();
    });

    it('is not shown where the map has no compare (a single-file map)', () => {
        expect(render({ rasterCount: 1, canCompare: false, splitToggle: false })).toBeNull();
    });

    it('on an embedded map splits the georasters it has but does not pick another one', () => {
        const renderEmbedded = props => {
            wrapper = mount(MapToolbar, { props: { zones, ...props }, global: { provide: { embed: true } } });
            return zones.topCenter.querySelector(COMPARE);
        };
        expect(renderEmbedded({ rasterCount: 1, canCompare: false })).toBeNull();
        wrapper.unmount();
        const split = renderEmbedded({ rasterCount: 2, canCompare: true });
        expect(split.getAttribute('aria-label')).toBe('Compare georasters side by side');
    });
});

describe('MapToolbar timeline button', () => {
    const timeline = () => zones.topCenter.querySelector('button[aria-label="Timeline"]');
    const mountWith = props => { wrapper = mount(MapToolbar, { props: { zones, rasterCount: 3, canCompare: true, ...props } }); };

    // Only a view with two visible layers or more has it (MapCore decides: no view, no button)
    it.each([
        ['a view with two visible layers or more', { timelineToggle: true }, true],
        ['the dataset map, or a view with fewer visible layers', { timelineToggle: false }, false]
    ])('is shown for %s', (_, props, shown) => {
        mountWith(props);
        expect(timeline() !== null).toBe(shown);
    });

    it('is a toggle that says whether the timeline is on, and asks for the change', () => {
        mountWith({ timelineToggle: true });
        expect(timeline().getAttribute('aria-pressed')).toBe('false');
        timeline().click();
        expect(wrapper.emitted('toggle-timeline')).toHaveLength(1);
        wrapper.unmount();
        mountWith({ timelineToggle: true, timelineOn: true });
        expect(timeline().getAttribute('aria-pressed')).toBe('true');
        expect(timeline().classList).toContain('active');
    });

    it('stands beside the compare button in the top centre', () => {
        mountWith({ timelineToggle: true });
        const group = zones.topCenter.querySelector('.ol-map-display-buttons');
        expect(group.contains(timeline())).toBe(true);
        expect(group.contains(zones.topCenter.querySelector(COMPARE))).toBe(true);
    });

    it('is the only button of the group on a map that has no compare and no display options', () => {
        mountWith({ timelineToggle: true, splitToggle: false, displayOptions: false });
        expect(timeline()).not.toBeNull();
        expect(zones.topCenter.querySelector(COMPARE)).toBeNull();
    });

    it('says in the title of the tools that opening one turns it off', () => {
        mountWith({ timelineToggle: true, timelineOn: true, analysisEntry: { path: 'dsm.tif' } });
        expect(zones.topRight.querySelector('[data-testid="stockpile-toolbar-btn"]').title).toBe('Stockpile Volume (turns off the timeline)');
    });
});

describe('MapToolbar compare button over the limit of the split', () => {
    const REASON = 'Side by side compare takes at most 6 rasters';
    const mountWith = props => {
        wrapper = mount(MapToolbar, { props: { zones, rasterCount: 8, canCompare: false, pickToCompare: false, ...props } });
        return zones.topCenter.querySelector(COMPARE);
    };

    it('stays, off, with the reason in its title, and does nothing when pressed', () => {
        const button = mountWith({ splitUnavailableReason: REASON });
        expect(button).not.toBeNull();
        expect(button.title).toContain(REASON);
        expect(button.getAttribute('aria-disabled')).toBe('true');
        button.click();
        expect(wrapper.emitted('toggle-split')).toBeUndefined();
        expect(wrapper.emitted('compare-to')).toBeUndefined();
    });

    it('is not there for a view with that many layers when nothing says why', () => {
        expect(mountWith({})).toBeNull();
    });
});

describe('MapToolbar analysis buttons', () => {
    const DEM = { path: 'odm_dem/dsm.tif' };
    const button = id => zones.topRight.querySelector(`[data-testid="${id}"]`);
    const mountWith = props => { wrapper = mount(MapToolbar, { props: { zones, analysisEntry: DEM, ...props } }); };

    it('are enabled with several georasters on the map, whatever their number', () => {
        mountWith({ rasterCount: 3, canCompare: true });
        for (const id of ['raster-analysis-toolbar-btn', 'stockpile-toolbar-btn']) {
            expect(button(id).disabled).toBe(false);
            expect(button(id).title).not.toMatch(/single georaster/i);
        }
    });

    it('can be pressed in split compare, and the title says that it turns split compare off', () => {
        mountWith({ rasterCount: 2, canCompare: true, splitMode: true });
        expect(button('stockpile-toolbar-btn').disabled).toBe(false);
        expect(button('stockpile-toolbar-btn').title).toBe('Stockpile Volume (turns off split compare)');
        expect(button('raster-analysis-toolbar-btn').disabled).toBe(false);
        expect(button('raster-analysis-toolbar-btn').title).toBe('Raster Analysis (turns off split compare)');
    });

    // The pile is a heap, not the stack of layers, the split of Compare or the hills Raster Analysis had too
    it('have a heap for the Stockpile button, apart from the glyphs of Raster Analysis and of Compare', () => {
        mountWith({ rasterCount: 2, canCompare: true });
        expect(button('stockpile-toolbar-btn').querySelector('i').className).toBe('ddb-icon ddb-icon-stockpile');
        expect(button('raster-analysis-toolbar-btn').querySelector('i').className).toBe('ddb-icon ddb-icon-raster-analysis');
        expect(zones.topCenter.querySelector(COMPARE).querySelector('i').className).toBe('ddb-icon ddb-icon-compare');
    });

    it('ask for their panel', () => {
        mountWith({ rasterCount: 1 });
        button('stockpile-toolbar-btn').click();
        button('raster-analysis-toolbar-btn').click();
        expect(wrapper.emitted('analysis')).toEqual([['stockpile'], ['rasterAnalysis']]);
    });

    it('are hidden when the map has no analysis entry (no elevation raster, or split mode)', () => {
        mountWith({ rasterCount: 2, analysisEntry: null });
        expect(button('stockpile-toolbar-btn')).toBeNull();
        expect(button('raster-analysis-toolbar-btn')).toBeNull();
    });
});

describe('MapToolbar copy link', () => {
    const copyLink = () => zones.topRight.querySelector('button[aria-label="Copy link"]');
    const mountWith = (props, embed) => {
        wrapper = mount(MapToolbar, { props: { zones, ...props }, global: embed === undefined ? {} : { provide: { embed } } });
    };

    it('has Copy link on the map viewer, and not unless asked (the dataset map)', () => {
        mountWith({ copyLink: true });
        expect(copyLink().title).toBe('Copy link');
        wrapper.unmount();
        mountWith({});
        expect(copyLink()).toBeNull();
    });

    it('asks to copy the link', () => {
        mountWith({ copyLink: true });
        copyLink().click();
        expect(wrapper.emitted('copy-link')).toHaveLength(1);
    });

    it('marks Copy link as the control of the map link panel, apart from the test ids', () => {
        mountWith({ copyLink: true });
        expect(copyLink().matches('[data-map-link-toggle]')).toBe(true);
        expect(zones.topRight.querySelectorAll('[data-map-link-toggle]')).toHaveLength(1);
    });

    it('has no Copy link on an embedded map, and keeps it when the app says the map is not embedded', () => {
        mountWith({ copyLink: true }, true);
        expect(copyLink()).toBeNull();
        expect(zones.topRight.querySelector('button[aria-label="Reset View"]')).not.toBeNull();
        wrapper.unmount();
        mountWith({ copyLink: true }, false);
        expect(copyLink()).not.toBeNull();
    });
});

const labels = () => [...zones.topRight.querySelectorAll('button')].map(b => b.getAttribute('aria-label'));
const railButton = label => zones.topRight.querySelector(`button[aria-label="${label}"]`);

describe('MapToolbar save buttons', () => {
    const mountWith = props => {
        wrapper = mount(MapToolbar, { props: { zones, canSaveView: true, ...props } });
    };

    it.each([
        ['a map with no view to save (a reader, the dataset map)', { canSaveView: false, savedView: true }, []],
        ['a new view', {}, ['Save view']],
        ['a saved view', { savedView: true }, ['Save view', 'Save as new view']]
    ])('are, for %s, %o', (_, props, expected) => {
        mountWith(props);
        expect(labels().filter(label => label.startsWith('Save'))).toEqual(expected);
    });

    it('ask to save, and to save as new, and say what they do', () => {
        mountWith({ savedView: true });
        expect(railButton('Save view').title).toBe('Save the changes to this view');
        railButton('Save view').click();
        railButton('Save as new view').click();
        expect(wrapper.emitted('save')).toHaveLength(1);
        expect(wrapper.emitted('save-as-new')).toHaveLength(1);
    });

    it('mark Save view with a dot only while there is something to save', async () => {
        mountWith({ savedView: true });
        expect(railButton('Save view').classList).not.toContain('unsaved');
        await wrapper.setProps({ unsaved: true });
        expect(railButton('Save view').classList).toContain('unsaved');
        expect(railButton('Save as new view').classList).not.toContain('unsaved');
    });

    it('are off and busy while a save runs, and ask for nothing', () => {
        mountWith({ savedView: true, saving: true });
        for (const label of ['Save view', 'Save as new view']) {
            expect(railButton(label).disabled).toBe(true);
            expect(railButton(label).getAttribute('aria-busy')).toBe('true');
            railButton(label).click();
        }
        expect(wrapper.emitted('save')).toBeUndefined();
        expect(wrapper.emitted('save-as-new')).toBeUndefined();
    });
});

describe('MapToolbar on a map narrower than sm', () => {
    // A writer on the map viewer with everything on: the analysis tools and the report
    const mountOn = props => {
        wrapper = mount(MapToolbar, {
            props: { zones, copyLink: true, report: true, canSaveView: true, savedView: true, analysisEntry: { path: 'dsm.tif' }, rasterCount: 1, ...props },
            global: { plugins: [PrimeVue], provide: { mapSize: { narrow: true } } },
            attachTo: document.body
        });
    };
    const more = () => railButton('View actions');
    const items = () => [...document.body.querySelectorAll('[role="menuitem"]')];
    const openMenu = async () => {
        more().click();
        await flushPromises();
    };

    it('keeps the rail at 6 buttons with the Measure toggle: the saves, Report and Copy link are in one menu', () => {
        // Fullscreen is offered where the browser has it, as here
        HTMLElement.prototype.requestFullScreen = () => {};
        mountOn();
        delete HTMLElement.prototype.requestFullScreen;
        expect(labels()).toEqual(['View actions', 'Reset View', 'Fullscreen', 'Raster Analysis', 'Stockpile Volume']);
        expect(labels().length + 1).toBeLessThanOrEqual(6);
        expect(more().getAttribute('aria-haspopup')).toBe('true');
        expect(more().getAttribute('aria-expanded')).toBe('false');
    });

    it('has in the menu the saves, Report and Copy link, which ask for what their buttons do', async () => {
        mountOn();
        for (const at of [0, 1, 2, 3]) {
            await openMenu();
            expect(items().map(i => i.textContent.trim())).toEqual(['Save view', 'Save as new view', 'Report', 'Copy link']);
            items()[at].querySelector('.p-menu-item-link').click();
            await flushPromises();
        }
        for (const event of ['save', 'save-as-new', 'report', 'copy-link']) expect(wrapper.emitted(event), event).toHaveLength(1);
    });

    it('highlights the menu button while there is something to save, and shows it busy while a save runs', async () => {
        mountOn({ unsaved: true });
        expect(more().classList).toContain('unsaved');
        await wrapper.setProps({ saving: true });
        expect(more().getAttribute('aria-busy')).toBe('true');
        await openMenu();
        expect(items().slice(0, 2).map(i => i.getAttribute('aria-disabled'))).toEqual(['true', 'true']);
    });

    it('has no menu for a reader, whose Copy link stays in the rail', () => {
        mountOn({ canSaveView: false, report: false });
        expect(more()).toBeNull();
        expect(railButton('Copy link')).not.toBeNull();
    });
});

describe('MapToolbar Save map image button', () => {
    const image = () => zones.topRight.querySelector('button[aria-label="Save map image"]');
    const mountWith = (props, provide = {}) => {
        wrapper = mount(MapToolbar, { props: { zones, saveImage: true, ...props }, global: { provide } });
    };

    it('is in the rail when asked, and asks for the picture when pressed', () => {
        mountWith({});
        image().click();
        expect(wrapper.emitted('save-image')).toHaveLength(1);
    });

    it.each([
        ['it is not asked for', { props: { saveImage: false }, provide: {} }],
        ['the map is embedded', { props: {}, provide: { embed: true } }],
        ['the map is narrower than sm', { props: {}, provide: { mapSize: { narrow: true } } }]
    ])('is not shown when %s', (_, { props, provide }) => {
        mountWith(props, provide);
        expect(image()).toBeNull();
    });

    it('is off in split compare, with the reason in its title, and asks for nothing', () => {
        mountWith({ splitMode: true, canCompare: true, rasterCount: 2 });
        expect(image().getAttribute('aria-disabled')).toBe('true');
        expect(image().classList).toContain('disabled');
        expect(image().title).toMatch(/split compare/i);
        image().click();
        expect(wrapper.emitted('save-image')).toBeUndefined();
    });

    it('shows progress while the picture is made, and asks for no second one', () => {
        mountWith({ imageBusy: true });
        expect(image().getAttribute('aria-busy')).toBe('true');
        expect(image().querySelector('i').className).toContain('fa-spin');
        image().click();
        expect(wrapper.emitted('save-image')).toBeUndefined();
    });
});

describe('MapToolbar glyphs', () => {
    it('are one glyph of the set per button, each for its meaning', async () => {
        const icons = await import('@/libs/glyphs');
        wrapper = mount(MapToolbar, {
            props: { zones, canSaveView: true, savedView: true, copyLink: true, analysisEntry: { path: 'odm_dem/dsm.tif' }, rasterCount: 2, canCompare: true }
        });
        const shown = zone => Object.fromEntries([...zone.querySelectorAll('button')].map(b => [b.getAttribute('aria-label'), b.querySelector('i').className]));
        const topRight = shown(zones.topRight);
        // Fullscreen is offered where the browser has it
        const { Fullscreen: fullscreen, ...others } = topRight;
        if (fullscreen !== undefined) expect(fullscreen).toBe(icons.FULLSCREEN_ICON);
        expect(others).toEqual({
            'Save view': icons.VIEWS_ICON,
            'Save as new view': icons.SAVE_NEW_VIEW_ICON,
            'Reset View': icons.RESET_VIEW_ICON,
            'Copy link': icons.COPY_LINK_ICON,
            'Raster Analysis': icons.RASTER_ANALYSIS_ICON,
            'Stockpile Volume': icons.STOCKPILE_ICON
        });
        expect(shown(zones.topCenter)).toEqual({
            'Show direction and speed indicators': icons.DIRECTION_ICON,
            'Show drone flight path': icons.FLIGHT_PATH_ICON,
            'Compare georasters side by side': icons.COMPARE_ICON
        });
    });
});

describe('MapToolbar fullscreen button', () => {
    afterEach(() => {
        delete HTMLElement.prototype.requestFullScreen;
        delete document.fullscreenElement;
    });

    it('says what it does next, as the button of the viewers does: Fullscreen, then Exit fullscreen', async () => {
        // The browser can show an element in full screen (supportsFullScreen asks the body)
        HTMLElement.prototype.requestFullScreen = () => {};
        const icons = await import('@/libs/glyphs');
        wrapper = mount(MapToolbar, { props: { zones } });
        const button = () => zones.topRight.querySelector('button[aria-pressed]');
        expect([button().getAttribute('aria-label'), button().title, button().getAttribute('aria-pressed')]).toEqual(['Fullscreen', 'Fullscreen', 'false']);
        expect(button().querySelector('i').className).toBe(icons.FULLSCREEN_ICON);

        Object.defineProperty(document, 'fullscreenElement', { value: document.body, configurable: true });
        document.dispatchEvent(new Event('fullscreenchange'));
        await flushPromises();
        expect([button().getAttribute('aria-label'), button().title, button().getAttribute('aria-pressed')]).toEqual(['Exit fullscreen', 'Exit fullscreen', 'true']);
        expect(button().querySelector('i').className).toBe(icons.EXIT_FULLSCREEN_ICON);
        // The map does the switch (it fits its size after it)
        button().click();
        expect(wrapper.emitted('fullscreen')).toHaveLength(1);
    });
});
