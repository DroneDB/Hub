import { describe, it, expect, vi, afterEach } from 'vitest';
import { safeFileNamePart, exportTimeStamp } from './fileName';

describe('fileName', () => {
    afterEach(() => vi.useRealTimers());

    it.each([
        ['plain-name_1', 'plain-name_1'],
        ['ETRS89 / UTM zone 32N', 'ETRS89 _ UTM zone 32N'],
        ['a\\b/c:d*e?f"g<h>i|j', 'a_b_c_d_e_f_g_h_i_j'],
        ['line\nbreak\ttab\u0000nul\u007f', 'line_break_tab_nul_'],
        ['Caffè Ω', 'Caffè Ω'],
        [null, ''],
        [undefined, ''],
        [12, '12']
    ])('makes %j fit for a file name: %j', (name, expected) => {
        expect(safeFileNamePart(name)).toBe(expected);
    });

    it('keeps at most 100 characters, without cutting a character in two', () => {
        expect(safeFileNamePart('x'.repeat(250))).toHaveLength(100);
        const cut = safeFileNamePart('\u{1F600}'.repeat(150));
        expect(Array.from(cut)).toHaveLength(100);
        expect(Array.from(cut).every(c => c === '\u{1F600}')).toBe(true);
    });

    it('gives the time of an export as the milliseconds of the clock', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date(1_700_000_000_123));
        expect(exportTimeStamp()).toBe('1700000000123');
    });
});
