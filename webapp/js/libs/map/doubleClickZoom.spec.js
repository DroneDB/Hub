/**
 * The double-click zoom of a map is held off while a tool owns the double click, and comes back, as it was, when the
 * last tool that holds it lets it go.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import OlMap from 'ol/Map';
import View from 'ol/View';
import DoubleClickZoom from 'ol/interaction/DoubleClickZoom';
import { holdDoubleClickZoom } from './doubleClickZoom';

let map;
const zoom = () => map.getInteractions().getArray().find(i => i instanceof DoubleClickZoom);

beforeEach(() => {
    map = new OlMap({ view: new View({ center: [0, 0], zoom: 3 }) });
});

describe('holdDoubleClickZoom', () => {
    it('turns the zoom off until the release, and a second release does nothing', () => {
        const release = holdDoubleClickZoom(map);
        expect(zoom().getActive()).toBe(false);
        release();
        expect(zoom().getActive()).toBe(true);
        const other = holdDoubleClickZoom(map);
        release();
        expect(zoom().getActive()).toBe(false);
        other();
        expect(zoom().getActive()).toBe(true);
    });

    it('keeps the zoom off while any of two tools holds it', () => {
        const editing = holdDoubleClickZoom(map);
        const drawing = holdDoubleClickZoom(map);
        editing();
        expect(zoom().getActive()).toBe(false);
        drawing();
        expect(zoom().getActive()).toBe(true);
    });

    it('gives back the state the zoom had: a map that did not zoom on a double click still does not', () => {
        zoom().setActive(false);
        holdDoubleClickZoom(map)();
        expect(zoom().getActive()).toBe(false);
    });

    it('does nothing without a map', () => {
        expect(() => holdDoubleClickZoom(null)()).not.toThrow();
    });
});
