import { describe, it, expect } from 'vitest';
import { profileSlope, gradeDegrees } from './profileSlope';

const US_FOOT = 1200 / 3937;

// A deterministic generator (mulberry32) and a normal deviate from it (Box-Muller), so the noise is the same on every run
function seededNormal(seed) {
    let a = seed;
    const uniform = () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
}

// A line of `length` metres with `count` samples; the elevation of a sample comes from its distance
const line = (length, count, height, unit) => ({
    totalLength: length,
    unit,
    samples: Array.from({ length: count }, (_, i) => {
        const distance = (length * i) / (count - 1);
        return { distance, value: height(distance, i) };
    })
});

const plane = (grade, length = 100, count = 256, unit = 'm', scale = 1) => line(length, count, d => (100 + grade * d) / scale, unit);

describe('profileSlope', () => {
    it.each([
        ['a plane of 5 % on 100 m', plane(0.05), { grade: 0.05, ascent: 5, descent: 0, length3d: 100.125, window: 4.7, degrees: 2.86 }],
        ['a plane going down', plane(-0.05), { grade: -0.05, ascent: 0, descent: 5, length3d: 100.125, window: 4.7, degrees: -2.86 }],
        // The same plane written in US survey feet gives the same numbers in metres
        ['a plane in US survey feet', plane(0.05, 100, 256, 'US survey foot', US_FOOT), { grade: 0.05, ascent: 5, descent: 0, length3d: 100.125, window: 4.7, degrees: 2.86 }],
        // The line is longer than 200 m: the target stops at 10 m, but k is at least 1, so the window is two intervals of 10.2 m
        ['a plane on 2,600 m', plane(0.05, 2600, 256), { grade: 0.05, ascent: 130, descent: 0, length3d: 2603.0, window: 20.4, degrees: 2.86 }]
    ])('reads %s', (_, profile, want) => {
        const r = profileSlope(profile);
        expect(r.averageGrade).toBeCloseTo(want.grade, 6);
        expect(r.maxSlope).toBeCloseTo(Math.abs(want.grade), 6);
        expect(r.ascent).toBeCloseTo(want.ascent, 4);
        expect(r.descent).toBeCloseTo(want.descent, 4);
        expect(r.length3d).toBeCloseTo(want.length3d, want.length3d > 1000 ? 0 : 3);
        expect(r.windowLength).toBeCloseTo(want.window, 1);
        expect(gradeDegrees(r.averageGrade)).toBeCloseTo(want.degrees, 2);
        expect(r.hasGaps).toBe(false);
    });

    it('keeps the ascent near the truth with 5 cm of noise, where steps from sample to sample would double it', () => {
        const noise = seededNormal(20261215);
        const r = profileSlope(line(100, 256, d => 100 + 0.05 * d + 0.05 * noise()));
        expect(r.ascent).toBeGreaterThan(4.8);
        expect(r.ascent).toBeLessThan(5.4);
    });

    it('gives each sample a slope, the first and the last too, negative downhill', () => {
        for (const length of [100, 2600]) {
            const down = profileSlope(plane(-0.04, length, 256)).slopes;
            expect(down).toHaveLength(256);
            expect(down.every(s => s !== null && Math.abs(s + 0.04) < 1e-9)).toBe(true);
        }
    });

    it('moves the window inside the run near an end, and never reads across nodata', () => {
        // 21 samples, 1 m apart: k = 1, so the window is 2 m. Up 1 m a sample, a gap at 10, then down 1 m a sample
        const z = i => (i < 10 ? 100 + i : 100 + 20 - i);
        const profile = line(20, 21, (d, i) => (i === 10 ? null : z(i)));
        const r = profileSlope(profile);
        expect(r.windowLength).toBe(2);
        expect(r.hasGaps).toBe(true);
        expect(r.validCount).toBe(20);
        expect(r.slopes.slice(0, 10)).toEqual(Array(10).fill(1));
        expect(r.slopes[10]).toBeNull();
        expect(r.slopes.slice(11)).toEqual(Array(10).fill(-1));
        // From the first to the last valid sample, across the gap: the same height at both ends of the 20 m
        expect(r.averageGrade).toBe(0);
        expect(r.startElevation).toBe(100);
        expect(r.endElevation).toBe(100);
        // The steps of the reduced series stay in their run
        expect(r.ascent).toBe(9);
        expect(r.descent).toBe(9);
    });

    it('gives no slope to a run shorter than the window', () => {
        // A window of 4.7 m on 256 samples, and a run of 5 samples in the middle
        const r = profileSlope(line(100, 256, (d, i) => (i >= 100 && i < 105 ? 100 + d : null)));
        expect(r.slopes.every(s => s === null)).toBe(true);
        expect(r.maxSlope).toBeNull();
        expect(r.averageGrade).toBeCloseTo(1, 6);
        expect(r.validCount).toBe(5);
    });

    it('has no numbers for a profile with no valid sample', () => {
        const r = profileSlope(line(10, 5, () => null));
        expect(r).toMatchObject({ validCount: 0, startElevation: null, endElevation: null, averageGrade: null, maxSlope: null, ascent: 0, length3d: 0 });
        expect(profileSlope(null).slopes).toEqual([]);
    });

    it('reads the unit of the profile, else the unit given, else metres', () => {
        const feet = line(100, 256, d => (100 + 0.05 * d) / 0.3048);
        expect(profileSlope(feet, 'ft').ascent).toBeCloseTo(5, 6);
        expect(profileSlope({ ...feet, unit: 'm' }, 'ft').ascent).toBeCloseTo(5 / 0.3048, 6);
        expect(profileSlope(plane(0.05, 100, 256, '')).ascent).toBeCloseTo(5, 6);
    });

    it.each([
        ['°C'], ['NDVI'], ['W/m²']
    ])('has no slope for values in %s, which are no length', unit => {
        expect(profileSlope(plane(0.05, 100, 256, unit))).toBeNull();
        expect(profileSlope(plane(0.05, 100, 256, ''), unit)).toBeNull();
    });
});
