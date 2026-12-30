/**
 * Error contract with Registry: the Hub reads both the legacy
 * `{ error }` body and RFC 9457 ProblemDetails, so it runs against a Registry before
 * and after the ProblemDetails switch.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createHttpClient, anySignal } from './httpClient';
import { isForbidden, isNotFound, isSessionEnded, isUnauthorized } from '../apiError';

afterEach(() => vi.restoreAllMocks());

const client = () => createHttpClient({ baseUrl: 'http://http.test', getToken: () => null });

/** @param {number} status @param {object} body @param {string} contentType */
function respondWith(status, body, contentType) {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': contentType } }));
}

describe('httpClient error messages', () => {
    it('reads a ProblemDetails body sent as application/problem+json', async () => {
        respondWith(403, { type: 'about:blank', title: 'Forbidden', status: 403,
            detail: 'You cannot write to this dataset', noRetry: true }, 'application/problem+json');
        const error = await client().send('/orgs/x/ds/y').catch(e => e);
        expect(error.message).toBe('You cannot write to this dataset');
        expect(error.status).toBe(403);
        expect(error.noRetry).toBe(true);
        expect(isForbidden(error)).toBe(true);
    });

    it('falls back to the ProblemDetails title when there is no detail', async () => {
        respondWith(409, { title: 'Conflict', status: 409 }, 'application/problem+json; charset=utf-8');
        const error = await client().send('/x').catch(e => e);
        expect(error.message).toBe('Conflict');
        expect(error.status).toBe(409);
    });

    it('keeps the errors member of a ValidationProblemDetails body on the error', async () => {
        respondWith(400, { type: 'https://tools.ietf.org/html/rfc9110#section-15.5.1', title: 'One or more validation errors occurred.',
            status: 400, errors: { currentPassword: ['The current password is incorrect.'], newPassword: ['Too short.'] } },
        'application/problem+json; charset=utf-8');
        const error = await client().send('/users/changepwd', { method: 'POST' }).catch(e => e);
        expect(error.status).toBe(400);
        expect(error.message).toBe('One or more validation errors occurred.');
        expect(error.errors).toEqual({ currentPassword: ['The current password is incorrect.'], newPassword: ['Too short.'] });
    });

    it('still reads the legacy { error } body', async () => {
        respondWith(400, { error: 'Invalid slug', noRetry: true }, 'application/json');
        const error = await client().send('/x').catch(e => e);
        expect(error.message).toBe('Invalid slug');
        expect(error.noRetry).toBe(true);
    });

    it('does not treat a successful body with a title or detail field as an error', async () => {
        respondWith(200, { title: 'Survey 2026', detail: 'notes' }, 'application/json');
        await expect(client().send('/x')).resolves.toEqual({ title: 'Survey 2026', detail: 'notes' });
    });

    // The status of a failed task carries its error as data: reading it must not fail
    it('returns a successful body with an error or message field as data', async () => {
        const failedTask = { taskId: '7', state: 'Failed', logTail: ['Build failed: bm3d_runner not found'],
            error: 'InvalidOperationException' };
        respondWith(200, failedTask, 'application/json');
        await expect(client().send('/orgs/x/ds/y/tasks/7')).resolves.toEqual(failedTask);

        respondWith(200, { message: 'Import queued' }, 'application/json');
        await expect(client().send('/x')).resolves.toEqual({ message: 'Import queued' });
    });

    it('returns a successful untyped JSON body with an error field as data', async () => {
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
            new Response(new TextEncoder().encode('{"state":"Failed","error":"Timeout"}'), { status: 200 }));
        await expect(client().send('/x')).resolves.toEqual({ state: 'Failed', error: 'Timeout' });
    });
});

// A request the user did not start can opt out of the global 401 handler
// The Registry's 404 says what is missing ("No user named x"); callers test the status, never the text
describe('httpClient Retry-After', () => {
    it('keeps the wait of a refusal over a limit on the error, with the body or without one', async () => {
        vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async () => new Response(JSON.stringify({ status: 429,
            detail: 'Too many sign-in attempts, try again in 5 minutes' }),
        { status: 429, headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '300' } }))
            .mockImplementationOnce(async () => new Response('<html>busy</html>',
                { status: 429, headers: { 'Content-Type': 'text/html', 'Retry-After': '60' } }));

        const problem = await client().send('/users/authenticate', { method: 'POST' }).catch(e => e);
        expect(problem.message).toBe('Too many sign-in attempts, try again in 5 minutes');
        expect(problem.retryAfter).toBe(300);

        const page = await client().send('/users/authenticate', { method: 'POST' }).catch(e => e);
        expect(page.message).toBe('Too Many Requests');
        expect(page.retryAfter).toBe(60);
    });

    it('sets no wait when the server asks for none', async () => {
        respondWith(429, { status: 429, detail: 'slow down' }, 'application/problem+json');
        const error = await client().send('/x').catch(e => e);
        expect(error).not.toHaveProperty('retryAfter');
    });
});

describe('httpClient forced response types', () => {
    it('returns a Blob when asked for one, even for a JSON body (the GeoJSON result of a contour task)', async () => {
        const geojson = { type: 'FeatureCollection', features: [] };
        respondWith(200, geojson, 'application/geo+json');
        const body = await client().send('/orgs/x/ds/y/tasks/t/result', { responseType: 'blob' });
        expect(body).toBeInstanceOf(Blob);
        expect(JSON.parse(await body.text())).toEqual(geojson);
    });

    it('returns text when asked for it, even for a JSON body', async () => {
        respondWith(200, { a: 1 }, 'application/json');
        expect(await client().send('/x', { responseType: 'text' })).toBe('{"a":1}');
    });

    it('still parses a JSON body when no type is asked for', async () => {
        respondWith(200, { a: 1 }, 'application/json');
        expect(await client().send('/x')).toEqual({ a: 1 });
    });
});

describe('httpClient 404 messages', () => {
    it('reads the detail of a ProblemDetails 404 as the message, and keeps the errors member', async () => {
        respondWith(404, { title: 'Not Found', status: 404, detail: 'No user named nosuchuser123', errors: { userName: ['No user named nosuchuser123'] } },
            'application/problem+json');
        const error = await client().send('/orgs/x/members', { method: 'POST' }).catch(e => e);
        expect(error.status).toBe(404);
        expect(error.message).toBe('No user named nosuchuser123');
        expect(error.errors).toEqual({ userName: ['No user named nosuchuser123'] });
        expect(isNotFound(error)).toBe(true);
    });

    it('says "Not found" for a 404 with no body, and for the HTML page of a web server', async () => {
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 404 }));
        expect((await client().send('/x').catch(e => e)).message).toBe('Not found');
        vi.restoreAllMocks();
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
            new Response('<html><body>404 Not Found</body></html>', { status: 404, headers: { 'Content-Type': 'text/html' } }));
        const error = await client().send('/x').catch(e => e);
        expect(error.status).toBe(404);
        expect(error.message).toBe('Not found');
    });

    it('names the status for the HTML page of a proxy, whatever the status', async () => {
        const page = '<html><body><h1>An error</h1></body></html>';
        for (const [status, text] of [[413, 'Client Error'], [502, 'Bad Gateway'], [500, 'Internal Server Error']]) {
            vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(page, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
            const error = await client().send('/x').catch(e => e);
            vi.restoreAllMocks();
            expect(error.status).toBe(status);
            expect(error.message).toBe(text);
        }
    });

    it('reads a plain text refusal of any status', async () => {
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
            new Response('The folder is full', { status: 409, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
        expect((await client().send('/x').catch(e => e)).message).toBe('The folder is full');
    });

    it('reads a plain text 404', async () => {
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
            new Response("Cannot find 'a.geojson'", { status: 404, headers: { 'Content-Type': 'text/plain' } }));
        expect((await client().send('/x').catch(e => e)).message).toBe("Cannot find 'a.geojson'");
    });
});

// The text of a refusal is shown in a sentence ("Failed to save measurements: <reason>"): the spaces the server left
// around it go
describe('the message of a failed request', () => {
    it('is the text of the problem without the spaces around it', async () => {
        respondWith(403, { title: 'Forbidden', status: 403, detail: 'The current user is not allowed to write to this dataset ' }, 'application/problem+json');
        expect((await client().send('/x').catch(e => e)).message).toBe('The current user is not allowed to write to this dataset');
    });

    it('is a plain text body without the spaces around it, and the title when the detail is blank', async () => {
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
            new Response(' Cannot find it\n', { status: 404, headers: { 'Content-Type': 'text/plain' } }));
        expect((await client().send('/x').catch(e => e)).message).toBe('Cannot find it');
        respondWith(400, { title: 'Bad Request', status: 400, detail: '  ' }, 'application/problem+json');
        expect((await client().send('/x').catch(e => e)).message).toBe('Bad Request');
    });
});

describe('httpClient skipUnauthorized', () => {
    const withHandler = () => {
        const onUnauthorized = vi.fn();
        return { onUnauthorized, http: createHttpClient({ baseUrl: 'http://http.test', getToken: () => null, onUnauthorized }) };
    };

    it('a 401 with skipUnauthorized does not reach the handler and still rejects with 401', async () => {
        respondWith(401, { title: 'Unauthorized', status: 401 }, 'application/problem+json');
        const { onUnauthorized, http } = withHandler();
        const error = await http.send('/orgs/acme/', { skipUnauthorized: true }).catch(e => e);
        expect(error.status).toBe(401);
        expect(onUnauthorized).not.toHaveBeenCalled();
    });

    it('a 403 with skipUnauthorized does not reach the handler and still rejects with 403', async () => {
        respondWith(403, { title: 'Forbidden', status: 403 }, 'application/problem+json');
        const { onUnauthorized, http } = withHandler();
        await expect(http.send('/orgs/acme/', { skipUnauthorized: true })).rejects.toMatchObject({ status: 403 });
        expect(onUnauthorized).not.toHaveBeenCalled();
    });

    it('a 401 without the option reaches the handler', async () => {
        respondWith(401, { title: 'Unauthorized', status: 401 }, 'application/problem+json');
        const { onUnauthorized, http } = withHandler();
        await expect(http.send('/orgs/acme/')).rejects.toMatchObject({ status: 401 });
        expect(onUnauthorized).toHaveBeenCalledTimes(1);
        expect(onUnauthorized.mock.calls[0][0].status).toBe(401);
    });
});

describe('httpClient session end (a 403 that says the session has ended)', () => {
    const PROBLEM = { type: 'https://tools.ietf.org/html/rfc9110#section-15.5.4', title: 'Forbidden', status: 403,
        detail: 'The session has ended', noRetry: true, sessionEnded: true };
    const withHandler = (getToken = () => 'tok') => {
        const onUnauthorized = vi.fn();
        return { onUnauthorized, http: createHttpClient({ baseUrl: 'http://http.test', getToken, onUnauthorized }) };
    };

    it('reaches the unauthorized handler once and rejects as a session that is not accepted, with the one text', async () => {
        respondWith(403, { ...PROBLEM, detail: 'User ann may not read acme/secret' }, 'application/problem+json');
        const { onUnauthorized, http } = withHandler();
        const error = await http.send('/orgs/acme/ds/secret').catch(e => e);
        expect(onUnauthorized).toHaveBeenCalledTimes(1);
        expect(onUnauthorized.mock.calls[0][0]).toBe(error);
        expect(error.status).toBe(403);
        expect(error.message).toBe('The session has ended');
        expect(JSON.stringify(error)).not.toContain('secret');
        expect(isSessionEnded(error)).toBe(true);
        expect(isUnauthorized(error)).toBe(true);
        expect(isForbidden(error)).toBe(false);
    });

    it.each([
        ['a refusal with no member', { title: 'Forbidden', status: 403, detail: 'You cannot write to this dataset' }],
        ['sessionEnded false', { title: 'Forbidden', status: 403, sessionEnded: false }],
        ['sessionEnded as a string', { title: 'Forbidden', status: 403, sessionEnded: 'true' }]
    ])('%s is a plain refusal: the handler is not told', async (_name, body) => {
        respondWith(403, body, 'application/problem+json');
        const { onUnauthorized, http } = withHandler();
        const error = await http.send('/orgs/acme/ds/site').catch(e => e);
        expect(onUnauthorized).not.toHaveBeenCalled();
        expect(isForbidden(error)).toBe(true);
        expect(isUnauthorized(error)).toBe(false);
    });

    it('a 403 whose body is not JSON, or does not parse, is a plain refusal', async () => {
        const { onUnauthorized, http } = withHandler();
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('sessionEnded', { status: 403, headers: { 'Content-Type': 'text/plain' } }));
        await expect(http.send('/x')).rejects.toMatchObject({ status: 403 });
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{"sessionEnded": tr', { status: 403, headers: { 'Content-Type': 'application/json' } }));
        await expect(http.send('/x')).rejects.toMatchObject({ status: 403 });
        expect(onUnauthorized).not.toHaveBeenCalled();
    });

    it('only a 403 ends the session by that member: a 500 or a 409 that carries it does not', async () => {
        const { onUnauthorized, http } = withHandler();
        for (const status of [409, 500]) {
            respondWith(status, { ...PROBLEM, status }, 'application/problem+json');
            await http.send('/x').catch(() => { });
        }
        expect(onUnauthorized).not.toHaveBeenCalled();
    });

    it('keeps the guards of a 401 for the sign-in and the refresh, and a token that changed meanwhile', async () => {
        respondWith(403, PROBLEM, 'application/problem+json');
        const { onUnauthorized, http } = withHandler();
        await http.send('/users/authenticate', { method: 'POST' }).catch(() => { });
        await http.send('/users/authenticate/refresh', { method: 'POST' }).catch(() => { });
        expect(onUnauthorized).not.toHaveBeenCalled();

        let token = 'old';
        const changed = withHandler(() => token);
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
            token = 'new';
            return new Response(JSON.stringify(PROBLEM), { status: 403, headers: { 'Content-Type': 'application/problem+json' } });
        });
        await changed.http.send('/orgs/acme/').catch(() => { });
        expect(changed.onUnauthorized).not.toHaveBeenCalled();
    });

    // A look-up the user did not start (skipUnauthorized) is a 401 of a visitor the page handles; a session the server
    // ended is ended whatever asked, as no other answer will be different
    it('tells a session that ended for a request the user did not start too (skipUnauthorized)', async () => {
        respondWith(403, PROBLEM, 'application/problem+json');
        const { onUnauthorized, http } = withHandler();
        await expect(http.send('/orgs/acme/', { skipUnauthorized: true })).rejects.toMatchObject({ status: 403, sessionEnded: true });
        expect(onUnauthorized).toHaveBeenCalledTimes(1);
    });

    it('a raw request (blobs, probes) is told to the handler too, and its caller still gets the refusal', async () => {
        respondWith(403, PROBLEM, 'application/problem+json');
        const { onUnauthorized, http } = withHandler();
        const response = await http.fetchRaw('/orgs/acme/ds/site/thumb?path=a.jpg');
        expect(response.status).toBe(403);
        expect((await response.json()).sessionEnded).toBe(true);
        expect(onUnauthorized).toHaveBeenCalledTimes(1);
        expect(onUnauthorized.mock.calls[0][0].message).toBe('The session has ended');
    });

    it('a raw request that is plainly refused, or fails, does not reach the handler', async () => {
        const { onUnauthorized, http } = withHandler();
        respondWith(403, { title: 'Forbidden', status: 403 }, 'application/problem+json');
        expect((await http.fetchRaw('/x')).status).toBe(403);
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('<html>', { status: 403, headers: { 'Content-Type': 'text/html' } }));
        expect((await http.fetchRaw('/x')).status).toBe(403);
        respondWith(500, PROBLEM, 'application/problem+json');
        expect((await http.fetchRaw('/x')).status).toBe(500);
        expect(onUnauthorized).not.toHaveBeenCalled();
    });

    it('a raw request is told once: the request that send makes is not read twice', async () => {
        respondWith(403, PROBLEM, 'application/problem+json');
        const { onUnauthorized, http } = withHandler();
        await http.send('/x').catch(() => { });
        expect(onUnauthorized).toHaveBeenCalledTimes(1);
    });
});

describe('httpClient signals', () => {
    it('the timeout still ends a request with a caller signal where AbortSignal.any does not exist', async () => {
        vi.useFakeTimers();
        const any = AbortSignal.any;
        // @ts-expect-error older browsers have no AbortSignal.any
        AbortSignal.any = undefined;
        try {
            vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => new Promise((resolve, reject) => {
                init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
            }));
            const http = createHttpClient({ baseUrl: 'http://t.test', getToken: () => null, timeoutMs: 1000 });
            const caller = new AbortController();
            const request = http.send('/x', { signal: caller.signal }).catch(e => e);
            await vi.advanceTimersByTimeAsync(1001);
            const error = await request;
            expect(error.message).toBe('Request timed out after 1s');
            expect(error.status).toBe(0);
        } finally {
            AbortSignal.any = any;
            vi.useRealTimers();
        }
    });

    it('the caller signal still aborts it, without the timeout message', async () => {
        const any = AbortSignal.any;
        // @ts-expect-error older browsers have no AbortSignal.any
        AbortSignal.any = undefined;
        try {
            vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => new Promise((resolve, reject) => {
                init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
            }));
            const http = createHttpClient({ baseUrl: 'http://t.test', getToken: () => null });
            const caller = new AbortController();
            const request = http.send('/x', { signal: caller.signal }).catch(e => e);
            caller.abort();
            expect((await request).name).toBe('AbortError');
        } finally {
            AbortSignal.any = any;
        }
    });

    it('anySignal follows a signal that is already aborted', () => {
        const aborted = AbortSignal.abort();
        const any = AbortSignal.any;
        // @ts-expect-error older browsers have no AbortSignal.any
        AbortSignal.any = undefined;
        try {
            expect(anySignal([new AbortController().signal, aborted]).aborted).toBe(true);
        } finally {
            AbortSignal.any = any;
        }
    });
});

describe('httpClient 401 of an old session', () => {
    it('a 401 of a request sent before the sign-in does not end the new session', async () => {
        let token = null;
        const onUnauthorized = vi.fn();
        let answer;
        vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(resolve => { answer = resolve; }));
        const http = createHttpClient({ baseUrl: 'http://t.test', getToken: () => token, onUnauthorized });

        const request = http.send('/orgs/a/ds/b/tasks').catch(e => e);
        token = 'new-session-token';   // the user signs in while the request is on its way
        answer(new Response('{}', { status: 401, headers: { 'Content-Type': 'application/json' } }));

        expect((await request).status).toBe(401);
        expect(onUnauthorized).not.toHaveBeenCalled();
    });

    it('a 401 of the session that is current still reaches the handler', async () => {
        const onUnauthorized = vi.fn();
        vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 401, headers: { 'Content-Type': 'application/json' } }));
        const http = createHttpClient({ baseUrl: 'http://t.test', getToken: () => 'token', onUnauthorized });
        await http.send('/x').catch(() => { });
        expect(onUnauthorized).toHaveBeenCalledTimes(1);
    });
});

describe('httpClient and the refusals it tells', () => {
    const PLAIN = { title: 'Refused' };

    it.each([
        ['a 401', 401, PLAIN, {}, true],
        ['a plain 403', 403, PLAIN, {}, true],
        ['a 401 of a silent request', 401, PLAIN, { skipUnauthorized: true }, true],
        ['a session the server ended', 403, { sessionEnded: true }, {}, false],
        ['a 404', 404, PLAIN, {}, false],
        ['a refused blob read', 401, PLAIN, { responseType: 'blob' }, false]
    ])('%s: %s', async (_, status, body, options, told) => {
        respondWith(status, body, 'application/problem+json');
        const http = client();
        const listener = vi.fn();
        http.onRefused(listener);
        await http.send('/orgs/o/ds/d/list', { method: 'POST', ...options }).catch(() => { });
        expect(listener.mock.calls).toEqual(told ? [['/orgs/o/ds/d/list']] : []);
    });

    it('does not tell of a raw request, nor a listener that was removed', async () => {
        respondWith(401, PLAIN, 'application/problem+json');
        const http = client();
        const listener = vi.fn();
        const remove = http.onRefused(listener);
        await http.fetchRaw('/orgs/o/ds/d/thumb');
        remove();
        await http.send('/orgs/o/ds/d/list').catch(() => { });
        expect(listener).not.toHaveBeenCalled();
    });
});
