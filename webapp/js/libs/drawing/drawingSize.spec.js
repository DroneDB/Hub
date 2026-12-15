/**
 * The size rule of the drawing viewer: a file of more than 100 MiB is not downloaded; a length nobody told is no size.
 */
import { describe, it, expect } from 'vitest';
import { byteLengthOf, isDrawingTooLarge } from './drawingSize';

const MIB = 1024 * 1024;

describe('isDrawingTooLarge', () => {
    it.each([
        ['an empty file', 0, false],
        ['a small file', 3 * MIB, false],
        ['exactly 100 MiB', 100 * MIB, false],
        ['a byte above 100 MiB', 100 * MIB + 1, true],
        ['101 MiB', 101 * MIB, true],
        ['a file of several GiB', 5 * 1024 * MIB, true],
        ['an unknown length (null)', null, false],
        ['an unknown length (undefined)', undefined, false],
        ['a length that is not a number', NaN, false],
        ['an infinite length', Infinity, false]
    ])('%s: %s', (_, bytes, tooLarge) => {
        expect(isDrawingTooLarge(bytes)).toBe(tooLarge);
    });
});

describe('byteLengthOf', () => {
    it.each([
        ['105906176', 105906176],
        [' 42 ', 42],
        ['0', 0],
        [null, null],
        [undefined, null],
        ['', null],
        ['abc', null],
        ['-5', null],
        ['1.5', null],
        ['12 34', null]
    ])('reads %j as %j', (header, bytes) => {
        expect(byteLengthOf(header)).toBe(bytes);
    });
});
