/**
 * deviceMemoryGb: the one memory budget of the 3D viewers, 4 GB when the
 * browser gives no value.
 */
import { describe, it, expect } from 'vitest';
import { deviceMemoryGb, pointBudgetFor, reportsDeviceMemory, DEFAULT_DEVICE_MEMORY_GB } from './responsive';

describe('deviceMemoryGb', () => {
    it('is 4 GB for a browser that gives no value', () => {
        expect(DEFAULT_DEVICE_MEMORY_GB).toBe(4);
        expect(deviceMemoryGb({})).toBe(4);
        expect(deviceMemoryGb(undefined)).toBe(deviceMemoryGb(globalThis.navigator));
        expect(deviceMemoryGb(null)).toBe(4);
    });

    it('is 4 GB for a value that is not a usable amount', () => {
        [0, -2, NaN, Infinity, '8', null].forEach(deviceMemory => expect(deviceMemoryGb({ deviceMemory })).toBe(4));
    });

    it('is what the browser reports otherwise', () => {
        expect(deviceMemoryGb({ deviceMemory: 8 })).toBe(8);
        expect(deviceMemoryGb({ deviceMemory: 2 })).toBe(2);
        expect(deviceMemoryGb({ deviceMemory: 0.5 })).toBe(0.5);
    });

    it('reads the global navigator by default', () => {
        const nav = globalThis.navigator;
        const had = Object.getOwnPropertyDescriptor(nav, 'deviceMemory');
        Object.defineProperty(nav, 'deviceMemory', { value: 8, configurable: true });
        try {
            expect(deviceMemoryGb()).toBe(8);
        } finally {
            if (had) Object.defineProperty(nav, 'deviceMemory', had);
            else delete nav.deviceMemory;
        }
        expect(deviceMemoryGb()).toBe(nav.deviceMemory > 0 ? nav.deviceMemory : 4);
    });
});

describe('reportsDeviceMemory', () => {
    it('says whether the browser gave a usable amount', () => {
        expect(reportsDeviceMemory({ deviceMemory: 4 })).toBe(true);
        expect(reportsDeviceMemory({ deviceMemory: 0.25 })).toBe(true);
        [undefined, 0, -2, NaN, Infinity, '8', null].forEach(deviceMemory => expect(reportsDeviceMemory({ deviceMemory })).toBe(false));
        expect(reportsDeviceMemory({})).toBe(false);
        expect(reportsDeviceMemory(null)).toBe(false);
    });
});

describe('pointBudgetFor', () => {
    it('keeps 10 M points on desktops with 8 GB or more, less on smaller devices and phones', () => {
        expect(pointBudgetFor(8, false, true)).toBe(10_000_000);
        expect(pointBudgetFor(4, false, true)).toBe(4_000_000);
        expect(pointBudgetFor(0.5, false, true)).toBe(1_000_000);
        expect(pointBudgetFor(8, true, true)).toBe(3_000_000);
        expect(pointBudgetFor(2, true, true)).toBe(2_000_000);
    });

    it('keeps 10 M points on a desktop whose browser does not report its memory (desktop Firefox, Safari)', () => {
        // What deviceMemoryGb() gives there: its 4 GB default, which is not the memory of the desktop
        expect(pointBudgetFor(4, false, false)).toBe(10_000_000);
        expect(pointBudgetFor(undefined, false, false)).toBe(10_000_000);
        // A phone that does not say stays within the phone budget
        expect(pointBudgetFor(4, true, false)).toBe(3_000_000);
    });

    it('asks the browser whether it reported the memory when the caller does not say', () => {
        const nav = globalThis.navigator;
        const had = Object.getOwnPropertyDescriptor(nav, 'deviceMemory');
        try {
            // No navigator.deviceMemory (the test browser): a desktop keeps 10 M
            delete nav.deviceMemory;
            expect(pointBudgetFor(deviceMemoryGb(), false)).toBe(10_000_000);
            Object.defineProperty(nav, 'deviceMemory', { value: 4, configurable: true });
            expect(pointBudgetFor(deviceMemoryGb(), false)).toBe(4_000_000);
        } finally {
            if (had) Object.defineProperty(nav, 'deviceMemory', had);
            else delete nav.deviceMemory;
        }
    });
});
