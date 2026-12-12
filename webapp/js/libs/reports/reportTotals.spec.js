/**
 * The share of a count in its group, as the summary of a report writes it: a whole percentage that never says a part is
 * nothing or everything. And the totals of the items, by the viewer they were made in.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { computeTotals, shareText } from './reportTotals';

/** An item of the report model that adds to the length or the area total. */
const measuredItem = (owner, kind, value) => ({
    owner, kind, measurementType: kind === 'length' ? 'distance' : 'area', properties: {},
    measured: { length: kind === 'length' ? value : null, area: kind === 'area' ? value : null, unconvertible: false }
});

describe('the totals of the items', () => {
    it('count the measurements of the 3D viewer of models, alone too', () => {
        const { totals } = computeTotals([measuredItem('model', 'length', 4), measuredItem('model', 'area', 600)], 'metric');
        const byKey = Object.fromEntries(totals.map(t => [t.key, t]));
        expect(byKey.length).toMatchObject({ value: 4, count: 1, partsText: '' });
        expect(byKey.area).toMatchObject({ value: 600, count: 1, partsText: '' });
        expect(byKey.length.parts).toEqual([expect.objectContaining({ owner: 'model', tag: '3D model', value: 4 })]);
    });

    it('write one part for each viewer, the point cloud\'s and the model\'s told apart', () => {
        const items = [measuredItem('map', 'length', 12), measuredItem('pointCloud', 'length', 3), measuredItem('model', 'length', 4)];
        const [length] = computeTotals(items, 'metric').totals;
        expect(length).toMatchObject({ key: 'length', value: 19, count: 3 });
        expect(length.parts.map(p => [p.owner, p.tag, p.value])).toEqual([['map', '2D', 12], ['pointCloud', '3D', 3], ['model', '3D model', 4]]);
        expect(length.partsText).toBe(`${length.parts[0].text} 2D, ${length.parts[1].text} 3D, ${length.parts[2].text} 3D model`);
    });
});

describe('the share of a count', () => {
    it('is a whole percentage of its group', () => {
        expect(shareText(5, 19)).toBe('26%');
        expect(shareText(10, 19)).toBe('53%');
        expect(shareText(1, 3)).toBe('33%');
        expect(shareText(1, 2)).toBe('50%');
    });

    it('is 100% only for the whole group, and "<1%" for a count above zero that would round to 0%', () => {
        expect(shareText(4, 4)).toBe('100%');
        expect(shareText(999, 1000)).toBe('99%');
        expect(shareText(1, 1000)).toBe('<1%');
        expect(shareText(1, 200)).toBe('1%');
    });

    it('is 0% for a group with no items', () => {
        expect(shareText(0, 0)).toBe('0%');
    });

    describe('in the language of the browser', () => {
        afterEach(() => vi.restoreAllMocks());
        const inLocale = locale => vi.spyOn(navigator, 'language', 'get').mockReturnValue(locale);

        it('is written as German writes a percentage, with a no-break space before the sign', () => {
            inLocale('de-DE');
            expect(shareText(5, 19)).toBe('26\u00a0%');
            expect(shareText(1, 1000)).toBe('<1\u00a0%');
            expect(shareText(0, 0)).toBe('0\u00a0%');
        });

        it('is written as Italian writes a percentage, with the sign right after the number', () => {
            inLocale('it-IT');
            expect(shareText(5, 19)).toBe('26%');
            expect(shareText(1, 1000)).toBe('<1%');
        });
    });
});
