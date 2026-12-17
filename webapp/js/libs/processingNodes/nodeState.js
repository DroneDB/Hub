// @ts-check
/**
 * nodeState - the one state a processing node shows: verified, not verified (with the reason the Registry stored),
 * needs the token of the user, or token rejected. The Registry stores a verification as a pair (verified, the sentence
 * of the last failure): the sentence "The node rejected the token." is the state "token rejected", any other sentence
 * is a node that could not be reached or verified, which can still be used. A node needs the token of the user when it
 * is one of the operator's that every user pays with their own token and the user has stored none.
 *
 * A node can be submitted to unless it needs a token or its token was rejected: the Registry refuses those anyway.
 */
import { NODE_TOKEN_REJECTED, needsTokenSentence } from './nodeSentences';

export const NODE_STATE = Object.freeze({
    /** A node of the operator's configuration: nothing is known about its state, and nothing is shown */
    CONFIGURED: 'configured',
    VERIFIED: 'verified',
    UNVERIFIED: 'unverified',
    NEEDS_TOKEN: 'needsToken',
    TOKEN_REJECTED: 'tokenRejected'
});

/**
 * @typedef {object} NodeState
 * @property {string} kind  one of NODE_STATE
 * @property {string} label  the short name of the state ('' for a configured node)
 * @property {string} reason  the sentence that says why ('' when there is none)
 * @property {'success'|'warn'|'danger'|'secondary'|null} severity  the tag the state is shown with
 * @property {string} icon  the icon of the tag
 * @property {boolean} submittable  a task can be started on the node
 */

/**
 * The state of a node from what the Registry lists of it.
 * @param {{ verified?: boolean, lastVerifyError?: string | null, needsToken?: boolean, title?: string }} node
 * @returns {NodeState}
 */
export function nodeStateOf({ verified = false, lastVerifyError = null, needsToken = false, title = '' }) {
    if (needsToken) {
        return { kind: NODE_STATE.NEEDS_TOKEN, label: 'Needs your token', reason: needsTokenSentence(title), severity: 'warn', icon: 'fa-solid fa-key', submittable: false };
    }
    if (verified) {
        return { kind: NODE_STATE.VERIFIED, label: 'Verified', reason: '', severity: 'success', icon: 'fa-solid fa-circle-check', submittable: true };
    }
    if (lastVerifyError === NODE_TOKEN_REJECTED) {
        return { kind: NODE_STATE.TOKEN_REJECTED, label: 'Token rejected', reason: NODE_TOKEN_REJECTED, severity: 'danger', icon: 'fa-solid fa-ban', submittable: false };
    }
    return {
        kind: NODE_STATE.UNVERIFIED, label: 'Not verified', reason: lastVerifyError || 'The node has not been verified yet.',
        severity: 'warn', icon: 'fa-solid fa-triangle-exclamation', submittable: true
    };
}

/** The state of a node of the operator's configuration. @returns {NodeState} */
export const configuredState = () => ({ kind: NODE_STATE.CONFIGURED, label: '', reason: '', severity: null, icon: '', submittable: true });
