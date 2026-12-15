/**
 * The page of the PDF of the drawing viewer.
 */
import { describe, it, expect } from 'vitest';
import { IMAGE_FIT, drawingPdfDefinition } from './drawingPdf';

const texts = definition => JSON.stringify(definition.content.flatMap(node => node.columns ?? [node]).map(node => node.text ?? ''));

describe('drawingPdfDefinition', () => {
    const date = new Date(2026, 11, 5, 10, 30);
    const definition = drawingPdfDefinition({ image: 'data:image/png;base64,AAAA', name: 'floor_plan_m.dxf', date });

    it('is one landscape A4 page with the file name, the day, and the image fitted inside the margins', () => {
        expect(definition.pageSize).toBe('A4');
        expect(definition.pageOrientation).toBe('landscape');
        // The library reads the date of the file from a Date
        expect(definition.info.creationDate).toBe(date);
        expect(texts(definition)).toContain('floor_plan_m.dxf');
        expect(texts(definition)).toContain('2026-12-05');
        const image = definition.content.find(node => node.image);
        expect(image.image).toBe('data:image/png;base64,AAAA');
        expect(image.fit).toEqual(IMAGE_FIT);
        const [left, top, right, bottom] = definition.pageMargins;
        expect(IMAGE_FIT[0]).toBeLessThanOrEqual(841.89 - left - right);
        // The name's line and the image together stay on the page
        expect(IMAGE_FIT[1] + 24 + top + bottom).toBeLessThanOrEqual(595.28);
    });

    it('keeps a very long file name on one line, with its start and its extension, so the image stays on the first page', () => {
        const name = `${'a'.repeat(200)}.dxf`;
        const [title] = drawingPdfDefinition({ image: 'data:,', name, date }).content[0].columns;
        expect(title.noWrap).toBe(true);
        // The text pass adds invisible break points to a long word: noWrap keeps them from being used
        const shown = title.text.replaceAll('\u200b', '');
        expect(shown.length).toBeLessThan(80);
        expect(shown).toMatch(/^a+\u2026a*\.dxf$/);
    });

    it('draws a character its font has no glyph for as a question mark', () => {
        const odd = drawingPdfDefinition({ image: 'data:,', name: '平面图 plan.dxf', date });
        expect(texts(odd)).toContain('??? plan.dxf');
    });
});
