// @ts-check
/**
 * nodeSentences - the sentences of the processing node screens that the Hub words itself: the answers the Registry
 * gives a node (it sends them verbatim, and the Hub compares the one that decides a state), and the disclosures that
 * say who pays and who can use a token. One module, so the picker, the organization settings and the dialogs say the
 * same thing in the same words.
 */

/** What the Registry stores for a node whose token the node refused (the state "token rejected"). */
export const NODE_TOKEN_REJECTED = 'The node rejected the token.';

/** The URL is not an address the Registry takes for a node (and the client checks before it asks). */
export const NODE_BAD_URL = 'Enter a URL with a host and no user name, password, query, or fragment.';

/** Shown on an http node: the token is a query parameter, readable on the way without TLS. */
export const UNENCRYPTED_WARNING = 'The token travels unencrypted.';

/** The longest URL the Registry stores. */
export const NODE_URL_MAX_LENGTH = 400;

/** Said by the form of an organization node: who can use the token. */
export const ORG_NODE_DISCLOSURE = 'Everyone in this organization can run jobs with this token, using its credits and its concurrency limit.';

/** Said by the dialog of a personal token. */
export const PERSONAL_TOKEN_DISCLOSURE = 'Jobs you start on this node run with your own token and use your own credits.';

/**
 * Said by the import dialog: the copy keeps the token of the source, so the people of the target use its account.
 * @param {string} target  the organization that receives the node
 * @param {string} source  the organization it is copied from
 */
export const importDisclosure = (target, source) =>
    `Everyone in ${target} can run jobs with this token, using the credits and the concurrency limit of its account, the same as in ${source}.`;

/** What a node that needs the token of the user says. @param {string} title */
export const needsTokenSentence = title => `Add your token for ${title} to use this node.`;

/** What a test of an organization node says when the node answered as a node and took its token. */
export const ORG_NODE_ACCEPTED = 'The node answered and accepted the token.';

/** What a save or a test of a personal token says when the node took it. */
export const PERSONAL_TOKEN_ACCEPTED = 'The node accepted your token.';

/** What a test or a save says when the Registry stored no reason for a node it could not verify. */
export const NODE_NOT_VERIFIED = 'The node could not be verified.';

/**
 * Said when the Registry refused a request that asks a node (a test, a save) because the user asked too often.
 * @param {string} wait  the wait as a person reads it ("10 seconds")
 */
export const tooManyAttempts = wait => `Too many attempts. Try again in ${wait}.`;
