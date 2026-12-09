/**
 * The last row of a table never stands alone on the next page under its repeated header: the row before it goes with
 * it. The title of a table never stands at the bottom of a page with the header and one row: it goes to the next page
 * with the table. Every other page break is where the library puts it. Laid out by the real pdfmake.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { keepTableTogether, keepRowsPageBreak } from './pdfKeepRows';

const keepLastRowsTogether = (body, headerRows) => keepTableTogether({ text: 'Title' }, body, headerRows).body;

let pdfMake;
beforeAll(async () => {
    const library = await import('pdfmake/build/pdfmake');
    const fonts = await import('pdfmake/build/vfs_fonts');
    pdfMake = library.default ?? library;
    pdfMake.addVirtualFileSystem(fonts.default ?? fonts);
}, 60000);

/** A landscape page with `above` points of text before the title of a table of `rows` rows (the cell of row 7 empty) */
function definition(above, rows, keep) {
    const header = [{ text: 'Ref' }, { text: 'Name' }];
    const body = Array.from({ length: rows }, (_, i) => [{ text: `R${i + 1}` }, { text: i === rows - 2 ? '' : `cell ${i + 1}` }]);
    const all = [header, ...body];
    const title = { text: 'Punch list', fontSize: 14, margin: [0, 0, 0, 6] };
    const kept = keep ? keepTableTogether(title, all, 1) : { title, body: all };
    return {
        pageOrientation: 'landscape',
        content: [{ text: 'above', margin: [0, above, 0, 0] }, kept.title,
            { table: { headerRows: 1, dontBreakRows: true, widths: ['auto', '*'], body: kept.body } }],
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

    it('leaves the last rows of a table of two rows as they are: the header would stay alone instead', () => {
        const body = [[{ text: 'h' }], [{ text: 'a' }], [{ text: 'b' }]];
        const kept = keepLastRowsTogether(body, 1);
        expect(kept.flat().some(cell => /keep-rows-(tail|last):/.test(cell.headlineLevel ?? ''))).toBe(false);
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

describe('the title of a table', () => {
    const pageOf = (runs, text) => Number(runs.find(r => r.startsWith(`${text}@`)).split('@')[1]);

    // A landscape report of 30 annotations: the Punch list title, the header and one row sat alone at the bottom of a page
    it('goes to the next page with the table when only the header and one row would fit under it, and changes no other page break', async () => {
        let orphans = 0;
        for (let above = 380; above <= 470; above += 6) {
            const plain = await pagesOf(definition(above, 30, false));
            const kept = await pagesOf(definition(above, 30, true));
            const orphan = pageOf(plain, 'Punch') === pageOf(plain, 'R1') && pageOf(plain, 'R2') !== pageOf(plain, 'R1');
            if (orphan) {
                orphans++;
                expect(pageOf(kept, 'Punch')).toBe(pageOf(kept, 'R2'));
                expect(pageOf(kept, 'R1')).toBe(pageOf(kept, 'R2'));
                expect(pageOf(kept, 'Punch')).toBe(pageOf(plain, 'Punch') + 1);
            } else if (pageOf(plain, 'Punch') === pageOf(plain, 'R2')) {
                expect(pageOf(kept, 'Punch')).toBe(pageOf(plain, 'Punch'));
            }
        }
        // The heights tried left the title with one row at least once (the case the rule is for)
        expect(orphans).toBeGreaterThan(0);
    }, 60000);

    it('keeps the title with the one row of a table of one, and marks nothing in a table without rows', () => {
        const one = keepTableTogether({ text: 'T' }, [[{ text: 'h' }], [{ text: 'a' }]], 1);
        expect(one.title.headlineLevel).toMatch(/^keep-rows-head:(\d+)$/);
        const key = one.title.headlineLevel.split(':')[1];
        expect(one.body[1][0].headlineLevel).toBe(`keep-rows-first:${key}`);
        const none = keepTableTogether({ text: 'T' }, [[{ text: 'h' }]], 1);
        expect(none.title.headlineLevel).toBeUndefined();
    });

    it('gives the second row of a table of three both tags: kept with the title and with the last row', () => {
        const { body } = keepTableTogether({ text: 'T' }, [[{ text: 'h' }], [{ text: 'a' }], [{ text: 'b' }], [{ text: 'c' }]], 1);
        expect(body[2][0].headlineLevel).toMatch(/^keep-rows-tail:\d+ keep-rows-first:\d+$/);
        expect(keepRowsPageBreak(body[2][0], { getFollowingNodesOnPage: () => [], getNodesOnNextPage: () => [body[3][0]], getPreviousNodesOnPage: () => [body[1][0]] })).toBe(true);
    });
});
