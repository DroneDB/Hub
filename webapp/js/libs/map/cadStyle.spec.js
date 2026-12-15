/**
 * The style string of a CAD entity (GDAL's feature style): what is read from it, what is refused, and the sizes and
 * anchors that the map and the 3D scene share.
 */
import { describe, it, expect } from 'vitest';
import {
    parseOgrStyle, MAX_STYLE_LENGTH, groundMetresPerPixel, sizeToPixels, labelHeightPixels, anchorAlignment, sceneStyleOf,
    isWhiteOrBlack, fixedPenWidth
} from './cadStyle';

const paint = (hex, alpha = 1) => ({ hex, alpha });
const labelOf = text => parseOgrStyle(text)?.label;

describe('parseOgrStyle', () => {
    it.each([
        ['a pen colour', 'PEN(c:#ff0000)', { pen: { color: paint('#ff0000'), width: null }, brush: null, label: null }],
        ['a pen with a width in px', 'PEN(c:#00FF00,w:2px)', { pen: { color: paint('#00ff00'), width: { value: 2, unit: 'px' } }, brush: null, label: null }],
        ['a pen colour with an alpha', 'PEN(c:#ff000080)', { pen: { color: paint('#ff0000', 128 / 255), width: null }, brush: null, label: null }],
        ['a brush', 'BRUSH(fc:#ff7f00)', { pen: null, brush: { color: paint('#ff7f00') }, label: null }],
        ['a pen and a brush', 'PEN(c:#000000);BRUSH(fc:#00ff00);', { pen: { color: paint('#000000'), width: null }, brush: { color: paint('#00ff00') }, label: null }],
        ['the first tool of a kind', 'PEN(c:#111111);PEN(c:#222222)', { pen: { color: paint('#111111'), width: null }, brush: null, label: null }],
        ['spaces around the tools and the parameters', ' PEN( c : #ff0000 , w : 1mm ) ', { pen: { color: paint('#ff0000'), width: { value: 1, unit: 'mm' } }, brush: null, label: null }],
        ['a tool the drawing does not use, beside one it does', 'SYMBOL(id:"x");PEN(c:#0000ff)', { pen: { color: paint('#0000ff'), width: null }, brush: null, label: null }],
        ['a pen colour that is not a colour, skipped', 'PEN(c:red,w:3px)', { pen: { color: null, width: { value: 3, unit: 'px' } }, brush: null, label: null }]
    ])('reads %s', (_name, text, expected) => {
        expect(parseOgrStyle(text)).toEqual(expected);
    });

    it.each([
        ['an empty string', ''],
        ['a blank string', '   '],
        ['no text', undefined],
        ['a number', 42],
        ['a name with no parenthesis', 'PEN'],
        ['an unterminated parenthesis', 'PEN(c:#ff0000'],
        ['an unterminated quote', 'LABEL(t:"abc,s:1g)'],
        ['a parameter with no colon', 'PEN(c)'],
        ['junk after a tool', 'PEN(c:#ff0000) junk'],
        ['a style table name', '@wall'],
        ['tools that draw nothing', 'SYMBOL(id:"x")'],
        ['a label with no text', 'LABEL(s:1g)'],
        ['more than the allowed length', `PEN(c:#ff0000,x:${'a'.repeat(MAX_STYLE_LENGTH)})`]
    ])('reads no style from %s, and does not throw', (_name, text) => {
        expect(parseOgrStyle(text)).toBeNull();
    });

    it('reads a string of the allowed length', () => {
        const text = `PEN(c:#ff0000,x:${'a'.repeat(MAX_STYLE_LENGTH - 'PEN(c:#ff0000,x:)'.length)})`;
        expect(text).toHaveLength(MAX_STYLE_LENGTH);
        expect(parseOgrStyle(text)?.pen?.color).toEqual(paint('#ff0000'));
    });

    it('is the same object for the same string', () => {
        expect(parseOgrStyle('PEN(c:#123456)')).toBe(parseOgrStyle('PEN(c:#123456)'));
    });

    describe('a label', () => {
        it('reads the text, the size, the angle, the anchor, the offset and the colour', () => {
            expect(labelOf('LABEL(f:"Arial",t:"U1",p:5,s:0.8g,a:30,dx:0.2g,dy:-0.1g,c:#ff00ff)')).toEqual({
                text: 'U1',
                size: { value: 0.8, unit: 'g' },
                angle: 30,
                anchor: 5,
                dx: { value: 0.2, unit: 'g' },
                dy: { value: -0.1, unit: 'g' },
                color: paint('#ff00ff')
            });
        });

        it.each([
            ['a comma', 'LABEL(t:"A1, 80 m2",s:1g)', 'A1, 80 m2'],
            ['a semicolon', 'LABEL(t:"a;b",s:1g)', 'a;b'],
            ['a parenthesis and a colon', 'LABEL(t:"f(x): y)",s:1g)', 'f(x): y)'],
            ['an escaped quote', 'LABEL(t:"say \\"hi\\"",s:1g)', 'say "hi"'],
            ['a backslash that GDAL leaves as it is', 'LABEL(t:"a \\ b",s:1g)', 'a \\ b'],
            ['a backslash at the end of the text, which looks like an escaped quote', 'LABEL(t:"C:\\",s:1g)', 'C:\\'],
            ['a backslash at the end of the last parameter', 'LABEL(s:1g,t:"C:\\")', 'C:\\'],
            ['an escaped quote before a parenthesis of the text', 'LABEL(t:"(see \\"x\\")",s:1g)', '(see "x")'],
            ['two lines', 'LABEL(t:"Office\nMeeting room",s:1g)', 'Office\nMeeting room'],
            ['accents', 'LABEL(t:"Città",s:1g)', 'Città'],
            ['an empty text', 'LABEL(t:"",s:1g)', '']
        ])('keeps %s in the text', (_name, text, expected) => {
            expect(labelOf(text)?.text).toBe(expected);
            // And the parameters after the text are still read
            expect(labelOf(text)?.size).toEqual({ value: 1, unit: 'g' });
        });

        it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])('reads the anchor %i', p => {
            expect(labelOf(`LABEL(t:"x",p:${p})`)?.anchor).toBe(p);
        });

        it.each(['p:0', 'p:13', 'p:2.5', 'p:abc', 'p:-1'])('takes the top left for %s', p => {
            expect(labelOf(`LABEL(t:"x",${p})`)?.anchor).toBe(1);
        });

        it.each([
            ['g', 's:2g', { value: 2, unit: 'g' }],
            ['no unit, which is g', 's:2', { value: 2, unit: 'g' }],
            ['px', 's:12px', { value: 12, unit: 'px' }],
            ['pt', 's:9pt', { value: 9, unit: 'pt' }],
            ['mm', 's:3mm', { value: 3, unit: 'mm' }],
            ['cm', 's:0.5cm', { value: 0.5, unit: 'cm' }],
            ['in', 's:0.25in', { value: 0.25, unit: 'in' }],
            ['an exponent', 's:1e-3g', { value: 0.001, unit: 'g' }],
            ['a unit that does not exist', 's:2furlong', null]
        ])('reads the size in %s', (_name, param, size) => {
            expect(labelOf(`LABEL(t:"x",${param})`)?.size).toEqual(size);
        });

        it('has no angle, offset or colour by default', () => {
            expect(labelOf('LABEL(t:"x")')).toEqual({ text: 'x', size: null, angle: 0, anchor: 1, dx: null, dy: null, color: null });
        });
    });
});

describe('the size of a text on the screen', () => {
    // Web Mercator at the equator: 0.1 m of the ground to a CSS px
    const at = (metresPerUnit, ground) => ({ metresPerUnit, groundMetresPerPixel: ground });

    it.each([
        ['a text of 2 units in metres at 0.1 m per px', 'LABEL(t:"x",s:2g)', at(1, 0.1), 20],
        ['the same text at 1 m per px', 'LABEL(t:"x",s:2g)', at(1, 1), 2],
        ['a text in a unit of 111320 m (degrees)', 'LABEL(t:"x",s:0.0001g)', at(111320, 11.132), 1],
        ['a text in millimetres on the screen, whatever the zoom', 'LABEL(t:"x",s:25.4mm)', at(1, 0.1), 96],
        ['a text in points', 'LABEL(t:"x",s:9pt)', at(1, 5), 12],
        ['a text in px', 'LABEL(t:"x",s:15px)', at(1, 5), 15],
        ['a text of the drawing when the drawing has no unit in metres', 'LABEL(t:"x",s:2g)', at(null, 0.1), 12],
        ['a text of the drawing with no metres to the pixel', 'LABEL(t:"x",s:2g)', at(1, 0), 12],
        ['a text with no size', 'LABEL(t:"x")', at(1, 0.1), 12],
        ['a text of size zero, which is not seen', 'LABEL(t:"x",s:0g)', at(1, 0.1), 0],
        ['a text of negative size, which is not seen', 'LABEL(t:"x",s:-2g)', at(1, 0.1), 0]
    ])('is %s', (_name, text, scale, expected) => {
        expect(labelHeightPixels(labelOf(text), scale)).toBeCloseTo(expected, 6);
    });

    it('has the ground metres of a CSS pixel shrink with the cosine of the latitude', () => {
        const R = 6378137;
        const y = (latitude) => R * Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360));
        expect(groundMetresPerPixel(2, 0)).toBeCloseTo(2, 9);
        expect(groundMetresPerPixel(2, y(60))).toBeCloseTo(1, 6);
        expect(groundMetresPerPixel(2, y(45))).toBeCloseTo(2 * Math.cos(Math.PI / 4), 6);
        expect(groundMetresPerPixel(2, -y(45))).toBeCloseTo(2 * Math.cos(Math.PI / 4), 6);
    });

    it('has a size in the units of the drawing unknown without its scale, and a physical size known without it', () => {
        expect(sizeToPixels({ value: 2, unit: 'g' })).toBeNull();
        expect(sizeToPixels({ value: 1, unit: 'in' })).toBe(96);
    });
});

describe('anchorAlignment', () => {
    it.each([
        [1, 'left', 'top'], [2, 'center', 'top'], [3, 'right', 'top'],
        [4, 'left', 'middle'], [5, 'center', 'middle'], [6, 'right', 'middle'],
        [7, 'left', 'bottom'], [8, 'center', 'bottom'], [9, 'right', 'bottom'],
        [10, 'left', 'alphabetic'], [11, 'center', 'alphabetic'], [12, 'right', 'alphabetic']
    ])('puts the anchor %i %s and %s', (anchor, textAlign, textBaseline) => {
        expect(anchorAlignment(anchor)).toEqual({ textAlign, textBaseline });
    });
});

describe('the style of an entity in the 3D scene', () => {
    const base = { stroke: { color: '#ffeb3b', lineWidth: 2 }, fill: { color: '#ffeb3b', opacity: 0.25 }, point: { color: '#ffeb3b', pointSize: 8 } };
    const scene = { foreground: '#ffffff', base };
    const styleOf = text => sceneStyleOf(parseOgrStyle(text), scene);

    it('is the style the scene had for an entity with no style string', () => {
        expect(styleOf('')).toBe(base);
        expect(styleOf('garbage(')).toBe(base);
    });

    it('draws a line in its pen colour', () => {
        const style = styleOf('PEN(c:#ff0000)');
        expect(style.stroke).toEqual({ color: '#ff0000', lineWidth: 2 });
        expect(style.point.color).toBe('#ff0000');
        expect(style.fill).toBeUndefined();
    });

    it('draws a hatch in its brush colour, half opaque, with the same colour as its outline', () => {
        const style = styleOf('BRUSH(fc:#00ff00)');
        expect(style.fill).toEqual({ color: '#00ff00', opacity: 0.5 });
        expect(style.stroke.color).toBe('#00ff00');
    });

    it('draws pure white and pure black in the colour that reads on the scene', () => {
        expect(styleOf('PEN(c:#000000)').stroke.color).toBe('#ffffff');
        expect(styleOf('PEN(c:#ffffff)').stroke.color).toBe('#ffffff');
        expect(styleOf('BRUSH(fc:#000000)').fill.color).toBe('#ffffff');
        expect(sceneStyleOf(parseOgrStyle('PEN(c:#ffffff)'), { foreground: '#111827', base }).stroke.color).toBe('#111827');
        expect(styleOf('PEN(c:#010101)').stroke.color).toBe('#010101');
    });

    it('draws a text as a point of its colour, and a pen with a width in px at that width', () => {
        expect(styleOf('LABEL(t:"x",c:#00ff00)').point.color).toBe('#00ff00');
        expect(styleOf('PEN(c:#ff0000,w:4px)').stroke.lineWidth).toBe(4);
    });
});

describe('the pen and the neutral colours', () => {
    it('knows pure white and pure black only', () => {
        expect(isWhiteOrBlack(paint('#ffffff'))).toBe(true);
        expect(isWhiteOrBlack(paint('#000000'))).toBe(true);
        expect(isWhiteOrBlack(paint('#fefefe'))).toBe(false);
        expect(isWhiteOrBlack(null)).toBe(false);
    });

    it('keeps a width in the units of the drawing for the scale of the map', () => {
        expect(fixedPenWidth({ color: null, width: { value: 0.5, unit: 'g' } }, 2)).toBe(2);
        expect(fixedPenWidth({ color: null, width: { value: 0.1, unit: 'px' } }, 2)).toBe(1);
    });
});
