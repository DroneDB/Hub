/**
 * The one state a processing node shows, and whether a task can start on it.
 */
import { describe, it, expect } from 'vitest';
import { NODE_STATE, configuredState, nodeStateOf } from './nodeState';
import { NODE_TOKEN_REJECTED, importDisclosure, needsTokenSentence, ORG_NODE_DISCLOSURE, PERSONAL_TOKEN_DISCLOSURE, UNENCRYPTED_WARNING } from './nodeSentences';

describe('nodeStateOf', () => {
    it('is verified for a node the Registry verified, and can be used', () => {
        expect(nodeStateOf({ verified: true, lastVerifyError: null })).toMatchObject({ kind: NODE_STATE.VERIFIED, label: 'Verified', submittable: true });
    });

    it('is not verified, with the reason the Registry stored, for a node that could not be reached, and can still be used', () => {
        const reason = 'The node could not be reached: timed out after 30 s.';
        expect(nodeStateOf({ verified: false, lastVerifyError: reason })).toMatchObject({ kind: NODE_STATE.UNVERIFIED, label: 'Not verified', reason, submittable: true });
    });

    it('is not verified, with a reason of its own, when the Registry stored none', () => {
        expect(nodeStateOf({ verified: false, lastVerifyError: null })).toMatchObject({ kind: NODE_STATE.UNVERIFIED, reason: 'The node has not been verified yet.', submittable: true });
    });

    it('is token rejected for the sentence of the Registry, and cannot be used', () => {
        expect(nodeStateOf({ verified: false, lastVerifyError: NODE_TOKEN_REJECTED })).toMatchObject({ kind: NODE_STATE.TOKEN_REJECTED, label: 'Token rejected', submittable: false });
    });

    it('needs the token of the user for a shared node without one, whatever else it says, and cannot be used', () => {
        const state = nodeStateOf({ needsToken: true, verified: true, title: 'Lightning' });
        expect(state).toMatchObject({ kind: NODE_STATE.NEEDS_TOKEN, label: 'Needs your token', reason: 'Add your token for Lightning to use this node.', submittable: false });
    });

    it('shows nothing for a node of the operator, which can be used', () => {
        expect(configuredState()).toMatchObject({ kind: NODE_STATE.CONFIGURED, label: '', reason: '', submittable: true });
    });
});

describe('the sentences the Hub words itself', () => {
    it('are the disclosures the screens show, word for word', () => {
        expect(ORG_NODE_DISCLOSURE).toBe('Everyone in this organization can run jobs with this token, using its credits and its concurrency limit.');
        expect(importDisclosure('Beta', 'Alpha')).toBe('Everyone in Beta can run jobs with this token, using the credits and the concurrency limit of its account, the same as in Alpha.');
        expect(UNENCRYPTED_WARNING).toBe('The token travels unencrypted.');
        expect(needsTokenSentence('X')).toBe('Add your token for X to use this node.');
        expect(NODE_TOKEN_REJECTED).toBe('The node rejected the token.');
    });

    it('say that the jobs of a user run with their own token and credits', () => {
        expect(PERSONAL_TOKEN_DISCLOSURE).toMatch(/your own token/);
        expect(PERSONAL_TOKEN_DISCLOSURE).toMatch(/your own credits/);
    });

    it('have no long dash', () => {
        for (const sentence of [ORG_NODE_DISCLOSURE, importDisclosure('A', 'B'), PERSONAL_TOKEN_DISCLOSURE, UNENCRYPTED_WARNING]) expect(sentence).not.toMatch(/[\u2013\u2014]/);
    });
});
