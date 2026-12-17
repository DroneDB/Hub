/**
 * The one rule for the frame of a 3D Tiles scene: an entry flagged local is flat; a tileset archive
 * is otherwise on the globe; a model, whose entry carries no flag, is on the globe only when the
 * root transform of its tileset places it on the Earth.
 */
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import ddb from 'ddb';
import { opensOnGlobe } from './globePlacement';

const libs = { THREE };
const T = ddb.entry.type;

// A root transform from a local east-north-up frame to Earth-centred coordinates (near 41 deg N)
const ECEF = [
    0.9895365974240738, 0.144282092992812, 0, 0,
    -0.09508711820781401, 0.6521404109026098, 0.7521112447096563, 0,
    0.10851618455013821, -0.7442416019743783, 0.6590361716789842, 0,
    693139.4980681655, -4753790.898311776, 4181366.8952291664, 1
];
const LOCAL = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2500, -800, 30, 1];

describe('opensOnGlobe', () => {
    it.each([
        ['a tileset archive with no flag', { type: T.TILES3D, properties: {} }, true],
        ['a tileset archive with no properties', { type: T.TILES3D }, true],
        ['a tileset archive flagged georeferenced', { type: T.TILES3D, properties: { georeferenced: true } }, true],
        ['a tileset archive flagged local', { type: T.TILES3D, properties: { georeferenced: false } }, false]
    ])('puts %s: on the globe is %s', async (_, entry, expected) => {
        // A tileset archive is decided by its flag alone: the transform is never read for it
        const read = vi.fn(async () => LOCAL);
        expect(await opensOnGlobe(libs, entry, read)).toBe(expected);
        expect(read).not.toHaveBeenCalled();
    });

    it('puts a model whose tileset is placed on the Earth on the globe, though its entry has no flag', async () => {
        expect(await opensOnGlobe(libs, { type: T.MODEL, properties: {} }, async () => ECEF)).toBe(true);
    });

    it.each([
        ['a local frame', LOCAL],
        ['no transform', undefined],
        ['an unreadable tileset', null]
    ])('keeps a model whose tileset is in %s flat', async (_, transform) => {
        expect(await opensOnGlobe(libs, { type: T.MODEL, properties: {} }, async () => transform)).toBe(false);
    });

    it('keeps a model flagged local flat, without reading its tileset, whatever its transform', async () => {
        const read = vi.fn(async () => ECEF);
        expect(await opensOnGlobe(libs, { type: T.MODEL, properties: { georeferenced: false } }, read)).toBe(false);
        expect(read).not.toHaveBeenCalled();
    });

    it('keeps a model flat when no way to read its tileset is given', async () => {
        expect(await opensOnGlobe(libs, { type: T.MODEL, properties: {} })).toBe(false);
    });
});
