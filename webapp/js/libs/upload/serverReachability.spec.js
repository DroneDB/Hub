/**
 * Waiting for the Registry after a request that got no answer: one wait for the page, a question at a time, at once
 * when the browser is online again, bounded in time.
 */
import { describe, it, expect, vi } from 'vitest';
import { createServerReachability, PROBE_INTERVAL_MS, MAX_OFFLINE_WAIT_MS } from './serverReachability';
import { manualClock } from '@/specs/manualClock';

function setup({ online = true, browserOnline = true, probeTimeoutMs } = {}) {
    const clock = manualClock();
    const net = { online, browserOnline, listeners: new Set() };
    const probe = vi.fn(async () => net.online);
    const reachability = createServerReachability({
        probe,
        clock,
        probeTimeoutMs,
        isOnline: () => net.browserOnline,
        onOnline: listener => {
            net.listeners.add(listener);
            return () => net.listeners.delete(listener);
        }
    });
    const goOnline = () => {
        net.online = true;
        net.browserOnline = true;
        for (const listener of [...net.listeners]) listener();
    };
    return { clock, net, probe, reachability, goOnline };
}

describe('serverReachability', () => {
    it('a server that answers the first question was never out of reach', async () => {
        const { clock, reachability, probe } = setup();
        const outcome = reachability.waitForServer();
        await clock.advance(0);
        await expect(outcome).resolves.toBe('reachable');
        expect(probe).toHaveBeenCalledTimes(1);
    });

    it('asks again at each interval until the server answers, and shares the wait among the files', async () => {
        const { clock, net, reachability, probe } = setup({ online: false });
        const outcomes = [];
        reachability.waitForServer().then(o => outcomes.push(o));
        reachability.waitForServer().then(o => outcomes.push(o));

        await clock.advance(20_000);
        expect(outcomes).toEqual([]);
        // One question per interval for both files, not one per file
        expect(probe).toHaveBeenCalledTimes(1 + Math.floor(20_000 / PROBE_INTERVAL_MS));

        net.online = true;
        await clock.advance(PROBE_INTERVAL_MS);
        expect(outcomes).toEqual(['restored', 'restored']);
        const asked = probe.mock.calls.length;
        await clock.advance(60_000);
        expect(probe).toHaveBeenCalledTimes(asked);
    });

    it('asks nothing while the browser is offline, and asks at once when it is online again', async () => {
        const { clock, reachability, probe, goOnline } = setup({ online: false, browserOnline: false });
        const outcome = reachability.waitForServer();
        await clock.advance(30_000);
        expect(probe).not.toHaveBeenCalled();

        goOnline();
        await clock.advance(0);
        await expect(outcome).resolves.toBe('restored');
        expect(probe).toHaveBeenCalledTimes(1);
    });

    it('a question with no answer in time counts as unanswered', async () => {
        const clock = manualClock();
        let answer = false;
        // The first question hangs (a connection that never completes); later ones are answered
        const probe = vi.fn(signal => (probe.mock.calls.length === 1
            ? new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
            : Promise.resolve(answer)));
        const reachability = createServerReachability({ probe, clock, probeTimeoutMs: 5000, isOnline: () => true, onOnline: () => () => {} });
        const outcome = reachability.waitForServer();

        await clock.advance(5000);
        expect(probe.mock.calls[0][0].aborted).toBe(true);
        answer = true;
        await clock.advance(PROBE_INTERVAL_MS);
        await expect(outcome).resolves.toBe('restored');
    });

    it('ends as timeout when the server cannot be reached for minutes, and asks nothing more', async () => {
        const { clock, reachability, probe } = setup({ online: false });
        const outcome = reachability.waitForServer();
        await clock.advance(MAX_OFFLINE_WAIT_MS);
        await expect(outcome).resolves.toBe('timeout');
        const asked = probe.mock.calls.length;
        await clock.advance(60_000);
        expect(probe).toHaveBeenCalledTimes(asked);
        expect(clock.pending()).toBe(0);
    });

    it('stops asking when every file that waited stopped waiting', async () => {
        const { clock, reachability, probe } = setup({ online: false });
        const a = new AbortController();
        const b = new AbortController();
        const first = reachability.waitForServer(a.signal);
        reachability.waitForServer(b.signal);
        await clock.advance(PROBE_INTERVAL_MS);

        a.abort();
        await expect(first).resolves.toBe('aborted');
        // One file still waits: the questions go on
        const asked = probe.mock.calls.length;
        await clock.advance(PROBE_INTERVAL_MS);
        expect(probe.mock.calls.length).toBeGreaterThan(asked);

        b.abort();
        const after = probe.mock.calls.length;
        await clock.advance(60_000);
        expect(probe).toHaveBeenCalledTimes(after);
        expect(clock.pending()).toBe(0);
    });
});
