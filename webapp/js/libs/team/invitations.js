// @ts-check
/**
 * The texts and rules of invitations that the People page, the Members window and the invite form share.
 */
import { isEmail } from '@/libs/nameRules';
import { countOf } from '@/libs/format';
import { parseTimestamp } from '@/libs/utils';
import { waitText } from '@/libs/http/retryAfter';
import { addressKey } from './people';

/** The most addresses one request may name. */
export const MAX_ADDRESSES = 20;

/** The addresses of a text, separated by commas, semicolons or spaces, each once. @param {unknown} text */
export function splitAddresses(text) {
    const all = String(text ?? '').split(/[\s,;]+/).filter(Boolean);
    return [...new Map(all.map(address => [addressKey(address), address])).values()];
}

/** The addresses that are not complete. @param {string[]} addresses */
export const wrongAddresses = addresses => addresses.filter(address => !isEmail(address));

/**
 * What is wrong with the addresses of the invite form, or null.
 * @param {string[]} addresses  splitAddresses
 */
export function addressesProblem(addresses) {
    if (addresses.length === 0) return 'Enter at least one e-mail address.';
    const wrong = wrongAddresses(addresses);
    if (wrong.length === 1) return `${wrong[0]} is not a complete e-mail address.`;
    if (wrong.length > 1) return `${wrong.join(', ')} are not complete e-mail addresses.`;
    return addresses.length > MAX_ADDRESSES ? `Enter ${MAX_ADDRESSES} addresses at most.` : null;
}

const DAY_MS = 24 * 3600 * 1000;

/**
 * The state of an invitation as its tag shows it.
 * @param {{ state: string, sentAt: string|null, expiresAt: string }} invitation
 * @param {number} now  milliseconds
 * @returns {{ text: string, severity: 'info'|'danger'|'secondary', icon?: string }}
 */
export function invitationStatus(invitation, now) {
    if (invitation.state === 'ended') return { text: 'Ended', severity: 'secondary' };
    if (!invitation.sentAt) return { text: 'Not sent', severity: 'danger', icon: 'fa-solid fa-circle-exclamation' };
    const days = Math.max(1, Math.ceil(((parseTimestamp(invitation.expiresAt) ?? now) - now) / DAY_MS));
    return { text: `Ends in ${countOf(days, 'day')}`, severity: 'info', icon: 'fa-solid fa-clock' };
}

/**
 * Why Send again cannot be used now, or ''. `canSendAgainAt` is null once an invitation may not be sent again; one whose
 * e-mail was not sent can be sent at once.
 * @param {{ sentAt: string|null, canSendAgainAt: string|null }} invitation
 * @param {number} now  milliseconds
 */
export function sendAgainBlock(invitation, now) {
    if (invitation.canSendAgainAt === null) {
        return 'This invitation cannot be sent again. Cancel it and invite the address again. One address gets at most 6 e-mails in 24 hours.';
    }
    if (!invitation.sentAt) return '';
    const from = parseTimestamp(invitation.canSendAgainAt) ?? 0;
    return from > now ? `You can send it again in ${waitText((from - now) / 1000)}.` : '';
}

/** What an invitation request did for one organization. */
export const RESULT_TEXT = Object.freeze({
    invited: 'Invited',
    replaced: 'Invited, replaces the earlier one',
    alreadyMember: 'Already a member, not changed'
});

/**
 * The results of an invitation request by address: one e-mail, and one link, for all the organizations of an address.
 * @param {{ email: string, organization: string, result: string, sent: boolean, acceptUrl?: string }[]} results
 * @returns {{ email: string, invited: boolean, sent: boolean, acceptUrl: string|null, lines: { organization: string, result: string }[] }[]}
 */
export function resultsByAddress(results) {
    const groups = new Map();
    for (const { email, organization, result, sent, acceptUrl } of results ?? []) {
        let group = groups.get(email);
        if (!group) {
            group = { email, invited: false, sent: true, acceptUrl: null, lines: [] };
            groups.set(email, group);
        }
        group.lines.push({ organization, result });
        if (result !== 'alreadyMember') {
            group.invited = true;
            group.sent = group.sent && sent;
            group.acceptUrl = acceptUrl ?? group.acceptUrl;
        }
    }
    return [...groups.values()];
}
