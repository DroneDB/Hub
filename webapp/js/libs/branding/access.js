// @ts-check
/**
 * Who has the Branding page. `account` is what the Registry says of the signed-in user (libs/ddb/accountService.js).
 */

/** @typedef {import('@/libs/ddb/accountService').default['value']} Account */

/**
 * The user menu has Branding for a user who owns organizations and has service, also when the plan has no branding: the
 * page then says what branding is. Members do not have it.
 * @param {boolean} brands  the server takes brands
 * @param {Account | undefined} account
 */
export function maySeeBranding(brands, account) {
    return !!(brands && account?.service && account.ownsOrganizations);
}

/**
 * What the Branding page shows.
 * @param {boolean} brands
 * @param {Account | undefined} account
 * @returns {'absent'|'noBranding'|'ready'}
 */
export function brandingPageState(brands, account) {
    if (!account || !maySeeBranding(brands, account)) return 'absent';
    return account.branding ? 'ready' : 'noBranding';
}
