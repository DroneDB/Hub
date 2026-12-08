/**
 * The label of a 3D measure names the item: its name, its category and severity (with the severity's colour) and the
 * first line of its description, each only when it has one, each shortened to one line.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { LABEL_LIMITS, clipText, itemLabelLines, drawItemPin, itemLabelClass, releaseItemLabelClass } from './itemLabel';
import { DEFAULT_SCHEMA } from '@/libs/reports/reportDefaults';

describe('itemLabelLines', () => {
    it('has the name, "Category · Severity" with the colour of the severity, and the description', () => {
        expect(itemLabelLines({ name: 'Crepa', category: 'defect', severity: 'high', description: 'Crack in the roof' }, DEFAULT_SCHEMA)).toEqual([
            { text: 'Crepa', kind: 'name' },
            { text: 'Defect · High', kind: 'fields', colour: '#dc2626' },
            { text: 'Crack in the roof', kind: 'description' }
        ]);
    });

    it('has only the lines the item has a value for', () => {
        expect(itemLabelLines({ name: 'Gate' }, DEFAULT_SCHEMA)).toEqual([{ text: 'Gate', kind: 'name' }]);
        expect(itemLabelLines({ category: 'defect' }, DEFAULT_SCHEMA)).toEqual([{ text: 'Defect', kind: 'fields' }]);
        expect(itemLabelLines({ severity: 'low', description: '  \n second line' }, DEFAULT_SCHEMA)).toEqual([
            { text: 'Low', kind: 'fields', colour: '#16a34a' },
            { text: 'second line', kind: 'description' }
        ]);
    });

    it('has no line for an item with no name, inspection field or description (a point keeps its coordinates)', () => {
        expect(itemLabelLines({ name: '  ', description: '' }, DEFAULT_SCHEMA)).toEqual([]);
        // The status, the assignee and the rest are in the dialog and in reports, not on the label
        expect(itemLabelLines({ status: 'open' }, DEFAULT_SCHEMA)).toEqual([]);
    });

    it('names a choice the schema does not have as unknown, with no colour', () => {
        expect(itemLabelLines({ severity: 'gone' }, DEFAULT_SCHEMA)).toEqual([{ text: 'Unknown (gone)', kind: 'fields' }]);
    });

    it('shows the first line of the description, shortened with an ellipsis', () => {
        const long = 'x'.repeat(LABEL_LIMITS.description + 10);
        const [line] = itemLabelLines({ description: `${long}\nmore` }, DEFAULT_SCHEMA);
        expect(line.text).toHaveLength(LABEL_LIMITS.description);
        expect(line.text.endsWith('…')).toBe(true);
    });
});

describe('clipText', () => {
    it('keeps a short text, folds its white space and shortens a long one', () => {
        expect(clipText(' a \t b ', 10)).toBe('a b');
        expect(clipText('abcdef', 4)).toBe('abc…');
        expect(clipText(undefined, 4)).toBe('');
    });
});

describe('drawItemPin', () => {
    /** A 2D context that keeps what is drawn: the texts, and the colour of each fill and stroke */
    function recordingContext(textWidth) {
        const drawn = { texts: [], fills: [], strokes: [] };
        const ctx = {
            scale: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), roundRect: vi.fn(),
            measureText: () => ({ width: textWidth }),
            fill() { drawn.fills.push(this.fillStyle); },
            stroke() { drawn.strokes.push(this.strokeStyle); },
            fillText(text) { drawn.texts.push(text); }
        };
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(/** @type {any} */ (ctx));
        return drawn;
    }
    afterEach(() => vi.restoreAllMocks());

    it('is a 22 px badge with the reference, ringed in the colour of the severity, over a 5 px tail', () => {
        const drawn = recordingContext(8);
        const { canvas, width, height } = drawItemPin({ text: '7', colour: '#dc2626' }, 2);
        expect({ width, height }).toEqual({ width: 22, height: 27 });
        expect({ width: canvas.width, height: canvas.height }).toEqual({ width: 44, height: 54 });
        expect(drawn.texts).toEqual(['7']);
        expect(drawn.strokes).toEqual(['#dc2626']);
    });

    it('grows to a pill for a long reference, and has a light ring without a severity', () => {
        const drawn = recordingContext(50);
        const { width } = drawItemPin({ text: 'AB-1234' });
        expect(width).toBe(62);
        expect(drawn.strokes).toEqual(['#d4d4d4']);
    });
});

describe('itemLabelClass', () => {
    class TextSprite {}

    it('makes the class once for a Potree and again after it was released', () => {
        const Potree = { TextSprite };
        const first = itemLabelClass(Potree);
        expect(itemLabelClass(Potree)).toBe(first);
        expect(Object.getPrototypeOf(first.prototype)).toBe(TextSprite.prototype);

        releaseItemLabelClass(Potree);

        expect(itemLabelClass(Potree)).not.toBe(first);
    });

    it('keeps the class of another Potree when one is released, and accepts a Potree that is not there', () => {
        const a = { TextSprite };
        const b = { TextSprite };
        const classOfB = itemLabelClass(b);
        releaseItemLabelClass(a);
        expect(itemLabelClass(b)).toBe(classOfB);
        expect(() => releaseItemLabelClass(undefined)).not.toThrow();
    });
});
