import { describe, it, expect } from 'vitest';
import { afterInvite, fullPlacesText, levelOptions, needsFullPlace, placesNotice, planFull, usageText } from './limits';

const limits = (editors, maxEditors, viewers, maxViewers) => ({ editors, maxEditors, viewers, maxViewers });
const NO_EDITOR = limits(5, 5, 1, 50);
const NO_VIEWER = limits(1, 5, 50, 50);
const FULL = limits(5, 5, 50, 50);
const UNLIMITED = limits(9, null, 90, null);

describe('needsFullPlace', () => {
    it.each([
        // limits, the level to give, the highest level of the person now (null: new), whether a place is missing
        [NO_EDITOR, 1, null, true],
        [NO_EDITOR, 3, 0, true],
        [NO_EDITOR, 1, 2, false],
        [NO_EDITOR, 0, null, false],
        [NO_VIEWER, 0, null, true],
        [NO_VIEWER, 0, 1, false],
        [NO_VIEWER, 0, 0, false],
        [NO_VIEWER, 1, 0, false],
        // A lower level always works, also when the plan has no place of either kind
        [FULL, 0, 3, false],
        [FULL, 1, 3, false],
        [UNLIMITED, 3, null, false]
    ])('%o level %i for %s: %s', (plan, level, current, expected) => {
        expect(needsFullPlace(level, current, plan)).toBe(expected);
    });
});

describe('levelOptions', () => {
    const disabled = options => options.filter(o => o.disabled).map(o => o.value);

    it('disables the levels that have no free place for any of the persons', () => {
        expect(disabled(levelOptions(NO_EDITOR))).toEqual([1, 2, 3]);
        expect(disabled(levelOptions(NO_EDITOR, [2]))).toEqual([]);
        // One of two persons is not an editor yet
        expect(disabled(levelOptions(NO_EDITOR, [2, null]))).toEqual([1, 2, 3]);
        expect(disabled(levelOptions(NO_VIEWER))).toEqual([0]);
        expect(disabled(levelOptions(null))).toEqual([]);
    });

    it('says which places are missing, and a plan is full when both are', () => {
        expect(fullPlacesText(NO_EDITOR)).toContain('editor');
        expect(fullPlacesText(NO_VIEWER)).toContain('viewer');
        expect(fullPlacesText(UNLIMITED)).toBe('');
        expect(planFull(FULL)).toBe(true);
        expect(planFull(NO_EDITOR)).toBe(false);
    });
});

describe('placesNotice', () => {
    it.each([
        [limits(5, 5, 3, 50), 'All 5 editor places are used. You can still invite 47 viewers. To add an editor, remove one, lower a level or'],
        [limits(1, 5, 50, 50), 'All 50 viewer places are used. You can still invite 4 editors. To add a viewer, remove one or'],
        [FULL, 'The plan has no free place. Remove a person or'],
        [limits(1, 5, 0, 0), 'The plan has no viewer places. You can still invite 4 editors. To add a viewer, remove one or'],
        [limits(1, 1, 1, 20), 'The plan has one editor, the owner. You can still invite 19 viewers. To add an editor,'],
        [limits(1, 5, 1, 1), 'The only viewer place is used. You can still invite 4 editors. To add a viewer, remove one or'],
        [UNLIMITED, '']
    ])('%o', (plan, text) => {
        expect(placesNotice(plan, true)).toBe(text);
    });

    it('ends the sentence without a plans page', () => {
        expect(placesNotice(NO_EDITOR, false)).toMatch(/lower a level\.$/);
        expect(placesNotice(limits(1, 1, 1, 20), false)).toMatch(/invite 19 viewers\.$/);
    });
});

describe('afterInvite', () => {
    it('adds a place for a new person, and moves a viewer who becomes an editor', () => {
        const plan = limits(2, 5, 3, 50);
        expect(afterInvite(plan, [null, null], 0)).toMatchObject({ editors: 2, viewers: 5 });
        expect(afterInvite(plan, [null, 0, 2], 1)).toMatchObject({ editors: 4, viewers: 2 });
    });
});

describe('usageText', () => {
    it.each([
        [limits(3, 5, 12, 50), '3 of 5 editors, 12 of 50 viewers'],
        [limits(1, 1, 0, 0), '1 of 1 editor, 0 of 0 viewers'],
        [limits(1, null, 2, null), '1 editor, 2 viewers']
    ])('%o reads "%s"', (plan, text) => {
        expect(usageText(plan)).toBe(text);
    });
});
