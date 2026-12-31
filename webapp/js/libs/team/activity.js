// @ts-check
/**
 * The activity records as their columns say them: what happened, to whom, and the details. `target` is the person or the
 * thing; `oldValue` and `newValue` are texts, a level as its number.
 */
import { permissionLevelName } from '@/libs/datasetPermissions';

/** @typedef {{ id: string|number, at: string, actor: string, action: string, target: string|null, organization: string|null,
 *   oldValue: string|null, newValue: string|null }} ActivityRecord */

/** @param {string|null|undefined} value */
const level = value => (value === null || value === undefined || value === '' ? '' : permissionLevelName(Number(value)) || value);

/** Two values as a change, or the one there is. @param {string} from @param {string} to */
const change = (from, to) => (from && to ? `${from} to ${to}` : to || from);

/** @param {ActivityRecord} r */
const levelChange = r => change(level(r.oldValue), level(r.newValue));

/** @typedef {{ text: string, subject: string, details: string }} ActivityParts */

/**
 * @param {string} text  what happened
 * @param {string|null} [subject]  to whom
 * @param {string|null} [details]
 * @returns {ActivityParts}
 */
const parts = (text, subject, details) => ({ text, subject: subject ?? '', details: details ?? '' });

/** @type {Record<string, (r: ActivityRecord) => ActivityParts>} */
const ACTIONS = {
    'invitation.sent': r => parts('Invited', r.target, level(r.newValue)),
    'invitation.changed': r => parts('Changed the invitation of', r.target, levelChange(r)),
    'invitation.resent': r => parts('Sent the invitation again to', r.target, level(r.newValue)),
    'invitation.cancelled': r => parts('Cancelled the invitation of', r.target, level(r.oldValue ?? r.newValue)),
    'invitation.accepted': r => parts('Accepted the invitation', '', level(r.newValue)),
    'member.added': r => parts('Added', r.target, level(r.newValue)),
    'member.changed': r => parts('Changed the level of', r.target, levelChange(r)),
    'member.removed': r => parts('Removed', r.target, level(r.oldValue)),
    'brand.changed': r => parts('Changed the brand', '', change(r.oldValue ?? '', r.newValue ?? '')),
    'subdomain.set': r => parts('Set the custom subdomain', '', r.newValue ?? r.target),
    'subdomain.removed': r => parts('Removed the custom subdomain', '', r.oldValue ?? r.target),
    'site.stopped': r => parts('Stopped the site', '', r.target),
    'site.started': r => parts('Started the site', '', r.target)
};

/** An action this Hub does not know yet is shown by its name. @param {ActivityRecord} record */
export function activityParts(record) {
    return ACTIONS[record.action]?.(record) ?? parts(record.action, record.target);
}
