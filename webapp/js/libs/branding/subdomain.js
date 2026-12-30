// @ts-check
/**
 * The name of a custom subdomain, one label of a host name: the rule of the server, checked before the request so that
 * the field says what is wrong.
 */

/** @param {string} name  as it would be sent: lower case, no spaces around @returns {string|null}  what is wrong with it */
export function subdomainProblem(name) {
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(name)) {
        return 'Use 3 to 63 letters (a to z), digits and hyphens, with a letter or a digit at both ends.';
    }
    // Names such as xn--... stand for other alphabets
    return name.slice(2, 4) === '--' ? 'The third and fourth characters cannot both be hyphens.' : null;
}
