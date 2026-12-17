/** What a measurement is called in the question asked before it is deleted. */
import { describe, it, expect } from 'vitest';
import { descriptionFirstLine, measurementDeleteName, measurementDeleteQuestion } from './measurementTypes';

describe('measurementDeleteName', () => {
    it('is the name, else the first line of the description, else the kind', () => {
        expect(measurementDeleteName({ name: 'Gate', description: 'North', type: 'point' })).toBe('Gate');
        expect(measurementDeleteName({ name: '', description: '  \n# Crack *wide*\nsecond line', type: 'point' })).toBe('Crack wide');
        expect(measurementDeleteName({ description: '   ', type: 'area' })).toBe('Area');
        expect(measurementDeleteName({ type: 'point' })).toBe('Point');
    });

    it('cuts a long first line, and keeps the text of a tag as text', () => {
        const line = descriptionFirstLine('a'.repeat(80));
        expect(line).toHaveLength(60);
        expect(line.endsWith('…')).toBe(true);
        expect(descriptionFirstLine('<b>x</b> & y')).toBe('<b>x</b> & y');
    });

    it('names the items of the question with it', () => {
        expect(measurementDeleteQuestion([{ description: 'Chock or restack', type: 'point', value: '1, 2' }]))
            .toEqual({ kind: 'annotation', items: [{ name: 'Chock or restack', note: '(1, 2)' }] });
    });
});
