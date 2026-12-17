import { describe, it, expect } from 'vitest';
import { placeholderText } from './layerPlaceholders';

// A layer whose file is built, as the map viewer makes it: the state of the build is read when the text is
const waiting = (phase, percent = null) => ({
    path: 'f/w5.tif', name: 'w5.tif', kind: 'building', text: 'Queued: f/w5.tif', shortText: 'Queued: w5.tif',
    phase: () => phase, progress: () => percent
});

describe('placeholderText', () => {
    it('says Queued while the build waits for its turn, by path or by name', () => {
        expect(placeholderText(waiting('queued'))).toBe('Queued: f/w5.tif');
        expect(placeholderText(waiting('queued'), { short: true })).toBe('Queued: w5.tif');
    });

    it('says Building with how far it is once it runs, and Building alone while it reports nothing', () => {
        expect(placeholderText(waiting('building', 40))).toBe('Building 40 %: f/w5.tif');
        expect(placeholderText(waiting('building', 40), { short: true })).toBe('Building 40 %: w5.tif');
        expect(placeholderText(waiting('building'))).toBe('Building: f/w5.tif');
    });

    it('says Build failed for a build that failed, without the progress it had', () => {
        expect(placeholderText(waiting('failed', 90))).toBe('Build failed: f/w5.tif');
    });

    // The layer is read again and drawn: the "Queued" it was resolved with is no longer true
    it('names only the file once the build is over without failing, never the state it was resolved in', () => {
        for (const state of [null, 'built', 'notBuilt']) {
            expect(placeholderText(waiting(state, 100))).toBe('f/w5.tif');
            expect(placeholderText(waiting(state), { short: true })).toBe('w5.tif');
        }
    });

    it('says why any other placeholder is not drawn, as it was resolved', () => {
        const missing = { path: 'f/gone.tif', kind: 'missing', text: 'Missing: f/gone.tif', shortText: 'Missing: gone.tif' };
        expect(placeholderText(missing)).toBe('Missing: f/gone.tif');
        expect(placeholderText(missing, { short: true })).toBe('Missing: gone.tif');
        expect(placeholderText({ path: 'x.tif', kind: 'missing', text: 'Missing: x.tif' }, { short: true })).toBe('Missing: x.tif');
    });
});
