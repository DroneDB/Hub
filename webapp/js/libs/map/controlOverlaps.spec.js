/**
 * The check of the controls of a map page: which cover one another and which do not take a click at their centre. The
 * boxes are those Chromium gave the standalone map of an orthophoto on a phone turned to landscape (740 x 360, the map
 * from 132 to 360), where the Measure toggle of the rail was past its end, under the attribution button, and after the
 * rail put it in a column of its own.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { controlOverlaps, mapPageControls, shownBox, controlName } from './controlOverlaps';

/** @type {Element[]} what is drawn, the last on top */
let painted = [];

/** Gives an element the box [left, top, right, bottom] of the window, as a browser that laid it out would. */
function place(element, [left, top, right, bottom]) {
    const rect = /** @type {DOMRect} */ ({ left, top, right, bottom, width: right - left, height: bottom - top, x: left, y: top, toJSON() {} });
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(rect);
    vi.spyOn(element, 'getClientRects').mockReturnValue(/** @type {any} */ (right > left && bottom > top ? [rect] : []));
    painted.push(element);
    return element;
}

/** An element of `tag` with `attributes` in `parent`, at `box` */
function add(parent, tag, attributes, box) {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    parent.appendChild(element);
    return box ? place(element, box) : element;
}

/** The browser's hit test: the topmost element drawn at a point, where it is not clipped away */
const hitTest = (x, y) => [...painted].reverse().find(element => {
    const box = shownBox(element);
    return box && x >= box.left && x < box.right && y >= box.top && y < box.bottom;
}) ?? null;

/** A map of the page at 740 x 360: its zoom, the rail with the map's four buttons and the Measure toggle, the settings and the attribution */
function landscapeMap({ measureAt }) {
    const container = add(document.body, 'div', { class: 'map-container' }, [0, 132, 740, 360]);
    const zoom = add(container, 'div', { class: 'ol-zoom ol-control' }, [8, 140, 56, 224]);
    add(zoom, 'button', { 'aria-label': 'Zoom in' }, [16, 148, 48, 180]);
    add(zoom, 'button', { 'aria-label': 'Zoom out' }, [16, 184, 48, 216]);
    // The rail ends 4rem above the bottom of the map, at 296
    const rail = add(container, 'div', { class: 'ol-zone ol-zone-top-right' }, [measureAt === 'past the end' ? 684 : 628, 140, 732, 296]);
    if (measureAt === 'past the end') rail.style.overflowY = 'auto';
    const buttons = add(rail, 'div', { class: 'ol-map-buttons ol-control' }, [684, 140, 732, 296]);
    ['Back to Dataset', 'Reset View', 'Fullscreen', 'Copy link'].forEach((label, i) => add(buttons, 'button', { 'aria-label': label }, [692, 148 + 36 * i, 724, 180 + 36 * i]));
    const measure = measureAt === 'past the end' ? [684, 304, 732, 352] : [628, 140, 676, 188];
    const toggle = add(rail, 'div', { class: 'ol-control ol-measure-toggle' }, measure);
    add(toggle, 'button', { 'aria-label': 'Measure' }, [measure[0] + 8, measure[1] + 8, measure[2] - 8, measure[3] - 8]);
    const settings = add(container, 'div', { class: 'ol-settings ol-control' }, [8, 304, 56, 352]);
    add(settings, 'button', { 'aria-label': 'Map Settings' }, [16, 312, 48, 344]);
    const attribution = add(container, 'div', { class: 'ol-attribution ol-control' }, [684, 304, 732, 352]);
    add(attribution, 'button', { 'aria-label': 'Attributions' }, [692, 312, 724, 344]);
    return container;
}

describe('controlOverlaps', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        painted = [];
        document.body.replaceChildren();
    });

    const screen = () => {
        vi.stubGlobal('innerWidth', 740);
        vi.stubGlobal('innerHeight', 360);
    };

    it('finds the Measure toggle of a rail that ran past its end: out of sight, the attribution button at its centre', () => {
        screen();
        const report = controlOverlaps(landscapeMap({ measureAt: 'past the end' }), { elementFromPoint: hitTest });
        expect(report.controls.map(c => c.name)).toEqual([
            'Zoom in', 'Zoom out', 'Back to Dataset', 'Reset View', 'Fullscreen', 'Copy link', 'Measure', 'Map Settings', 'Attributions'
        ]);
        // Clipped by the rail, which scrolls: none of it is on the screen, and its box is the attribution button's
        expect(report.controls.find(c => c.name === 'Measure').shown).toBeNull();
        expect(report.blocked).toEqual([{ name: 'Measure', by: 'Attributions', clipped: true }]);
        // A control out of sight covers nothing
        expect(report.overlaps).toEqual([]);
    });

    it('finds nothing once the rail puts the Measure toggle in a column of its own', () => {
        screen();
        const report = controlOverlaps(landscapeMap({ measureAt: 'a column of its own' }), { elementFromPoint: hitTest });
        expect(report.controls).toHaveLength(9);
        expect(report.overlaps).toEqual([]);
        expect(report.blocked).toEqual([]);
    });

    it('reports a control cut by a box that clips it, even where its centre still takes the click', () => {
        vi.stubGlobal('innerWidth', 844);
        vi.stubGlobal('innerHeight', 390);
        const container = add(document.body, 'div', { class: 'map-container' }, [0, 135, 844, 390]);
        // 844 x 390: the rail ends at 326 and the Measure toggle runs from 312 to 344
        const rail = add(container, 'div', { class: 'ol-zone' }, [784, 143, 836, 326]);
        rail.style.overflowY = 'auto';
        add(rail, 'button', { 'aria-label': 'Measure' }, [792, 300, 824, 332]);
        const report = controlOverlaps(container, { elementFromPoint: hitTest });
        expect(report.blocked).toEqual([{ name: 'Measure', by: 'Measure', clipped: true }]);
    });

    it('reports two controls that share some area, with the area, and the one under the other as covered', () => {
        screen();
        const container = add(document.body, 'div', { class: 'map-container' }, [0, 100, 740, 360]);
        // The selection tools over the settings button of a low map
        add(container, 'button', { 'aria-label': 'Polygon Selection' }, [16, 300, 48, 332]);
        add(container, 'button', { 'aria-label': 'Map Settings' }, [16, 310, 48, 342]);
        // Side by side, touching: no overlap
        add(container, 'button', { 'aria-label': 'Zoom in' }, [60, 300, 92, 332]);
        add(container, 'button', { 'aria-label': 'Zoom out' }, [92, 300, 124, 332]);
        const report = controlOverlaps(container, { elementFromPoint: hitTest });
        expect(report.overlaps).toEqual([{ a: 'Polygon Selection', b: 'Map Settings', area: 704 }]);
        // The centre of the selection button (32, 316) is under the settings button, drawn after it
        expect(report.blocked).toEqual([{ name: 'Polygon Selection', by: 'Map Settings', clipped: false }]);
    });

    it('finds a control under the popup of a point: the popups are not controls, but what they cover is found', () => {
        screen();
        const container = add(document.body, 'div', { class: 'map-container' }, [0, 100, 740, 360]);
        add(container, 'button', { 'aria-label': 'Zoom in' }, [16, 148, 48, 180]);
        const overlay = add(container, 'div', { class: 'ol-overlay-container' }, [0, 137, 318, 221]);
        const popup = add(overlay, 'div', { class: 'ol-point-popup' }, [0, 137, 318, 221]);
        add(popup, 'button', { 'aria-label': 'Copy' }, [280, 180, 310, 210]);
        const report = controlOverlaps(container, { elementFromPoint: hitTest });
        expect(report.controls.map(c => c.name)).toEqual(['Zoom in']);
        expect(report.blocked).toEqual([{ name: 'Zoom in', by: 'div.ol-point-popup', clipped: false }]);
    });

    it('checks the innermost control and leaves out what is not drawn', () => {
        screen();
        const container = add(document.body, 'div', { class: 'map-container' }, [0, 100, 740, 360]);
        const group = add(container, 'div', { role: 'button', 'aria-label': 'Group' }, [0, 100, 200, 200]);
        add(group, 'button', { 'aria-label': 'Inner' }, [10, 110, 40, 140]);
        const hidden = add(container, 'button', { 'aria-label': 'Hidden' }, [100, 150, 130, 180]);
        hidden.style.visibility = 'hidden';
        // A browser gives an element that is not laid out (display: none) no box
        vi.spyOn(add(container, 'button', { 'aria-label': 'Not laid out' }), 'getClientRects').mockReturnValue(/** @type {any} */ ([]));
        const faded = add(container, 'div', {}, [300, 100, 400, 200]);
        faded.style.opacity = '0';
        add(faded, 'button', { 'aria-label': 'Faded' }, [310, 110, 340, 140]);
        expect(mapPageControls(container).map(c => c.name)).toEqual(['Inner']);
    });

    it('names a control by its label, its title, its text, else its tag and first class', () => {
        const element = document.createElement('button');
        element.className = 'split-label-btn other';
        expect(controlName(element)).toBe('button.split-label-btn');
        element.textContent = '  Open \n map ';
        expect(controlName(element)).toBe('Open map');
        element.title = 'Move left';
        expect(controlName(element)).toBe('Move left');
        element.setAttribute('aria-label', 'Remove layer');
        expect(controlName(element)).toBe('Remove layer');
    });

    it('takes the part of a control on the screen: the window and every box around it that clips', () => {
        screen();
        const page = add(document.body, 'div', {}, [0, 80, 740, 360]);
        page.style.overflowY = 'auto';
        const button = add(page, 'button', {}, [700, 340, 760, 380]);
        expect(shownBox(button)).toEqual({ left: 700, top: 340, right: 740, bottom: 360 });
        place(button, [700, 20, 760, 60]);
        expect(shownBox(button)).toBeNull();
    });
});
