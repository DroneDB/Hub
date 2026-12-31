// @ts-check
/**
 * The limits of people of a plan, as the Registry gives them: `{ maxEditors, maxViewers, editors, viewers }`, a maximum
 * null when there is none. A person with a level above Read Only anywhere is an editor, else a viewer. The Registry
 * refuses only what raises a count above its maximum; the Hub disables the same, and never a level that needs no new
 * place (a lower level of a person always works).
 */
import { PERMISSION_LEVEL_OPTIONS, READ_ONLY_LEVEL } from '@/libs/datasetPermissions';
import { countOf } from '@/libs/format';

/** @typedef {{ maxEditors: number|null, maxViewers: number|null, editors: number, viewers: number }} Limits */

/** @param {Limits|null|undefined} limits */
export const editorsFull = limits => limits?.maxEditors != null && limits.editors >= limits.maxEditors;

/** @param {Limits|null|undefined} limits */
export const viewersFull = limits => limits?.maxViewers != null && limits.viewers >= limits.maxViewers;

/** No place for anybody new: no invitation can be made. @param {Limits|null|undefined} limits */
export const planFull = limits => editorsFull(limits) && viewersFull(limits);

/**
 * Whether giving `level` to a person needs a place that the plan does not have.
 * @param {number} level
 * @param {number|null} current  the highest level the person has now, null for somebody who is not a person of the account
 * @param {Limits|null|undefined} limits
 */
export function needsFullPlace(level, current, limits) {
    if (level > READ_ONLY_LEVEL) return !(current !== null && current > READ_ONLY_LEVEL) && editorsFull(limits);
    // An editor or a viewer who gets Read Only somewhere takes no new place
    return current === null && viewersFull(limits);
}

/**
 * The options of a level select, those without a free place disabled.
 * @param {Limits|null|undefined} limits
 * @param {(number|null)[]} [currents]  the highest level of each person who would get the level (null: a new one)
 * @returns {{ value: number, label: string, disabled: boolean }[]}
 */
export function levelOptions(limits, currents = [null]) {
    return PERMISSION_LEVEL_OPTIONS.map(option => ({
        ...option,
        disabled: currents.some(current => needsFullPlace(option.value, current, limits))
    }));
}

/**
 * Why levels, or invitations, are disabled; '' when the plan has a free place of each kind.
 * @param {Limits|null|undefined} limits
 */
export function fullPlacesText(limits) {
    if (planFull(limits)) return 'The plan has no free place.';
    if (editorsFull(limits)) return 'The plan has no free place for an editor.';
    return viewersFull(limits) ? 'The plan has no free place for a viewer.' : '';
}

/**
 * What the invite form and the lists of levels say when a kind of place is missing, or '' when none is: the text, and
 * what can be done. `plans`: the sentence ends with the link to the plans page, which the caller adds.
 * @param {Limits|null|undefined} limits
 * @param {boolean} plans  there is a plans page to link to
 * @returns {string}
 */
export function placesNotice(limits, plans) {
    if (!limits) return '';
    const or = plans ? ' or' : '.';
    if (planFull(limits)) return `The plan has no free place. Remove a person${or}`;
    const missing = editorsFull(limits) ? 'editor' : viewersFull(limits) ? 'viewer' : '';
    if (!missing) return '';
    const [max, other, otherMax, otherCount] = missing === 'editor'
        ? [limits.maxEditors, 'viewer', limits.maxViewers, limits.viewers]
        : [limits.maxViewers, 'editor', limits.maxEditors, limits.editors];
    const left = otherMax == null ? `${other}s` : countOf(otherMax - otherCount, other);
    // The owner is always an editor: with one editor there is nobody to remove, only another plan helps
    if (missing === 'editor' && max === 1) {
        return `The plan has one editor, the owner. You can still invite ${left}.${plans ? ' To add an editor,' : ''}`;
    }
    const used = max === 0 ? `The plan has no ${missing} places.`
        : max === 1 ? `The only ${missing} place is used.` : `All ${max} ${missing} places are used.`;
    const remedy = missing === 'editor' ? `To add an editor, remove one, lower a level${or}` : `To add a viewer, remove one${or}`;
    return `${used} You can still invite ${left}. ${remedy}`;
}

/**
 * The counts once an invitation of one level went out: a new person takes a place, a viewer who becomes an editor moves
 * from one count to the other.
 * @param {Limits} limits
 * @param {(number|null)[]} currents  the highest level of each invited person now (null: a new one)
 * @param {number} level
 * @returns {Limits}
 */
export function afterInvite(limits, currents, level) {
    const editor = level > READ_ONLY_LEVEL;
    let { editors, viewers } = limits;
    for (const current of currents) {
        if (current === null) {
            if (editor) editors++;
            else viewers++;
        } else if (editor && !(current > READ_ONLY_LEVEL)) {
            editors++;
            viewers--;
        }
    }
    return { ...limits, editors, viewers };
}

/** @param {number} count @param {number|null} max @param {string} word */
function countText(count, max, word) {
    const plural = (max ?? count) === 1 ? word : `${word}s`;
    return max === null || max === undefined ? `${count} ${plural}` : `${count} of ${max} ${plural}`;
}

/** The use of the plan: "3 of 5 editors, 12 of 50 viewers". @param {Limits|null|undefined} limits */
export function usageText(limits) {
    if (!limits) return '';
    return `${countText(limits.editors, limits.maxEditors, 'editor')}, ${countText(limits.viewers, limits.maxViewers, 'viewer')}`;
}
