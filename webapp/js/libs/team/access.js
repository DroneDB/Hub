// @ts-check
/**
 * Who has the People page. `account` is what the Registry says of the signed-in user (libs/ddb/accountService.js).
 */

/** @typedef {import('@/libs/ddb/accountService').default['value']} Account */

/**
 * The user menu has People for a user who owns organizations and has service, also when the plan has no team: the page
 * then says what a team is.
 * @param {boolean} invitations  the server invites people
 * @param {Account | undefined} account
 */
export function maySeePeople(invitations, account) {
    return !!(invitations && account?.service && account.ownsOrganizations);
}

/**
 * What the People page shows.
 * @param {boolean} invitations
 * @param {Account | undefined} account
 * @returns {'absent'|'noTeam'|'noOrganizations'|'ready'}
 */
export function peoplePageState(invitations, account) {
    if (!invitations || !account?.service) return 'absent';
    if (!account.team) return 'noTeam';
    return account.ownsOrganizations ? 'ready' : 'noOrganizations';
}
