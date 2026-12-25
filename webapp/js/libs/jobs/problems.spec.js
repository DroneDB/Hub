/** The health problems in words, and what each one links to. */
import { describe, it, expect } from 'vitest';
import { describeProblem, problemSeverity } from './problems';
import { jobsSnapshot } from './snapshot.fixtures';

const snapshot = jobsSnapshot({
    servers: [{ id: 'srv:1', machine: 'hub', kind: 'builds', queues: ['builds'], workerCount: 1, running: [] }],
    running: [{ jobId: 'a1', kind: 'task', name: 'x', toolId: 'splat', orgSlug: 'acme', dsSlug: 'site' }]
});
const context = { snapshot, toolTitle: id => (id === 'splat' ? 'Gaussian splat' : id) };

describe('describeProblem', () => {
    it.each([
        [{ rule: 'queue-without-server', subject: 'builds' }, 'queue builds', { tab: 'servers' }],
        [{ rule: 'server-heartbeat', subject: 'srv:1', value: 90 }, 'hub:builds has sent no heartbeat for 1m 30s', { tab: 'servers' }],
        [{ rule: 'host-lost', subject: 'node-2', value: 360 }, 'node-2 is lost: no report for 6m 0s', { tab: 'servers' }],
        [{ rule: 'queue-latency', subject: 'tasks', value: 1200, limit: 900 }, 'waited 20m 0s, more than 15m 0s', { tab: 'queues' }],
        [{ rule: 'long-run', subject: 'a1', jobId: 'a1', value: 7200, limit: 3600 },
            'Gaussian splat on acme/site has run for 2h 0m 0s, more than 1h 0m 0s', { jobId: 'a1' }],
        [{ rule: 'failure-rate', subject: 'tasks', value: 0.25, limit: 0.1 }, '25% of the tasks',
            { tab: 'tasks', query: { state: 'Failed', finished: '1h' } }],
        [{ rule: 'recurring-late', subject: 'cleanup-cache', value: 900 }, 'it was due 15m 0s ago', { tab: 'recurring' }],
        [{ rule: 'recurring-not-scheduled', subject: 'check-updates', detail: 'Invalid cron' }, 'not scheduled: Invalid cron',
            { tab: 'recurring' }],
        [{ rule: 'recurring-failed', subject: 'index-reconciliation' }, 'index-reconciliation failed', { tab: 'recurring' }],
        [{ rule: 'id-headroom', subject: 'hangfireSet', value: 0.52 }, 'hangfireSet has used 52% of its ids', { tab: 'storage' }],
        [{ rule: 'disk-space', subject: 'datasets', value: 0.08 }, 'datasets has 8% of its space free', { tab: 'servers' }],
        [{ rule: 'something-new', subject: 'x' }, 'something-new: x', { tab: 'overview' }]
    ])('says %o and links to what explains it', (problem, text, target) => {
        const view = describeProblem(/** @type {any} */ ({ level: 'warning', ...problem }), context);
        expect(view.text).toContain(text);
        expect(view.target).toEqual(target);
    });

    it('takes the worst level of the problems of a rule about one subject', () => {
        const problems = /** @type {any} */ ([
            { rule: 'queue-latency', level: 'warning', subject: 'builds' },
            { rule: 'queue-latency', level: 'failure', subject: 'tasks' }
        ]);
        expect(['builds', 'tasks', 'default'].map(q => problemSeverity(problems, 'queue-latency', q))).toEqual(['warn', 'danger', null]);
    });
});
