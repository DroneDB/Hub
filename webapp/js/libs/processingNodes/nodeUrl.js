// @ts-check
/**
 * nodeUrl - the check of the address of a processing node before it is sent: the rules the Registry applies to the
 * URL of an organization node (http or https, a host, an optional port and path, no user name, password, query or
 * fragment, at most 400 characters). The Registry stays the control (it also applies the host list, the private
 * network rule and the probe, and refuses an http address on a server that does not take them); this only keeps a
 * form from sending what is refused for its shape.
 */
import { NODE_BAD_URL, NODE_URL_MAX_LENGTH } from './nodeSentences';

/** The part of the text between `scheme://` and the first `/`, `?` or `#`, or null without a scheme and `//`. @param {string} text */
const authorityOf = text => /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(text)?.[1] ?? null;

/**
 * What is wrong with the address, in the words of the Registry, or null when it is fine.
 * @param {string | null | undefined} value
 * @returns {string | null}
 */
export function nodeUrlProblem(value) {
    const text = (value ?? '').trim();
    if (!text || text.length > NODE_URL_MAX_LENGTH) return NODE_BAD_URL;
    const authority = authorityOf(text);
    // The query and the fragment are named by their marks, which `new URL` drops when they are empty
    if (authority === null || authority === '' || authority.includes('@') || /[?#]/.test(text)) return NODE_BAD_URL;
    let url;
    try {
        url = new URL(text);
    } catch {
        return NODE_BAD_URL;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return NODE_BAD_URL;
    if (!url.hostname || url.username || url.password || url.search || url.hash) return NODE_BAD_URL;
    return null;
}

/**
 * Whether the address is an http one (the token would travel unencrypted).
 * @param {string | null | undefined} value
 */
export const isInsecureUrl = value => /^http:\/\//i.test((value ?? '').trim());
