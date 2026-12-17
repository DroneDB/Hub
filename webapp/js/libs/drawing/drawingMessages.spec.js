import { describe, it, expect } from 'vitest';
import { failureMessage, phaseOfViewer, phaseText, PHASES } from './drawingMessages';

describe('phaseOfViewer', () => {
    it.each([
        ['font', 'font'], ['parse', 'parse'], ['prepare', 'prepare'],
        // The Hub downloaded the file: the viewer's own fetch reads a blob
        ['fetch', null],
        ['a phase a later version adds', null],
        ['toString', null]
    ])('%s is %s', (name, phase) => {
        expect(phaseOfViewer(name)).toBe(phase);
    });
});

describe('phaseText', () => {
    it('has a line for each phase, each its own, and one for no phase', () => {
        const lines = [...PHASES, null].map(phase => phaseText(phase, 1024, 2048));
        expect(new Set(lines).size).toBe(PHASES.length + 1);
    });

    it('gives the progress of a download against its total when the total is known', () => {
        expect(phaseText('download', 1024 * 1024, 4 * 1024 * 1024)).not.toBe(phaseText('download', 1024 * 1024, null));
        expect(phaseText('download', 1024 * 1024, 4 * 1024 * 1024)).toMatch(/4/);
    });
});

describe('failureMessage', () => {
    it.each([
        ['an error', new Error('the server answered 404'), 'plan.dxf cannot be shown as a drawing: the server answered 404'],
        ['the text a worker sends', 'Error: Cannot parse group code: <!DOCTYPE html>', 'plan.dxf cannot be shown as a drawing: Cannot parse group code: <!DOCTYPE html>'],
        ['a library error with its class in front', new Error('TypeError: x is not iterable.'), 'plan.dxf cannot be shown as a drawing: x is not iterable'],
        ['an error with no message', new Error(''), 'plan.dxf cannot be shown as a drawing: the file could not be read'],
        ['nothing', undefined, 'plan.dxf cannot be shown as a drawing: the file could not be read']
    ])('says why for %s', (_, error, message) => {
        expect(failureMessage('plan.dxf', error)).toBe(message);
    });
});
