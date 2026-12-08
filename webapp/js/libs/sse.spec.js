/**
 * openEventStream: a refusal that says the session ended is reported to the Registry client once, like a 401 of
 * any request, and closes the stream; any other refusal only closes it, with its status.
 * Run with: npx vitest run webapp/js/libs/sse.spec.js
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const reported = vi.hoisted(() => vi.fn());
vi.mock('@/libs/api/sharedRegistry', () => ({ default: { reportUnauthorized: reported } }));

const { openEventStream } = await import('./sse');

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json' } });
const stream = text => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(text)); c.close(); } }), { status: 200 });

beforeEach(() => reported.mockClear());

/** Opens the stream the fetch gives, and resolves with what it told. */
async function open(response, extra = {}) {
    const told = { events: [], opened: 0, closed: [] };
    await openEventStream({
        url: '/orgs/o/ds/d/tasks/events', fetchImpl: async () => response,
        onEvent: e => told.events.push(e), onOpen: () => { told.opened++; }, onClose: e => told.closed.push(e), ...extra
    });
    return told;
}

describe('openEventStream', () => {
    it('reads the events of a stream the server accepts, and reports nothing', async () => {
        const told = await open(stream('event: tasks\ndata: 1\n\n'));
        expect(told.opened).toBe(1);
        expect(told.events).toEqual([{ type: 'tasks', data: '1', id: undefined }]);
        expect(reported).not.toHaveBeenCalled();
    });

    it('reports a 403 whose body says the session ended, once, as the session end of the client, and closes with that error', async () => {
        const told = await open(json(403, { status: 403, title: 'Forbidden', sessionEnded: true, detail: 'The account of ada@example.org is deactivated' }));
        expect(reported).toHaveBeenCalledTimes(1);
        expect(reported.mock.calls[0][0]).toMatchObject({ status: 403, sessionEnded: true, message: 'The session has ended' });
        expect(told.opened).toBe(0);
        expect(told.closed).toHaveLength(1);
        expect(told.closed[0]).toBe(reported.mock.calls[0][0]);
        expect(told.closed[0].message).not.toContain('ada@example.org');
    });

    it('tells the handler it is given instead of the shared client', async () => {
        const onSessionEnded = vi.fn();
        await open(json(403, { sessionEnded: true }), { onSessionEnded });
        expect(onSessionEnded).toHaveBeenCalledTimes(1);
        expect(reported).not.toHaveBeenCalled();
    });

    it('keeps a plain 403 as it was: closed with its status, nothing reported', async () => {
        for (const response of [json(403, { status: 403, title: 'Forbidden' }), json(403, { sessionEnded: false }), new Response('Forbidden', { status: 403 })]) {
            const told = await open(response);
            expect(told.closed[0].message).toBe('Event stream unavailable (HTTP 403)');
        }
        expect(reported).not.toHaveBeenCalled();
    });

    it('does not report another status that carries the member, nor a 401 (the client refreshes the token itself)', async () => {
        for (const response of [json(500, { sessionEnded: true }), json(401, { sessionEnded: true }), json(401, {})]) {
            const told = await open(response);
            expect(told.closed[0].message).toMatch(/^Event stream unavailable \(HTTP (500|401)\)$/);
        }
        expect(reported).not.toHaveBeenCalled();
    });

    it('reports nothing for a stream the page already closed', async () => {
        const controller = new AbortController();
        controller.abort();
        const told = await open(json(403, { sessionEnded: true }), { signal: controller.signal });
        expect(reported).not.toHaveBeenCalled();
        expect(told.closed).toEqual([]);
    });
});
