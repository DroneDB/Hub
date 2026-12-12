/**
 * What the processing node screens show after a test or a save: the sentence of a verified node, the reason the
 * Registry stored for one it could not verify, the sentence of a refusal, with the wait of a 429, and where a
 * refusal goes in a form.
 */
import { describe, it, expect } from 'vitest';
import { ApiError } from '@/libs/ddb/apiError';
import { placeRefusal, refusalText, verificationResult } from './nodeAnswers';
import { NODE_NOT_VERIFIED, ORG_NODE_ACCEPTED, PERSONAL_TOKEN_ACCEPTED } from './nodeSentences';

describe('verificationResult', () => {
    it('says the sentence it is given for a verified node', () => {
        expect(verificationResult({ verified: true, lastVerifyError: null }, ORG_NODE_ACCEPTED)).toEqual({ severity: 'success', text: 'The node answered and accepted the token.' });
        expect(verificationResult({ verified: true }, PERSONAL_TOKEN_ACCEPTED)).toEqual({ severity: 'success', text: 'The node accepted your token.' });
    });

    it('says the reason the Registry stored for a node it could not verify, as a warning', () => {
        expect(verificationResult({ verified: false, lastVerifyError: 'The node rejected the token.' }, ORG_NODE_ACCEPTED))
            .toEqual({ severity: 'warn', text: 'The node rejected the token.' });
    });

    it('says a reason of its own when the Registry stored none', () => {
        expect(verificationResult({ verified: false, lastVerifyError: null }, ORG_NODE_ACCEPTED)).toEqual({ severity: 'warn', text: NODE_NOT_VERIFIED });
    });
});

describe('refusalText', () => {
    it('says how long to wait after a 429, from its Retry-After', () => {
        expect(refusalText(new ApiError('Too Many Requests', 429, { retryAfter: 5 }), 'x')).toBe('Too many attempts. Try again in 5 seconds.');
        expect(refusalText(new ApiError('Too Many Requests', 429, { retryAfter: 90 }), 'x')).toBe('Too many attempts. Try again in 2 minutes.');
    });

    it('says ten seconds for a 429 without Retry-After', () => {
        expect(refusalText({ status: 429 }, 'x')).toBe('Too many attempts. Try again in 10 seconds.');
    });

    it('says what the Registry said for any other refusal, and the fallback for an error that says nothing', () => {
        expect(refusalText(new ApiError('Use an https URL: the token would travel unencrypted.', 400), 'x')).toBe('Use an https URL: the token would travel unencrypted.');
        expect(refusalText(new Error(''), 'The node was not tested')).toBe('The node was not tested');
        expect(refusalText(undefined, 'The node was not tested')).toBe('The node was not tested');
    });
});

describe('placeRefusal', () => {
    it('puts each message under the field the form shows for it, by the member the Registry names, in any letter case', () => {
        const error = new ApiError('A node with this title already exists.', 400, { errors: { Title: ['A node with this title already exists.'], url: ['This host is not allowed on this Hub.'] } });
        expect(placeRefusal(error, ['title', 'url', 'token'], 'x'))
            .toEqual({ fields: { title: 'A node with this title already exists.', url: 'This host is not allowed on this Hub.' }, form: '' });
    });

    it('says in the form what names a field the form does not show, and leaves nothing out', () => {
        const error = new ApiError('A node with this title already exists.', 400, { errors: { title: ['A node with this title already exists.'], provider: ['Unknown provider.'], url: ['This host is not allowed on this Hub.'] } });
        expect(placeRefusal(error, ['title'], 'x'))
            .toEqual({ fields: { title: 'A node with this title already exists.' }, form: 'Unknown provider. This host is not allowed on this Hub.' });
    });

    it('words a refusal that names no field as refusalText does, a 429 included', () => {
        expect(placeRefusal(new ApiError('The node changed since you read it.', 409), ['title'], 'x')).toEqual({ fields: {}, form: 'The node changed since you read it.' });
        expect(placeRefusal(new ApiError('Too Many Requests', 429, { retryAfter: 5 }), ['title'], 'x')).toEqual({ fields: {}, form: 'Too many attempts. Try again in 5 seconds.' });
        expect(placeRefusal(new ApiError('Bad', 400, { errors: { title: [''] } }), ['title'], 'x')).toEqual({ fields: {}, form: 'Bad' });
        expect(placeRefusal(undefined, ['title'], 'The node was not saved')).toEqual({ fields: {}, form: 'The node was not saved' });
    });
});
