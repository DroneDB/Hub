import { describe, it, expect } from 'vitest';
import { PREF, PREF_CHOICES, PREF_DEFAULTS } from '@/libs/preferences';
import { DETAIL_PRESETS, DETAIL_CHOICES, targetErrorOf, detailLevelOf, lowerDetail, coarserDetail } from './detailPresets';

describe('detail presets', () => {
    it('give each choice its label and the error on the screen in pixels', () => {
        expect(DETAIL_PRESETS.high).toEqual({ label: 'High', targetErrorPixels: 0.5 });
        expect(DETAIL_PRESETS.balanced).toEqual({ label: 'Balanced', targetErrorPixels: 1 });
        expect(DETAIL_PRESETS.saver).toEqual({ label: 'Data saver', targetErrorPixels: 2 });
    });

    it('cover exactly the values of the preference, from the finest to the coarsest', () => {
        expect(Object.keys(DETAIL_PRESETS)).toEqual(PREF_CHOICES[PREF.MODEL_DETAIL]);
        const errors = PREF_CHOICES[PREF.MODEL_DETAIL].map(level => DETAIL_PRESETS[level].targetErrorPixels);
        expect([...errors].sort((a, b) => a - b)).toEqual(errors);
        expect(new Set(errors).size).toBe(errors.length);
    });

    it('are offered in the order of the preference values with their labels', () => {
        expect(DETAIL_CHOICES.map(c => c.value)).toEqual(PREF_CHOICES[PREF.MODEL_DETAIL]);
        expect(DETAIL_CHOICES.map(c => c.label)).toEqual(['High', 'Balanced', 'Data saver']);
    });

    it('are frozen', () => {
        expect(Object.isFrozen(DETAIL_PRESETS)).toBe(true);
        expect(Object.isFrozen(DETAIL_PRESETS.high)).toBe(true);
        expect(Object.isFrozen(DETAIL_CHOICES)).toBe(true);
    });
});

describe('targetErrorOf', () => {
    it('gives the error of a choice', () => {
        expect(targetErrorOf('high')).toBe(0.5);
        expect(targetErrorOf('balanced')).toBe(1);
        expect(targetErrorOf('saver')).toBe(2);
    });

    it('reads a value that is not a choice as the default, which is high', () => {
        expect(PREF_DEFAULTS[PREF.MODEL_DETAIL]).toBe('high');
        for (const bad of ['ultra', 'HIGH', '', null, undefined, 2, ['saver']]) expect(targetErrorOf(bad)).toBe(0.5);
    });
});

describe('detailLevelOf', () => {
    it('gives the level of a choice, and the default for a value that is not one', () => {
        expect(detailLevelOf('balanced')).toBe('balanced');
        expect(detailLevelOf('ultra')).toBe('high');
        expect(detailLevelOf(undefined)).toBe('high');
    });
});

describe('lowerDetail', () => {
    it('gives the next coarser level, and none below the coarsest', () => {
        expect(lowerDetail('high')).toBe('balanced');
        expect(lowerDetail('balanced')).toBe('saver');
        expect(lowerDetail('saver')).toBeNull();
    });

    it('asks for a larger error on the screen at each step', () => {
        for (const level of ['high', 'balanced']) {
            expect(DETAIL_PRESETS[lowerDetail(level)].targetErrorPixels).toBeGreaterThan(DETAIL_PRESETS[level].targetErrorPixels);
        }
    });
});

describe('coarserDetail', () => {
    it('gives the one of two levels that asks the device for less', () => {
        expect(coarserDetail('high', 'saver')).toBe('saver');
        expect(coarserDetail('saver', 'high')).toBe('saver');
        expect(coarserDetail('balanced', 'high')).toBe('balanced');
        expect(coarserDetail('balanced', 'balanced')).toBe('balanced');
    });
});
