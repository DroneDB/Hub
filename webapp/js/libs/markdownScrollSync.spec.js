import { describe, it, expect, vi } from 'vitest';
import { anchorsOf, monotonic, resultTopForLine, lineForResultTop, linkScroll } from './markdownScrollSync';

/** A result scrolled by `scrollTop`, whose blocks are at `blocks` ([line, top]); its scroll ends at `end` */
function result(blocks, { scrollTop = 0, end = 1000, clientHeight = 200 } = {}) {
    const el = document.createElement('div');
    for (const [line, top] of blocks) {
        const b = document.createElement('p');
        b.setAttribute('data-source-line', String(line));
        b.getBoundingClientRect = () => ({ top: 50 + top - scrollTop });
        el.appendChild(b);
    }
    el.getBoundingClientRect = () => ({ top: 50 });
    Object.defineProperty(el, 'scrollTop', { value: scrollTop, writable: true });
    Object.defineProperty(el, 'scrollHeight', { value: end + clientHeight });
    Object.defineProperty(el, 'clientHeight', { value: clientHeight });
    return el;
}

describe('anchorsOf', () => {
    it('reads each block at its place in the scroll, from the start of the text to its end', () => {
        expect(anchorsOf(result([[2, 100], [10, 400]], { scrollTop: 250 }), 20)).toEqual([
            { line: 0, top: 0 }, { line: 2, top: 100 }, { line: 10, top: 400 }, { line: 20, top: 1000 }
        ]);
    });

    it('keeps the outer block of a line and leaves out a nested one that would go back', () => {
        // A list (line 4) and its first item (line 4); a paragraph of a later line drawn above (a float)
        expect(anchorsOf(result([[4, 200], [4, 210], [6, 150], [8, 300]]), 10)).toEqual([
            { line: 0, top: 0 }, { line: 4, top: 200 }, { line: 8, top: 300 }, { line: 10, top: 1000 }
        ]);
    });

    it('is the start and the end alone for an empty result, and for a text of one image', () => {
        expect(anchorsOf(result([]), 0)).toEqual([{ line: 0, top: 0 }]);
        expect(anchorsOf(result([[0, 0]], { end: 0 }), 1)).toEqual([{ line: 0, top: 0 }, { line: 1, top: 0 }]);
    });
});

describe('monotonic', () => {
    it('drops anchors past the end and values that are not numbers', () => {
        expect(monotonic([{ line: 0, top: 0 }, { line: NaN, top: 5 }, { line: 3, top: 900 }, { line: 2, top: 500 }])).toEqual([
            { line: 0, top: 0 }, { line: 2, top: 500 }
        ]);
    });
});

describe('the mapping between lines and the result', () => {
    // A heading (0), a tall image (line 2, 600 px), a long table (lines 4 to 40), the end (line 50)
    const anchors = [{ line: 0, top: 0 }, { line: 2, top: 60 }, { line: 4, top: 660 }, { line: 40, top: 900 }, { line: 50, top: 1000 }];

    it('puts the block of a line at the top, and interpolates inside a block', () => {
        expect(resultTopForLine(anchors, 2)).toBe(60);
        expect(resultTopForLine(anchors, 3)).toBe(360);
        expect(resultTopForLine(anchors, 22)).toBe(780);
    });

    it('finds the line at a place of the result: the inverse', () => {
        for (const line of [0, 1.5, 2, 3, 22, 45]) expect(lineForResultTop(anchors, resultTopForLine(anchors, line))).toBeCloseTo(line, 6);
    });

    it('stops at both ends', () => {
        expect(resultTopForLine(anchors, -3)).toBe(0);
        expect(resultTopForLine(anchors, 80)).toBe(1000);
        expect(lineForResultTop(anchors, 5000)).toBe(50);
        expect(lineForResultTop([], 10)).toBe(0);
    });

    it('does not divide by zero on anchors at the same place', () => {
        expect(lineForResultTop([{ line: 0, top: 0 }, { line: 3, top: 0 }, { line: 5, top: 100 }], 0)).toBe(0);
    });
});

describe('linkScroll', () => {
    function scroller(max = 1000) {
        const el = document.createElement('div');
        let top = 0;
        Object.defineProperty(el, 'scrollTop', { get: () => top, set: v => { top = Math.min(Math.max(v, 0), max); } });
        return el;
    }
    const scroll = el => el.dispatchEvent(new Event('scroll'));

    it('moves the other side, and the scroll event of that move goes no further', () => {
        const source = scroller(), result = scroller();
        const resultTopFor = vi.fn(() => source.scrollTop * 2);
        const sourceTopFor = vi.fn(() => result.scrollTop / 2);
        const link = linkScroll({ source, result, resultTopFor, sourceTopFor, enabled: () => true });

        source.scrollTop = 100;
        scroll(source);
        expect(result.scrollTop).toBe(200);
        scroll(result);
        expect(sourceTopFor).not.toHaveBeenCalled();

        result.scrollTop = 500;
        scroll(result);
        expect(source.scrollTop).toBe(250);
        link.dispose();
    });

    it('recognises its own move where the other side stops at its end', () => {
        const source = scroller(), result = scroller(300);
        const sourceTopFor = vi.fn(() => result.scrollTop);
        const link = linkScroll({ source, result, resultTopFor: () => 900, sourceTopFor, enabled: () => true });
        source.scrollTop = 450;
        scroll(source);
        expect(result.scrollTop).toBe(300);
        scroll(result);
        expect(sourceTopFor).not.toHaveBeenCalled();
        link.dispose();
    });

    it('does nothing while only one side is shown, and nothing once disposed', () => {
        const source = scroller(), result = scroller();
        let both = false;
        const link = linkScroll({ source, result, resultTopFor: () => 400, sourceTopFor: () => 0, enabled: () => both });
        scroll(source);
        expect(result.scrollTop).toBe(0);
        both = true;
        link.syncResult();
        expect(result.scrollTop).toBe(400);
        link.dispose();
        result.scrollTop = 0;
        scroll(source);
        expect(result.scrollTop).toBe(0);
    });
});
