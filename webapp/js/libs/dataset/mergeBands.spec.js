import { describe, it, expect } from 'vitest';
import { groupWarnings, cameraBandName } from './mergeBands';

describe('groupWarnings', () => {
    it('joins identical warnings in the order of their first appearance', () => {
        expect(groupWarnings(['b', 'a', 'b', 'b'])).toEqual([{ text: 'b', count: 3 }, { text: 'a', count: 1 }]);
    });

    it('gives nothing for no warning', () => {
        expect(groupWarnings([])).toEqual([]);
    });
});

describe('cameraBandName', () => {
    const validation = { alignment: { bands: [{ name: 'Blue' }, { name: 'Red edge' }, {}] } };

    it('gives the name of the band at the position', () => {
        expect(cameraBandName(validation, 0)).toBe('Blue');
        expect(cameraBandName(validation, 1)).toBe('Red edge');
    });

    it('gives an empty text for a band without a name or without a check', () => {
        expect(cameraBandName(validation, 2)).toBe('');
        expect(cameraBandName(validation, 7)).toBe('');
        expect(cameraBandName({ alignment: null }, 0)).toBe('');
        expect(cameraBandName(null, 0)).toBe('');
    });
});
