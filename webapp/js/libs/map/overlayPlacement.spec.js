/**
 * The rule that keeps the label of a feature and the popup of a point inside the visible map and out of
 * the toolbar rail. The expected placements are worked out from the geometry, not read
 * from the code: a map of 800 x 600 px whose rail takes 64 px (4rem) on the right.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import Overlay from 'ol/Overlay';
import { placeOverlay, keepOverlayInView, mapControlBoxes } from './overlayPlacement';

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
        expect(placement).toEqual({ positioning: 'center-right', offset: [-12, 0] });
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
        expect(keepOverlayInView(olMap, overlay, element, base)).toEqual({ positioning: 'bottom-center', offset: [0, -14] });
        expect(keepOverlayInView(olMap, overlay, element, base, { clearOfControls: true }))
            .toEqual({ positioning: 'bottom-center', offset: [38, -14], shift: 38 });
        expect(overlay.getOffset()).toEqual([38, -14]);
    });
});
