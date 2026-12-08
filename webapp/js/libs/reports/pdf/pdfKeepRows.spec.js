/**
 * The last row of a table never stands alone on the next page under its repeated header: the row before it goes with
 * it. Every other page break is where the library puts it. Laid out by the real pdfmake.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { keepLastRowsTogether, keepRowsPageBreak } from './pdfKeepRows';

let pdfMake;
beforeAll(async () => {
    const library = await import('pdfmake/build/pdfmake');
    const fonts = await import('pdfmake/build/vfs_fonts');
    pdfMake = library.default ?? library;
    pdfMake.addVirtualFileSystem(fonts.default ?? fonts);
}, 60000);

/** A landscape page with `above` points of text before a table of `rows` rows (the cell of row 7 empty) */
function definition(above, rows, keep) {
    const header = [{ text: 'Ref' }, { text: 'Name' }];
    const body = Array.from({ length: rows }, (_, i) => [{ text: `R${i + 1}` }, { text: i === rows - 2 ? '' : `cell ${i + 1}` }]);
    const all = [header, ...body];
    return {
        pageOrientation: 'landscape',
        content: [{ text: 'above', margin: [0, above, 0, 0] },
            { table: { headerRows: 1, dontBreakRows: true, widths: ['auto', '*'], body: keep ? keepLastRowsTogether(all, 1) : all } }],
        ...(keep ? { pageBreakBefore: keepRowsPageBreak } : {})
    };
}

/** The page of each text run: 'R1@1', 'Ref@2' ... */
async function pagesOf(dd) {
    const doc = await pdfMake.createPdf(dd).getStream();
    const runs = [];
    doc._pdfMakePages.forEach((page, index) => {
        for (const entry of page.items) {
            if (entry.type === 'line') entry.item.inlines.forEach(inline => { if (inline.text.trim()) runs.push(`${inline.text.trim()}@${index + 1}`); });
        }
    });
    doc.end();
    return runs;
}

const pageOfRow = (runs, ref) => Number(runs.find(r => r.startsWith(`${ref}@`)).split('@')[1]);

describe('the last rows of a table', () => {
    it('keeps the last row with the one before it on the next page, and changes no other page break', async () => {
        let orphans = 0;
        for (let above = 300; above <= 420; above += 8) {
            const plain = await pagesOf(definition(above, 8, false));
            const kept = await pagesOf(definition(above, 8, true));
            const orphan = pageOfRow(plain, 'R8') !== pageOfRow(plain, 'R7');
            if (orphan) {
                orphans++;
                expect(pageOfRow(kept, 'R7')).toBe(pageOfRow(kept, 'R8'));
                expect(pageOfRow(kept, 'R6')).toBe(pageOfRow(plain, 'R6'));
            } else {
                expect(kept).toEqual(plain);
            }
        }
        // The heights tried put the last row alone on a page at least once (the case the rule is for)
        expect(orphans).toBeGreaterThan(0);
    }, 60000);

    it('leaves a table of two rows as it is: the header would stay alone instead', () => {
        const body = [[{ text: 'h' }], [{ text: 'a' }], [{ text: 'b' }]];
        expect(keepLastRowsTogether(body, 1)).toBe(body);
    });

    it('marks the two last rows of a longer table, an empty cell written as a no-break space', () => {
        const body = [[{ text: 'h' }], [{ text: 'a' }], [{ text: '' }], [{ text: 'c' }]];
        const kept = keepLastRowsTogether(body, 1);
        expect(kept[1]).toBe(body[1]);
        expect(kept[2][0]).toMatchObject({ text: ' ' });
        expect(kept[2][0].headlineLevel).toMatch(/^keep-rows-tail:/);
        expect(kept[3][0].headlineLevel).toMatch(/^keep-rows-last:/);
    });
});
