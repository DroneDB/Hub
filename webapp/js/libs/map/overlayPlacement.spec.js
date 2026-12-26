/**
 * The rule that keeps the label of a feature and the popup of a point inside the visible map and out of
 * the toolbar rail. The expected placements are worked out from the geometry, not read
 * from the code: a map of 800 x 600 px whose rail takes 64 px (4rem) on the right.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import Overlay from 'ol/Overlay';
import {
    placeOverlay, keepOverlayInView, mapControlBoxes, visibleMapBox, revealMap, panOverlayIntoView, overlayBox, clearSpotMove, overlayRoom,
    fitOverlayToRoom, trackPlacedSize, observeMapControls
} from './overlayPlacement';

const MAP = [800, 600];
const LABEL = { positioning: 'center-left', offset: [12, 0] };
const POPUP = { positioning: 'bottom-center', offset: [0, -12] };
const place = (pixel, size, base, railReserve = 64) => placeOverlay({ pixel, size, mapSize: MAP, railReserve, base });

describe('placeOverlay: a label beside its point (center-left, 12 px to the right)', () => {
    const SIZE = [120, 30];

    it('stays on the right of the point when it fits before the rail', () => {
        // 300 + 12 + 120 = 432 <= 800 - 64
        expect(place([300, 300], SIZE, LABEL)).toEqual({ positioning: 'center-left', offset: [12, 0] });
    });

    it('stays on the right up to the last pixel before the rail, and goes to the left from the next one', () => {
        // 604 + 12 + 120 = 736 = 800 - 64
        expect(place([604, 300], SIZE, LABEL).positioning).toBe('center-left');
        expect(place([605, 300], SIZE, LABEL)).toEqual({ positioning: 'center-right', offset: [-12, 0] });
    });

    it('goes to the left of a point near the right edge', () => {
        expect(place([760, 300], SIZE, LABEL)).toEqual({ positioning: 'center-right', offset: [-12, 0] });
    });

    it('reads the rail from the token: with no rail the same point still fits', () => {
        // 660 + 12 + 120 = 792: before the edge of the map, inside the 64 px of the rail
        expect(place([660, 300], SIZE, LABEL, 0).positioning).toBe('center-left');
        expect(place([660, 300], SIZE, LABEL, 64).positioning).toBe('center-right');
    });

    it('is aligned to the top edge when its half height would cross it, and to the bottom edge likewise', () => {
        expect(place([300, 14], SIZE, LABEL)).toEqual({ positioning: 'top-left', offset: [12, 0] });
        expect(place([300, 15], SIZE, LABEL).positioning).toBe('center-left');
        expect(place([300, 586], SIZE, LABEL)).toEqual({ positioning: 'bottom-left', offset: [12, 0] });
    });

    it('does both in a corner', () => {
        expect(place([780, 5], SIZE, LABEL)).toEqual({ positioning: 'top-right', offset: [-12, 0] });
    });

    it('comes back from the left of the point when the point is too near the left edge for it', () => {
        expect(placeOverlay({ pixel: [50, 300], size: [120, 30], mapSize: MAP, railReserve: 64, base: { positioning: 'center-right', offset: [-12, 0] } }))
            .toEqual({ positioning: 'center-left', offset: [12, 0] });
    });
});

describe('placeOverlay: a popup above its point (bottom-center, 12 px up)', () => {
    const SIZE = [224, 80];

    it('stays above the point with room', () => {
        expect(place([400, 300], SIZE, POPUP)).toEqual({ positioning: 'bottom-center', offset: [0, -12] });
    });

    it('flips below the point when the point is within the height of the popup of the top edge', () => {
        // 92 - 12 - 80 = 0: the popup's top is at the edge; one pixel less and it crosses it
        expect(place([400, 92], SIZE, POPUP).positioning).toBe('bottom-center');
        expect(place([400, 91], SIZE, POPUP)).toEqual({ positioning: 'top-center', offset: [0, 12] });
    });

    it('goes up again when there is no room below it either', () => {
        const tall = [224, 700];
        expect(place([400, 300], tall, POPUP).positioning).toBe('top-center');
    });

    // A phone turned and turned back: the point ends near the left edge, and the popup centred on it ran out of the map
    it('moves right, by what it would cross, when its point is nearer the left edge than half its width', () => {
        // Centred on 112, its left edge is at 0: it fits; on 40 it would start at -72
        expect(place([112, 300], SIZE, POPUP)).toEqual({ positioning: 'bottom-center', offset: [0, -12] });
        expect(place([40, 300], SIZE, POPUP)).toEqual({ positioning: 'bottom-center', offset: [72, -12], shift: 72 });
    });

    it('moves left, by what it would reach into the rail, near the right edge', () => {
        // Centred on 700 it ends at 812, the room ends at 736
        expect(place([700, 300], SIZE, POPUP)).toEqual({ positioning: 'bottom-center', offset: [-76, -12], shift: -76 });
    });

    it('keeps its left edge in the map when it is wider than the room', () => {
        expect(place([300, 300], [900, 80], POPUP)).toEqual({ positioning: 'bottom-center', offset: [150, -12], shift: 150 });
    });
});

describe('placeOverlay: a centred overlay moved sideways no further than its arrow follows (maxShift)', () => {
    // 200 x 40, its arrow up to 88 px from its middle: above its anchor at 400, 300 it spans 300 to 500 and 248 to 288
    const above = { left: 380, top: 240, right: 480, bottom: 290 };
    const wide = { ...above, left: 250, right: 600 };
    const below = { ...wide, top: 310, bottom: 360 };
    it.each([
        ['a control it is clear of within the limit', [400, 300], [{ ...above, left: 460 }], { positioning: 'bottom-center', offset: [-48, -12], shift: -48 }],
        ['a control it is clear of only past the limit: below', [400, 300], [wide], { positioning: 'top-center', offset: [0, 12] }],
        ['controls above and below past the limit: left out', [400, 300], [wide, below], { positioning: 'bottom-center', offset: [0, -12], covers: true }],
        ['the left edge of the map within the limit', [12, 300], [], { positioning: 'bottom-center', offset: [88, -12], shift: 88 }],
        ['the left edge of the map past the limit: left out', [11, 300], [], { positioning: 'bottom-center', offset: [89, -12], shift: 89, covers: true }],
        ['the rail past the limit: left out', [725, 300], [wide], { positioning: 'bottom-center', offset: [-89, -12], shift: -89, covers: true }]
    ])('%s', (_, pixel, controls, expected) => {
        const input = { pixel, size: [200, 40], mapSize: MAP, railReserve: 64, base: POPUP, controls };
        expect(placeOverlay({ ...input, maxShift: 88 })).toEqual(expected);
        // No limit by default: whatever it takes
        expect(placeOverlay(input).covers).toBeUndefined();
    });
});

describe('keepOverlayInView', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });

    /** A map that puts every coordinate at `pixel`, with a rail of `rail` */
    const mapAt = (pixel, rail) => {
        const target = document.createElement('div');
        if (rail) target.style.setProperty('--map-rail-reserve', rail);
        document.body.appendChild(target);
        return { getSize: () => MAP, getPixelFromCoordinate: () => pixel, getTargetElement: () => target };
    };
    const overlayAt = () => {
        const overlay = new Overlay({ element: document.createElement('div'), ...{ positioning: 'center-left', offset: [12, 0] } });
        overlay.setPosition([1, 2]);
        return overlay;
    };
    const sized = (width, height) => {
        const element = document.createElement('div');
        vi.spyOn(element, 'offsetWidth', 'get').mockReturnValue(width);
        vi.spyOn(element, 'offsetHeight', 'get').mockReturnValue(height);
        return element;
    };

    it('sets the positioning and the offset of the overlay from where its point is', () => {
        const overlay = overlayAt();
        const placement = keepOverlayInView(mapAt([760, 300]), overlay, sized(120, 30), LABEL);
        // With where it is now (left of its point, 760 - 12 - 120 = 628) and the part of the map it was placed in: all
        // of it, for a map that is not laid out on a page
        expect(placement).toEqual({
            positioning: 'center-right', offset: [-12, 0],
            box: { left: 628, top: 285, right: 748, bottom: 315 }, visible: { left: 0, top: 0, right: 800, bottom: 600 }
        });
        expect(overlay.getPositioning()).toBe('center-right');
        expect(overlay.getOffset()).toEqual([-12, 0]);
    });

    it('starts again from the placement it prefers, not from the one it has: a flipped label comes back', () => {
        const overlay = overlayAt();
        const element = sized(120, 30);
        keepOverlayInView(mapAt([760, 300]), overlay, element, LABEL);
        keepOverlayInView(mapAt([300, 300]), overlay, element, LABEL);
        expect(overlay.getPositioning()).toBe('center-left');
        expect(overlay.getOffset()).toEqual([12, 0]);
    });

    it('reads the rail from the --map-rail-reserve token of the map', () => {
        // 600 + 12 + 120 = 732: before a rail of 64 px, inside one of 96 px
        expect(keepOverlayInView(mapAt([600, 300], '64px'), overlayAt(), sized(120, 30), LABEL).positioning).toBe('center-left');
        expect(keepOverlayInView(mapAt([600, 300], '96px'), overlayAt(), sized(120, 30), LABEL).positioning).toBe('center-right');
    });

    it('changes nothing while the element has no size, or the overlay no position, or the map no size', () => {
        const overlay = overlayAt();
        expect(keepOverlayInView(mapAt([760, 300]), overlay, sized(0, 0), LABEL)).toBeNull();
        expect(overlay.getPositioning()).toBe('center-left');
        const unplaced = new Overlay({ element: document.createElement('div') });
        expect(keepOverlayInView(mapAt([760, 300]), unplaced, sized(120, 30), LABEL)).toBeNull();
        const noSize = { ...mapAt([760, 300]), getSize: () => undefined };
        expect(keepOverlayInView(noSize, overlay, sized(120, 30), LABEL)).toBeNull();
    });
});

/**
 * A phone in portrait: a map of 358 x 560 px whose rail takes 64 px, with the zoom buttons of OpenLayers at its top left
 * (8 to 40 px across, 8 to 76 px down), and a popup of 224 x 240 px that hangs 14 px above its pin.
 */
describe('placeOverlay: a popup and the controls of the map', () => {
    const PHONE = [358, 560];
    const SIZE = [224, 240];
    const PIN_POPUP = { positioning: 'bottom-center', offset: [0, -14] };
    const ZOOM = { left: 8, top: 8, right: 40, bottom: 76 };
    const placeBy = (pixel, controls, mapSize = PHONE, size = SIZE) =>
        placeOverlay({ pixel, size, mapSize, railReserve: 64, base: PIN_POPUP, controls });

    // The popup of a cluster opened on a phone was drawn over the zoom buttons, which could not be tapped while it was open
    it('moves right, just past the zoom buttons, when it would cover them', () => {
        // Centred on 122 it spans 10 to 234 and 46 to 286 down: over the buttons. Past them: 40 + 8 = 48, a move of 38,
        // and it ends at 272, before the rail at 294
        expect(placeBy([122, 300], [])).toEqual({ positioning: 'bottom-center', offset: [0, -14] });
        expect(placeBy([122, 300], [ZOOM])).toEqual({ positioning: 'bottom-center', offset: [38, -14], shift: 38 });
    });

    it('stays where it is when it covers no control', () => {
        // Centred on 170 it spans 58 to 282: right of the buttons, before the rail
        expect(placeBy([170, 300], [ZOOM])).toEqual({ positioning: 'bottom-center', offset: [0, -14] });
        // Below the buttons: its top at 400 - 14 - 240 = 146
        expect(placeBy([122, 400], [ZOOM])).toEqual({ positioning: 'bottom-center', offset: [0, -14] });
    });

    it('goes below its pin when there is no room beside the buttons', () => {
        // A map of 300 px: the room ends at 236, and 48 + 224 = 272 passes it. Below the pin it spans 314 to 554
        expect(placeBy([122, 300], [ZOOM], [300, 560])).toEqual({ positioning: 'top-center', offset: [0, 14] });
    });

    it('takes the smallest move that frees the controls, and keeps the move the edges asked for in it', () => {
        // Centred on 60 it would start at -52: the edge moves it 52 right (0 to 224), which still covers the buttons;
        // past them, from where it was centred, is a move of 48 - (60 - 112) = 100
        expect(placeBy([60, 300], [ZOOM])).toEqual({ positioning: 'bottom-center', offset: [100, -14], shift: 100 });
    });

    it('moves left of a control on its right when that is the smaller move', () => {
        // A button at 250 to 282 across: the popup centred on 180 (68 to 292) is moved to end at 242, 50 px to the left
        const button = { left: 250, top: 100, right: 282, bottom: 140 };
        expect(placeBy([180, 300], [button], [420, 560])).toEqual({ positioning: 'bottom-center', offset: [-50, -14], shift: -50 });
    });

    // A phone turned to landscape: the map is lower than the popup and its pin, near the zoom buttons, has no room above
    it('moves past the buttons below its pin on a map lower than it, which the map is then moved to show whole', () => {
        // A map of 714 x 318 and a popup of 260 px: below the pin at 60 it spans 74 to 334, into the buttons (to 76) and
        // past the bottom; centred on 40 the edge moves it 72 right (0 to 224), and past the buttons is 48 - (40 - 112)
        expect(placeBy([40, 60], [ZOOM], [714, 318], [224, 260])).toEqual({ positioning: 'top-center', offset: [120, 14], shift: 120 });
    });

    it('says that it covers a control when no place beside its pin is free', () => {
        // A map of 300 x 400 with a second control at the bottom left (8 to 40, 320 to 392): above its pin the popup
        // covers the zoom buttons, below it the other control, and there is no room beside either
        const bottomLeft = { left: 8, top: 320, right: 40, bottom: 392 };
        expect(placeBy([122, 200], [ZOOM, bottomLeft], [300, 400], [224, 180]))
            .toEqual({ positioning: 'bottom-center', offset: [0, -14], covers: true });
    });

    it('leaves a label beside its point as it is: only a centred popup keeps off the controls', () => {
        expect(placeOverlay({ pixel: [20, 30], size: [120, 30], mapSize: PHONE, railReserve: 64, base: LABEL, controls: [ZOOM] }))
            .toEqual({ positioning: 'center-left', offset: [12, 0] });
    });
});

describe('mapControlBoxes', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });

    /** An element whose box on the page is left, top, width, height */
    const boxed = (className, [left, top, width, height]) => {
        const element = document.createElement('div');
        element.className = className;
        vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(/** @type {DOMRect} */ ({
            left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {}
        }));
        return element;
    };

    /** A map at 100, 200 on the page in a .map-container, its viewport inside its target */
    function mapWith(...controls) {
        const container = document.createElement('div');
        container.className = 'map-container';
        const target = document.createElement('div');
        const viewport = boxed('ol-viewport', [100, 200, 358, 560]);
        target.appendChild(viewport);
        container.append(target, ...controls);
        document.body.appendChild(container);
        return { getTargetElement: () => target, getViewport: () => viewport, viewport };
    }

    it('gives the box of each control shown, in the pixels of the map, the buttons beside the map too', () => {
        const zoom = boxed('ol-zoom ol-unselectable ol-control', [108, 208, 32, 68]);
        const tools = boxed('ol-map-buttons ol-control', [410, 208, 40, 80]);
        const map = mapWith(tools);
        map.viewport.appendChild(zoom);
        expect(mapControlBoxes(/** @type {any} */ (map))).toEqual([
            { left: 8, top: 8, right: 40, bottom: 76 },
            { left: 310, top: 8, right: 350, bottom: 88 }
        ]);
    });

    // On a phone the popups of points were drawn over the open panel of layers, its sliders and buttons under them
    it.each([
        ['a panel over the bottom of the map that holds controls (the layers)', 'raster-opacity-panel map-bottom-panel'],
        ['the way back and the name of the map viewer', 'viewer-title map-title'],
        ['the player of a video', 'map-video-panel']
    ])('counts %s as a control', (_, className) => {
        const map = mapWith(boxed(className, [158, 560, 240, 150]));
        expect(mapControlBoxes(/** @type {any} */ (map))).toEqual([{ left: 58, top: 360, right: 298, bottom: 510 }]);
    });

    it('leaves out a control that is hidden or has no size (the rotation button while the map points north)', () => {
        const rotate = boxed('ol-rotate ol-hidden ol-control', [108, 300, 32, 32]);
        rotate.style.visibility = 'hidden';
        const faded = boxed('ol-control', [108, 340, 32, 32]);
        faded.style.opacity = '0';
        const gone = boxed('ol-control', [108, 380, 32, 32]);
        gone.style.display = 'none';
        const empty = boxed('ol-control', [0, 0, 0, 0]);
        const map = mapWith(rotate, faded, gone, empty);
        expect(mapControlBoxes(/** @type {any} */ (map))).toEqual([]);
    });

    it('keepOverlayInView keeps a popup off them when asked, and only then', () => {
        const map = mapWith();
        map.viewport.appendChild(boxed('ol-zoom ol-control', [108, 208, 32, 68]));
        const olMap = /** @type {any} */ ({ ...map, getSize: () => [358, 560], getPixelFromCoordinate: () => [122, 300] });
        const element = document.createElement('div');
        vi.spyOn(element, 'offsetWidth', 'get').mockReturnValue(224);
        vi.spyOn(element, 'offsetHeight', 'get').mockReturnValue(240);
        const overlay = new Overlay({ element: document.createElement('div') });
        overlay.setPosition([1, 2]);
        const base = { positioning: 'bottom-center', offset: [0, -14] };
        const visible = { left: 0, top: 0, right: 358, bottom: 560 };
        expect(keepOverlayInView(olMap, overlay, element, base))
            .toEqual({ positioning: 'bottom-center', offset: [0, -14], box: { left: 10, top: 46, right: 234, bottom: 286 }, visible });
        expect(keepOverlayInView(olMap, overlay, element, base, { clearOfControls: true }))
            .toEqual({ positioning: 'bottom-center', offset: [38, -14], shift: 38, box: { left: 48, top: 46, right: 272, bottom: 286 }, visible,
                controls: [{ left: 8, top: 8, right: 40, bottom: 76 }] });
        expect(overlay.getOffset()).toEqual([38, -14]);
    });
});

/** An element whose box on the page is left, top, width, height, its inside (clientWidth, clientHeight) the same */
function laidOut(element, [left, top, width, height]) {
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(/** @type {DOMRect} */ ({
        left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {}
    }));
    vi.spyOn(element, 'clientWidth', 'get').mockReturnValue(width);
    vi.spyOn(element, 'clientHeight', 'get').mockReturnValue(height);
    return element;
}

/**
 * A phone turned to landscape, 740 x 360: the page (below a header of 56 px, 304 high) holds the map 232 px down, 714 x
 * 278, so only its top 128 px are on the screen until the page is scrolled.
 */
describe('the part of the map on the screen', () => {
    const SCREEN = [740, 360];
    let page;
    let wrap;
    let viewport;
    let map;
    beforeEach(() => {
        vi.stubGlobal('innerWidth', SCREEN[0]);
        vi.stubGlobal('innerHeight', SCREEN[1]);
        vi.stubGlobal('visualViewport', undefined);
        page = laidOut(document.createElement('div'), [0, 56, 740, 304]);
        page.style.overflowY = 'auto';
        wrap = laidOut(document.createElement('div'), [13, 232, 714, 278]);
        wrap.style.overflowX = 'hidden';
        wrap.style.overflowY = 'hidden';
        viewport = laidOut(document.createElement('div'), [13, 232, 714, 278]);
        wrap.appendChild(viewport);
        page.appendChild(wrap);
        document.body.appendChild(page);
        map = /** @type {any} */ ({ getViewport: () => viewport, getTargetElement: () => wrap });
    });
    /** The map (its box and the one that clips it, of the same size) `top` px down the screen, `height` high */
    const mapAtTop = (top, height = 278) => {
        laidOut(wrap, [13, top, 714, height]);
        laidOut(viewport, [13, top, 714, height]);
    };
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });

    it('visibleMapBox: the box of the map less what is past the screen and out of the boxes that clip it, in the pixels of the map', () => {
        // The page clips at 56 + 304 = 360, the screen too: 360 - 232 = 128 px of the map
        expect(visibleMapBox(map)).toEqual({ left: 0, top: 0, right: 714, bottom: 128 });
        // A panel that clips on the right at 500 (487 px of the map), and an element without a box, which clips nothing
        const panel = laidOut(document.createElement('div'), [0, 0, 500, 360]);
        panel.style.overflowX = 'hidden';
        const contents = laidOut(document.createElement('div'), [0, 0, 0, 0]);
        contents.style.overflowX = 'hidden';
        contents.style.overflowY = 'hidden';
        page.replaceWith(panel);
        panel.appendChild(contents);
        contents.appendChild(page);
        expect(visibleMapBox(map)).toEqual({ left: 0, top: 0, right: 487, bottom: 128 });
    });

    it('visibleMapBox: the whole map once the page is scrolled to it, nothing for a map off the screen, null when not laid out', () => {
        mapAtTop(68);
        expect(visibleMapBox(map)).toEqual({ left: 0, top: 0, right: 714, bottom: 278 });
        mapAtTop(400);
        expect(visibleMapBox(map)).toEqual({ left: 0, top: 0, right: 714, bottom: 0 });
        laidOut(viewport, [0, 0, 0, 0]);
        expect(visibleMapBox(map)).toBeNull();
    });

    it('visibleMapBox: the visual viewport is the screen when there is one (a keyboard open, a pinch zoom)', () => {
        vi.stubGlobal('visualViewport', { offsetLeft: 0, offsetTop: 100, width: 740, height: 200 });
        mapAtTop(68);
        expect(visibleMapBox(map)).toEqual({ left: 0, top: 32, right: 714, bottom: 232 });
    });

    // The popup opened in the part of the map past the screen (its "Open" buttons could not be reached)
    it('keepOverlayInView places a popup in the part of the map on the screen, not in the whole map', () => {
        const element = document.createElement('div');
        vi.spyOn(element, 'offsetWidth', 'get').mockReturnValue(224);
        vi.spyOn(element, 'offsetHeight', 'get').mockReturnValue(100);
        const overlay = new Overlay({ element: document.createElement('div') });
        overlay.setPosition([1, 2]);
        const olMap = { ...map, getSize: () => [714, 278], getPixelFromCoordinate: () => [300, 20] };
        // Below its pin it would end at 20 + 14 + 100 = 134, past the 128 px on the screen: above it cannot go either
        // (20 - 14 - 100 < 0), so it stays below, and the map has to move (panOverlayIntoView)
        const placed = keepOverlayInView(/** @type {any} */ (olMap), overlay, element, { positioning: 'bottom-center', offset: [0, -14] });
        expect(placed.visible).toEqual({ left: 0, top: 0, right: 714, bottom: 128 });
        expect(placed.positioning).toBe('top-center');
        expect(placed.box).toEqual({ left: 188, top: 34, right: 412, bottom: 134 });
    });

    it('revealMap scrolls the page by the least that shows the whole map, and leaves a box that clips without a scroll bar', () => {
        let scrolled = 0;
        vi.spyOn(page, 'scrollTop', 'get').mockImplementation(() => scrolled);
        vi.spyOn(page, 'scrollTop', 'set').mockImplementation(value => { scrolled = value; });
        const wrapScroll = vi.spyOn(wrap, 'scrollTop', 'set');
        revealMap(map);
        // The map ends at 232 + 278 = 510, the page at 360: 150 px
        expect(scrolled).toBe(150);
        expect(wrapScroll).not.toHaveBeenCalled();
        // Shown whole: no move
        mapAtTop(82);
        revealMap(map);
        expect(scrolled).toBe(150);
        // Above the page: back to its top; taller than the page: its top first
        mapAtTop(20);
        revealMap(map);
        expect(scrolled).toBe(150 - 36);
        mapAtTop(100, 500);
        revealMap(map);
        expect(scrolled).toBe(150 - 36 + 44);
    });
});

describe('placeOverlay in the part of the map on the screen', () => {
    const POPUP_14 = { positioning: 'bottom-center', offset: [0, -12] };

    it('keeps a centred popup inside it across', () => {
        // Only 0 to 500 of the 800 px map is on the screen: centred on 450 (338 to 562) it is moved 62 px left
        const visible = { left: 0, top: 0, right: 500, bottom: 600 };
        expect(placeOverlay({ pixel: [450, 400], size: [224, 240], mapSize: MAP, base: POPUP_14 })).toEqual({ positioning: 'bottom-center', offset: [0, -12] });
        expect(placeOverlay({ pixel: [450, 400], size: [224, 240], mapSize: MAP, base: POPUP_14, visible }))
            .toEqual({ positioning: 'bottom-center', offset: [-62, -12], shift: -62 });
    });

    it('goes below its pin when the part above it is off the screen', () => {
        // The top 200 px of the map are off the screen: above the pin at 350 it would begin at 98
        const visible = { left: 0, top: 200, right: 800, bottom: 600 };
        expect(placeOverlay({ pixel: [300, 350], size: [224, 240], mapSize: MAP, base: POPUP_14 }).positioning).toBe('bottom-center');
        expect(placeOverlay({ pixel: [300, 350], size: [224, 240], mapSize: MAP, base: POPUP_14, visible }))
            .toEqual({ positioning: 'top-center', offset: [0, 12] });
    });

    it('keeps the rail out of it, and keeps a popup moved past a control inside it', () => {
        const zoom = { left: 8, top: 8, right: 40, bottom: 76 };
        // The map on the screen up to 300 across: past the buttons (48 + 224 = 272) still fits; up to 260 it does not,
        // and the popup goes below its pin
        const pin = [122, 300];
        const base = { positioning: 'bottom-center', offset: [0, -14] };
        expect(placeOverlay({ pixel: pin, size: [224, 240], mapSize: [358, 560], base, controls: [zoom], visible: { left: 0, top: 0, right: 300, bottom: 560 } }))
            .toEqual({ positioning: 'bottom-center', offset: [38, -14], shift: 38 });
        expect(placeOverlay({ pixel: pin, size: [224, 240], mapSize: [358, 560], base, controls: [zoom], visible: { left: 0, top: 0, right: 260, bottom: 560 } }))
            .toEqual({ positioning: 'top-center', offset: [0, 14] });
        // The rail (64 px of 800) is kept when the part on the screen reaches past it
        expect(placeOverlay({ pixel: [700, 400], size: [224, 240], mapSize: MAP, base: POPUP_14, visible: { left: 0, top: 0, right: 800, bottom: 600 } }).offset)
            .toEqual([-76, -12]);
    });

    it('overlayBox: where OpenLayers puts the element for each positioning', () => {
        expect(overlayBox([100, 200], [40, 20], { positioning: 'bottom-center', offset: [0, -10] })).toEqual({ left: 80, top: 170, right: 120, bottom: 190 });
        expect(overlayBox([100, 200], [40, 20], { positioning: 'top-left', offset: [5, 10] })).toEqual({ left: 105, top: 210, right: 145, bottom: 230 });
        expect(overlayBox([100, 200], [40, 20], { positioning: 'center-right', offset: [-12, 0] })).toEqual({ left: 48, top: 190, right: 88, bottom: 210 });
    });
});

describe('panOverlayIntoView', () => {
    // A view whose centre is at the pixel of the same numbers: the map moves by the pixels the centre moves
    const mapWithView = () => {
        const view = { getCenter: () => [357, 139], animate: vi.fn() };
        return { view, map: /** @type {any} */ ({ getView: () => view, getPixelFromCoordinate: c => [...c], getCoordinateFromPixel: p => [...p] }) };
    };
    const visible = { left: 0, top: 0, right: 714, bottom: 128 };

    it('moves the map by the least that shows the overlay whole in the part on the screen, a margin inside it', () => {
        const { view, map } = mapWithView();
        // Its bottom at 134, 6 px past the 128 on the screen: 6 + 20
        expect(panOverlayIntoView(map, { box: { left: 188, top: 34, right: 412, bottom: 134 }, visible }, { duration: 200 })).toBe(true);
        expect(view.animate).toHaveBeenCalledWith({ center: [357, 139 + 26], duration: 200 });
        // Past the left edge by 8, with a margin of 10
        panOverlayIntoView(map, { box: { left: -8, top: 20, right: 216, bottom: 100 }, visible }, { margin: 10 });
        expect(view.animate).toHaveBeenLastCalledWith({ center: [357 - 18, 139], duration: undefined });
    });

    it('does not move a map that shows it whole', () => {
        const { view, map } = mapWithView();
        expect(panOverlayIntoView(map, { box: { left: 188, top: 4, right: 412, bottom: 104 }, visible })).toBe(false);
        expect(view.animate).not.toHaveBeenCalled();
    });
});

/**
 * A phone turned to landscape, 740 x 360: the dataset map shows 563 x 224 of itself; zoom and selection buttons down its
 * left (8 to 56 across, 8 to 216 down), two buttons at the top in the middle (280 to 330, 8 to 56) and the rail on its
 * right (507 to 555). The photo popup (320 wide) was 269 px high: no place of the map held it, and over the buttons.
 */
describe('a popup in the room the controls leave it', () => {
    const visible = { left: 0, top: 0, right: 563, bottom: 224 };
    const controls = [{ left: 8, top: 8, right: 56, bottom: 216 }, { left: 280, top: 8, right: 330, bottom: 56 }, { left: 507, top: 8, right: 555, bottom: 216 }];

    it('overlayRoom: the longest stretch down that a place across leaves free, a margin inside the edges', () => {
        // 320 across, between the left buttons and the rail (64 to 499), always meets the buttons at the top: from 56 + 8
        // down to 224 - 8
        expect(overlayRoom({ width: 320, visible, controls, margin: 8 })).toBe(152);
        // 200 across fits left of the buttons at the top (64 to 264): the whole height
        expect(overlayRoom({ width: 200, visible, controls, margin: 8 })).toBe(208);
        // No control: the height; wider than the map: the height too
        expect(overlayRoom({ width: 320, visible, margin: 8 })).toBe(208);
        expect(overlayRoom({ width: 600, visible, controls, margin: 8 })).toBe(208);
    });

    it('clearSpotMove: none for a popup whole and free, else the least move to a place whole and off the controls', () => {
        expect(clearSpotMove({ box: { left: 100, top: 64, right: 420, bottom: 216 }, visible, controls, margin: 8 })).toEqual([0, 0]);
        // Below its point, 262 to 414 down: up to 64, under the buttons at the top, not to 8 over them
        expect(clearSpotMove({ box: { left: 170, top: 262, right: 490, bottom: 414 }, visible, controls, margin: 8 })).toEqual([0, -198]);
        // Over the zoom buttons at the left: moved right just past them
        expect(clearSpotMove({ box: { left: 20, top: 100, right: 220, bottom: 200 }, visible, controls, margin: 8 })).toEqual([44, 0]);
        // Taller than the room: nowhere
        expect(clearSpotMove({ box: { left: 100, top: 0, right: 420, bottom: 160 }, visible, controls, margin: 8 })).toBeNull();
    });

    it('panOverlayIntoView moves a popup placed off the controls to the nearest place off them, not only into the part on the screen', () => {
        const view = { getCenter: () => [281, 112], animate: vi.fn() };
        const map = /** @type {any} */ ({ getView: () => view, getPixelFromCoordinate: c => [...c], getCoordinateFromPixel: p => [...p] });
        // Above the map top by 40: into it, 8 px inside, it would be over the buttons at the top; it goes under them
        panOverlayIntoView(map, { box: { left: 170, top: -40, right: 490, bottom: 112 }, visible, controls }, { margin: 8 });
        expect(view.animate).toHaveBeenLastCalledWith({ center: [281, 112 - 104], duration: undefined });
        // Without controls (a placement that did not keep off them) the least move into the part on the screen
        panOverlayIntoView(map, { box: { left: 170, top: -40, right: 490, bottom: 112 }, visible }, { margin: 8 });
        expect(view.animate).toHaveBeenLastCalledWith({ center: [281, 112 - 48], duration: undefined });
    });

    it('fitOverlayToRoom gives the popup the room as its --map-overlay-room, from the map on the screen and its controls', () => {
        vi.stubGlobal('innerWidth', 740);
        vi.stubGlobal('innerHeight', 360);
        vi.stubGlobal('visualViewport', undefined);
        const box = (element, [left, top, width, height]) => vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(/** @type {DOMRect} */ ({
            left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {}
        }));
        const container = document.createElement('div');
        container.className = 'map-container';
        const target = document.createElement('div');
        const viewport = document.createElement('div');
        // 563 x 300, 136 px down: 224 of it on the screen
        box(viewport, [177, 136, 563, 300]);
        target.appendChild(viewport);
        container.appendChild(target);
        for (const { left, top, right, bottom } of controls) {
            const control = document.createElement('div');
            control.className = 'ol-control';
            box(control, [177 + left, 136 + top, right - left, bottom - top]);
            container.appendChild(control);
        }
        document.body.appendChild(container);
        const popup = document.createElement('div');
        const map = /** @type {any} */ ({ getViewport: () => viewport, getTargetElement: () => target });
        expect(fitOverlayToRoom(map, popup, { width: 320, margin: 8 })).toBe(152);
        expect(popup.style.getPropertyValue('--map-overlay-room')).toBe('152px');
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });
});

describe('the cause of a move of the view', () => {
    it('trackPlacedSize: a move after a change of the map\'s size is the map\'s, until the popup is placed at that size', () => {
        let size = [740, 278];
        const tracked = trackPlacedSize(/** @type {any} */ ({ getSize: () => size }));
        expect(tracked.resized()).toBe(true);
        tracked.placed();
        expect(tracked.resized()).toBe(false);
        size = [844, 305];
        expect(tracked.resized()).toBe(true);
        tracked.placed();
        expect(tracked.resized()).toBe(false);
        size = undefined;
        expect(tracked.resized()).toBe(false);
    });
});

describe('observeMapControls', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.replaceChildren();
    });

    it('tells when a control is added, resized or taken away beside the map, and stops when asked', async () => {
        const resized = [];
        const observed = [];
        vi.stubGlobal('ResizeObserver', class {
            constructor(callback) { this.callback = callback; resized.push(this); }
            observe(element) { observed.push(element); }
            unobserve(element) { observed.splice(observed.indexOf(element), 1); }
            disconnect() { observed.length = 0; }
        });
        const container = document.createElement('div');
        container.className = 'map-container';
        const target = document.createElement('div');
        const zoom = document.createElement('div');
        zoom.className = 'ol-zoom ol-control';
        target.appendChild(zoom);
        container.appendChild(target);
        document.body.appendChild(container);
        const onChange = vi.fn();
        const stop = observeMapControls(/** @type {any} */ ({ getTargetElement: () => target }), onChange);
        expect(observed).toEqual([zoom]);
        // The panel of layers shown: watched for its size
        const panel = document.createElement('div');
        panel.className = 'map-bottom-panel';
        container.appendChild(panel);
        await new Promise(resolve => setTimeout(resolve));
        expect(observed).toEqual([zoom, panel]);
        resized[0].callback([]);
        expect(onChange).toHaveBeenCalledTimes(1);
        // Taken away: told at once (a size observer says nothing of an element that left)
        panel.remove();
        await new Promise(resolve => setTimeout(resolve));
        expect(onChange).toHaveBeenCalledTimes(2);
        expect(observed).toEqual([zoom]);
        stop();
        expect(observed).toEqual([]);
        expect(observeMapControls(/** @type {any} */ ({ getTargetElement: () => document.createElement('div') }), onChange)).toBeTypeOf('function');
    });
});
