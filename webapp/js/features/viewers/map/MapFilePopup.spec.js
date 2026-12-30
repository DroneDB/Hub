import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { mount, flushPromises } from '@vue/test-utils';
import PrimeVue from 'primevue/config';
import ddb from 'ddb';
import Window from '@/components/HubWindow.vue';
import { hasOpenOverlay } from '@/composables/useOverlay';
import { thumbs } from 'ddb';
import fs from 'node:fs';
import path from 'node:path';
import Observable from 'ol/Observable';
import { useDatasetSessionStore } from '@/stores/datasetSession';

vi.mock('ddb', async importOriginal => {
    const actual = await importOriginal();
    return { ...actual, thumbs: { fetch: vi.fn(() => '/thumb.webp') } };
});

const { default: MapFilePopup } = await import('./MapFilePopup.vue');

const photo = name => ({
    path: `ddb://localhost/org/ds/${name}`,
    entry: { path: name, type: ddb.entry.type.GEOIMAGE, properties: {}, point_geom: { type: 'Point', coordinates: [9, 45, 100] } }
});

const MAP_SIZE = [1146, 891];

/** Mounts the popup over a map of MAP_SIZE (a coordinate is its own pixel) and shows `file` at `coordinate` */
async function popupOf(file, coordinate = [0, 0], maxWidth = '') {
    const target = document.createElement('div');
    target.tabIndex = -1;
    document.body.appendChild(target);
    let overlay = null;
    // OpenLayers wraps the popup in the overlay's own element, which the map puts in the page
    const map = Object.assign(new Observable(), {
        addOverlay: vi.fn(o => { overlay = o; target.appendChild(o.getElement().parentElement); }),
        removeOverlay: vi.fn(),
        getTargetElement: () => target,
        getPixelFromCoordinate: c => c,
        getSize: () => MAP_SIZE
    });
    const w = mount(MapFilePopup, { props: { map }, attachTo: document.body });
    // The width the popup reaches at a window (--ddb-popup-width), which a test has no stylesheet to give
    if (maxWidth) w.find('.image-popup').element.style.maxWidth = maxWidth;
    w.vm.show(file, coordinate);
    await flushPromises();
    return Object.assign(w, { overlay });
}

// The controls read the session of the dataset (a share link leaves some of them out)
beforeEach(() => setActivePinia(createPinia()));

describe('MapFilePopup', () => {
    it('has no Download and no Open in new tab where a share link hides the download buttons, also once the root entry comes later', async () => {
        const w = await popupOf(photo('a.jpg'));
        expect(w.find('a[title="Download"]').exists()).toBe(true);
        expect(w.find('a[title="Open in new tab"]').exists()).toBe(true);
        useDatasetSessionStore().setRootEntry({ path: 'x', properties: { sharedLink: { hideDownloads: true, expiresAt: null } } });
        await flushPromises();
        expect(w.find('a[title="Download"]').exists()).toBe(false);
        expect(w.find('a[title="Open in new tab"]').exists()).toBe(false);
        w.unmount();
    });

    it('closes when the map shows other files (another folder)', async () => {
        const a = photo('folder1/a.jpg');
        const w = await popupOf(a);
        expect(w.find('.image-popup-title').text()).toBe('a.jpg');

        expect(w.vm.closeUnlessIn([photo('folder2/b.jpg')])).toBe(true);
        await flushPromises();
        expect(w.find('.image-popup-title').text()).toBe('');
        expect(w.find('.image-popup').element.style.display).toBe('none');
        w.unmount();
    });

    it('stays open while its file is still on the map', async () => {
        const a = photo('folder1/a.jpg');
        const w = await popupOf(a);
        expect(w.vm.closeUnlessIn([photo('folder1/c.jpg'), { ...a }])).toBe(false);
        await flushPromises();
        expect(w.find('.image-popup-title').text()).toBe('a.jpg');
        w.unmount();
    });
});

describe('MapFilePopup placement', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });

    /** An element whose box on the page is left, top, width, height */
    const boxed = (element, [left, top, width, height]) => {
        vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(/** @type {DOMRect} */ ({
            left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {}
        }));
        return element;
    };

    /**
     * A map of `size` at `at` on a screen of `screen`, in a .map-container with `controls` (boxes in the pixels of the
     * map), and the popup `popupSize` big: it is shown for a point at `pixel` (a coordinate is its own pixel, and the
     * centre of the view is the middle of the map)
     */
    async function placedAt(pixel, { size = MAP_SIZE, at = [0, 0], screen = [1500, 950], controls = [], popupSize = [320, 300] } = {}) {
        vi.stubGlobal('innerWidth', screen[0]);
        vi.stubGlobal('innerHeight', screen[1]);
        vi.stubGlobal('visualViewport', undefined);
        const container = document.createElement('div');
        container.className = 'map-container';
        const target = document.createElement('div');
        const viewport = boxed(document.createElement('div'), [...at, ...size]);
        target.appendChild(viewport);
        container.appendChild(target);
        for (const [left, top, width, height] of controls) {
            const control = boxed(document.createElement('div'), [at[0] + left, at[1] + top, width, height]);
            control.className = 'ol-control';
            container.appendChild(control);
        }
        document.body.appendChild(container);
        const view = { getCenter: () => [size[0] / 2, size[1] / 2], animate: vi.fn() };
        const map = Object.assign(new Observable(), {
            size,
            addOverlay: vi.fn(o => { map.overlay = o; viewport.appendChild(o.getElement().parentElement); }),
            removeOverlay: vi.fn(),
            getTargetElement: () => target,
            getViewport: () => viewport,
            getPixelFromCoordinate: c => [...c],
            getCoordinateFromPixel: p => [...p],
            getSize: () => map.size,
            getView: () => view
        });
        const sizeOf = index => function () { return this.classList.contains('image-popup') ? popupSize[index] : 0; };
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(sizeOf(0));
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(sizeOf(1));
        const w = mount(MapFilePopup, { props: { map }, attachTo: document.body });
        w.find('.image-popup').element.style.maxWidth = `${popupSize[0]}px`;
        w.vm.show(photo('a.jpg'), pixel);
        await flushPromises();
        const overlay = map.overlay;
        return Object.assign(w, { map, view, overlay, placement: () => [overlay.getPositioning(), overlay.getOffset()] });
    }

    it('opens right of its point and above it where the map has room', async () => {
        const w = await placedAt([100, 450]);
        expect(w.placement()).toEqual(['bottom-left', [150, -150]]);
        expect(w.view.animate).not.toHaveBeenCalled();
        w.unmount();
    });

    it('opens left of its point where its right side would reach into the toolbar rail', async () => {
        const stands = async x => {
            const w = await placedAt([x, 450]);
            const placement = w.placement();
            w.unmount();
            return placement;
        };
        // The point at 1000: 1000 + 150 + 320 = 1470, past the 1082 where the rail begins
        expect(await stands(1000)).toEqual(['bottom-right', [-150, -150]]);
        // The last point that fits: its right side ends on the rail
        expect(await stands(1082 - 150 - 320)).toEqual(['bottom-left', [150, -150]]);
        expect(await stands(1082 - 150 - 320 + 1)).toEqual(['bottom-right', [-150, -150]]);
    });

    /**
     * A desktop, a photo near the top left of the map: the popup stood above its point, 150 px up, and the map's own pan
     * was left to bring it into view; with the photo loaded its header (Open, Download, Close) ended above the map, under
     * the page header. It goes below its point where there is no room above it, whole in the map, and the map stays.
     */
    it('goes below its point where there is no room above it, whole in the map, with no move of the map', async () => {
        const w = await placedAt([100, 120]);
        expect(w.placement()).toEqual(['top-left', [150, 150]]);
        expect(w.view.animate).not.toHaveBeenCalled();
        w.unmount();
    });

    /**
     * A phone turned to landscape, 740 x 360: the dataset map is 563 x 224 at 177, 136; zoom and selection buttons on its
     * left (8 to 56 across, 8 to 216 down), two buttons at the top in the middle (280 to 330, 8 to 56) and the rail on
     * its right. The popup (320 wide, 269 high with its photo) was taller than the map and ran 79 px past the screen, over
     * the zoom out, selection and settings buttons.
     */
    it('is never taller than the room the controls leave it in the part of the map on the screen, and is moved there off them', async () => {
        const controls = [[8, 8, 48, 208], [280, 8, 50, 48], [507, 8, 48, 208]];
        const w = await placedAt([20, 112], { size: [563, 224], at: [177, 136], screen: [740, 360], controls, popupSize: [320, 152] });
        // 320 px across, off the left buttons and the rail (64 to 499), always meet the buttons at the top: the room is from
        // 56 + 8 down to 224 less 8, 152 px
        expect(w.find('.image-popup').element.style.getPropertyValue('--map-overlay-room')).toBe('152px');
        // No room above its point: below it, 262 to 414 down, past the map; it is moved to the nearest place that is whole
        // and off the controls: under the buttons at the top, 64 down (198 up), where it is across (170 to 490). The map
        // stays, with the photo where the user tapped it
        expect(w.placement()).toEqual(['top-left', [150, 150 - 198]]);
        expect(w.view.animate).not.toHaveBeenCalled();
        w.unmount();
    });

    it('is placed again, whole in the map, when the map changes size, not after a move of the user', async () => {
        const w = await placedAt([100, 600]);
        // The user drags its point near the top: the popup follows its point as it is (placed again, it would go below)
        const toPixel = w.map.getPixelFromCoordinate;
        w.map.getPixelFromCoordinate = () => [100, 100];
        w.map.dispatchEvent({ type: 'moveend' });
        await flushPromises();
        expect(w.placement()).toEqual(['bottom-left', [150, -150]]);
        w.map.getPixelFromCoordinate = toPixel;
        // A phone turned: the map is 400 high, and the popup above its point at 600 (150 to 450) runs past it
        w.map.size = [1146, 400];
        vi.spyOn(w.map.getViewport(), 'getBoundingClientRect').mockReturnValue(/** @type {DOMRect} */ ({
            left: 0, top: 0, width: 1146, height: 400, right: 1146, bottom: 400, x: 0, y: 0, toJSON() {}
        }));
        w.map.dispatchEvent({ type: 'moveend' });
        await flushPromises();
        // Moved up into the map, 8 px inside its bottom: 450 - 400 + 8 px
        expect(w.placement()).toEqual(['bottom-left', [150, -150 - 58]]);
        expect(w.view.animate).not.toHaveBeenCalled();
        w.unmount();
    });

    it('keeps the place the user dragged it to', async () => {
        const w = await placedAt([100, 450]);
        const header = w.find('.image-popup-header').element;
        header.setPointerCapture = vi.fn();
        header.hasPointerCapture = () => false;
        header.dispatchEvent(Object.assign(new MouseEvent('pointerdown', { button: 0, clientX: 300, clientY: 200, bubbles: true }), { pointerId: 1 }));
        header.dispatchEvent(Object.assign(new MouseEvent('pointermove', { clientX: 340, clientY: 220, bubbles: true }), { pointerId: 1 }));
        header.dispatchEvent(Object.assign(new MouseEvent('pointerup', { clientX: 340, clientY: 220, bubbles: true }), { pointerId: 1 }));
        expect(w.overlay.getOffset()).toEqual([190, -130]);
        w.map.size = [1146, 800];
        w.map.dispatchEvent({ type: 'moveend' });
        await flushPromises();
        expect(w.overlay.getOffset()).toEqual([190, -130]);
        w.unmount();
    });
});

describe('MapFilePopup layer', () => {
    const source = fs.readFileSync(path.join(__dirname, 'MapFilePopup.vue'), 'utf8');
    const css = fs.readFileSync(path.join(__dirname, '../../../../css/ol-controls.css'), 'utf8');

    it('is above the toolbar zones of the map, so a Close button under a control still takes the click', () => {
        // Unscoped (the container is OpenLayers'), after the scoped block
        const unscoped = source.slice(source.lastIndexOf('<style>'));
        expect(unscoped).toMatch(/\.ol-overlay-container:has\(> \.image-popup\)\s*\{\s*z-index:\s*2;/);
        // The zones are at 1 (and the container of the controls, which holds the popup too, at the layer of the controls)
        expect(/\.ol-zone \{[^}]*z-index:\s*1;/.test(css)).toBe(true);
    });
});

describe('MapFilePopup in the overlay stack', () => {
    const escape = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

    it('closes on Escape and tells the map the user closed it', async () => {
        const w = await popupOf(photo('a.jpg'));
        escape();
        await flushPromises();
        expect(w.find('.image-popup').element.style.display).toBe('none');
        expect(w.emitted('dismiss')).toHaveLength(1);
        escape();
        expect(w.emitted('dismiss')).toHaveLength(1);
        w.unmount();
    });

    it('gives the keyboard back to the map when its Close button closes it', async () => {
        const w = await popupOf(photo('a.jpg'));
        const close = w.find('.image-popup-close');
        close.element.focus();
        await close.trigger('click');
        await flushPromises();
        expect(w.emitted('dismiss')).toHaveLength(1);
        expect(document.activeElement).toBe(w.props('map').getTargetElement());
        w.unmount();
    });

    it('stays open when Escape closes a dialog above it', async () => {
        const w = await popupOf(photo('a.jpg'));
        const dialog = mount(Window, { props: { visible: true, title: 'Above' }, attachTo: document.body, global: { plugins: [PrimeVue] } });
        escape();
        await flushPromises();
        expect(dialog.emitted('close')).toHaveLength(1);
        expect(w.emitted('dismiss')).toBeUndefined();
        expect(w.find('.image-popup-title').text()).toBe('a.jpg');
        dialog.unmount();
        w.unmount();
    });

    describe('in a hidden map tab', () => {
        // What a browser reports: the popup's box, gone under a tab hidden with display: none
        const observers = [];
        class FakeResizeObserver {
            constructor(callback) { this.callback = callback; observers.push(this); }
            observe() {}
            disconnect() {}
        }
        afterEach(() => {
            vi.unstubAllGlobals();
            observers.length = 0;
        });

        it('is off the stack: Escape is not taken, and no overlay is open', async () => {
            vi.stubGlobal('ResizeObserver', FakeResizeObserver);
            const w = await popupOf(photo('a.jpg'));
            expect(hasOpenOverlay()).toBe(true);
            observers.forEach(o => o.callback([{ contentRect: { width: 0, height: 0 } }]));
            await flushPromises();
            expect(hasOpenOverlay()).toBe(false);
            escape();
            expect(w.emitted('dismiss')).toBeUndefined();
            expect(w.find('.image-popup-title').text()).toBe('a.jpg');

            // The tab is shown again: the popup is back on the stack
            observers.forEach(o => o.callback([{ contentRect: { width: 260, height: 200 } }]));
            await flushPromises();
            escape();
            expect(w.emitted('dismiss')).toHaveLength(1);
            w.unmount();
        });
    });
});

describe('MapFilePopup photo size', () => {
    afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); thumbs.fetch.mockClear(); });

    /** The popup is `maxWidth` CSS px wide at most (--ddb-popup-width: jsdom has no layout) */
    async function requestedSize(maxWidth, ratio) {
        vi.stubGlobal('devicePixelRatio', ratio);
        const real = globalThis.getComputedStyle.bind(globalThis);
        vi.spyOn(globalThis, 'getComputedStyle').mockImplementation((el, ...rest) => (
            el?.classList?.contains('image-popup') ? { maxWidth: `${maxWidth}px` } : real(el, ...rest)));
        const w = await popupOf(photo('a.jpg'));
        const size = thumbs.fetch.mock.calls.at(-1)[1];
        w.unmount();
        return size;
    }

    it('asks for the drawn width times the pixel ratio: a 422 px popup is 512 px at ratio 1 and 1024 px at ratio 2', async () => {
        expect(await requestedSize(422, 1)).toBe(512);
        expect(await requestedSize(422, 2)).toBe(1024);
    });

    it('asks for 1024 px for the 640 px popup of a 4K screen at ratio 1 (not the fixed 512 px)', async () => {
        expect(await requestedSize(640, 1)).toBe(1024);
    });

    it('takes the widest popup (640 px) when its width cannot be measured', async () => {
        vi.stubGlobal('devicePixelRatio', 1);
        const w = await popupOf(photo('a.jpg'));
        expect(thumbs.fetch.mock.calls.at(-1)[1]).toBe(1024);
        w.unmount();
    });

    it('takes its width from the popup token and its photo height from the viewport', () => {
        const css = fs.readFileSync(path.join(__dirname, 'MapFilePopup.vue'), 'utf8').split('<style')[1];
        expect(css).toMatch(/max-width:\s*min\(var\(--ddb-popup-width\),\s*calc\(100vw - 2rem\)\)/);
        expect(css).toMatch(/max-height:\s*min\(clamp\(15rem,\s*25vh,\s*28rem\),\s*var\(--image-popup-photo-room, 28rem\)\)/);
        // The 20rem limit of before
        expect(css).not.toMatch(/max-width:\s*min\(20rem/);
    });
});

describe('MapFilePopup of a video', () => {
    const video = properties => ({
        path: 'ddb://localhost/org/ds/clip.mp4',
        entry: { path: 'clip.mp4', hash: 'h', type: ddb.entry.type.GEOVIDEO, properties, point_geom: { type: 'Point', coordinates: [9, 45, 100] } }
    });
    const facts = w => Object.fromEntries(w.findAll('dt').map(term => [term.text(), term.element.nextElementSibling.textContent]));

    it('says what is known of the video, with its cover as a picture, and asks for none without one', async () => {
        thumbs.fetch.mockClear();
        const without = await popupOf(video({ duration: 75.4, width: 3840, height: 2160, make: 'DJI', model: 'M3T', telemetry: 'srt', altitudeKind: 'absolute' }));
        expect(facts(without)).toEqual({
            Duration: '1:15', Resolution: '3840 x 2160', Model: 'DJI M3T', 'Telemetry source': 'SRT file', 'Altitude reference': 'reported by the drone'
        });
        expect(without.find('img').exists()).toBe(false);
        expect(thumbs.fetch).not.toHaveBeenCalled();
        without.unmount();

        // The thumbnail of a video with flight data shows once its track is built, as for every type that has a build
        const built = video({ hasCover: true });
        built.entry.artifacts = [{ role: 'video.track', url: '/build/h/video/track.geojson' }];
        const covered = await popupOf(built);
        expect(covered.find('img').attributes('src')).toBe('/thumb.webp');
        covered.unmount();
    });

    it('asks the map to play its video, and closes', async () => {
        const file = video({});
        const w = await popupOf(file);
        await w.find('button[aria-label="Play video"]').trigger('click');
        expect(w.emitted('playVideo')).toEqual([[file]]);
        expect(w.find('.image-popup').element.style.display).toBe('none');
        w.unmount();
    });
});
