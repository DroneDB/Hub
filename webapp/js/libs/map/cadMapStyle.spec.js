/**
 * How the map draws an entity of a CAD drawing from its style string: pen and brush colours, a text at its true
 * size and place, pure white and pure black with a halo, and the usual style for an entity with no string.
 */
import { describe, it, expect } from 'vitest';
import RenderFeature from 'ol/render/Feature';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import { createCadStyler } from './cadMapStyle';
import { recordTileFeatures } from './mvtLabels';

const LAYER_COLOR = 'rgba(0, 0, 255, 0.8)';
const styler = (metresPerUnit = 1) => createCadStyler({ metresPerUnit, color: LAYER_COLOR });
const props = style => (style === undefined ? { Layer: 'WALLS' } : { Layer: 'WALLS', OGR_STYLE: style });
const line = style => new RenderFeature('LineString', [0, 0, 10, 0], [4], 2, props(style), 1);
const polygon = style => new RenderFeature('Polygon', [0, 0, 10, 0, 10, 10, 0, 0], [8], 2, props(style), 2);
const text = style => new RenderFeature('Point', [5, 5], [2], 2, props(style), 3);
const list = result => (Array.isArray(result) ? result : [result]);
const strokes = result => list(result).map(s => s.getStroke()).filter(Boolean);

describe('the CAD style of a feature', () => {
    it('is not given for a feature with no style string, or one that is not readable', () => {
        expect(styler()(line(undefined), 1)).toBeUndefined();
        expect(styler()(line(''), 1)).toBeUndefined();
        expect(styler()(line('PEN(c:#ff0000'), 1)).toBeUndefined();
        expect(styler()(new Feature({ name: 'x' }), 1)).toBeUndefined();
    });

    it('draws a line in the colour of its pen', () => {
        const drawn = list(styler()(line('PEN(c:#ff0000)'), 1));
        expect(drawn).toHaveLength(1);
        expect(drawn[0].getStroke().getColor()).toBe('#ff0000');
    });

    it('draws a hatch with its brush colour at half opacity, and no outline', () => {
        const drawn = list(styler()(polygon('BRUSH(fc:#00ff00)'), 1));
        expect(drawn).toHaveLength(1);
        expect(drawn[0].getFill().getColor()).toBe('rgba(0, 255, 0, 0.5)');
        expect(drawn[0].getStroke()).toBeNull();
    });

    it('draws a polygon with a pen only as an outline with no fill', () => {
        const drawn = list(styler()(polygon('PEN(c:#ff0000)'), 1));
        expect(drawn.some(s => s.getFill())).toBe(false);
        expect(drawn[0].getStroke().getColor()).toBe('#ff0000');
    });

    it.each(['#000000', '#ffffff'])('draws the pen %s white, over a dark halo', hex => {
        const [halo, main] = strokes(styler()(line(`PEN(c:${hex})`), 1));
        expect(main.getColor()).toBe('#ffffff');
        expect(halo.getColor()).toMatch(/^rgba\(0, 0, 0/);
        expect(halo.getWidth()).toBeGreaterThan(main.getWidth());
    });

    it('draws a pen colour that is not pure white or black with no halo', () => {
        expect(strokes(styler()(line('PEN(c:#fefefe)'), 1))).toHaveLength(1);
    });

    it('uses the colour of the layer for a pen with no colour', () => {
        expect(strokes(styler()(line('PEN(w:2px)'), 1))[0].getColor()).toBe(LAYER_COLOR);
    });

    it('gives a pen in px its width, and one in the units of the drawing the width it has on the screen', () => {
        expect(strokes(styler()(line('PEN(c:#ff0000,w:4px)'), 1))[0].getWidth()).toBe(4);
        // 0.5 m at 0.1 m per px is 5 px
        expect(strokes(styler()(line('PEN(c:#ff0000,w:0.5g)'), 0.1))[0].getWidth()).toBe(5);
    });

    it('shares the styles of the features that have the same string', () => {
        const draw = createCadStyler({ metresPerUnit: 1, color: LAYER_COLOR });
        expect(draw(line('PEN(c:#ff0000)'), 1)).toBe(draw(line('PEN(c:#ff0000)'), 1));
    });

    it('leaves a selected line to the selection style, and a selected text a text', () => {
        expect(styler()(line('PEN(c:#ff0000)'), 1, true)).toBeUndefined();
        const drawn = list(styler()(text('LABEL(t:"U1",s:1g)'), 0.1, true));
        expect(drawn[0].getText().getText()).toBe('U1');
        expect(drawn[0].getImage()).toBeNull();
    });
});

describe('the text of a CAD feature', () => {
    const textOf = (style, resolution = 0.1, feature = text(style), draw = styler()) => {
        const drawn = list(draw(feature, resolution));
        return drawn.length ? drawn[0].getText() : null;
    };
    const fontPixels = t => Number(/([\d.]+)px/.exec(t.getFont())[1]);

    it('is drawn as text, with no point symbol', () => {
        const drawn = list(styler()(text('LABEL(t:"U1",s:2g,c:#ff00ff)'), 0.1));
        expect(drawn).toHaveLength(1);
        expect(drawn[0].getImage()).toBeNull();
        expect(drawn[0].getText().getText()).toBe('U1');
        expect(drawn[0].getText().getFill().getColor()).toBe('#ff00ff');
    });

    it('has the height its size has on the ground: 2 m at 0.1 m per px is 20 px, within 10 per cent', () => {
        expect(fontPixels(textOf('LABEL(t:"U1",s:2g)', 0.1))).toBeGreaterThan(18);
        expect(fontPixels(textOf('LABEL(t:"U1",s:2g)', 0.1))).toBeLessThan(22);
    });

    it('is not drawn when it would be under 4 px: 2 m at 1 m per px is 2 px', () => {
        expect(textOf('LABEL(t:"U1",s:2g)', 1)).toBeNull();
        expect(textOf('LABEL(t:"U1",s:4g)', 1)).not.toBeNull();
    });

    it('is 12 px when the drawing has no known unit, whatever the zoom', () => {
        const draw = createCadStyler({ metresPerUnit: null, color: LAYER_COLOR });
        expect(fontPixels(textOf('LABEL(t:"U1",s:2g)', 0.1, text('LABEL(t:"U1",s:2g)'), draw))).toBeCloseTo(12, 0);
        expect(fontPixels(textOf('LABEL(t:"U1",s:2g)', 50, text('LABEL(t:"U1",s:2g)'), draw))).toBeCloseTo(12, 0);
    });

    it('is smaller on the ground at a latitude where the map stretches the metres', () => {
        // At 60 degrees north a CSS px covers half the ground it does at the equator
        const north = new RenderFeature('Point', [0, 8399737.89], [2], 2, props('LABEL(t:"U1",s:2g)'), 4);
        expect(fontPixels(textOf(null, 0.2, north))).toBeCloseTo(20, 0);
    });

    it('turns counter-clockwise by its angle, and with the map', () => {
        const t = textOf('LABEL(t:"U1",s:2g,a:30)');
        expect(t.getRotation()).toBeCloseTo(-Math.PI / 6, 9);
        expect(t.getRotateWithView()).toBe(true);
    });

    it('is anchored by its anchor, and moved by its offset (up in the drawing is up on the screen)', () => {
        const t = textOf('LABEL(t:"U1",s:2g,p:9,dx:1g,dy:2g)', 0.1);
        expect(t.getTextAlign()).toBe('right');
        expect(t.getTextBaseline()).toBe('bottom');
        expect(t.getOffsetX()).toBeCloseTo(10, 0);
        expect(t.getOffsetY()).toBeCloseTo(-20, 0);
    });

    it.each(['#000000', '#ffffff'])('is drawn white over a dark halo when its colour is %s', hex => {
        const t = textOf(`LABEL(t:"U1",s:2g,c:${hex})`);
        expect(t.getFill().getColor()).toBe('#ffffff');
        expect(t.getStroke().getColor()).toMatch(/^rgba\(0, 0, 0/);
    });

    it('is drawn by one tile only when its feature is in several', () => {
        const draw = styler();
        // The piece in the tile that holds the point, and the piece in the buffer of the next tile
        const own = text('LABEL(t:"U1",s:2g)');
        const buffered = text('LABEL(t:"U1",s:2g)');
        recordTileFeatures({ extent: [0, 0, 10, 10], getFeatures: () => [own] });
        recordTileFeatures({ extent: [10, 0, 20, 10], getFeatures: () => [buffered] });
        expect(list(draw(own, 0.1))).toHaveLength(1);
        expect(list(draw(buffered, 0.1))).toHaveLength(0);
    });

    it('is placed at the anchor of a line or a polygon it belongs to, which is not a point', () => {
        const drawn = list(styler()(line('LABEL(t:"road",s:2g)'), 0.1));
        expect(drawn[0].getGeometry()).toBeInstanceOf(Point);
        expect(drawn[0].getGeometry().getCoordinates()).toEqual([5, 0]);
    });
});
