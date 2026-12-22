/**
 * The default organization of a user, by the rule of the Registry. The address cases are those of
 * Registry.Web.UnitTest/DefaultOrganizationSlugTests.cs: the two must agree.
 */
import { describe, it, expect } from 'vitest';
import { ownDefaultOrganization } from './defaultOrganization';

/** An organization of `userName`, unless `more` says otherwise; `day` is when it was made. */
const org = (slug, day = 1, more = {}) =>
    ({ slug, name: slug, owner: 'ops', creationDate: `2026-01-0${day}T10:00:00Z`, ...more });

/** One of the user "ops.", whose name ends with a character the address drops. */
const dotted = (slug, day) => org(slug, day, { owner: 'ops.' });

describe('ownDefaultOrganization', () => {
    it.each([
        ['ops', 'ops.', true],
        ['ops-', 'ops.', true],
        ['ops_', 'ops.', false],
        ['ops-2', 'ops.', true],
        ['ops--1', 'ops.', true],
        ['alice-1', 'alice', true],
        ['opsx', 'ops.', false],
        ['ops-x', 'ops.', false],
        ['ops-', 'ops', false],
        ['pilotage', 'pilot.', false],
        ['john-doe', 'john.doe', true]
    ])('takes "%s" as an address made from the user name "%s": %s', (slug, userName, matches) => {
        const own = org(slug, 1, { name: 'Another name', owner: userName });
        expect(ownDefaultOrganization([own], userName)).toBe(matches ? own : null);
    });

    it.each([
        ['the exact address before an older one with a number', 'ops', [org('ops-2', 1), org('ops', 2)], 'ops'],
        ['the exact address before an older one with a trailing dash', 'ops.', [dotted('ops-', 1), dotted('ops', 2)], 'ops'],
        ['the trailing dash before an older one with a number', 'ops.', [dotted('ops-2', 1), dotted('ops-', 2)], 'ops-'],
        ['the oldest of two that match alike', 'ops', [org('ops-1', 3), org('ops-2', 2)], 'ops-2'],
        ['an address before an older organization with the name', 'ops', [org('projects', 1, { name: 'ops' }), org('ops-1', 2)], 'ops-1'],
        ['the oldest with the display name, ignoring case', 'johngmailcom', [
            org('second', 3, { name: 'johngmailcom', owner: 'johngmailcom' }),
            org('john-gmail-com', 2, { name: 'JohnGmailCom', owner: 'johngmailcom' }),
            org('other', 1, { owner: 'johngmailcom' })
        ], 'john-gmail-com'],
        ['not one of another owner that the user is a member of', 'ops', [org('ops', 1, { owner: 'bob' }), org('mine', 2, { name: 'Ops' })], 'mine'],
        ['none when only another owner has the address and the name', 'ops', [org('ops', 1, { owner: 'bob' })], null],
        ['none among organizations with other addresses and names', 'ops', [org('projects')], null],
        ['none without organizations', 'ops', [], null]
    ])('picks %s', (_, userName, organizations, slug) => {
        expect(ownDefaultOrganization(organizations, userName)?.slug ?? null).toBe(slug);
    });
});
