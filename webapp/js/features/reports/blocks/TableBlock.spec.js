/**
 * The table of a report on its live page: the page is 64rem wide at any window, so the columns of a wide table (the
 * punch list has nine) fit it only when the cells wrap; the layout is CSS, which the tests have no engine for, so the rules are read.
 */
import { describe, it, expect } from 'vitest';
import { readSource, ruleOf } from '@/specs/cssSource';

const source = readSource(__dirname, './TableBlock.vue');
const style = source.slice(source.indexOf('<style'));

describe('the report table', () => {
    it('lets the text of a cell wrap, so no column is cut or scrolled to at a window of 1400 or 1920 px', () => {
        expect(ruleOf(style, 'th,\ntd')).not.toMatch(/white-space:\s*nowrap/);
    });

    it('keeps the reference of a row and the numbers on one line', () => {
        expect(ruleOf(style, 'tbody th,\n.align-right')).toMatch(/white-space:\s*nowrap/);
    });

    it('still scrolls inside its own region where the columns cannot be narrower (a phone), not the page', () => {
        expect(ruleOf(style, '.report-table-scroll')).toMatch(/overflow-x:\s*auto/);
        expect(ruleOf(style, '.report-table')).toMatch(/width:\s*100%/);
    });
});
