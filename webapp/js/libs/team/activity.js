// @ts-check
/**
 * The activity records as sentences. `target` is the person or the thing; `oldValue` and `newValue` are texts, a level
 * as its number.
 */
import { permissionLevelName } from '@/libs/datasetPermissions';

/** @typedef {{ id: string|number, at: string, actor: string, action: string, target: string|null, organization: string|null,
 *   oldValue: string|null, newValue: string|null }} ActivityRecord */

/** @param {string|null|undefined} value */
const level = value => (value === null || value === undefined || value === '' ? '' : permissionLevelName(Number(value)) || value);

/** @param {string|null|undefined} value */
const asLevel = value => (level(value) ? ` as ${level(value)}` : '');

/** @param {ActivityRecord} r */
const fromTo = r => (level(r.oldValue) && level(r.newValue) ? ` from ${level(r.oldValue)} to ${level(r.newValue)}` : '');

/** @type {Record<string, (r: ActivityRecord) => string>} */
const SENTENCES = {
    'invitation.sent': r => `Invited ${r.target}${asLevel(r.newValue)}`,
    'invitation.changed': r => `Changed the invitation of ${r.target}${fromTo(r)}`,
    'invitation.resent': r => `Sent the invitation to ${r.target} again`,
    'invitation.cancelled': r => `Cancelled the invitation of ${r.target}`,
    'invitation.accepted': r => `Accepted the invitation of ${r.target}${asLevel(r.newValue)}`,
    'member.added': r => `Added ${r.target}${asLevel(r.newValue)}`,
    'member.changed': r => `Changed ${r.target}${fromTo(r)}`,
    'member.removed': r => `Removed ${r.target}`,
    'brand.changed': () => 'Changed the brand',
    'subdomain.set': r => `Set the custom subdomain to ${r.newValue ?? r.target}`,
    'subdomain.removed': r => `Removed the custom subdomain ${r.oldValue ?? r.target ?? ''}`.trim(),
    'site.stopped': r => `Stopped the site ${r.target ?? ''}`.trim(),
    'site.started': r => `Started the site ${r.target ?? ''}`.trim()
};

/** What happened, or the name of an action this Hub does not know yet. @param {ActivityRecord} record */
export function activityText(record) {
    return SENTENCES[record.action]?.(record) ?? [record.action, record.target].filter(Boolean).join(' ');
}
