import { describe, it, expect } from 'vitest';
import { ApiError, isBadRequest, isUnauthorized, isForbidden, isNotFound, isSessionEnded, endsSession, sessionEndedError, SESSION_ENDED_TEXT } from './apiError';

describe('the status tests of an ApiError', () => {
    const cases = [
        ['isBadRequest', isBadRequest, 400],
        ['isUnauthorized', isUnauthorized, 401],
        ['isForbidden', isForbidden, 403],
        ['isNotFound', isNotFound, 404]
    ];

    it.each(cases)('%s is true for its own status only', (_name, test, status) => {
        expect(test(new ApiError('x', status))).toBe(true);
        for (const other of [0, 400, 401, 403, 404, 500].filter(s => s !== status)) {
            expect(test(new ApiError('x', other))).toBe(false);
        }
    });

    it('isNotFound does not take a network failure (status 0) for a missing thing', () => {
        expect(isNotFound(new ApiError('network', 0))).toBe(false);
    });

    it('isNotFound reads the status of any error-like object and is false for anything else', () => {
        expect(isNotFound({ status: 404 })).toBe(true);
        expect(isNotFound(new Error('404'))).toBe(false);
        expect(isNotFound(null)).toBe(false);
        expect(isNotFound(undefined)).toBe(false);
        expect(isNotFound('404')).toBe(false);
    });
});

describe('loadErrorKind', () => {
    it('gives the page state of a primary resource that did not load', async () => {
        const { loadErrorKind, LoadErrorKind, InvalidLinkError } = await import('./apiError');
        expect(loadErrorKind(new ApiError('nf', 404))).toBe(LoadErrorKind.NOT_FOUND);
        expect(loadErrorKind(new ApiError('denied', 403))).toBe(LoadErrorKind.NO_ACCESS);
        expect(loadErrorKind(new ApiError('who', 401))).toBe(LoadErrorKind.SIGN_IN);
        expect(loadErrorKind(new InvalidLinkError('bad link'))).toBe(LoadErrorKind.INVALID_LINK);
        expect(loadErrorKind(new ApiError('busy', 409, { datasetBusy: 'importing', taskId: 't1' }))).toBe(LoadErrorKind.BUSY);
        expect(LoadErrorKind).toEqual({ NOT_FOUND: 'not-found', NO_ACCESS: 'no-access', SIGN_IN: 'sign-in', INVALID_LINK: 'invalid-link', BUSY: 'busy' });
    });

    it('gives none for an error that says nothing about the resource: the page shows its message', async () => {
        const { loadErrorKind } = await import('./apiError');
        for (const e of [new ApiError('network', 0), new ApiError('server', 500), new ApiError('bad', 400), new ApiError('taken', 409), new Error('x'), null, undefined, 'x']) {
            expect(loadErrorKind(e)).toBeNull();
        }
    });
});

describe('a session-ended refusal (403 with sessionEnded true)', () => {
    const ended = () => new ApiError('x', 403, { sessionEnded: true });

    it('is a session that is not accepted, as a 401 is, and not a plain refusal', () => {
        expect(isSessionEnded(ended())).toBe(true);
        expect(isUnauthorized(ended())).toBe(true);
        expect(isForbidden(ended())).toBe(false);
        expect(isSessionEnded(sessionEndedError())).toBe(true);
        expect(sessionEndedError().message).toBe(SESSION_ENDED_TEXT);
    });

    it('is never the no access state: the page shows the sign-in one, as for a 401', async () => {
        const { loadErrorKind, LoadErrorKind } = await import('./apiError');
        expect(loadErrorKind(ended())).toBe(LoadErrorKind.SIGN_IN);
        expect(loadErrorKind(new ApiError('denied', 403, { sessionEnded: false }))).toBe(LoadErrorKind.NO_ACCESS);
        expect(loadErrorKind(new ApiError('denied', 403))).toBe(LoadErrorKind.NO_ACCESS);
    });

    it('is only a 403 whose member is the boolean true', () => {
        expect(endsSession(403, { sessionEnded: true })).toBe(true);
        for (const [status, problem] of [[403, { sessionEnded: false }], [403, { sessionEnded: 'true' }], [403, {}], [403, null],
            [403, 'sessionEnded'], [401, { sessionEnded: true }], [500, { sessionEnded: true }], [undefined, { sessionEnded: true }]]) {
            expect(endsSession(status, problem)).toBe(false);
        }
        expect(isSessionEnded(null)).toBe(false);
        expect(isSessionEnded(new Error('x'))).toBe(false);
    });
});

describe('datasetBusyOf', () => {
    it('reads the busy state of a 409 that names it, as the dataset list gives it but the progress', async () => {
        const { datasetBusyOf } = await import('./apiError');
        expect(datasetBusyOf(new ApiError('busy', 409, { datasetBusy: 'rescanning', taskId: 't9', noRetry: true })))
            .toEqual({ kind: 'rescanning', taskId: 't9', progress: null });
        expect(datasetBusyOf(new ApiError('busy', 409, { datasetBusy: 'importing' }))).toEqual({ kind: 'importing', taskId: null, progress: null });
    });

    it('is null for any other error: another conflict, another status, no error', async () => {
        const { datasetBusyOf } = await import('./apiError');
        for (const e of [new ApiError('taken', 409, { conflictPath: 'a.jpg' }), new ApiError('x', 400, { datasetBusy: 'importing' }),
            new ApiError('x', 409, { datasetBusy: '' }), new Error('x'), null, undefined]) {
            expect(datasetBusyOf(e)).toBeNull();
        }
    });
});
