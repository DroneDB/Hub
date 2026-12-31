// @ts-check
/**
 * The people of an owner account as the People page shows them: each person once, with the memberships and the
 * invitations of their address.
 */
import { ADMIN_LEVEL, DEFAULT_PERMISSION_LEVEL, READ_ONLY_LEVEL } from '@/libs/datasetPermissions';
import { compareText } from '@/libs/compareText';

/**
 * @typedef {{ id: string, email: string, organization: { slug: string, name: string }, permissions: number, invitedBy: string,
 *   createdAt: string, sentAt: string|null, expiresAt: string, state: 'open'|'ended', sendCount: number,
 *   canSendAgainAt: string|null }} Invitation
 * @typedef {{ userName: string, email: string|null, isOwner: boolean, isEditor: boolean,
 *   organizations: { slug: string, name: string, permissions: number }[] }} Member
 * @typedef {{ key: string, userName: string|null, email: string|null, isOwner: boolean,
 *   isEditor?: boolean, organizations: Member['organizations'], invitations: Invitation[] }} Person
 */

/** E-mail addresses are one person whatever their case. @param {string|null|undefined} email */
export const addressKey = email => (email ?? '').trim().toLowerCase();

/**
 * One person for each member, and one for each invited address that belongs to no member.
 * @param {{ people?: Member[], invitations?: Invitation[] } | null | undefined} data  GET /team/people
 * @returns {Person[]}  the owner first, then by name or address
 */
export function buildPeople(data) {
    /** @type {Person[]} */
    const persons = (data?.people ?? []).map(member => ({
        key: `user:${member.userName}`,
        userName: member.userName,
        email: member.email,
        isOwner: !!member.isOwner,
        isEditor: member.isEditor,
        organizations: member.organizations ?? [],
        invitations: []
    }));
    const byAddress = new Map(persons.filter(p => p.email).map(p => [addressKey(p.email), p]));
    for (const invitation of data?.invitations ?? []) {
        const key = addressKey(invitation.email);
        let person = byAddress.get(key);
        if (!person) {
            person = { key: `address:${key}`, userName: null, email: invitation.email, isOwner: false, organizations: [], invitations: [] };
            byAddress.set(key, person);
            persons.push(person);
        }
        person.invitations.push(invitation);
    }
    const name = (/** @type {Person} */ p) => p.userName ?? p.email ?? '';
    return persons.sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || compareText(name(a), name(b)));
}

/**
 * The highest level of a person, from the memberships and the open invitations (an ended one counts no more); null when
 * there is none. The owner is always an editor, and so is a person the Registry calls one: the list at hand may hold
 * one organization only, and the person an editor in another.
 * @param {{ isOwner?: boolean, isEditor?: boolean, organizations?: { permissions: number }[], invitations?: { permissions: number, state: string }[] }} person
 * @returns {number|null}
 */
export function highestLevel(person) {
    if (person.isOwner) return ADMIN_LEVEL;
    const levels = [
        ...(person.organizations ?? []).map(m => m.permissions),
        ...(person.invitations ?? []).filter(i => i.state === 'open').map(i => i.permissions)
    ];
    const highest = levels.length ? Math.max(...levels) : null;
    if (person.isEditor && !(highest !== null && highest > READ_ONLY_LEVEL)) return DEFAULT_PERMISSION_LEVEL;
    return highest;
}

/**
 * The highest level of the person of an address, or null for an address that is nobody's yet.
 * @param {Person[]} persons @param {string} email
 */
export function levelOfAddress(persons, email) {
    const key = addressKey(email);
    const person = persons.find(p => addressKey(p.email) === key);
    return person ? highestLevel(person) : null;
}
